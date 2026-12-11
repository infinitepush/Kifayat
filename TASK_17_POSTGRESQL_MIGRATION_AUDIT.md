# TASK 17 — Production Database Readiness & PostgreSQL Migration Audit

**Canonical Repository:** `E:\Kifayat` (`main`, HEAD `be230de5b8332da7ae707d9ee363fdc3bdfb5237`)
**Audit Mode:** Strictly Read-Only (no schema, migration, code, or database modifications performed)
**Date:** 2026-12-11

---

## 1. Executive Summary

Kifayat currently runs Next.js 16.3.6 App Router with Prisma 6 and SQLite (`file:./dev.db`). While SQLite works cleanly for local development, deploying the full-stack Next.js application to Vercel requires migrating to a managed PostgreSQL database.

**Key Findings:**
- **Schema Compatibility:** All 4 Prisma models (`User`, `Conversation`, `Message`, `QueryRun`) use `@id @default(cuid())` string primary keys and standard scalar types (`String`, `Int`, `Float`, `Boolean`, `DateTime`), meaning **zero SQLite `AUTOINCREMENT` / PostgreSQL sequence conflicts** and **zero raw SQL incompatibilities** in application code.
- **Required Changes for PostgreSQL:** (1) Switch `datasource db` in `prisma/schema.prisma` to `provider = "postgresql"` with `url = env("DATABASE_URL")` and `directUrl = env("DIRECT_URL")`; (2) replace SQLite-only migration SQL (`DATETIME`, `PRAGMA`, `RedefineTables`) with a clean PostgreSQL baseline migration; (3) add `mode: "insensitive"` to `prompt: { contains: q }` in `app/api/runs/route.ts` and `app/api/runs/export/route.ts` (SQLite `LIKE` is case-insensitive for ASCII, whereas PostgreSQL `LIKE` is case-sensitive).
- **Critical Vercel Serverless Blockers Discovered:**
  1. `next.config.ts:9` currently rewrites `/api/*` to `https://kifayat-d30b.onrender.com` whenever `process.env.VERCEL` is truthy and `BACKEND_URL` is unset — this **must** be disabled for full-stack Vercel deployment.
  2. `package.json` `build` script fix (`prisma generate --schema=prisma/schema.prisma && next build`) is currently uncommitted locally and must be pushed.
  3. `lib/engine/embedder.ts:19` (`./models`) and `lib/engine/intentmodel.ts` (`data/intent-model.json` + `.unref()`ed `setTimeout`) target a read-only deployment filesystem on Vercel unless pointed to `/tmp` (they already degrade gracefully without crashing).
- **Recommended Provider:** **Neon PostgreSQL (Free Tier → Launch)** due to built-in PgBouncer pooling (`-pooler` endpoint), native `DATABASE_URL` + `DIRECT_URL` Prisma workflow, 1 GB free storage, database branching, and no 7-day hard pause or 30-day deletion cliff.

---

## 2. Current Architecture

- **Framework:** Next.js 16.3.6 (App Router, Turbopack), React 19.2.8, TypeScript 5.
- **Database & ORM:** Prisma `^6.0.0` (`@prisma/client` / `prisma`) with SQLite (`prisma/dev.db`), singleton client in `lib/db.ts`.
- **Auth:** `lib/auth.ts` — salted `scrypt` password hashing, HS256 JWT in HTTP-only `SameSite=Lax` cookie (`kifayat_session`), `verifyCsrfOrigin()`, and in-memory IP rate limiting.
- **Engine:** Pure TypeScript modules under `lib/engine/` (`classifier.ts`, `intentmodel.ts`, `embedder.ts`, `complexity.ts`, `decomposer.ts`, `optimizer.ts`, `confidence.ts`, `cascade.ts`, `reassembler.ts`, `scorer.ts`, `pipeline.ts`, `byok.ts`, `retry.ts`).
- **API Routes accessing Prisma:**
  - `app/api/auth/{register,login,me}/route.ts`
  - `app/api/conversations/route.ts`, `[id]/route.ts`, `[id]/messages/route.ts`, `[id]/analytics/route.ts`, `from-demo/route.ts`
  - `app/api/compare/route.ts`
  - `app/api/runs/route.ts`, `import/route.ts`, `export/route.ts`

---

## 3. Database Model Inventory (`prisma/schema.prisma`)

| Model | Primary Key | Relations & Foreign Keys | Indexes / Uniques | Retention / Deletion Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **`User`** | `id` (`cuid()`) | Has many `Conversation`, `QueryRun` | `email @unique` | Deleting `User` cascades to `Conversation` and `QueryRun`. |
| **`Conversation`** | `id` (`cuid()`) | Belongs to `User` (`onDelete: Cascade`); has many `Message`, `QueryRun` | `@@index([userId, updatedAt])` | Deleting `Conversation` cascades `Message` rows and sets `QueryRun.conversationId = null` (`SetNull`). |
| **`Message`** | `id` (`cuid()`) | Belongs to `Conversation` (`onDelete: Cascade`); optional `QueryRun` (`queryRunId`, `onDelete: SetNull`) | `@@index([conversationId, createdAt])`, `@@index([queryRunId])` | Stores `user`/`assistant` turns and cached routing summary fields. |
| **`QueryRun`** | `id` (`cuid()`) | Optional `User` (`onDelete: Cascade`), optional `Conversation` (`onDelete: SetNull`), `messageId @unique`, `messages Message[]` | `messageId @unique`, `@@index([userId, createdAt])`, `@@index([conversationId, createdAt])` | Preserves full prompt, baseline, optimized answer, metrics, `savingsValid`, and non-secret BYOK metadata (`provider`, `effectiveBaseUrl`, `requestedModel`, `confirmedModel`, `byokUsed`, `errorMessage`). Legacy orphan rows have `userId = null`. |

---

## 4. SQLite-to-PostgreSQL Compatibility Findings

| Category | Finding | File / Location | Classification |
| :--- | :--- | :--- | :--- |
| **Primary Keys** | All IDs use `@id @default(cuid())` (`String`), zero `autoincrement()` | `prisma/schema.prisma` | **Compatible without changes** |
| **Scalar Types** | Only `String`, `Int`, `Float`, `Boolean`, `DateTime` | `prisma/schema.prisma` | **Compatible without changes** |
| **Raw SQL** | Zero `$queryRaw` / `$executeRaw` in `app/` or `lib/` | `app/`, `lib/` | **Compatible without changes** |
| **Transactions** | Standard `prisma.$transaction(async (tx) => ...)` | `messages/route.ts`, `from-demo/route.ts` | **Compatible without changes** |
| **Datasource & Pooling** | Needs `provider = "postgresql"` and `directUrl = env("DIRECT_URL")` | `prisma/schema.prisma:9-12` | **Requires schema migration** |
| **Migration History** | Existing 4 migrations contain SQLite SQL (`DATETIME`, `PRAGMA`, `RedefineTables`) | `prisma/migrations/*` | **Requires schema migration** (fresh Postgres baseline) |
| **Case-Insensitive Search** | `prompt: { contains: q }` is case-insensitive in SQLite, **case-sensitive** in Postgres | `app/api/runs/route.ts:48`, `app/api/runs/export/route.ts:32` | **Requires application-code changes** (add `mode: "insensitive"`) |
| **Serverless Env & Rewrites** | `VERCEL` rewrite to Render; `./models` and `./data` disk paths | `next.config.ts:9`, `embedder.ts:19`, `intentmodel.ts` | **Requires production configuration / minor code updates** |

---

## 5. Current Data Inventory & Preservation Strategy

Read-only query against `E:\Kifayat\prisma\dev.db` at audit time:
- **`User`:** `1` record
- **`Conversation`:** `1` record
- **`Message`:** `2` records
- **`QueryRun`:** `56` total (`50` orphan/legacy with `userId = null`, `6` user-owned, `0` with `messageId` populated)

**Preservation Strategy:**
1. Freeze local writes and take a verified SQLite backup prior to export.
2. Export all `User`, `Conversation`, `Message`, and `QueryRun` rows in deterministic FK order (`User` → `Conversation` → `QueryRun` → `Message`) into a local-only JSON snapshot (never committed).
3. Because all PKs are CUID strings (`String`), insert with exact original `id` and `createdAt`/`updatedAt` timestamps — no PostgreSQL `SERIAL` sequence resets are needed.
4. Preserve all `null` `userId` / `conversationId` / `messageId` values on the 50 legacy `QueryRun` rows so they remain isolated from authenticated users.
5. Verify exact row counts, PK set equality, FK integrity (`Message.queryRunId`, `QueryRun.userId`, `Conversation.userId`), and non-exposure of secrets post-import.
6. Keep `E:\Kifayat\prisma\dev.db` untouched as the instant local fallback.

---

## 6. Managed PostgreSQL Provider Comparison

| Criterion | **Neon** (Recommended) | **Supabase** | **Render PostgreSQL** |
| :--- | :--- | :--- | :--- |
| **Free Tier** | Free ($0, no card required) | Free ($0) | Free expires **30 days** after creation (+14-day grace before permanent deletion) |
| **Free Storage** | **1 GB** | **500 MB** | **1 GB** (for 30 days only) |
| **Inactivity / Expiration** | Scales compute to zero after 5 min (~300–500 ms wake-up); **no 7-day pause or 30-day deletion** | **Pauses after 7 days** of zero DB activity (manual resume required) | **Hard expires at 30 days** unless upgraded to paid |
| **Paid Entry Pricing** | Usage-based / Launch & Scale plans (unlimited storage scaling) | Pro **$25/month** (8 GB included) | **$6/month** (256 MB RAM, 1 GB) / **$19/month** (1 GB RAM, 10 GB) |
| **Connection Pooling** | Built-in PgBouncer (`-pooler` host, up to 10,000 pooled clients) | Built-in Supavisor (Transaction port `6543` + `?pgbouncer=true`, Session `5432`) | Not on Free tier; PgBouncer (`6432`) included on paid tiers |
| **Prisma + Vercel Fit** | Native `DATABASE_URL` (pooled) + `DIRECT_URL` (unpooled) | `DATABASE_URL` (6543 + `?pgbouncer=true`) + `DIRECT_URL` (5432) | Works well with Render backend; less serverless-native for Vercel hobby |
| **Backups** | Point-in-time recovery / branching | Automated daily backups on Pro | None on Free tier; backups on paid tiers |

---

## 7. Recommended Provider & Justification

**Recommendation:** **Neon PostgreSQL** for Kifayat's current Vercel full-stack deployment.
- **Why:** Zero 30-day expiration cliff (unlike Render Free), zero 7-day hard pause (unlike Supabase Free), 1 GB free storage, built-in PgBouncer pooling for Vercel serverless concurrency, and database branching for safe migration testing.
- **When to reconsider:** If Kifayat later extracts its backend to a persistent Render Web Service and prefers co-located Render infrastructure on a paid plan ($6–$19/mo), Render PostgreSQL becomes equally viable.

---

## 8. Environment Configuration Design

- **Application Runtime (`DATABASE_URL`):** Neon pooled connection string (`...-pooler...neon.tech/neondb?sslmode=require`).
- **Prisma Migrations (`DIRECT_URL`):** Neon direct unpooled connection string (`...neon.tech/neondb?sslmode=require`).
- **Vercel Environment Scopes:** Configure `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET` (32+ random bytes), and `GROQ_API_KEY` separately for **Production** and **Preview** (using a Neon preview branch for Preview deployments so previews never touch Production data).
- **Local Development:** Developers may point `.env.local` to a dedicated Neon dev branch or local PostgreSQL instance. Never commit `.env` or `.env.local`.

---

## 9. Vercel Production Deployment Blockers

1. **Uncommitted `package.json` `build` fix:** `prisma generate --schema=prisma/schema.prisma && next build` exists in the local working tree and must be committed/pushed.
2. **`next.config.ts:9` Render proxy fallback:** Currently rewrites `/api/*` to `https://kifayat-d30b.onrender.com` whenever `VERCEL` is set and `BACKEND_URL` is unset. Must be removed or gated on explicit `BACKEND_URL` / `NEXT_PUBLIC_BACKEND_URL` so Vercel serves `/api/*` directly.
3. **SQLite `file:./dev.db`:** Incompatible with Vercel serverless ephemeral storage — resolved by PostgreSQL migration.
4. **Local disk writes (`embedder.ts:19`, `intentmodel.ts`):** `./models` and `./data/intent-model.json` sit on a read-only bundle in Vercel. Use `/tmp/models` when `process.env.VERCEL` is set (or rely on existing graceful fallback) and accept that `IntentModel` online centroid drift is non-persistent on stateless lambdas until moved to DB/Redis.
5. **In-memory rate limiting (`lib/auth.ts:261`):** `rateBuckets` `Map` resets across cold starts and isn't shared across concurrent lambdas (acceptable for initial launch, upgradeable to Upstash Redis later).
6. **Required Production Env Vars:** `JWT_SECRET` (throws if missing/weak in `NODE_ENV === "production"`), `DATABASE_URL`, `DIRECT_URL`, `GROQ_API_KEY`.

---

## 10. Security Findings

- **Strong Foundations Already Present:** Salted `scrypt` + `timingSafeEqual`, HS256 JWT (`iss`/`aud`/`exp`), HTTP-only `SameSite=Lax` cookie, `verifyCsrfOrigin()`, strict `userId` scoping, request-scoped BYOK with `scrubSecrets()`.
- **Pre-Production Hardening Items:**
  - Verify `JWT_SECRET` (32+ bytes) is set in Vercel before first production deploy.
  - Tighten `next.config.ts:30` `Access-Control-Allow-Origin: "*"` + `Access-Control-Allow-Credentials: "true"` header config when same-origin on Vercel (browsers reject `*` with credentials, and explicit origin allowlisting is safer if split-origin is later re-enabled).
  - Replace in-memory `checkRateLimit` with a shared store (e.g., Upstash Redis) if brute-force protection across multiple Vercel regions/lambdas is required.
  - Restrict PostgreSQL role permissions to least privilege on the application database.

---

## 11. Future Backend Extraction Readiness (Render)

- **Clean Boundary Already Exists:** `lib/engine/*` (`cascade.ts`, `pipeline.ts`, `classifier.ts`, `complexity.ts`, `optimizer.ts`, `confidence.ts`, `byok.ts`) has **zero** Prisma or Next.js `NextRequest`/`NextResponse` imports — it is already a pure TypeScript orchestration library!
- **Coupling Today:** Only Next.js Route Handlers (`app/api/**`) import `prisma` and `@/lib/auth`. UI pages (`app/workspace/page.tsx`, `app/engine/page.tsx`) communicate exclusively via HTTP `/api/*` JSON contracts (zero direct Prisma imports in React components).
- **Incremental Extraction Path:** When moving the backend to Render later, an Express/Fastify/Hono service on Render can mount the exact same `lib/engine/*`, `lib/auth.ts`, `lib/db.ts`, and route handlers behind `BACKEND_URL` rewrites in `next.config.ts` with zero rewrite of the core optimization engine.

---

## 12. Phased Migration Implementation Plan

- **Phase A — Provider Selection & Provisioning:** Provision Neon project + `main` (prod) and `dev` branches; capture pooled `DATABASE_URL` and direct `DIRECT_URL`. *Rollback:* Drop/delete Neon project; local SQLite untouched.
- **Phase B — Prisma Schema & Migration Compatibility:** Update `prisma/schema.prisma` (`provider = "postgresql"`, `directUrl = env("DIRECT_URL")`), add `mode: "insensitive"` in `runs/route.ts` and `runs/export/route.ts`, archive SQLite migrations or replace with clean PostgreSQL baseline migration (`npx prisma migrate dev --name init_postgres`), run `npx prisma generate`. *Rollback:* Restore `schema.prisma` + SQLite migrations from Git.
- **Phase C — SQLite Data Export & PostgreSQL Import:** Back up `prisma/dev.db`, export all 1 User, 1 Conversation, 2 Messages, and 56 QueryRuns to local JSON, run idempotent `createMany` / `upsert` import script into Neon in FK order. *Rollback:* Truncate Neon tables; SQLite backup untouched.
- **Phase D — Data Integrity & Application Verification:** Verify exact counts (1/1/2/56, 50 orphan `QueryRun`s with `userId = null`), run all 11 deterministic test suites, `tsc --noEmit`, and `npm run build` against Neon dev branch.
- **Phase E — Vercel Environment Configuration & Deployment:** Fix `next.config.ts` `VERCEL` rewrite fallback, configure Vercel env vars (`DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `GROQ_API_KEY`), commit & push, deploy to Vercel. *Rollback:* Revert commit or roll back Vercel deployment.
- **Phase F — Production Smoke Tests & Rollback Readiness:** Verify `/`, `/engine`, `/register`, `/login`, `/workspace`, `/api/conversations/*`, `/api/runs*` on live Vercel URL; verify no errors or secret leaks.
- **Phase G — Backend Extraction Readiness (Future):** Optional Render service extraction using `BACKEND_URL` proxy once traffic/background needs outgrow serverless limits.

---

## 13. Expected Files to Change in Implementation Phase

- `prisma/schema.prisma` (`provider = "postgresql"`, `directUrl = env("DIRECT_URL")`)
- `prisma/migrations/` (PostgreSQL baseline migration + `migration_lock.toml`)
- `app/api/runs/route.ts` & `app/api/runs/export/route.ts` (`mode: "insensitive"` on `prompt.contains`)
- `next.config.ts` (remove unconditional `VERCEL` Render proxy fallback; review CORS header)
- `lib/engine/embedder.ts` (optional `/tmp/models` cacheDir on `process.env.VERCEL`)
- `.env.local.example` (add `DIRECT_URL` example)
- `scripts/migrate_sqlite_to_postgres.ts` (one-time verified data-migration script)
