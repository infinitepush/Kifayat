# Kifayat — LLM Token & Cost Optimization Engine

> **"Kifayat"** (*Hindi/Urdu: kifāyat — thrift, economy, efficiency*)

**Kifayat** is an open-source, self-hosted proxy engine and dashboard designed to cut LLM API token consumption and costs by up to **70–80%** without sacrificing answer quality. It sits between user prompts and LLM providers, dynamically classifying intent, stripping conversational fluff, enforcing intent-specific token budgets, and routing queries through an intelligent **4-Tier Cascade** — all while proving semantic fidelity using local CPU embeddings.

---

## 🏛️ System Architecture

```mermaid
flowchart TD
    User([User Prompt]) --> Vercel[Vercel Frontend /engine]
    Vercel -- Reverse Proxy /api/* --> Render[Render Node.js Backend Engine]
    
    subgraph CascadeEngine [Kifayat 4-Tier Optimization Engine]
        direction TB
        Classifier[Zero-Cost Intent Classifier & Decomposer]
        Optimizer[Preamble Stripper & Intent Token Caps]
        
        Classifier --> Optimizer
        Optimizer --> Router{Confidence & Intent Router}
        
        Router -->|Deterministic Math / Cache| T0[Tier 0: Safe AST & Exact Cache<br/>0 tokens · $0.0000]
        Router -->|General / High Conf >0.65| T1[Tier 1: Fast OSS Model<br/>openai/gpt-oss-20b · Groq]
        Router -->|Hard Intent Code/Logic or Low Conf| T2[Tier 2: BYOK / Strong Model<br/>gpt-4o-mini / User Key]
        Router -->|API 429 / BYOK Exhausted| T3[Tier 3: OSS Fallback Safety Net<br/>openai/gpt-oss-20b · Groq]
    end

    Render --> CascadeEngine
    T0 & T1 & T2 & T3 --> Scorer[Local Quality Scorer<br/>all-MiniLM-L6-v2 CPU Embeddings]
    Scorer --> LocalDB[(SQLite Local Runs)]
    Scorer --> Response[Side-by-Side Comparison Output]
    Response --> BrowserCache[(User Browser Cache / localStorage)]
```

---

## 📊 Verified Performance Benchmarks

All metrics below are **empirically measured** across Kifayat's standard 18-prompt benchmark evaluation suite (`benchmark-results.json`), comparing unoptimized naive baseline calls (`openai/gpt-oss-120b`) against the optimized Kifayat cascade:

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

| Tier | Category | Target Model | Provider / Engine | Typical Latency | Cost / MTok | Intent Gating |
| :---: | :--- | :--- | :--- | :---: | :---: | :--- |
| **Tier 0** | **Deterministic AST & Cache** | None (Local Engine) | `mathjs` AST Parser & LRU Cache | `< 1 ms` | **$0.000** | Pure arithmetic, unit conversions, exact cached queries. |
| **Tier 1** | **Fast Lightweight OSS** | `openai/gpt-oss-20b` | Groq Fast-Path | `~350 ms` | ~$0.075 in / $0.30 out | Factual Q&A, sentiment, summaries (Confidence ≥ 0.65). |
| **Tier 2** | **Frontier BYOK** | `gpt-4o-mini` / `gpt-4o` | User OpenAI / Compatible API | `~1.2 s` | BYOK billing | Code, multi-step logic, or Tier 1 low confidence. |
| **Tier 3** | **OSS Safety Net Fallback** | `openai/gpt-oss-20b` | Groq Hosted OSS | `~450 ms` | Free Tier / Hosted | Active safety net when BYOK is absent or rate limits hit. |

> **Hard Intent Skip-Ahead Rule**: For complex tasks such as **`code`** and **`reasoning`**, Kifayat intentionally skips Tier 1 and routes directly to Tier 2/3. Weak models frequently fail or hallucinate on complex code; skipping Tier 1 eliminates wasted round-trip latency and tokens.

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

## 🔒 Privacy & BYOK Security

- **Client-Side Isolated History**: All run records, comparison charts, and metrics shown in the dashboard are stored **exclusively in your browser's `localStorage`**. No user ever sees another user's prompt history.
- **Zero BYOK Key Persistence**: User-provided API keys (`X-BYOK-Key`, `X-BYOK-BaseURL`) are passed ephemerally in request headers for the duration of a single execution. They are **never stored in SQLite, never written to disk, and never logged**.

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
Create a `.env.local` file in the root folder:
```env
GROQ_API_KEY=your_groq_api_key_here
DATABASE_URL="file:./dev.db"
```

### 3. Initialize Database & Run
```bash
npx prisma generate
npx prisma migrate dev --name init
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) for the landing page or [http://localhost:3000/engine](http://localhost:3000/engine) for the live engine playground.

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

## 🧪 Benchmark Verification

To run the automated 18-prompt evaluation benchmark and verify all savings figures yourself:

```bash
npm run eval
```
Results will be output to console and saved to `benchmark-results.json`.

---

## 📄 Documentation

For deep technical architecture and mathematical proofs, see our standalone PDF guide:
- `kifayat_architecture_and_cost_optimization.pdf`

---

## 📜 License
MIT License. Free for open-source and commercial use.
