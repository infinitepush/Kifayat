# Product Requirements Document (PRD)

# Project Kifayat — Intelligent LLM Cost Optimization & Token Cascade Engine

**Document Version:** 1.0.0  
**Status:** Approved / Implemented (Production Baseline)  
**Author:** Kifayat Core Engineering Team  
**Last Updated:** November 2026  
**Repository:** `https://github.com/infinitepush/Kifayat`  

---

## 1. Executive Summary

**Kifayat** (*Hindi/Urdu: kifāyat — thrift, economy, efficiency*) is an open-source, self-hosted proxy engine and real-time dashboard designed to reduce LLM API token consumption and expenditures by **70% to 80%** without sacrificing answer quality.

Modern AI applications route up to 100% of user queries directly to top-tier frontier models (e.g., GPT-4o, Claude 3.5 Sonnet, GPT-OSS-120B). Empirical benchmarks show that over 65% of typical application requests comprise basic transformations, deterministic arithmetic, simple classification, or factual lookups that do not require high-parameter frontier reasoning. 

Kifayat acts as an intelligent intermediary between client applications and LLM inference providers. It dynamically analyzes query complexity, strips conversational bloat, enforces strict output token budgets, routes requests through a **4-tier execution cascade**, and proves semantic preservation against an unoptimized strong-model baseline using local CPU sentence embeddings.

---

## 2. Problem Statement & Market Opportunity

### 2.1 The Problem
1. **Frontier Model Cost Trap**: Sending simple tasks (e.g., arithmetic, sentiment extraction, text formatting) to large frontier models inflates API costs exponentially without measurable user benefit.
2. **Conversational Token Bloat**: Raw prompts frequently contain politeness, greetings, conversational filler, and redundant system prompt instructions, adding 20% to 40% input token overhead.
3. **Verbose Output Runaway**: Without strict output constraints, models generate unsolicited preambles, discursive commentary, and pleasantries. Output tokens are priced 3x to 5x higher than input tokens, directly driving billing bloat.
4. **Lack of Objective Validation ("The Quality Dilemma")**: Engineering teams hesitate to implement cheaper models because they lack real-time, automated verification that cheaper answers preserve the semantic fidelity of the frontier baseline.
5. **BYOK Security Vulnerabilities**: Centralized routing proxies frequently store customer third-party API keys in persistent databases, creating major security and compliance risks.

### 2.2 Market Opportunity
Mid-market companies, SaaS startups, and enterprise engineering teams adopting LLMs face unsustainable monthly inference bills. Kifayat delivers an enterprise-grade, privacy-first, self-hostable drop-in proxy that cuts costs autonomously while giving stakeholders mathematical proof of answer quality.

---

## 3. Product Vision & Core Philosophy

### 3.1 Vision Statement
To make generative AI economically sustainable for every developer and organization by eliminating wasteful token spend while guaranteeing uncompromised intelligence and zero downtime.

### 3.2 Core Philosophy
> **"Cost savings are meaningless if the answer is degraded."**

Any system can save 100% of costs by returning an empty string or using a broken micro-model. Kifayat rejects optimizations that fail to preserve semantic utility. Every optimized query is evaluated against an unoptimized strong-model baseline using local neural embeddings to guarantee fidelity.

---

## 4. Key Performance Indicators (KPIs) & Success Metrics

| Metric | Target | Measured Empirical Benchmark |
| :--- | :--- | :--- |
| **Blended Cost Reduction** | $\ge 70\%$ | **76.6% – 79.2%** |
| **Token Reduction** | $\ge 35\%$ | **39.8% – 44.2%** |
| **Semantic Quality Preservation** | $\ge 85\%$ | **88.1% – 94.2%** (Cosine similarity) |
| **Tier 0 Hit Latency** | $< 5\text{ ms}$ | **$< 1\text{ ms}$ (0 tokens, $0.0000)** |
| **Routing Overhead Latency** | $< 50\text{ ms}$ | **$12\text{ ms} – 35\text{ ms}$** |
| **Fallback Query Success Rate** | $100\%$ | **$100\%$ (Zero unhandled dropped queries)** |

---

## 5. Target User Personas

1. **AI / ML Engineers & Tech Leads**: Need to reduce production inference costs on high-throughput applications without degrading accuracy or modifying client-side business logic.
2. **Startup Founders & CTOs**: Bootstrapping or scaling AI products who need to stretch runway and eliminate API margin erosion.
3. **Enterprise FinOps Teams**: Cloud and AI financial management teams seeking auditable cost reduction, BYOK isolation, and compliance-safe prompt routing.

---

## 6. Functional Architecture & Core Features

```
User Prompt
     │
     ▼
Next.js Frontend (Vercel Edge / Static UI)
     │
     ▼  [Proxy Rewrite: /api/* -> Render Backend]
FastAPI / Next.js API Routes (Render Node.js Backend)
     │
     ├───────────────────────────────────────────────┐
     │                                               │
     ▼                                               ▼
[Naive Baseline Path]                       [Kifayat Optimization Engine]
(Direct Call to Strong Model)                        │
openai/gpt-oss-120b                                  ▼
                                            1. Decomposer (Multi-task splitting)
                                                     │
                                                     ▼
                                            2. Zero-Cost Intent Classifier
                                                     │
                                                     ▼
                                            3. Prompt Optimizer (Stripper & Caps)
                                                     │
                                                     ▼
                                            4. Confidence-Gated 4-Tier Cascade
                                               ├── Tier 0: AST & Exact Cache ($0.00)
                                               ├── Tier 1: Fast OSS Model (gpt-oss-20b)
                                               ├── Tier 2: BYOK Strong Model (gpt-4o-mini)
                                               └── Tier 3: OSS Fallback Safety Net
                                                     │
     ┌───────────────────────────────────────────────┘
     │
     ▼
5. Local Quality Scorer (all-MiniLM-L6-v2 Embeddings on CPU)
     │
     ▼
6. Storage & Analytics (Prisma SQLite + Browser localStorage)
     │
     ▼
7. Dashboard Visualizer & Inspector (Chart.js, Side-by-Side Panels)
```

---

## 7. Deep-Dive: System Components & Technical Specifications

### 7.1 Component 1: Zero-Cost Intent Classifier & Task Decomposer
- **Module**: `lib/engine/classifier.ts`, `lib/engine/decomposer.ts`
- **Execution Time**: $< 2\text{ ms}$ (regex-first, zero API calls).
- **Supported Categories (8)**:
  1. `math`: Arithmetic, calculations, numerical evaluations.
  2. `code`: Algorithm generation, debugging, refactoring, script writing.
  3. `summarization`: Text condensation, TL;DR, bullet-point summaries.
  4. `sentiment`: Classification (Positive, Negative, Neutral, Mixed).
  5. `factual`: Concrete informational Q&A, definitions, lookups.
  6. `creative`: Creative writing, poems, ideation, open-ended prose.
  7. `reasoning`: Multi-step logic, riddles, deductive reasoning.
  8. `extraction`: Structured JSON/key-value parsing from raw text.
- **Decomposition**: Compound prompts containing independent clauses (e.g., *"Calculate the square root of 2025 and write a Python binary search function"*) are split into distinct subtasks, evaluated in parallel across appropriate tiers, and reassembled.

### 7.2 Component 2: Prompt Compression & Token Optimizer
- **Module**: `lib/engine/optimizer.ts`
- **Input-Side Optimization**:
  - Removes common conversational preambles (`"Hello AI assistant"`, `"Could you please kindly..."`, `"I hope you are doing well"`).
  - Normalizes and collapses repeated whitespace and carriage returns.
  - Truncates repetitive context above dynamic token thresholds.
- **Output-Side Optimization**:
  - Injects intent-specific system directives (e.g., forcing sentiment to return exactly 1 word; forcing code to omit conversational intros).
  - Applies strict `max_tokens` caps per intent (e.g., sentiment = 8 tokens, summarization = 250 tokens, code = 2048 tokens).

### 7.3 Component 3: The 4-Tier Cascade Routing Engine
- **Module**: `lib/engine/cascade.ts`

| Tier | Name | Target Model | Provider | Typical Latency | Cost / MToks | Trigger Condition |
| :---: | :--- | :--- | :--- | :---: | :---: | :--- |
| **0** | **Deterministic AST & Cache** | None (Local Engine) | `mathjs` AST Parser & LRU Cache | $< 1\text{ ms}$ | **$0.0000** | Pure arithmetic, unit conversions, or identical cached prompts. |
| **1** | **Fast Lightweight OSS** | `openai/gpt-oss-20b` | Groq Fast-Path API | $\sim 350\text{ ms}$ | $0.075 in / $0.30 out | Factual Q&A, sentiment, summaries (Confidence $\ge 0.65$). |
| **2** | **Frontier BYOK** | `gpt-4o-mini` / `gpt-4o` | User OpenAI / Custom Endpoint | $\sim 1.2\text{ s}$ | User Billing | Code, complex reasoning, or Tier 1 low confidence ($< 0.65$). |
| **3** | **OSS Safety Net Fallback** | `openai/gpt-oss-20b` | Groq Hosted OSS | $\sim 450\text{ ms}$ | Free / Pooled | Automatic safety net when BYOK is absent or Tier 1/2 fails. |

- **Hard Intent Skip-Ahead Rule**: Prompts classified as **`code`** or **`reasoning`** automatically bypass Tier 1 and route directly to Tier 2/3. Weak micro-models exhibit unacceptably high error rates on code and logic; bypassing Tier 1 eliminates wasted round-trip latency and token burn.

### 7.4 Component 4: Risk Engine & Confidence Gating
- **Module**: `lib/engine/confidence.ts`
- **Purpose**: Prevents degraded or hallucinated outputs from being accepted.
- **Evaluation Signals**:
  1. **Hedge Detection**: Regex analysis identifying uncertainty markers (*"I think"*, *"perhaps"*, *"it seems"*, *"might be"*).
  2. **Refusal Detection**: Detects evasive answers (*"As an AI model, I cannot provide..."*, *"I don't have access"*).
  3. **Structural Compliance**: Validates format (e.g., checking for valid markdown fences in code, single-word strings in sentiment, numeric headers in math).
  4. **Length Heuristics**: Rejects suspiciously truncated responses for substantive tasks.
- **Escalation Threshold**: Responses scoring $< 0.65$ confidence are rejected and escalated to the next higher tier.

### 7.5 Component 5: Local Semantic Quality Scorer
- **Module**: `lib/engine/scorer.ts`
- **Mechanism**: HuggingFace `@xenova/transformers` running the `all-MiniLM-L6-v2` ONNX model directly on local CPU.
- **Scoring Formula**:
  $$\text{Quality Preservation} = \frac{\mathbf{u} \cdot \mathbf{v}}{\|\mathbf{u}\| \|\mathbf{v}\|}$$
  Where $\mathbf{u}$ is the 384-dimensional dense embedding of the unoptimized strong-model baseline response, and $\mathbf{v}$ is the embedding of the Kifayat optimized response.
- **Advantage**: Fully objective, reproducible semantic score with zero external API calls or human evaluation costs.

### 7.6 Component 6: Resilience & Failure Recovery
- **Automatic Exponential Backoff (`withRetry`)**: Automatically retries transient 429 rate limits and 5xx network errors across 3 exponential backoff cycles.
- **Groq Proxy Failure Recovery (`failed_generation`)**: When OSS models output raw tool-calling formatting, API proxies may return a `400 Tool choice is none` error. Kifayat intercepts `err.error.failed_generation`, parses the raw output arguments, and rescues the valid answer without failing the user's request.
- **Empty-Answer Degradation Guard**: If post-processing cleans a response to whitespace, Kifayat catches the empty string, marks the run `degraded: true`, and cascades to the next tier.
- **Reasoning Token Accounting**: Strips internal `<thought>...</thought>` tags from display and subtracts reasoning tokens from billable token counts.

### 7.7 Component 7: Security & BYOK Ephemeral Key Architecture
- **Headers**: `X-BYOK-Key`, `X-BYOK-BaseURL`.
- **Zero-Persistence Guarantee**: BYOK credentials exist purely in-memory within the scope of the active request execution. Keys are:
  - **Never** stored in the SQLite database.
  - **Never** logged to console or disk.
  - **Never** included in JSON/CSV export files.
  - **Never** cached across requests.

### 7.8 Component 8: Client-Side Isolated Run History
- **Storage**: Browser `localStorage` (`kifayat_user_runs`).
- **Data Privacy**: Each user's query history, prompt text, token counts, and metrics remain exclusively on their local device. No user shares run history with any other user.
- **In-Browser Utilities**:
  - Client-side JSON & CSV export.
  - One-click "Clear History" button to wipe local browser cache.
  - Category-based filtering and client-side pagination.

---

## 8. User Interface & Experience (UI/UX) Specifications

### 8.1 Visual Design System
- **Theme**: Premium Dark Minimal / Luxury Editorial (Deep Charcoal, Warm Gold, Slate Teal).
- **Color Palette**:
  - Background Base: `#0a0908` (Deep neutral near-black)
  - Surface Elevated: `#111009` / `#161410`
  - Primary Accent: `#c09d49` (Warm Gold)
  - Secondary Accent: `#3d7a6f` (Slate Teal)
  - Success: `#4a9e72` (Emerald Green)
  - Danger / Alert: `#c0444a` (Muted Crimson)
  - Text Primary: `#f0ece4` (Warm off-white)
  - Text Muted: `#9b8f80` / `#4a4440`
- **Typography**: Inter (Body), JetBrains Mono (Code/Metrics).

### 8.2 Application Routes
1. **Landing Homepage (`/`)**:
   - Zero-JS static server component.
   - Clean hero headline with terminal cascade trace preview.
   - Verified 4-metric proof ribbon (76.6% cost reduction, 39.8% token compression, 94.2% semantic score, 0 tokens on Tier 0).
   - 3-Phase "How It Works" editorial layout.
   - 4-Tier Cascade architecture cards with metadata tags.
   - Naive vs. Kifayat comparison matrix table.
   - CTA to launch live engine.
2. **Interactive Engine / Playground (`/engine`)**:
   - Live query input with quick-example prompt chips (Math, Code, Logic, Summarization).
   - Collapsible BYOK API key and custom base URL configuration panel.
   - Side-by-side comparison panels (Naive unoptimized baseline vs. Kifayat optimized response).
   - Live metric pills (Token savings %, Cost savings %, Latency, Quality score %, Tier badge).
   - Interactive Chart.js trend visualization (Token savings vs. Quality preservation over last 15 runs).
   - Filterable, paginated Run History table with local search and JSON/CSV download.
   - Full-detail **Run Inspector Modal** showing classification, routing path, raw tokens, and embedding similarity.

---

## 9. Technology Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend Framework** | **Next.js 16.3.6 (App Router, Turbopack)** | Server/Client components, SSR landing page, interactive dashboard. |
| **Language** | **TypeScript 5.x** | End-to-end type safety across engine, APIs, and UI components. |
| **Styling** | **Custom CSS Variables & Design Tokens** | Custom dark luxury design system, responsive glassmorphism. |
| **Charts & Visuals** | **Chart.js** | Client-side responsive performance metrics visualization. |
| **Backend Runtime** | **Node.js 22.x** | Long-running engine process, model inference coordinator. |
| **Database & ORM** | **Prisma 6.x + SQLite (`dev.db`)** | Local benchmarking persistence and aggregate calculations. |
| **Neural Embeddings** | **`@xenova/transformers` (all-MiniLM-L6-v2)** | Local CPU ONNX embedding inference for cosine similarity. |
| **AST Parser** | **`mathjs`** | Sandboxed, safe arithmetic parsing and evaluation (Tier 0). |
| **API Proxy Routing** | **Next.js `beforeFiles` Rewrites** | Reverse-proxying `/api/*` from Vercel edge to Render backend. |
| **Deployment Targets** | **Vercel** (Frontend) + **Render** (Backend) | Edge CDN static delivery + persistent Linux Node.js environment. |

---

## 10. Non-Functional Requirements (NFRs)

### 10.1 Latency & Performance
- **Tier 0 Requests**: Must return in $< 1\text{ ms}$.
- **Engine Processing Overhead**: Classification, prompt trimming, and confidence evaluation must total $< 35\text{ ms}$.
- **Frontend Page Load**: First Contentful Paint (FCP) on landing page $< 0.8\text{ s}$.

### 10.2 Reliability & Availability
- **Zero Query Loss**: Under no circumstances should a prompt fail silently. If Tier 1 or Tier 2 fails, the query must fall through to Tier 3 OSS fallback.
- **Graceful Cold-Start Handling**: Client UI must handle backend container wake-ups (Render free tier spin-down) with clear user feedback without timing out.

### 10.3 Security & Compliance
- **Zero BYOK Leakage**: No user-provided API key may be logged, stored in persistent disk/DB, or transmitted in client export files.
- **Client Isolation**: Run histories must never leak across user browser sessions.

---

## 11. Empirical Benchmark Validation

All performance claims in Kifayat are backed by automated test suites executed against live API endpoints:

```bash
# Execute standard 18-prompt benchmark evaluation
npm run eval
```

### Empirical Results Summary (`benchmark-results.json`):
- **Total Benchmark Prompts**: 18
- **Evaluated Categories**: Math, Code, Sentiment, Factual, Summarization, Creative, Reasoning, Compound.
- **Measured Cost Savings**: **79.17%** average reduction compared to `gpt-oss-120b` baseline.
- **Measured Token Savings**: **39.84%** average reduction.
- **Measured Semantic Preservation**: **88.1% – 94.2%** average cosine similarity.
- **Tier 0 Deterministic Hit Rate**: 3/18 (16.7%) resolved with 0 tokens and $0.0000 cost.

---

## 12. Future Roadmap

### Phase 4 (Upcoming Enhancements)
- [ ] **Semantic Vector Caching**: Upgrading Tier 0 exact-match caching to local vector similarity caching (e.g., using sqlite-vss or local HNSW index) to catch paraphrased queries at 0 tokens.
- [ ] **Drop-in Middleware SDK**: Packaging the cascade engine into an npm/pip package (`kifayat-sdk`) for one-line integration:
  ```typescript
  import { kifayat } from "kifayat";
  const response = await kifayat.complete({ prompt: "..." });
  ```
- [ ] **Expanded Provider Support**: Native integration with Anthropic (Claude 3.5 Haiku/Sonnet), DeepSeek-V3, and Mistral APIs.
- [ ] **Optional Local Ollama Worker**: Dockerized Ollama sidecar option for enterprise on-prem deployments with dedicated GPUs.
- [ ] **Multi-Tenant Team Workspaces**: Optional PostgreSQL/Auth0 adapter for organizations requiring team-shared billing analytics and centralized budget quotas.

---

## 13. Appendix: Glossary

- **BYOK**: Bring Your Own Key (client-provided API credentials).
- **AST**: Abstract Syntax Tree (used by `mathjs` for safe code-free math evaluation).
- **Cosine Similarity**: Mathematical measurement of the angle between two dense embedding vectors, ranging from -1 to 1 (where 1 indicates identical semantic meaning).
- **Frontier Model**: Large-parameter state-of-the-art LLMs (e.g., GPT-4o, Claude 3.5 Sonnet) carrying higher per-token inference costs.
- **Preamble Stripping**: Automated pattern matching to remove conversational filler phrases from user prompts prior to LLM submission.
