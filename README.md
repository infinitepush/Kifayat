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
    Scorer --> LocalDB[("SQLite via Prisma<br/>User · Conversation · Message · QueryRun")]
    LocalDB --> Workspace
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

## 🛠️ Tech Stack

- **Framework**: Next.js 16.3.6 (App Router, Turbopack), React 19, TypeScript
- **Database**: SQLite via Prisma (`@prisma/client` / `prisma` v6)
- **LLM & Math**: `openai` SDK (OpenAI-compatible transport for Groq / OpenAI / OpenRouter / custom), `mathjs`
- **Local Embeddings**: `@xenova/transformers` (`Xenova/all-MiniLM-L6-v2`, CPU)
- **Visualization**: `chart.js`

---

## 🚀 Quick Start Guide

### Prerequisites
- **Node.js**: v18.0.0 or higher
- **Groq API Key**: Free API key from [console.groq.com](https://console.groq.com)

### 1. Installation
```bash
git clone https://github.com/infinitepush/Kifayat.git
cd Kifayat
npm install
```

### 2. Environment Variables
Copy `.env.local.example` to `.env.local` and configure your values (keep `.env.local` private and never commit it):
```env
GROQ_API_KEY=your_groq_api_key_here
DATABASE_URL="file:./dev.db"
JWT_SECRET="replace-with-a-32-plus-char-random-secret"
```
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

## 🌐 Production Deployment (Vercel + Render Split)

Kifayat is designed to be deployed cleanly across split infrastructure:

1. **Frontend (Vercel)**:
   - Connect repository to Vercel.
   - Set Environment Variable: `BACKEND_URL=https://your-backend.onrender.com`.
   - Vercel automatically proxies `/api/*` calls to Render via `beforeFiles` rewrites.
2. **Backend (Render)**:
   - Deploy as a Web Service on Render (Node.js runtime).
   - Set Build Command: `npm install && npx prisma generate && npm run build`
   - Set Start Command: `npm run start`
   - Set Environment Variables: `GROQ_API_KEY=...` and `DATABASE_URL=file:./dev.db`.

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
- Live Groq/OpenAI provider tests require user-supplied API keys; deterministic test suites use local HTTP/client mocks.
- Rate limiting on auth and public demo routes uses an in-memory per-process store (suited to single-instance deployments).
- Displayed cost savings are estimates based on static per-model token pricing tables.

---

## 📜 License
MIT License. Free for open-source and commercial use.
