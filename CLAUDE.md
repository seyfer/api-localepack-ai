# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

NestJS 11 REST API backend for Localepack AI. Serves the `localepack-ai` frontend on port 3000.

## Commands

```bash
# Development
npm run dev:all           # API + all workers in one process (recommended for local)
npm run dev:api           # API only (watch)
npm run dev:worker        # All workers (watch)
npm run dev:worker:file-processor   # Single worker (watch)
npm run dev:worker:scheduler
npm run dev:worker:translator
npm run dev:worker:zipper

# Testing
npm run test              # Run unit tests (Vitest, files in test/**/*.spec.ts)
npm run test:watch        # Watch mode
npm run test:cov          # With coverage

# Linting & build
npm run lint:check        # ESLint check
npm run lint:fix          # ESLint auto-fix
npm run typecheck         # TypeScript type check (no emit)
npm run build             # Production build

# Database
npm run migration:generate  # Generate new TypeORM migration
npm run migration:run       # Run pending migrations
npm run migration:revert    # Revert last migration
npm run seed:run            # Seed database

# Admin scripts (loads ADMIN_API_KEY + BACKEND_DOMAIN from .env)
npm run admin:retry -- <order-uuid>
npm run admin:reprocess -- <order-uuid>
npm run admin:reset -- <order-uuid>
npm run admin:cancel -- <order-uuid>
npm run admin:confirm-payment -- <order-uuid>
npm run admin:refund -- <order-uuid>

# Infrastructure (Docker)
npm run docker:up           # Start PostgreSQL, Redis
npm run docker:down
```

## ROLE-based process model

The `ROLE` env var controls what `main.ts` starts:

| `ROLE`   | What runs                     |
| -------- | ----------------------------- |
| `api`    | HTTP server only (default)    |
| `worker` | BullMQ workers only (no HTTP) |
| `all`    | Workers first, then API       |

When `ROLE=worker`, set `WORKER_TYPE` to `file-processor`, `translation-scheduler`, `translator`, `zipper`, or `all` (default).

## Architecture

**Module layout** (`src/`):

- `config/` — Config types (`app-config.type.ts`), registration (`app.config.ts`), `AllConfigType` aggregate
- `database/` — TypeORM config, `data-source.ts` for CLI, migrations, seeds
- `queue/` — `QueueModule` (exports queue tokens + `QueueService`), `queue.constants.ts`
- `orders/` — Core domain: `domain/` (plain classes + enums), `infrastructure/persistence/` (repository interface + relational impl), `services/`, `orders.controller.ts`, `admin-orders.controller.ts`
- `workers/` — `WorkersModule` (standalone, no HTTP), `processors/` (one file per worker type), `services/` (tokenizer, format detector, etc.)
- `translations/`, `stripe/`, `resend/`, `openai/`, `zip/` — Feature modules
- `auth/guards/` — `OrderJwtGuard` (order-scoped JWT), `AdminApiKeyGuard`

**Config pattern**: define type in `src/config/app-config.type.ts` (or `<module>/config/<name>-config.type.ts`), register with `@nestjs/config` `registerAs()` in the `.config.ts` file, add to `AllConfigType`.

**Repository pattern**: interface defined in `orders/infrastructure/persistence/order.repository.ts` with injection token `ORDER_REPOSITORY`; relational implementation lives in `relational/repositories/`.

**Worker pattern**: extend `BaseBullmqWorker` (throttled Redis error logging), decorate with `@Processor(QUEUE_NAME)`, inject `@Inject(ORDER_REPOSITORY)` and queues via `@InjectQueue(TOKEN)`.

**BullMQ resilience rules**:

- **Never call `job.moveToFailed()`** — it consumes the lock token and breaks built-in retry.
- Only mark order as FAILED / send failure email / push to DLQ on the **final attempt**: `job.attemptsMade + 1 >= (job.opts.attempts || 1)`.
- Standard retry config: `attempts: 5, backoff: { type: 'exponential', delay: 5000 }`.

**Queue names** (`queue.constants.ts`): `file-processing`, `translation-scheduler`, `translation`, `zip-generation`, `dead-letter`.

**Order lifecycle**: `CREATED` → (Stripe webhook) → `IN_PROCESS` → `COMPLETED` | `FAILED` | `REFUNDED` | `CANCELED`.

**Auth**:

- `OrderJwtGuard` (strategy `jwt-anonymous`): validates order-scoped JWT; also verifies the token's `orderUUID` matches the route param/body UUID.
- `AdminApiKeyGuard`: checks `x-admin-api-key` header against `ADMIN_API_KEY` env.

**Swagger**: available at `http://localhost:3000/docs` in non-production environments.

**Local infrastructure hostnames** (add to `/etc/hosts` when running NestJS outside Docker):

```
127.0.0.1 api-localepack-postgres
127.0.0.1 api-localepack-redis
```

## Local dev setup

1. `npm run docker:up` — start PostgreSQL, Redis
2. `npm run migration:run` — apply migrations
3. `npm run dev:all` — start API + workers
4. Forward Stripe webhooks: `stripe listen --forward-to localhost:3000/api/v1/stripe/webhook`
5. Copy `whsec_...` into `.env` as `STRIPE_WEBHOOK_SECRET` and restart
