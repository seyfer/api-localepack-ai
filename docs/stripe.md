# Stripe & Order Payment Flow

End-to-end flow from order creation on the frontend to paid order being processed by backend workers.

## Architecture Overview

- **Frontend** (Next.js) handles UI, file upload, order configuration, and redirects to Stripe Checkout
- **Backend** (NestJS) handles order persistence, price validation, Stripe session creation, webhook processing, and translation pipeline
- **Stripe** hosts the checkout page and sends webhook events on payment completion
- **BullMQ** workers process translations asynchronously after payment

```
FE (Next.js :3001)          BE (NestJS :3000)             Stripe              BullMQ Workers
       |                          |                          |                      |
  1. Upload file ──────────> POST /orders/upload             |                      |
       |                     Create order (CREATED)          |                      |
       |                     Detect language, calc price     |                      |
       | <──────────────── Return pricing + file info        |                      |
       |                          |                          |                      |
  2. Click "Pay" ─────────> POST /orders/checkout            |                      |
       |                     Validate price (FE vs BE)       |                      |
       |                     Create Stripe session ─────> Session created           |
       | <──────────────── Return checkoutUrl                |                      |
       |                          |                          |                      |
  3. Redirect to Stripe ─────────────────────────────> Hosted Checkout              |
       |                          |                    Customer pays                |
       |                          |                          |                      |
  4.   |                    POST /stripe/webhook <────── checkout.session.completed  |
       |                     Order → IN_PROCESS              |                      |
       |                     Send payment email              |                      |
       |                     Queue translation ──────────────────────────────> Scheduler
       |                          |                          |                      |
  5. Redirect to success page     |                          |               Translate (OpenAI)
       |                          |                          |               Generate ZIP
  6. Poll status ──────────> GET /orders/:uuid/              |               Upload to Supabase
       |                     translations-status             |                      |
       |                          |                          |               Send completion email
  7. Download ZIP ─────────> GET /orders/:uuid/download      |                      |
       | <──────────────── Signed Supabase URL               |                      |
```

## Order Statuses

| Status       | Meaning                                       |
| ------------ | --------------------------------------------- |
| `CREATED`    | File uploaded, awaiting payment               |
| `IN_PROCESS` | Payment received, translation in progress     |
| `COMPLETED`  | All translations done, ZIP ready for download |
| `FAILED`     | Processing failed (retryable)                 |

## Step-by-Step Flow

### 1. Session Initialization

The FE generates a UUID on the landing page and navigates to `/checkout/{uuid}`.

```
FE: POST /api/v1/session
Body: { orderUUID: uuid }
Response: { token, orderUUID, expiresAt }
```

The token is an order-scoped JWT stored in localStorage. All subsequent API calls include it via `Authorization: Bearer {token}`. The `OrderJwtGuard` on the BE verifies the token's `orderUUID` claim matches the requested order.

### 2. File Upload

```
FE: POST /api/v1/orders/upload
Body: multipart/form-data { file, orderUUID, extensionName? }
Guard: OrderJwtGuard
```

**BE processing** (`OrdersService.processFileUpload`):

1. Validate JSON structure (must be object with message keys)
2. Detect source language via OpenAI (samples first 10 keys)
3. Upload file to Supabase Storage: `user_upload/{uuid}/{sourceLanguage}.json`
4. Create order in DB with status `CREATED`
5. Save message keys to `OrderKeys` entity
6. Count tokens via gpt-tokenizer
7. Calculate `pricePerLanguage` via `PricingService`
8. Log activity: `ORDER_CREATED`

**Response:**

```json
{
  "success": true,
  "fileId": "...",
  "fileName": "messages.json",
  "fileSize": 12345,
  "tokenCount": 850,
  "pricePerLanguage": 0.42,
  "baseFee": 2.99,
  "detectedLanguage": "en",
  "isValid": true
}
```

### 3. Checkout & Stripe Session Creation

User selects target languages, enters email, optionally enables priority processing, then clicks "Pay".

```
FE: POST /api/v1/orders/checkout
Body: { orderUUID, email, targetLanguages, displayPrice, hasPriority, successUrl?, cancelUrl? }
Guard: OrderJwtGuard
```

**BE processing** (`OrdersService.checkout`):

1. Verify order exists and file was uploaded
2. Validate at least 1 target language selected
3. **Price validation**: recalculate price on BE and compare with FE `displayPrice` (tolerance: $0.01). Reject with `PRICE_MISMATCH` if they differ.
4. Create or find user by email
5. Update order: `userId`, `email`, `targetLanguages`, `hasPriority`, `totalPrice`
6. Call `StripeService.createCheckoutSession()`:
   - Mode: `payment` (one-time)
   - Payment methods: `card`
   - Currency: USD, amount in cents
   - Metadata: `{ orderUUID }`
   - `success_url`: `{frontendDomain}/checkout/{orderUUID}/success?session_id={CHECKOUT_SESSION_ID}`
   - `cancel_url`: `{frontendDomain}/checkout/{orderUUID}`
7. Log activity: `CHECKOUT_STARTED`

**Response:**

```json
{
  "success": true,
  "sessionId": "cs_test_...",
  "checkoutUrl": "https://checkout.stripe.com/c/pay/cs_test_..."
}
```

The FE redirects the user to `checkoutUrl` (Stripe's hosted checkout page).

### 4. Pricing Formula

Calculated by `PricingService`:

```
Input tokens per language  = 30 * keyCount + totalTokens / 4
Output tokens per language = 15 * keyCount + totalTokens / 4

Cost per language = (inputTokens * inputRate + outputTokens * outputRate) / 1,000,000
Buffered cost     = cost * 1.25  (25% buffer)
Price per language = buffered cost * 3.0  (3x markup)

Total = baseFee ($2.99) + pricePerLanguage * languageCount + priorityFee ($10 if enabled)
Minimum total: $2.99
```

### 5. Stripe Webhook — Payment Completed

After the customer pays on Stripe's hosted checkout page, Stripe sends a webhook.

```
Stripe → POST /api/v1/stripe/webhook
Header: stripe-signature
Body: raw event payload
```

**BE processing** (`StripeService.handleWebhookEvent` → `handleOrderPaymentCompleted`):

Event: `checkout.session.completed`

1. Validate signature using `STRIPE_WEBHOOK_SECRET`
2. Extract `orderUUID` from session metadata
3. Find order in DB
4. Update order:
   - `status` → `IN_PROCESS`
   - `stripeSessionId` → session ID
   - `stripePaymentIntentId` → payment intent ID
   - `paidAt` → current timestamp
5. Log activity: `PAYMENT_COMPLETED`
6. Send payment confirmation email to customer
7. Queue job to `translation-scheduler` queue:
   ```json
   { "orderUUID": "...", "orderId": 123 }
   ```
   Retry config: 5 attempts, exponential backoff starting at 5s

### 6. Translation Pipeline

Three BullMQ workers process the order sequentially:

#### 6a. Translation Scheduler Worker

**Queue:** `translation-scheduler` (concurrency: 1)

1. Download source file from Supabase
2. Chunk message keys into batches of 50
3. Bulk-create `OrderTranslation` records for all keys x languages (status: `isTranslated: false`)
4. Queue one `translation` job per language per chunk
5. Log activity: `TRANSLATION_STARTED`

Example: 150 keys + 3 languages = 3 chunks x 3 languages = 9 translation jobs

#### 6b. Translator Worker

**Queue:** `translation` (concurrency: 5)

1. Download source file content for the chunk's keys
2. Check translation cache (keyed by source text hash + language + model version)
3. Translate uncached keys via `OpenAIService.translateBatch()`
4. Store new translations in cache
5. Mark `OrderTranslation` records as `isTranslated: true`
6. After each job: check if ALL translations for the order are complete
7. If complete → queue `zip-generation` job
8. Log activity: `TRANSLATION_COMPLETED`

#### 6c. Zipper Worker

**Queue:** `zip-generation` (concurrency: 1)

1. Fetch all translated content for the order
2. Build ZIP archive:
   ```
   localepack.zip
   ├── en.json      (original source)
   ├── de.json      (translated)
   ├── fr.json      (translated)
   └── es.json      (translated)
   ```
3. Upload ZIP to Supabase: `ready_pack/{uuid}/localepack.zip`
4. Update order: `status` → `COMPLETED`, `isZipReady` → `true`, `completedAt` → now
5. Send completion email with download link
6. Log activities: `ZIP_GENERATED`, `ORDER_COMPLETED_EMAIL_SENT`

#### Worker Failure Handling

All workers follow the same resilience pattern:

- **Never call `job.moveToFailed()`** (breaks BullMQ retry mechanism)
- Retry config: 5 attempts, exponential backoff (5s base)
- On intermediate failures: let BullMQ retry automatically
- On **final attempt only** (`job.attemptsMade + 1 >= job.opts.attempts`):
  - Set order status to `FAILED`
  - Send failure notification email
  - Move job data to dead-letter queue

### 7. FE Polling & Download

After payment, the FE redirects to a success page (3-second countdown), then to `/order/{uuid}`.

**Phase 1 — Translation progress** (poll every 3 seconds):

```
GET /api/v1/orders/{uuid}/translations-status

Response: {
  orderStatus: "IN_PROCESS",
  languages: [
    { code: "de", name: "German", status: "completed", progress: 100 },
    { code: "fr", name: "French", status: "processing", progress: 60 }
  ],
  completedLanguages: 1,
  totalLanguages: 2
}
```

**Phase 2 — ZIP readiness** (poll every 1 second, starts when `orderStatus === "COMPLETED"`):

```
GET /api/v1/orders/{uuid}/zip-status

Response: { isZipReady: true }
```

**Download:**

```
GET /api/v1/orders/{uuid}/download

Response: {
  downloadUrl: "https://...supabase.co/storage/v1/object/sign/ready_pack/...",
  expiresAt: "2026-02-14T12:00:00Z",
  fileName: "localepack.zip",
  fileSize: 45678
}
```

The signed URL expires in 1 hour. On first download, `downloadedAt` is recorded and `ZIP_DOWNLOADED` activity is logged.

### 8. Retry & Reprocess

| Endpoint                             | Guard            | Condition               | Action                                              |
| ------------------------------------ | ---------------- | ----------------------- | --------------------------------------------------- |
| `POST /orders/:uuid/retry`           | OrderJwtGuard    | Order must be `FAILED`  | Reset to `IN_PROCESS`, clear translations, re-queue |
| `POST /orders/:uuid/admin-retry`     | AdminApiKeyGuard | Any status              | Same as above, no status restriction                |
| `POST /orders/:uuid/admin-reprocess` | AdminApiKeyGuard | `FAILED` or `COMPLETED` | Full re-translation + ZIP regeneration              |

## Email Notifications

| Email                | Trigger                                       | Content                              |
| -------------------- | --------------------------------------------- | ------------------------------------ |
| Payment confirmation | Stripe webhook `checkout.session.completed`   | Payment received, processing started |
| Translation complete | ZIP generated by Zipper worker                | Download link                        |
| Translation failed   | Worker final attempt failure                  | Error info, retry link               |
| Abandoned cart       | Cron job, 24h after `CREATED` with no payment | Checkout reminder                    |

## Environment Variables

**Backend** (NestJS):

- `STRIPE_SECRET_KEY` — Stripe API secret key
- `STRIPE_WEBHOOK_SECRET` — Stripe webhook signing secret

**Frontend** (Next.js) — separate subscription flow:

- `STRIPE_SECRET_KEY` — for subscription checkout sessions and pricing page
- `BASE_URL` — FE base URL for Stripe redirect URLs (localhost:3001 locally)

## Supabase Storage Paths

| Bucket        | Path                                | Content                    |
| ------------- | ----------------------------------- | -------------------------- |
| `user_upload` | `{orderUUID}/{sourceLanguage}.json` | Uploaded source file       |
| `ready_pack`  | `{orderUUID}/localepack.zip`        | Generated translations ZIP |

## Planned Improvements

### Automatic Tax Collection

Currently no tax is calculated or collected. Since we use Stripe Checkout Sessions, we can enable [Stripe Tax for Checkout](https://docs.stripe.com/tax/checkout) with minimal code changes — the [custom Tax API](https://docs.stripe.com/tax/custom) is **not** needed for our Checkout-based flow.

**What's needed:**

1. **Dashboard config:** Add tax registrations in Stripe Dashboard → Tax → Registrations for each jurisdiction where we're obligated to collect tax
2. **Code change:** Add `automatic_tax: { enabled: true }` to the `checkout.sessions.create()` call in `StripeService.createCheckoutSession()`
3. **Product tax code:** Set the default tax code in Stripe Tax settings (digital services: `txcd_10103001` for SaaS, or `txcd_10103000` for general digital goods)

With `automatic_tax` enabled, Stripe Checkout handles tax calculation, display, collection, and reporting automatically — including tax reversals on refunds.

### Refund Handling

Currently there is no refund support. Needed:

1. **Admin refund endpoint:** `POST /orders/:uuid/admin-refund` (guarded by `AdminApiKeyGuard`) that calls `stripe.refunds.create()` using the stored `stripePaymentIntentId`
2. **Webhook handler:** Handle `charge.refunded` event to update order status to `REFUNDED` and log activity
3. **Order status:** Add `REFUNDED` to `OrderStatus` enum
4. **Activity log:** Add `REFUND_ISSUED` activity type
5. **Email:** Send refund confirmation email to customer

Tax reversals are handled automatically by Stripe when `automatic_tax` is enabled on the original Checkout Session.

### Failed Payment Webhook

Currently only `checkout.session.completed` is handled. Adding a handler for `payment_intent.payment_failed` would improve observability — logging failed payment attempts for debugging and potential abandoned-cart follow-ups.

## Note on FE Subscription Flow

The frontend has a **separate** Stripe integration for recurring subscriptions (pricing plans), distinct from the one-time order payment flow documented above. That flow uses `lib/payments/stripe.ts` with `mode: "subscription"` and is triggered from the `/pricing` page. The order payment flow uses `mode: "payment"` and is fully handled by the backend.
