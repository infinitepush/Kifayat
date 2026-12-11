# Kifayat — LLM Token & Cost Optimization Engine

> **"Kifayat"** (*Hindi/Urdu: kifāyat — thrift, economy, efficiency*)

**Kifayat** is an open-source, self-hosted adaptive LLM orchestration platform, multi-user workspace, and cost-optimization engine designed to cut LLM API token consumption and estimated costs without sacrificing answer quality. It sits between user prompts and LLM providers, dynamically classifying intent and task complexity, stripping conversational fluff, enforcing intent-specific token budgets, and routing queries through an intelligent **4-Tier Cascade** — while proving semantic fidelity using local CPU embeddings (`Xenova/all-MiniLM-L6-v2`).

---

## 🏛️ System Architecture

```mermaid
flowchart TD
    User([User]) --> Workspace["/workspace (Authenticated Multi-User App)"]
    User --> Demo["/engine (Public Comparison Demo)"]
    Workspace & Demo --> API["Next.js App Router API (/api/*)"]
    
    subgraph CascadeEngine [Kifayat 4-Tier Optimization Engine]
        direction TB
        Classifier["4-Stage Intent Classifier<br/>(Regex + MiniLM IntentModel + Groq Fallback)"]
        Complexity["Deterministic Complexity Estimator (Candidate D)"]
        Optimizer["Preamble Stripper & Intent Token Caps"]
        
        Classifier --> Complexity --> Optimizer
        Optimizer --> Router{"Complexity & Intent Router"}
        
        Router -->|"Deterministic Math / Exact Cache"| T0["Tier 0: mathjs AST & Exact Cache<br/>0 tokens · $0.0000"]
        Router -->|"Low Complexity / Conf >= 0.65"| T1["Tier 1: Fast OSS Model<br/>openai/gpt-oss-20b · Groq"]
        Router -->|"High or Med+Hard / Escalated / forceTier2"| T2["Tier 2: BYOK / Custom Provider<br/>User Provider + Base URL + Model ID"]
        Router -->|"API 429 / Tier 2 Unavailable or Failed"| T3["Tier 3: OSS Fallback Safety Net<br/>openai/gpt-oss-20b · Groq"]
    end

    API --> CascadeEngine
    T0 & T1 & T2 & T3 --> Scorer["Local Quality Scorer<br/>all-MiniLM-L6-v2 CPU Embeddings"]
    Scorer --> ProdDB[("PostgreSQL (Neon) via Prisma<br/>User · Conversation · Message · QueryRun")]
    ProdDB --> Workspace
```

---

## 📊 Verified Performance Benchmarks

All metrics below are **empirically measured** across Kifayat's 18-prompt benchmark evaluation suite (`benchmark-results.json`), comparing unoptimized naive baseline calls (`openai/gpt-oss-120b`) against the optimized Kifayat cascade. Note that cost reductions are **estimates** derived from model token pricing tables rather than guaranteed provider billing, and runs without a valid baseline comparison (such as fast chat turns) or degraded runs report `N/A` (`savingsValid: false`) instead of fabricated savings:

| Metric | Measured Result | Description |
| :--- | :---: | :--- |
| **Average Cost Reduction** | **`76.6% – 79.2%`** | Direct monetary savings across diverse test workloads |
| **Average Token Reduction** | **`39.8% – 44.2%`** | Input preamble trimming + structured output budget caps |
| **Semantic Quality Fidelity** | **`88.1% – 94.2%`** | Cosine similarity of dense embeddings (`all-MiniLM-L6-v2`) vs frontier baseline |
| **Tier 0 Deterministic Hits** | **`16.7%`** (3/18) | Math & exact queries resolved in `<1ms` at **0 tokens and $0.0000 cost** |
| **Fallback Recovery Rate** | **`100%`** | Zero unhandled dropped queries during rate limits or 429 backoffs |

---

## ⚡ The 4-Tier Execution Cascade

Kifayat guarantees that expensive frontier models are only called when genuinely required.

| Tier | Category | Target Model | Provider / Engine | Typical Latency | Cost / MTok | Routing Gating |
| :---: | :--- | :--- | :--- | :---: | :---: | :--- |
| **Tier 0** | **Deterministic AST & Cache** | None (Local Engine) | `mathjs` AST Parser & LRU Cache | `< 1 ms` | **$0.000** | Pure arithmetic & exact cached single-turn queries (cache bypassed when multi-turn context is active). |
| **Tier 1** | **Fast Lightweight OSS** | `openai/gpt-oss-20b` | Groq Fast-Path | `~350 ms` | ~$0.075 in / $0.30 out | Low complexity, or medium non-hard intents (Confidence ≥ 0.65). |
| **Tier 2** | **BYOK / Custom Provider** | User-selected Model ID (default `gpt-4o-mini` if pooled) | User Provider (Groq, OpenAI, OpenRouter, Custom) | `~1.2 s` | BYOK billing | High complexity, medium `code`/`reasoning`, Tier 1 low confidence, or authenticated `forceTier2` test mode. |
| **Tier 3** | **OSS Safety Net Fallback** | `openai/gpt-oss-20b` | Groq Hosted OSS | `~450 ms` | Free Tier / Hosted | Active safety net when BYOK is absent or Tier 2 fails during normal cascade. |

> **Complexity-Aware Routing & 4-Stage Classifier**: Kifayat combines a 4-stage hybrid intent classifier (Strong Regex → Confident Regex `≥ 0.75` → Embedding `IntentModel` with calibrated `0.35 / 0.40 / 0.05` thresholds → Groq fallback) with a zero-LLM deterministic complexity estimator (`Candidate D`). `low` complexity always tries Tier 1 first; `medium` complexity skips Tier 1 for hard intents (`code`, `reasoning`); `high` complexity skips Tier 1 regardless of intent. Note that Tier 1 and Tier 3 share `openai/gpt-oss-20b` by default on Groq's free tier unless a Tier 2 BYOK or pooled key is configured.

---

## 🛡️ Risk Engine & Failure Recovery

Kifayat was built around the principle: **Cost savings are meaningless if the answer is degraded or dropped.**

### 1. Heuristic Routing Confidence Scorer
Before accepting a lightweight model's output, Kifayat scores the answer through multi-signal heuristics:
- **Hedge Analysis**: Detects uncertainty phrases (`"I'm not certain"`, `"might be"`, `"unclear"`).
- **Refusal Checks**: Detects conversational refusals (`"As an AI..."`, `"I cannot answer"`).
- **Format Verification**: Enforces strict structural compliance (e.g. single-word classification for sentiment, valid markdown code fences for code, numeric outputs for math).
- **Length Heuristics**: Flags suspiciously truncated responses for substantive prompts.

If confidence falls below **`0.65`**, Kifayat escalates the prompt to the next tier automatically.

### 2. Auto-Backoff & Rate Limit Resilience
Network and API calls are wrapped in exponential backoff retry handlers (`withRetry`), automatically handling transient 429 rate limits and 5xx gateway errors.

### 3. Groq Proxy Failure Recovery (`failed_generation`)
When OSS models generate internal formatting tokens, API proxies may return a `400 Tool choice is none` error. Kifayat intercepts `err.error.failed_generation`, parses the raw output payload, strips internal artifacts, and rescues the valid answer without failing the user's request.

### 4. Empty-Answer Degradation Guards
If prompt cleaning or sanitization strips a response to whitespace, Kifayat detects the empty string, logs the anomaly, marks the run `degraded: true`, and falls through to the next tier so the user never sees a blank answer.

---

## 💬 Multi-User Workspace & Public Demo

- **Authenticated Workspace (`/workspace`)**: Primary application featuring `/register` and `/login` (salted `scrypt` password hashing + HTTP-only `SameSite=Lax` JWT cookies), date-grouped persistent conversation threads (`Today`, `Yesterday`, `Previous 7 days`, `Older`), conversation search/rename/delete, bounded multi-turn context (`boundConversationContext`), per-message **Optimization Summary** cards, an expandable **Run Inspector** (showing prompt, baseline, optimized execution, provider, requested vs. provider-confirmed model, routing explanation, and savings validity), **Conversation Analytics**, and **All Runs** with filtering, sorting, click-to-message navigation, and user-scoped JSON/CSV export.
- **Public Engine Demo (`/engine`)**: Publicly accessible naive-vs-optimized comparison playground with anonymous IP rate limiting and prompt-length caps. Private BYOK configuration and saving/continuing results into persistent `/workspace` threads (`POST /api/conversations/from-demo`) are available to signed-in users.

---

## 🔒 Privacy, Isolation & BYOK Security

- **User-Scoped Data Isolation**: Conversations, messages, analytics, `QueryRun` history, and JSON/CSV exports are strictly scoped to the authenticated `userId` via server-side session checks and origin verification (`verifyCsrfOrigin()`).
- **Zero BYOK Key Persistence**: Users can configure **Provider**, **API Key**, **Base URL**, and **Model ID** (with presets for Groq, OpenAI, OpenRouter, or custom OpenAI-compatible endpoints, plus an authenticated `Force Tier 2` test toggle). API keys stay in client memory and are sent ephemerally via `X-BYOK-Key`, `X-BYOK-BaseURL`, `X-BYOK-Model`, and `X-BYOK-Provider` headers — **never stored in SQLite, never written to disk, and never logged**.
  - Example Groq Tier 2 BYOK config: Base URL `https://api.groq.com/openai/v1`, Model ID `openai/gpt-oss-120b`.
  - Example OpenAI Tier 2 BYOK config: Base URL `https://api.openai.com/v1`, Model ID `gpt-4o-mini`.
  - Example OpenRouter config: Base URL `https://openrouter.ai/api/v1` with your chosen model ID.
  - *(Model availability and billing depend on your provider.)*
- **IntentModel Privacy & Persistence**: Learned intent centroids in `data/intent-model.json` store numeric vectors and counts only — raw user prompts are never persisted, and writes use serialized atomic temp-file replacement.

---

## 🗄️ Database Architecture

- **ORM & Schema ([`prisma/schema.prisma`](prisma/schema.prisma))**: Uses Prisma ORM v6 with `provider = "postgresql"`, `url = env("DATABASE_URL")` (pooled runtime connection), and `directUrl = env("DIRECT_URL")` (unpooled direct connection for Prisma migrations).
- **Models & Ownership**:
  - `User`: normalized unique `email`, salted `scrypt` `passwordHash`, timestamps.
  - `Conversation`: belongs to `User` (`onDelete: Cascade`), indexed on `(userId, updatedAt)`.
  - `Message`: belongs to `Conversation` (`onDelete: Cascade`), optional 1-to-1 link to `QueryRun` (`queryRunId`, `onDelete: SetNull`).
  - `QueryRun`: stores prompt, naive baseline, optimized output, token/cost/latency metrics, `savingsValid`, `savingsInvalidReason`, `messageId` (`@unique`), and non-secret BYOK execution metadata (`provider`, `effectiveBaseUrl`, `requestedModel`, `confirmedModel`, `byokUsed`, `errorMessage`).
- **Migrations & Legacy SQLite Tooling**:
  - Production PostgreSQL migrations live in [`prisma/migrations/`](prisma/migrations/) (`20261211015314_init_postgres`).
  - Historical SQLite migrations are archived in [`prisma/migrations_sqlite/`](prisma/migrations_sqlite/) for reference.
  - [`scripts/import_sqlite_snapshot.ts`](scripts/import_sqlite_snapshot.ts) provides an idempotent (`skipDuplicates: true`) importer to migrate existing SQLite records (including legacy unowned `QueryRun` rows with `userId = null`) into PostgreSQL.

---

## 🛠️ Tech Stack

- **Framework**: Next.js 16.3.6 (App Router, Turbopack), React 19, TypeScript 5
- **Database & ORM**: PostgreSQL (Neon serverless/pooled in production) via Prisma (`@prisma/client` / `prisma` v6)
- **LLM & Math**: `openai` SDK (OpenAI-compatible transport for Groq / OpenAI / OpenRouter / custom endpoints), `mathjs`
- **Local Embeddings**: `@xenova/transformers` (`Xenova/all-MiniLM-L6-v2`, CPU; caches to `/tmp/models` on Vercel or `./models` locally)
- **Visualization**: `chart.js`

---

## 🚀 Local Development Setup

### Prerequisites
- **Node.js**: v18.0.0 or higher
- **PostgreSQL database**: A Neon development branch (recommended) or local PostgreSQL instance
- **Groq API Key**: Free API key from [console.groq.com](https://console.groq.com)

### 1. Installation
```bash
git clone https://github.com/infinitepush/Kifayat.git
cd Kifayat
npm install
```

### 2. Environment Variables
Copy [`.env.local.example`](.env.local.example) to `.env.local` (never commit `.env` or `.env.local`):

| Variable | Purpose |
| :--- | :--- |
| `GROQ_API_KEY` | Default Groq API key for Tier 1, Tier 3 fallback, and Stage 4 classifier fallback |
| `DATABASE_URL` | PostgreSQL connection string for application runtime (Neon `-pooler` URL recommended) |
| `DIRECT_URL` | Direct unpooled PostgreSQL connection string used by Prisma CLI migrations |
| `JWT_SECRET` | Random secret (`>= 16` chars; 32+ bytes recommended) for signing HTTP-only JWT session cookies |
| `OPENAI_API_KEY` | Optional pooled Tier 2 OpenAI key when BYOK is not supplied |
| `BACKEND_URL` | Optional; set only when proxying `/api/*` to an external backend service |

Generate a secure `JWT_SECRET` with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3. Initialize Database & Run
```bash
npx prisma migrate deploy
npx prisma generate
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) for the homepage, [http://localhost:3000/engine](http://localhost:3000/engine) for the public demo, or [http://localhost:3000/workspace](http://localhost:3000/workspace) to register and use the persistent workspace.

---

## 🌐 Production Deployment (Vercel + Neon PostgreSQL)

Kifayat deploys as a full-stack Next.js application on **Vercel** backed by **Neon PostgreSQL**:

1. **Provision Neon PostgreSQL**:
   - Create a Neon project with a production branch.
   - Copy both the **Pooled** (`-pooler`) connection string and the **Direct** (unpooled) connection string.
2. **Apply Production Migrations**:
   - Run `npx prisma migrate deploy` with `DATABASE_URL` and `DIRECT_URL` pointing to your Neon production branch.
3. **Configure Vercel Environment Variables (Production)**:
   - `DATABASE_URL` — Neon production pooled connection string
   - `DIRECT_URL` — Neon production direct connection string
   - `JWT_SECRET` — Cryptographically random secret (`>= 32` chars; required in `NODE_ENV=production`)
   - `GROQ_API_KEY` — Your Groq API key
   - Leave `BACKEND_URL` and `NEXT_PUBLIC_BACKEND_URL` unset so Vercel serves its own Next.js `/api/*` routes.
4. **Build Command**:
   - `npm run build` executes `prisma generate --schema=prisma/schema.prisma && next build`.

*(Note: `next.config.ts` retains optional `BACKEND_URL` rewrite support if you later choose to extract the backend into a separate service.)*

---

## 🔌 API Overview

| Endpoint | Methods | Auth | Purpose |
| :--- | :---: | :---: | :--- |
| `/api/auth/register` | `POST` | Public | Create user account (`scrypt` hash) and set `kifayat_session` cookie |
| `/api/auth/login` | `POST` | Public | Verify credentials and issue HTTP-only JWT session cookie |
| `/api/auth/logout` | `POST` | Public | Clear session cookie |
| `/api/auth/me` | `GET` | Required | Return current authenticated user profile |
| `/api/conversations` | `GET`, `POST` | Required | List user's conversations or create a new thread |
| `/api/conversations/[id]` | `GET`, `PATCH`, `DELETE` | Required | Fetch messages + linked `QueryRun`s, rename, or delete a conversation |
| `/api/conversations/[id]/messages` | `GET`, `POST` | Required | List messages or submit a prompt through Kifayat's pipeline (`compareBaseline`, `forceTier2`, BYOK headers) |
| `/api/conversations/[id]/analytics` | `GET` | Required | Per-conversation token, savings, quality, tier, model, intent, and complexity analytics |
| `/api/conversations/from-demo` | `POST` | Required | Continue a `/engine` comparison in a `/workspace` thread without duplicating `QueryRun`s |
| `/api/runs` | `GET` | Required | Paginated, searchable, filterable, sortable user-scoped `QueryRun` history |
| `/api/runs/export` | `GET` | Required | User-scoped JSON or CSV export of `QueryRun` history |
| `/api/runs/import` | `POST` | Required | Explicit ownership-confirmed import of legacy browser-local runs |
| `/api/compare` | `POST` | Public (rate-limited) | Side-by-side naive vs. optimized comparison (BYOK/persistence scoped when authenticated) |
| `/api/optimize` | `POST` | Public (rate-limited) | Direct optimized pipeline execution endpoint |

---

## 📁 Project Structure

```text
Kifayat/
├── app/
│   ├── api/                 # App Router API handlers (auth, conversations, runs, compare, optimize)
│   ├── engine/              # Public optimization demo page (/engine)
│   ├── login/               # Sign-in page (/login)
│   ├── register/            # Registration page (/register)
│   ├── workspace/           # Authenticated workspace, Run Inspector, Analytics & All Runs (/workspace)
│   └── page.tsx             # Product homepage (/)
├── lib/
│   ├── auth.ts              # scrypt password hashing, HS256 JWT, cookie & CSRF origin helpers
│   ├── db.ts                # PrismaClient singleton
│   └── engine/              # Pure TypeScript orchestration (classifier, complexity, optimizer, cascade, BYOK, scorer)
├── prisma/
│   ├── schema.prisma        # PostgreSQL data model (User, Conversation, Message, QueryRun)
│   ├── migrations/          # PostgreSQL migrations
│   └── migrations_sqlite/   # Archived SQLite migration history
└── scripts/                 # Deterministic test suites, complexity eval, and SQLite→Postgres import script
```

---

## 🧪 Verification & Limitations

Run the deterministic test suites, TypeScript check, and production build:

```bash
npx tsx scripts/test_byok_tier2.ts
npx tsx scripts/test_task15_unified_workspace.ts
npx tsx scripts/test_auth_workspace.ts
npx tsx scripts/test_complexity_estimator.ts
npx tsx scripts/test_complexity_routing.ts
npx tsc --noEmit
npm run build
```

To run the live 18-prompt evaluation benchmark (requires a valid `GROQ_API_KEY`):

```bash
npm run eval
```
Results will be output to console and saved to `benchmark-results.json`.

**Current Limitations:**
- Live Groq/OpenAI/OpenRouter provider calls depend on user-supplied or configured API keys; deterministic test suites use local HTTP/client mocks.
- Rate limiting on auth and public demo routes uses an in-memory per-process store (per-instance on serverless deployments).
- `IntentModel` online centroid learning saves to local disk (`data/intent-model.json`), so centroid drift does not persist across stateless serverless invocations on Vercel.
- Displayed cost savings are estimates based on static per-model token pricing tables and depend on prompt workload.

**Future Roadmap:**
- Shared rate-limiting store (e.g. Redis) for multi-instance serverless deployments.
- Persistent database/object-store backing for `IntentModel` centroids across stateless functions.
- Optional extraction of the orchestration backend to a dedicated service behind `BACKEND_URL`.

---

## 🤝 Contributing & License
Contributions are welcome via pull requests.

MIT License. Free for open-source and commercial use.
