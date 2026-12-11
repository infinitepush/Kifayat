import Link from "next/link";

// ─── Static Landing Homepage ──────────────────────────────────────────────
// No "use client" — this is a pure server component (zero JS shipped)

export default function HomePage() {
  return (
    <>
      {/* ── Navbar ── */}
      <header className="lp-nav">
        <div className="lp-nav__inner">
          <a href="/" className="lp-logo">
            <span className="lp-logo__mark">K</span>
            <span className="lp-logo__name">Kifayat</span>
            <span className="lp-logo__tag">LLM Cost Engine</span>
          </a>

          <nav className="lp-nav__links">
            <a href="#how" className="lp-nav__link">How It Works</a>
            <a href="#tiers" className="lp-nav__link">Architecture</a>
            <a href="#metrics" className="lp-nav__link">Results</a>
            <a
              href="https://github.com/infinitepush/Kifayat"
              className="lp-nav__link"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
            </a>
          </nav>

          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <Link href="/workspace" className="lp-nav__link">
              Workspace
            </Link>
            <Link href="/engine" className="lp-nav__cta">
              Open Engine →
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* ── Hero ── */}
        <section className="lp-hero">
          <div className="lp-hero__inner">
            <div className="lp-hero__eyebrow">
              <span className="lp-pulse" />
              Open-Source · 4-Tier Cascade · Zero Quality Loss
            </div>

            <h1 className="lp-hero__h1">
              Cut LLM Costs by&nbsp;
              <span className="lp-gold">70%</span>
              <br />
              Without Losing a Single Bit of Quality
            </h1>

            <p className="lp-hero__sub">
              Kifayat sits between your app and the LLM API. It classifies every
              query, strips token waste, and routes intelligently through a
              4-tier cascade — then proves semantic fidelity with local
              embeddings. Same answer. A fraction of the cost.
            </p>

            <div className="lp-hero__actions">
              <Link href="/workspace" className="lp-btn lp-btn--primary">
                Open Workspace
              </Link>
              <Link href="/engine" className="lp-btn lp-btn--outline">
                Try Public Demo
              </Link>
              <Link href="/register" className="lp-btn lp-btn--outline">
                Create Account
              </Link>
              <a
                href="https://github.com/infinitepush/Kifayat"
                className="lp-btn lp-btn--outline"
                target="_blank"
                rel="noopener noreferrer"
              >
                View on GitHub
              </a>
            </div>

            {/* Terminal preview card */}
            <div className="lp-terminal">
              <div className="lp-terminal__bar">
                <span className="dot dot--red" />
                <span className="dot dot--yellow" />
                <span className="dot dot--green" />
                <span className="lp-terminal__title">cascade · example demo trace</span>
              </div>
              <div className="lp-terminal__body">
                <div className="lp-trace">
                  <span className="lp-trace__label">PROMPT</span>
                  <span className="lp-trace__text">&quot;Calculate sqrt(2025) and write a Python binary search&quot;</span>
                </div>
                <div className="lp-trace__divider" />
                <div className="lp-trace">
                  <span className="lp-trace__tier tier0">TIER 0 · AST</span>
                  <span className="lp-trace__text">sqrt(2025) → <strong>45</strong></span>
                  <span className="lp-trace__meta">0 tokens · $0.0000</span>
                </div>
                <div className="lp-trace">
                  <span className="lp-trace__tier tier3">TIER 3 · OSS</span>
                  <span className="lp-trace__text">Binary search algorithm generated</span>
                  <span className="lp-trace__meta">163 tokens · $0.00006</span>
                </div>
                <div className="lp-trace__divider" />
                <div className="lp-trace lp-trace--result">
                  <span className="lp-trace__label">RESULT</span>
                  <span className="lp-trace__saving">76.6% cost saved</span>
                  <span className="lp-trace__quality">· 1.00 semantic score</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Proof Strip ── */}
        <section className="lp-strip" id="metrics">
          <div className="lp-strip__inner">
            <div className="lp-strip__stat">
              <div className="lp-strip__num">76.6%</div>
              <div className="lp-strip__lbl">Example Cost Reduction (Demo)</div>
            </div>
            <div className="lp-strip__sep" />
            <div className="lp-strip__stat">
              <div className="lp-strip__num">39.8%</div>
              <div className="lp-strip__lbl">Example Token Compression</div>
            </div>
            <div className="lp-strip__sep" />
            <div className="lp-strip__stat">
              <div className="lp-strip__num">94.2%</div>
              <div className="lp-strip__lbl">Example Semantic Fidelity</div>
            </div>
            <div className="lp-strip__sep" />
            <div className="lp-strip__stat">
              <div className="lp-strip__num">0 Tokens</div>
              <div className="lp-strip__lbl">Tier 0 Deterministic</div>
            </div>
          </div>
        </section>

        {/* ── How It Works ── */}
        <section className="lp-section" id="how">
          <div className="lp-section__inner">
            <div className="lp-section__header">
              <div className="lp-section__tag">Engineering Flow</div>
              <h2 className="lp-section__h2">How Kifayat Optimizes Every Query</h2>
              <p className="lp-section__sub">
                Three phases, running end-to-end in under 50ms.
              </p>
            </div>

            <div className="lp-phases">
              <div className="lp-phase">
                <div className="lp-phase__num">01</div>
                <div className="lp-phase__content">
                  <h3 className="lp-phase__title">Intent Classification</h3>
                  <p className="lp-phase__desc">
                    Regex-first pattern matching categorizes queries across 8 intents — math, code,
                    reasoning, summarization and more — in microseconds. Falls back to a micro-model
                    only when the confidence score is ambiguous.
                  </p>
                </div>
              </div>
              <div className="lp-phase__connector" />
              <div className="lp-phase">
                <div className="lp-phase__num">02</div>
                <div className="lp-phase__content">
                  <h3 className="lp-phase__title">Compression & Routing</h3>
                  <p className="lp-phase__desc">
                    Strips conversational preamble, enforces intent-specific output caps, and routes
                    each query to the cheapest capable tier. Hard intents like code and reasoning
                    skip lightweight tiers entirely to protect quality.
                  </p>
                </div>
              </div>
              <div className="lp-phase__connector" />
              <div className="lp-phase">
                <div className="lp-phase__num">03</div>
                <div className="lp-phase__content">
                  <h3 className="lp-phase__title">Semantic Verification</h3>
                  <p className="lp-phase__desc">
                    Generates sentence embeddings with all-MiniLM-L6-v2 locally on CPU. Computes
                    cosine similarity against the unoptimized baseline. Reports quality preservation
                    score alongside every run.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 4-Tier Architecture ── */}
        <section className="lp-section lp-section--dark" id="tiers">
          <div className="lp-section__inner">
            <div className="lp-section__header">
              <div className="lp-section__tag">Cascade Architecture</div>
              <h2 className="lp-section__h2">The 4-Tier Execution Cascade</h2>
              <p className="lp-section__sub">
                Every prompt follows an intelligent escalation path. Simple queries resolve
                instantly with zero tokens; complex tasks escalate without burning frontier credits.
              </p>
            </div>

            <div className="lp-tiers">
              <div className="lp-tier">
                <div className="lp-tier__badge lp-tier__badge--0">TIER 0</div>
                <h3 className="lp-tier__title">Deterministic AST</h3>
                <p className="lp-tier__desc">
                  Pure arithmetic, unit conversions, and cached lookups evaluated with safe AST
                  parsing (mathjs). Zero API calls. Zero token cost.
                </p>
                <div className="lp-tier__meta">
                  <span>Local Engine</span>
                  <span className="lp-tier__cost">$0.0000 / query</span>
                </div>
              </div>

              <div className="lp-tier__arrow">→</div>

              <div className="lp-tier">
                <div className="lp-tier__badge lp-tier__badge--1">TIER 1</div>
                <h3 className="lp-tier__title">Fast OSS Model</h3>
                <p className="lp-tier__desc">
                  Gated by confidence score &gt;0.65. Routes easy factual queries and brief
                  transformations to fast, inexpensive hosted models. Hard intents bypass this
                  tier.
                </p>
                <div className="lp-tier__meta">
                  <span>gpt-oss-20b · Groq</span>
                  <span className="lp-tier__cost">~$0.00005 / query</span>
                </div>
              </div>

              <div className="lp-tier__arrow">→</div>

              <div className="lp-tier">
                <div className="lp-tier__badge lp-tier__badge--2">TIER 2</div>
                <h3 className="lp-tier__title">BYOK Frontier</h3>
                <p className="lp-tier__desc">
                  Your own API key, your own model. Handles complex reasoning and architecture
                  tasks. Keys are ephemeral in-memory — never logged, stored, or persisted.
                </p>
                <div className="lp-tier__meta">
                  <span>gpt-4o / Custom</span>
                  <span className="lp-tier__cost">Your billing</span>
                </div>
              </div>

              <div className="lp-tier__arrow">→</div>

              <div className="lp-tier">
                <div className="lp-tier__badge lp-tier__badge--3">TIER 3</div>
                <h3 className="lp-tier__title">OSS Safety Net</h3>
                <p className="lp-tier__desc">
                  Hosted open-weights fallback with automatic 429 exponential backoff and empty-
                  answer protection. Queries never go unanswered.
                </p>
                <div className="lp-tier__meta">
                  <span>gpt-oss-20b · Groq</span>
                  <span className="lp-tier__cost">Auto-retry</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Comparison Table ── */}
        <section className="lp-section">
          <div className="lp-section__inner lp-section__inner--narrow">
            <div className="lp-section__header">
              <div className="lp-section__tag">Comparison</div>
              <h2 className="lp-section__h2">Naive Frontier vs Kifayat</h2>
            </div>

            <div className="lp-table-wrap">
              <table className="lp-table">
                <thead>
                  <tr>
                    <th>Capability</th>
                    <th>Naive Direct Call</th>
                    <th className="lp-table__hl">Kifayat Cascade</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Deterministic Math</strong></td>
                    <td>Sent to frontier — costs $0.0015+</td>
                    <td className="lp-table__hl"><strong>Tier 0 AST · $0.0000</strong></td>
                  </tr>
                  <tr>
                    <td><strong>Prompt Overhead</strong></td>
                    <td>Raw bloated prompt, as-is</td>
                    <td className="lp-table__hl"><strong>~40% tokens stripped</strong></td>
                  </tr>
                  <tr>
                    <td><strong>Model Selection</strong></td>
                    <td>Static high-cost for all queries</td>
                    <td className="lp-table__hl"><strong>Dynamic 4-tier routing</strong></td>
                  </tr>
                  <tr>
                    <td><strong>Rate Limit Handling</strong></td>
                    <td>Throws 429 to user</td>
                    <td className="lp-table__hl"><strong>Exponential backoff + retry</strong></td>
                  </tr>
                  <tr>
                    <td><strong>Quality Verification</strong></td>
                    <td>No verification, blind acceptance</td>
                    <td className="lp-table__hl"><strong>Local MiniLM cosine score</strong></td>
                  </tr>
                  <tr>
                    <td><strong>BYOK Security</strong></td>
                    <td>Keys often stored in DBs</td>
                    <td className="lp-table__hl"><strong>Ephemeral, never logged</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* ── CTA Section ── */}
        <section className="lp-cta">
          <div className="lp-cta__inner">
            <h2 className="lp-cta__h2">Ready to prove every token saved?</h2>
            <p className="lp-cta__sub">
              Open the live engine, type any prompt, and watch Kifayat route it through the
              cascade — then compare cost, latency, and quality against the naive baseline.
            </p>
            <div className="lp-cta__actions">
              <Link href="/engine" className="lp-btn lp-btn--primary lp-btn--lg">
                Open the Engine →
              </Link>
              <a
                href="https://github.com/infinitepush/Kifayat"
                className="lp-btn lp-btn--outline"
                target="_blank"
                rel="noopener noreferrer"
              >
                Star on GitHub ★
              </a>
            </div>
          </div>
        </section>
      </main>

      {/* ── Footer ── */}
      <footer className="lp-footer">
        <div className="lp-footer__inner">
          <div className="lp-footer__brand">
            <span className="lp-logo__mark lp-logo__mark--sm">K</span>
            <span>Kifayat</span>
            <span className="lp-footer__sep">·</span>
            <span className="lp-footer__sub">LLM Cost Optimization Engine</span>
          </div>
          <div className="lp-footer__links">
            <a href="https://github.com/infinitepush/Kifayat" target="_blank" rel="noopener noreferrer">GitHub</a>
            <Link href="/engine">Engine</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
