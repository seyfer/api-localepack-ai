> **Note:** LocalePack has been retired, and its code is therefore open-sourced here. See https://github.com/seyfer/localepack.app for details. The code is licensed under the Apache License 2.0 (see [LICENSE](LICENSE)).

# Localepack AI - Backend API

NestJS REST API backend for the Localepack AI SaaS application - an AI-powered locale pack management platform.

This is the **backend API** that serves the [localepack-ai](../localepack-ai) frontend application.

## Description

Backend API built with NestJS 11 for the Localepack AI platform: order-based translation flow (session → upload → checkout → Stripe → workers → download), admin endpoints for retry/reprocess, and optional user management when auth is enabled.

[Full documentation here](/docs/readme.md)

## Table of Contents

- [Features](#features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [Role-based process (ROLE)](#role-based-process-role)
- [Stripe Testing (Local Development)](#stripe-testing-local-development)
- [Running with Docker](#running-with-docker)
- [API Endpoints](#api-endpoints)
- [Admin Endpoint Usage](#admin-endpoint-usage)
- [Frontend Integration](#frontend-integration)
- [Available Scripts](#available-scripts)

## Features

- [x] RESTful API with order-scoped JWT (session token) for checkout flow
- [x] PostgreSQL database with TypeORM
- [x] Anonymous session + Stripe checkout for translation orders
- [x] BullMQ workers: file processor, translation scheduler, translator, zipper
- [x] Stripe webhook for payment completion and translation kickoff
- [x] Admin endpoints: retry (FAILED) and reprocess (FAILED/COMPLETED) with API key
- [x] User management and activity log (JWT + admin role when auth enabled)
- [x] Email service (Resend) with templates
- [x] API documentation with Swagger
- [x] Database migrations and seeding
- [x] Docker support with health checks
- [x] Unit tests (Vitest)

## Tech Stack

- **Framework**: NestJS 11.1.6
- **Database**: PostgreSQL 17.6 with TypeORM
- **Authentication**: Order JWT (session token); optional Passport JWT + Google OAuth when enabled
- **Email**: Resend
- **Payments**: Stripe integration
- **API Docs**: Swagger/OpenAPI
- **Testing**: Vitest
- **Deployment**: Docker with docker-compose

## Getting Started

### Prerequisites

- Node.js >= 22.0.0
- PostgreSQL 17.6 (via Docker recommended)
- npm or yarn

### Installation

```bash
git clone https://github.com/seyfer/localepack-ai
cd api-localepack-ai
npm install
```

### Environment Setup

Copy the example environment file:

```bash
cp .env.example .env
```

Update `.env` with your configuration

### Database Setup

Run migrations:

```bash
npm run migration:run
```

Seed the database:

```bash
npm run seed:run
```

### Start Development Server

```bash
npm run start:dev
```

The API will be available at `http://localhost:3000`

Swagger documentation: `http://localhost:3000/docs`

#### Google OAuth Configuration (NOT IN USE IN MVP)

To enable Google authentication, you need to set up Google OAuth credentials:

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Select your project → **APIs & Services** → **Credentials**
3. Create **OAuth 2.0 Client ID** (Web application)
4. Add authorized JavaScript origins:
   - `http://localhost:3000` (development)
   - Your production frontend domain
5. Add authorized redirect URIs:
   - `http://localhost:3000` (development)
   - Your production frontend domain
6. Copy the **Client ID** and **Client Secret**
7. Update your `.env` file:

```bash
GOOGLE_CLIENT_ID=your_google_client_id_here
GOOGLE_CLIENT_SECRET=your_google_client_secret_here
```

**Note:** The frontend also needs the Client ID. See the [frontend README](../localepack-ai/README.md#google-oauth-configuration) for frontend setup.

### Role-based process (ROLE)

The entry point reads **ROLE** (and **WORKER_TYPE**) from the environment to decide what to run.

#### Available roles

| ROLE              | Description                                                    | Use case                                        |
| ----------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| `api`             | Only the HTTP API server                                       | Render Web Service, production API              |
| `worker`          | Only BullMQ workers (no HTTP listener)                         | Render Worker Service, dedicated worker process |
| `all`             | Workers start first, then the API server (both in one process) | Local development                               |
| _(unset/unknown)_ | Defaults to `api` and logs a warning                           | —                                               |

#### Available worker types (WORKER_TYPE)

When `ROLE=worker`, you can optionally set **WORKER_TYPE** to run only a specific worker processor. If unset, all workers run.

| WORKER_TYPE             | Description                                                      |
| ----------------------- | ---------------------------------------------------------------- |
| `all` _(default)_       | Run all worker processors                                        |
| `file-processor`        | Processes uploaded files                                         |
| `translation-scheduler` | Chunks keys and schedules translation jobs after payment         |
| `translator`            | Translates message batches via OpenAI                            |
| `zipper`                | Generates the final ZIP download after all translations complete |

#### npm scripts

```bash
# --- Production / start (no watch) ---
npm run start           # defaults to ROLE=api
npm run start:api       # ROLE=api  - API only
npm run start:worker    # ROLE=worker - workers only
npm run start:all       # ROLE=all  - API + workers in one process

# --- Development (watch mode) ---
npm run dev             # defaults to ROLE=api (watch)
npm run dev:api         # ROLE=api  (watch)
npm run dev:worker      # ROLE=worker, WORKER_TYPE=all (watch)
npm run dev:all         # ROLE=all  (watch) - recommended for local dev

# --- Development: individual worker types (watch mode) ---
npm run dev:worker:file-processor   # WORKER_TYPE=file-processor
npm run dev:worker:scheduler        # WORKER_TYPE=translation-scheduler
npm run dev:worker:translator       # WORKER_TYPE=translator
npm run dev:worker:zipper           # WORKER_TYPE=zipper

# --- Production build ---
npm run start:prod      # node dist/main (set ROLE env before running)
```

#### Running API and workers separately (two terminals)

If you prefer running them as separate processes (closer to production setup):

```bash
# Terminal 1 - API
npm run dev:api

# Terminal 2 - All workers
npm run dev:worker
```

#### Running individual worker types (multiple terminals)

Useful for debugging a specific worker in isolation:

```bash
# Terminal 1 - API
npm run dev:api

# Terminal 2 - Only the translation scheduler
npm run dev:worker:scheduler

# Terminal 3 - Only the translator
npm run dev:worker:translator

# Terminal 4 - Only the zipper
npm run dev:worker:zipper
```

Or with inline env vars:

```bash
ROLE=worker WORKER_TYPE=translator npm run dev
```

### Stripe Testing (Local Development)

For the full order flow to work locally (upload -> checkout -> payment -> translation -> download), you need Stripe webhooks to reach your local server.

#### 1. Install the Stripe CLI

```bash
# macOS
brew install stripe/stripe-cli/stripe

# Or download from https://stripe.com/docs/stripe-cli
```

#### 2. Login to your Stripe account

```bash
stripe login
```

#### 3. Forward webhooks to your local server

```bash
stripe listen --forward-to localhost:3000/api/v1/stripe/webhook

stripe listen --api-key "$(grep '^STRIPE_SECRET_KEY=' .env | cut -d= -f2-)" --forward-to localhost:3000/api/v1/stripe/webhook
```

This will output a webhook signing secret like:

```
> Ready! Your webhook signing secret is whsec_abc123...
```

#### 4. Update your `.env`

Copy the secret from the previous step:

```bash
STRIPE_WEBHOOK_SECRET=whsec_abc123...
```

#### 5. Restart the server

The server needs to be restarted to pick up the new webhook secret.

#### How the payment flow works

1. Frontend creates a checkout session via `POST /api/v1/orders/checkout`
2. User pays on the Stripe-hosted checkout page (use test card `4242 4242 4242 4242`)
3. Stripe sends a `checkout.session.completed` webhook to your server
4. The webhook handler updates order status to `IN_PROCESS` and queues translation jobs
5. Workers process translations and generate the ZIP file
6. Frontend polls `/api/v1/orders/:uuid/translations-status` until complete

**Important:** Without the Stripe CLI forwarding webhooks, step 3 never happens and translations will never start. The order will stay in `CREATED` status indefinitely.

#### Common issues

| Symptom                                                | Cause                         | Fix                                                                     |
| ------------------------------------------------------ | ----------------------------- | ----------------------------------------------------------------------- |
| Order stays in `CREATED` after payment                 | Webhook not received          | Run `stripe listen --forward-to ...` and update `STRIPE_WEBHOOK_SECRET` |
| `order_translations` table is empty                    | Workers not running           | Use `ROLE=all` or start a separate worker process                       |
| Webhook signature verification fails                   | Wrong `STRIPE_WEBHOOK_SECRET` | Copy the secret from `stripe listen` output                             |
| `Stripe webhook signature verification failed` in logs | Request body not raw          | Ensure `rawBody: true` is set in `NestFactory.create()`                 |

## Running with Docker

### Option 1: Run only infrastructure services (recommended for development)

Start infrastructure services only (PostgreSQL and Redis):

```bash
docker compose up -d
```

Then run NestJS locally:

```bash
npm run start:dev
```

### Option 2: Run everything in Docker (including API)

```bash
docker compose -f docker-compose.api.yaml up -d
```

### Local Development Setup

When running NestJS locally with Docker services, add these entries to `/etc/hosts`:

```
127.0.0.1 api-localepack-postgres
127.0.0.1 api-localepack-redis
```

This allows your local NestJS app to connect to Docker services using the same hostnames as in Docker networking.

### Services

- **API**: http://localhost:3000
- **Swagger Docs**: http://localhost:3000/docs
- **PostgreSQL**: api-localepack-postgres:5432
- **Redis**: api-localepack-redis:6379

Stop services:

```bash
docker compose down
```

## API Endpoints

Base URL: `http://localhost:3000/api/v1` (or your host). Swagger: `http://localhost:3000/docs`.

### Session (order flow)

- `POST /api/v1/session` - Create anonymous session. Body: `{ "orderUUID": "<uuid>" }`. Returns `token` and `orderUUID`. Use the token as Bearer for order endpoints.

### Orders (Bearer = order token from session)

- `POST /api/v1/orders/upload` - Upload `messages.json` (multipart: `file`, `orderUUID`, optional `extensionName`)
- `GET /api/v1/orders/:uuid` - Get order by UUID
- `POST /api/v1/orders/checkout` - Create Stripe checkout session. Body: `orderUUID`, `email`, `targetLanguages`, `displayPrice`, `hasPriority`, optional `successUrl`, `cancelUrl`
- `GET /api/v1/orders/:uuid/translations-status` - Per-language translation progress
- `GET /api/v1/orders/:uuid/zip-status` - Whether ZIP is ready
- `GET /api/v1/orders/:uuid/download` - Signed download URL for ZIP
- `POST /api/v1/orders/:uuid/retry` - Re-queue a FAILED order (fails if already downloaded)

### Orders (admin: header `x-admin-api-key`)

- `POST /api/v1/orders/:uuid/admin-retry` - Re-queue FAILED order (admin)
- `POST /api/v1/orders/:uuid/admin-reprocess` - Re-queue FAILED or COMPLETED order for full translation + ZIP regeneration (admin)

### Stripe

- `POST /api/v1/stripe/webhook` - Stripe webhook (requires `stripe-signature` header and raw body)

### Users (admin only, JWT when auth enabled)

- `POST /api/v1/users` - Create user
- `GET /api/v1/users` - List users (query: `page`, `limit`, `filters`, `sort`)
- `GET /api/v1/users/:id` - Get user by ID
- `PATCH /api/v1/users/:id` - Update user
- `PATCH /api/v1/users/:id/subscription` - Update subscription
- `DELETE /api/v1/users/:id` - Delete user
- `GET /api/v1/users/activity` - Current user activity log (query: `page`, `limit`, `action`)

## Frontend Integration

This backend serves the [localepack-ai](../localepack-ai) Next.js frontend.

Required environment variable in frontend `.env.local`:

```bash
NEXT_PUBLIC_API_URL=http://localhost:3000
```

See the [frontend MIGRATION-SUMMARY.md](../localepack-ai/MIGRATION-SUMMARY.md) for detailed API integration documentation.

## Admin Endpoint Usage

Admin-only order actions use the **x-admin-api-key** header instead of the order JWT. Set `ADMIN_API_KEY` in your environment and pass the same value in the header when calling these endpoints.

### Header

```http
x-admin-api-key: <your-admin-api-key>
```

### Endpoints

| Endpoint                               | Method | Description                                                                                                                                                                                                                   |
| -------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/v1/orders/:uuid/admin-retry`     | POST   | Re-queue a **FAILED** order for processing. Order must have `status = FAILED` and a payment record. Same effect as the user-facing retry but without the “already downloaded” check.                                          |
| `/api/v1/orders/:uuid/admin-reprocess` | POST   | Re-queue a **FAILED** or **COMPLETED** order for full translation and ZIP regeneration. Use this to re-run translation and produce a new ZIP (e.g. after fixing a bug or updating prompts). Order must have a payment record. |

### Example (npm, uses .env)

Loads `ADMIN_API_KEY` and `BACKEND_DOMAIN` from `.env`; only the order UUID is passed:

```bash
# Retry a failed order
npm run admin:retry -- <order-uuid>

# Reprocess a completed or failed order (full re-translation + new ZIP)
npm run admin:reprocess -- <order-uuid>
```

Example: `npm run admin:retry -- b1a7c8e2-3f4d-11ee-be56-0242ac120002`

With Make (same .env): `make admin-retry ORDER_UUID=b1a7c8e2-3f4d-11ee-be56-0242ac120002` or `make admin-reprocess ORDER_UUID=<uuid>`.

### Example (cURL)

```bash
# Set your admin key and order UUID
export ADMIN_API_KEY=your-secret-key
export ORDER_UUID=the-order-uuid

# Retry a failed order
curl -X POST "http://localhost:3000/api/v1/orders/${ORDER_UUID}/admin-retry" \
  -H "x-admin-api-key: ${ADMIN_API_KEY}"

# Reprocess a completed or failed order (full re-translation + new ZIP)
curl -X POST "http://localhost:3000/api/v1/orders/${ORDER_UUID}/admin-reprocess" \
  -H "x-admin-api-key: ${ADMIN_API_KEY}"
```

### Responses

- **200** – `{ "success": true, "message": "Order <uuid> has been re-queued for processing" }`
- **400** – Order not found, wrong status (e.g. not FAILED for admin-retry), or no payment
- **401** – Missing or invalid `x-admin-api-key`

## Available Scripts

- `npm run dev` - Start development server with watch mode (ROLE=api by default)
- `npm run dev:api` - Start API only in watch mode
- `npm run dev:worker` - Start all workers in watch mode
- `npm run dev:worker:file-processor` - Start file-processor worker only
- `npm run dev:worker:scheduler` - Start translation-scheduler worker only
- `npm run dev:worker:translator` - Start translator worker only
- `npm run dev:worker:zipper` - Start zipper worker only
- `npm run dev:all` - Start API + workers in watch mode (recommended for local dev)
- `npm run start` - Start without watch (ROLE=api by default)
- `npm run start:api` - Start API only
- `npm run start:worker` - Start workers only
- `npm run start:all` - Start API + workers
- `npm run start:prod` - Start production server
- `npm run build` - Build the application
- `npm run migration:generate` - Generate new migration
- `npm run migration:run` - Run pending migrations
- `npm run migration:revert` - Revert last migration
- `npm run seed:run` - Seed database
- `npm run test` - Run unit tests
- `npm run lint:check` - Run ESLint
- `npm run lint:fix` - Run ESLint with auto-fix
