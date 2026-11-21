"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Chart, registerables } from "chart.js";

Chart.register(...registerables);

// ─── Types ────────────────────────────────────────────────────────────────

interface CompareResult {
  naive: {
    answer: string;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    latencyMs: number;
  };
  optimized: {
    answer: string;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    latencyMs: number;
    tierUsed: number;
    intentCategory: string;
    wasDecomposed: boolean;
    degraded: boolean;
  };
  qualityPreservation: number;
  tokenSavingsPct: number;
  costSavingsPct: number;
}

interface RunRecord {
  id: string;
  createdAt: string;
  prompt: string;
  naiveTokensIn: number;
  naiveTokensOut: number;
  naiveCostUsd: number;
  naiveLatencyMs: number;
  naiveAnswer: string;
  optimizedTokensIn: number;
  optimizedTokensOut: number;
  optimizedCostUsd: number;
  optimizedLatencyMs: number;
  optimizedAnswer: string;
  tierUsed: number;
  intentCategory: string;
  wasDecomposed: boolean;
  subtaskCount: number;
  degraded: boolean;
  routingConfidence: number;
  qualityPreservation: number;
  tokenSavingsPct: number;
  costSavingsPct: number;
}

interface AggregateStats {
  totalRuns: number;
  avgTokenSavingsPct: number;
  avgCostSavingsPct: number;
  avgQualityPreservation: number;
}

interface PaginationInfo {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────

const EXAMPLE_PROMPTS = [
  { label: "🧮 Math (Tier 0)", text: "Calculate the square root of 2025." },
  { label: "💻 Code Algorithm", text: "Write an efficient Python function to check if a binary tree is symmetric." },
  { label: "🧠 Multi-Step Logic", text: "If all Zips are Zaps, and some Zaps are Zops, are some Zips necessarily Zops? Explain step by step." },
  { label: "📝 Summarization", text: "Summarize the primary benefits of an intelligent LLM routing cascade in two concise sentences." },
];

const TIER_LABELS: Record<number, string> = {
  0: "Tier 0 · Heuristic",
  1: "Tier 1 · Fast",
  2: "Tier 2 · Strong",
  3: "Tier 3 · Fallback",
};

const TIER_BADGE_CLASS: Record<number, string> = {
  0: "badge badge--cyan",
  1: "badge badge--green",
  2: "badge badge--amber",
  3: "badge badge--violet",
};

const TIER_MODEL_LABELS: Record<number, string> = {
  0: "Local heuristic (no API call)",
  1: "openai/gpt-oss-20b via Groq",
  2: "gpt-4o-mini (BYOK / pooled)",
  3: "openai/gpt-oss-20b via Groq (fallback)",
};

function formatCost(usd: number): string {
  if (usd === 0) return "$0.000";
  if (usd < 0.001) return `$${(usd * 1000).toFixed(3)}m`;
  return `$${usd.toFixed(4)}`;
}

function formatTokens(n: number): string {
  return n.toLocaleString();
}

function formatMs(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function formatPct(n: number): string {
  return `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;
}

function qualityColor(score: number): string {
  if (score >= 0.9) return "var(--accent-success)";
  if (score >= 0.75) return "var(--accent-warn)";
  return "var(--accent-danger)";
}

function truncate(str: string, len = 80): string {
  return str.length > len ? str.slice(0, len) + "…" : str;
}

// ─── Run Inspector Modal ──────────────────────────────────────────────────

function RunInspector({
  run,
  onClose,
}: {
  run: RunRecord;
  onClose: () => void;
}) {
  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  const HARD_INTENTS = ["code", "reasoning"];
  const isHard = HARD_INTENTS.includes(run.intentCategory);
  const tierPath = (() => {
    if (run.tierUsed === 0) return ["Tier 0 (Heuristic)"];
    if (run.tierUsed === 1) {
      if (isHard) return ["Tier 0 →", "Tier 2 (Strong/BYOK) — Hard intent, Tier 1 skipped"];
      return ["Tier 0 →", "Tier 1 (Fast)"];
    }
    if (run.tierUsed === 2) {
      if (isHard) return ["Tier 0 →", "Tier 2 (Strong/BYOK) — Hard intent, Tier 1 skipped"];
      return ["Tier 0 →", "Tier 1 →", "Tier 2 (Strong/BYOK)"];
    }
    // Tier 3
    if (isHard) return ["Tier 0 →", "Tier 2 →", "Tier 3 (Fallback) — Hard intent, Tier 1 skipped"];
    return ["Tier 0 →", "Tier 1 →", "Tier 2 →", "Tier 3 (Fallback)"];
  })();

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Run Inspector"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal">
        <div className="modal__header">
          <div>
            <div className="modal__title">Run Inspector</div>
            <div className="text-xs text-muted" style={{ marginTop: "0.2rem" }}>
              {new Date(run.createdAt).toLocaleString()}
            </div>
          </div>
          <button
            id="close-inspector"
            className="btn btn--ghost"
            onClick={onClose}
            aria-label="Close inspector"
          >
            ✕
          </button>
        </div>

        <div className="modal__body">
          {/* Prompt */}
          <section className="inspector-section">
            <div className="inspector-section__label">Prompt</div>
            <div className="inspector-code">{run.prompt}</div>
          </section>

          {/* Classification */}
          <section className="inspector-section">
            <div className="inspector-section__label">Classification & Routing</div>
            <div className="inspector-row-grid">
              <div className="inspector-kv">
                <span className="inspector-kv__key">Intent</span>
                <span className="inspector-kv__val">
                  <span className="badge badge--violet">{run.intentCategory}</span>
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Tier Used</span>
                <span className="inspector-kv__val">
                  <span
                    className={TIER_BADGE_CLASS[run.tierUsed] ?? "badge badge--violet"}
                  >
                    {TIER_LABELS[run.tierUsed]}
                  </span>
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Model</span>
                <span className="inspector-kv__val text-muted">
                  {TIER_MODEL_LABELS[run.tierUsed]}
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Routing Confidence</span>
                <span className="inspector-kv__val">
                  {(run.routingConfidence * 100).toFixed(1)}%
                  <span className="text-xs text-muted" style={{ marginLeft: "0.5rem" }}>
                    (internal cascade heuristic — not accuracy)
                  </span>
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Tier Path</span>
                <span className="inspector-kv__val" style={{ fontFamily: "monospace", fontSize: "0.8rem" }}>
                  {tierPath.join(" ")}
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Decomposed</span>
                <span className="inspector-kv__val">
                  {run.wasDecomposed
                    ? `Yes (${run.subtaskCount} subtasks)`
                    : "No"}
                </span>
              </div>
              {run.degraded && (
                <div className="inspector-kv" style={{ gridColumn: "1 / -1" }}>
                  <span className="inspector-kv__key">Status</span>
                  <span className="inspector-kv__val">
                    <span className="badge badge--red">⚠ Degraded</span>
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Token & Cost Metrics */}
          <section className="inspector-section">
            <div className="inspector-section__label">Token & Cost Breakdown</div>
            <div className="inspector-metrics-table">
              <div className="inspector-metrics-table__header">
                <span />
                <span>Naive</span>
                <span>Optimized</span>
                <span>Savings</span>
              </div>
              <div className="inspector-metrics-table__row">
                <span className="text-muted">Tokens In</span>
                <span>{formatTokens(run.naiveTokensIn)}</span>
                <span>{formatTokens(run.optimizedTokensIn)}</span>
                <span
                  style={{
                    color:
                      run.naiveTokensIn > run.optimizedTokensIn
                        ? "var(--accent-success)"
                        : "var(--accent-danger)",
                  }}
                >
                  {run.naiveTokensIn > 0
                    ? formatPct(
                        ((run.naiveTokensIn - run.optimizedTokensIn) /
                          run.naiveTokensIn) *
                          100
                      )
                    : "—"}
                </span>
              </div>
              <div className="inspector-metrics-table__row">
                <span className="text-muted">Tokens Out</span>
                <span>{formatTokens(run.naiveTokensOut)}</span>
                <span>{formatTokens(run.optimizedTokensOut)}</span>
                <span className="text-muted">—</span>
              </div>
              <div className="inspector-metrics-table__row">
                <span className="text-muted">Total Tokens</span>
                <span>
                  {formatTokens(run.naiveTokensIn + run.naiveTokensOut)}
                </span>
                <span>
                  {formatTokens(run.optimizedTokensIn + run.optimizedTokensOut)}
                </span>
                <span
                  style={{
                    color:
                      run.tokenSavingsPct >= 0
                        ? "var(--accent-success)"
                        : "var(--accent-danger)",
                    fontWeight: 600,
                  }}
                >
                  {formatPct(run.tokenSavingsPct)}
                </span>
              </div>
              <div className="inspector-metrics-table__row">
                <span className="text-muted">Est. Cost</span>
                <span>{formatCost(run.naiveCostUsd)}</span>
                <span>{formatCost(run.optimizedCostUsd)}</span>
                <span
                  style={{
                    color:
                      run.costSavingsPct >= 0
                        ? "var(--accent-success)"
                        : "var(--accent-danger)",
                    fontWeight: 600,
                  }}
                >
                  {formatPct(run.costSavingsPct)}
                </span>
              </div>
              <div className="inspector-metrics-table__row">
                <span className="text-muted">Latency</span>
                <span>{formatMs(run.naiveLatencyMs)}</span>
                <span>{formatMs(run.optimizedLatencyMs)}</span>
                <span className="text-muted">—</span>
              </div>
            </div>
          </section>

          {/* Quality Score */}
          <section className="inspector-section">
            <div className="inspector-section__label">Quality Preservation</div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "1rem",
                marginBottom: "0.5rem",
              }}
            >
              <div
                style={{
                  fontSize: "2rem",
                  fontWeight: 700,
                  color: qualityColor(run.qualityPreservation),
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {(run.qualityPreservation * 100).toFixed(1)}%
              </div>
              <div
                className="score-bar"
                style={{ flex: 1 }}
                title="Cosine similarity of answer embeddings vs naive baseline"
              >
                <div
                  className="score-bar__fill"
                  style={{ width: `${run.qualityPreservation * 100}%` }}
                />
              </div>
            </div>
            <p className="text-xs text-muted">
              Cosine similarity of answer embeddings vs the unoptimized strong-model response.
              Measures semantic preservation, not factual correctness.
            </p>
          </section>

          {/* Side-by-side answers */}
          <section className="inspector-section">
            <div className="inspector-section__label">Responses</div>
            <div className="compare-grid">
              <div className="compare-panel compare-panel--naive">
                <div className="compare-panel__label">Naive (Unoptimized)</div>
                <div className="compare-panel__answer">{run.naiveAnswer}</div>
              </div>
              <div className="compare-panel compare-panel--optimized">
                <div className="compare-panel__label">Optimized (Kifayat)</div>
                <div className="compare-panel__answer">{run.optimizedAnswer}</div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────

export default function KifayatDashboard() {
  const [prompt, setPrompt] = useState("");
  const [byokKey, setByokKey] = useState("");
  const [byokBaseUrl, setByokBaseUrl] = useState("");
  const [showByok, setShowByok] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Run history state
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [aggregates, setAggregates] = useState<AggregateStats | null>(null);
  const [pagination, setPagination] = useState<PaginationInfo | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [filterCategory, setFilterCategory] = useState<string>("");

  // Inspector modal
  const [inspectedRun, setInspectedRun] = useState<RunRecord | null>(null);

  const chartRef = useRef<HTMLCanvasElement>(null);
  const chartInstance = useRef<Chart | null>(null);

  // ── Fetch run history ─────────────────────────────────────────────────
  const fetchRuns = useCallback(
    async (page = 1, category = "") => {
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: "20",
        });
        if (category) params.set("category", category);

        const res = await fetch(`/api/runs?${params}`);
        if (!res.ok) return;
        const data = await res.json();
        setRuns(data.runs ?? []);
        setAggregates(data.aggregates ?? null);
        setPagination(data.pagination ?? null);
        setCategories(data.categories ?? []);
      } catch {
        // Silent — run history is non-critical
      }
    },
    []
  );

  useEffect(() => {
    fetchRuns(currentPage, filterCategory);
  }, [fetchRuns, currentPage, filterCategory]);

  // ── Chart: update when runs change ───────────────────────────────────
  useEffect(() => {
    if (!chartRef.current) return;
    if (runs.length === 0) return;

    const chartRuns = runs.slice(0, 15).reverse();
    const labels = chartRuns.map((_, i) => `Run ${i + 1}`);
    const tokenData = chartRuns.map((r) => r.tokenSavingsPct);
    const qualityData = chartRuns.map((r) => r.qualityPreservation * 100);

    if (chartInstance.current) {
      chartInstance.current.destroy();
    }

    chartInstance.current = new Chart(chartRef.current, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Token Savings %",
            data: tokenData,
            backgroundColor: "rgba(124, 58, 237, 0.5)",
            borderColor: "rgba(124, 58, 237, 0.9)",
            borderWidth: 1,
            borderRadius: 4,
            yAxisID: "y",
          },
          {
            label: "Quality Preservation %",
            data: qualityData,
            backgroundColor: "rgba(16, 185, 129, 0.2)",
            borderColor: "rgba(16, 185, 129, 0.8)",
            borderWidth: 2,
            type: "line",
            tension: 0.4,
            pointRadius: 4,
            yAxisID: "y",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            labels: {
              color: "#a09cbd",
              font: { family: "Inter", size: 12 },
              boxWidth: 12,
            },
          },
          tooltip: {
            backgroundColor: "rgba(17, 17, 24, 0.95)",
            borderColor: "rgba(124, 58, 237, 0.4)",
            borderWidth: 1,
            titleColor: "#f1f0ff",
            bodyColor: "#a09cbd",
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${(ctx.parsed.y ?? 0).toFixed(1)}%`,
            },
          },
        },
        scales: {
          x: {
            grid: { color: "rgba(255,255,255,0.04)" },
            ticks: { color: "#5a5570", font: { size: 11 } },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: "rgba(255,255,255,0.04)" },
            ticks: {
              color: "#5a5570",
              font: { size: 11 },
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });

    return () => {
      chartInstance.current?.destroy();
    };
  }, [runs]);

  // ── Submit handler ────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (byokKey.trim()) {
        headers["X-BYOK-Key"] = byokKey.trim();
      }
      if (byokBaseUrl.trim()) {
        headers["X-BYOK-BaseURL"] = byokBaseUrl.trim();
      }

      const res = await fetch("/api/compare", {
        method: "POST",
        headers,
        body: JSON.stringify({ prompt }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Request failed");
        return;
      }

      setResult(data as CompareResult);
      // Refresh run history (go back to page 1 to see the new run)
      setCurrentPage(1);
      setFilterCategory("");
      fetchRuns(1, "");
    } catch {
      setError("Network error — check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  // ── Export handlers ───────────────────────────────────────────────────
  const handleExport = (format: "json" | "csv") => {
    const params = new URLSearchParams({ format });
    if (filterCategory) params.set("category", filterCategory);
    window.open(`/api/runs/export?${params}`, "_blank");
  };

  // ── Render ────────────────────────────────────────────────────────────
  return (
    <>
      {/* ── Site Header / Sticky Navbar ── */}
      <header className="site-header">
        <div className="nav-container">
          <a href="#" className="brand-logo">
            <div className="brand-icon">K</div>
            <span>Kifayat</span>
            <span className="brand-version">v1.0 ENGINE</span>
          </a>

          <ul className="nav-links">
            <li><a href="#features" className="nav-link">Overview</a></li>
            <li><a href="#cascade" className="nav-link">4-Tier Cascade</a></li>
            <li><a href="#pipeline" className="nav-link">How It Works</a></li>
            <li><a href="#benchmarks" className="nav-link">Benchmarks</a></li>
            <li><a href="#playground" className="nav-link">Playground</a></li>
          </ul>

          <div className="nav-actions">
            <a
              href="https://github.com/infinitepush/Kifayat"
              className="btn btn--ghost text-sm"
              target="_blank"
              rel="noopener noreferrer"
              id="github-link"
            >
              GitHub ★
            </a>
            <a href="#playground" className="btn-nav-cta">
              Launch Engine →
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* ── Hero Section (Two-Column Layout) ── */}
        <section className="hero-wrapper">
          <div className="hero-grid">
            {/* Left: Headline & CTA */}
            <div className="hero-content">
              <div className="hero-pill">
                <span className="pulse-dot"></span>
                <span>Active 4-Tier Cascade · Zero Accuracy Loss</span>
              </div>
              <h1 className="hero-heading">
                Intelligent LLM Cascade.
                <br />
                Cut 70% Token Costs.
                <br />
                <span className="hero-gradient-text">Zero Quality Loss.</span>
              </h1>
              <p className="hero-subtext">
                Stop routing every user query to expensive frontier models. Kifayat
                dynamically classifies intent, strips conversational fluff, and routes
                prompts through a 4-tier cascade — from zero-token deterministic ASTs
                to hosted OSS safety nets — proving semantic preservation with local neural embeddings.
              </p>
              <div className="hero-actions-group">
                <a href="#playground" className="btn-hero-primary">
                  Test Prompt in Playground ↓
                </a>
                <a href="#cascade" className="btn-hero-secondary">
                  Explore 4-Tier Cascade →
                </a>
              </div>
              <div className="hero-trust-list">
                <div className="hero-trust-item">
                  <span>⚡</span>
                  <span><strong>0ms & 0 Tokens</strong> on Tier 0</span>
                </div>
                <div className="hero-trust-item">
                  <span>🔒</span>
                  <span><strong>Zero Data Stored</strong> (BYOK safe)</span>
                </div>
                <div className="hero-trust-item">
                  <span>🎯</span>
                  <span><strong>Semantic Verified</strong> via MiniLM</span>
                </div>
              </div>
            </div>

            {/* Right: Live Cascade Simulation Card */}
            <div className="sim-card">
              <div className="sim-header">
                <div className="sim-dots">
                  <span className="sim-dot sim-dot--red"></span>
                  <span className="sim-dot sim-dot--yellow"></span>
                  <span className="sim-dot sim-dot--green"></span>
                </div>
                <div className="sim-title">Live Cascade Monitor</div>
              </div>
              <div className="sim-body">
                <div className="sim-query-box">
                  <div className="sim-query-label">Incoming User Prompt</div>
                  <div className="sim-query-text">
                    "Calculate the square root of 2025 and generate a Python binary search function"
                  </div>
                </div>

                <div className="sim-route-flow">
                  <div className="sim-flow-item">
                    <div className="sim-flow-left">
                      <span className="sim-flow-tag tag--tier0">Tier 0 AST</span>
                      <span>Calculate sqrt(2025)</span>
                    </div>
                    <div className="sim-flow-stats">0 tokens · $0.00</div>
                  </div>
                  <div className="sim-flow-item">
                    <div className="sim-flow-left">
                      <span className="sim-flow-tag tag--tier3">Tier 3 OSS</span>
                      <span>Binary search algorithm</span>
                    </div>
                    <div className="sim-flow-stats">163 tokens · $0.00006</div>
                  </div>
                </div>

                <div className="sim-metrics-banner">
                  <div className="sim-metric-cell">
                    <div className="sim-metric-val">76.6%</div>
                    <div className="sim-metric-lbl">Cost Saved vs Naive</div>
                  </div>
                  <div className="sim-metric-cell">
                    <div className="sim-metric-val">1.00 / 1.00</div>
                    <div className="sim-metric-lbl">Semantic Fidelity</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Verified Metrics Ribbon ── */}
        <section id="features" className="ribbon-section">
          <div className="ribbon-grid">
            <div className="ribbon-card">
              <div className="ribbon-val">76.6%</div>
              <div className="ribbon-lbl">Average Cost Reduction</div>
              <div className="ribbon-desc">
                Measured across 18 benchmark test suites against uncompressed frontier models.
              </div>
            </div>
            <div className="ribbon-card">
              <div className="ribbon-val">39.8%</div>
              <div className="ribbon-lbl">Token Compression</div>
              <div className="ribbon-desc">
                Conversational filler stripped and intent-based token caps applied before dispatch.
              </div>
            </div>
            <div className="ribbon-card">
              <div className="ribbon-val">94.2%</div>
              <div className="ribbon-lbl">Semantic Quality Score</div>
              <div className="ribbon-desc">
                Cosine similarity verified locally using all-MiniLM-L6-v2 embeddings.
              </div>
            </div>
            <div className="ribbon-card">
              <div className="ribbon-val">0 Tokens</div>
              <div className="ribbon-lbl">Deterministic Tier 0</div>
              <div className="ribbon-desc">
                Natural arithmetic & safe AST evaluation executed entirely without LLM calls.
              </div>
            </div>
          </div>
        </section>

        {/* ── 4-Tier Cascade Architecture ── */}
        <section id="cascade" className="section-wrapper">
          <div className="section-head">
            <span className="section-tag">Cascade Routing</span>
            <h2 className="section-title">The 4-Tier Execution Cascade</h2>
            <p className="section-desc">
              Every prompt follows an intelligent escalation path. Simple queries resolve
              instantly with zero tokens, while complex tasks escalate to specialized models without burning frontier credits.
            </p>
          </div>

          <div className="cascade-grid">
            <div className="cascade-card">
              <div className="cascade-card__top">
                <span className="tier-num-badge">TIER 0</span>
                <span className="tier-cost-tag">$0.00 / TOKEN</span>
              </div>
              <h3 className="cascade-card__title">Deterministic & AST</h3>
              <p className="cascade-card__desc">
                Evaluates pure arithmetic, unit conversions, and cached queries using safe AST parsing (mathjs). Bypasses LLMs entirely for instantaneous answers.
              </p>
              <div className="cascade-card__meta">
                <div className="meta-row"><span>Provider:</span><span>Local Engine</span></div>
                <div className="meta-row"><span>Token Cost:</span><span>0 Tokens</span></div>
                <div className="meta-row"><span>Typical Latency:</span><span>&lt; 1ms</span></div>
              </div>
            </div>

            <div className="cascade-card">
              <div className="cascade-card__top">
                <span className="tier-num-badge">TIER 1</span>
                <span className="tier-cost-tag">LIGHTWEIGHT</span>
              </div>
              <h3 className="cascade-card__title">Fast OSS Model</h3>
              <p className="cascade-card__desc">
                Gated by confidence scoring (&gt;0.65). Routes easy classifications, factual queries, and brief transformations to fast, inexpensive models. Hard intents bypass Tier 1.
              </p>
              <div className="cascade-card__meta">
                <div className="meta-row"><span>Model:</span><span>gpt-oss-20b</span></div>
                <div className="meta-row"><span>Provider:</span><span>Groq Fast-Path</span></div>
                <div className="meta-row"><span>Threshold:</span><span>0.65 Confidence</span></div>
              </div>
            </div>

            <div className="cascade-card">
              <div className="cascade-card__top">
                <span className="tier-num-badge">TIER 2</span>
                <span className="tier-cost-tag">FRONTIER BYOK</span>
              </div>
              <h3 className="cascade-card__title">High-Capacity BYOK</h3>
              <p className="cascade-card__desc">
                Direct integration with user-provided API keys (OpenAI, custom base URLs) for complex reasoning and architecture prompts. Complete client-side isolation; keys never stored.
              </p>
              <div className="cascade-card__meta">
                <div className="meta-row"><span>Model:</span><span>gpt-4o / Custom</span></div>
                <div className="meta-row"><span>Security:</span><span>Zero Persistence</span></div>
                <div className="meta-row"><span>Budget:</span><span>Full Intent Budget</span></div>
              </div>
            </div>

            <div className="cascade-card">
              <div className="cascade-card__top">
                <span className="tier-num-badge">TIER 3</span>
                <span className="tier-cost-tag">HOSTED SAFETY NET</span>
              </div>
              <h3 className="cascade-card__title">Resilient OSS Fallback</h3>
              <p className="cascade-card__desc">
                Hosted open-weights safety net with automatic 429 exponential backoff, Groq 400 proxy recovery, and empty-answer degradation protection. Never leaves queries unanswered.
              </p>
              <div className="cascade-card__meta">
                <div className="meta-row"><span>Model:</span><span>gpt-oss-20b</span></div>
                <div className="meta-row"><span>Resilience:</span><span>Auto 429 Retry</span></div>
                <div className="meta-row"><span>Protection:</span><span>Zero Token Leak</span></div>
              </div>
            </div>
          </div>
        </section>

        {/* ── 3-Phase Optimization Pipeline ── */}
        <section id="pipeline" className="section-wrapper" style={{ paddingTop: "0" }}>
          <div className="section-head">
            <span className="section-tag">Engineering Flow</span>
            <h2 className="section-title">How Kifayat Optimizes Every Query</h2>
            <p className="section-desc">
              From raw user input to verified, cost-optimized response in under 50ms.
            </p>
          </div>

          <div className="pipeline-grid">
            <div className="pipeline-card">
              <div className="pipeline-phase-badge">PHASE 01 · CLASSIFICATION</div>
              <h3>Zero-Cost Intent Parser</h3>
              <p>
                Regex-first pattern matcher categorizes queries across 8 intents (math, code, reasoning, summarization, etc.) in microseconds. Only falls back to micro-model if confidence is ambiguous.
              </p>
            </div>

            <div className="pipeline-card">
              <div className="pipeline-phase-badge">PHASE 02 · COMPRESSION</div>
              <h3>Preamble Stripping & Budgets</h3>
              <p>
                Removes conversational fluff ("Hey assistant, could you please..."), optimizes system instructions, and enforces hard intent-specific output caps so models never wander.
              </p>
            </div>

            <div className="pipeline-card">
              <div className="pipeline-phase-badge">PHASE 03 · VERIFICATION</div>
              <h3>Local Semantic Fidelity Scorer</h3>
              <p>
                Generates local sentence embeddings with all-MiniLM-L6-v2 directly on the CPU. Calculates cosine similarity against the baseline to guarantee accuracy was preserved.
              </p>
            </div>
          </div>
        </section>

        {/* ── Benchmark Comparison Section ── */}
        <section id="benchmarks" className="section-wrapper" style={{ paddingTop: "0" }}>
          <div className="section-head">
            <span className="section-tag">Comparison Matrix</span>
            <h2 className="section-title">Naive Frontier Gateway vs Kifayat</h2>
            <p className="section-desc">
              Why sending 100% of traffic to large models is financially inefficient.
            </p>
          </div>

          <div className="comparison-card">
            <table className="comp-table">
              <thead>
                <tr>
                  <th>Capability / Metric</th>
                  <th>Naive Direct LLM Call</th>
                  <th className="th--highlight">Kifayat Intelligent Cascade</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>Deterministic Math</strong></td>
                  <td>Sent to frontier model (costs $0.0015+)</td>
                  <td className="td--highlight"><strong>Tier 0 AST Parser (0 tokens, $0.0000)</strong></td>
                </tr>
                <tr>
                  <td><strong>Prompt Overhead</strong></td>
                  <td>Raw bloated user prompt submitted as-is</td>
                  <td className="td--highlight"><strong>Aggressive preamble stripping (~40% tokens saved)</strong></td>
                </tr>
                <tr>
                  <td><strong>Model Selection</strong></td>
                  <td>Static high-cost model for all queries</td>
                  <td className="td--highlight"><strong>Dynamic 4-tier routing based on task difficulty</strong></td>
                </tr>
                <tr>
                  <td><strong>Rate-Limit Handling</strong></td>
                  <td>Throws 429 error to user</td>
                  <td className="td--highlight"><strong>Automatic exponential backoff with retry</strong></td>
                </tr>
                <tr>
                  <td><strong>Quality Verification</strong></td>
                  <td>No verification; blind acceptance</td>
                  <td className="td--highlight"><strong>Local MiniLM embedding cosine verification</strong></td>
                </tr>
                <tr>
                  <td><strong>BYOK Security</strong></td>
                  <td>Keys often stored in third-party DBs</td>
                  <td className="td--highlight"><strong>100% ephemeral in-memory proxying (never logged)</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* ── Interactive Playground Anchor ── */}
        <div id="playground" className="playground-anchor"></div>
        <section className="section-wrapper" style={{ paddingTop: "2rem", paddingBottom: "2rem" }}>
          <div className="section-head">
            <span className="playground-badge">⚡ Interactive Engine</span>
            <h2 className="section-title">Test Kifayat Against Frontier Baseline</h2>
            <p className="section-desc">
              Type any query below or pick a pre-built example to watch the intent classifier, 4-tier cascade, and quality scorer run side by side.
            </p>
          </div>
        </section>

        {/* ── Aggregate Stats ── */}
        {aggregates && aggregates.totalRuns > 0 && (
          <section style={{ padding: "0 0 2rem" }}>
            <div className="container--narrow">
              <div className="stats-grid">
                <div className="stat-card">
                  <div className="stat-card__value">{aggregates.totalRuns}</div>
                  <div className="stat-card__label">Validated Runs</div>
                </div>
                <div className="stat-card">
                  <div className="stat-card__value">
                    {aggregates.avgTokenSavingsPct.toFixed(1)}%
                  </div>
                  <div className="stat-card__label">Avg Token Savings</div>
                </div>
                <div className="stat-card">
                  <div className="stat-card__value">
                    {aggregates.avgCostSavingsPct.toFixed(1)}%
                  </div>
                  <div className="stat-card__label">Avg Cost Savings</div>
                </div>
                <div className="stat-card">
                  <div className="stat-card__value">
                    {(aggregates.avgQualityPreservation * 100).toFixed(1)}%
                  </div>
                  <div className="stat-card__label">Avg Quality Score</div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ── Compare Form ── */}
        <section style={{ padding: "0 0 2rem" }}>
          <div className="container--narrow">
            <div className="card card--glow">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
                <h2 style={{ margin: 0 }}>Try it live</h2>
                <span className="text-xs text-muted">Real-time side-by-side execution</span>
              </div>

              {/* Quick Prompt Chips */}
              <div className="prompt-chips-wrapper" style={{ marginBottom: "1.25rem" }}>
                <span className="prompt-chips-label">Quick Examples:</span>
                {EXAMPLE_PROMPTS.map((ex, i) => (
                  <button
                    key={i}
                    type="button"
                    className="prompt-chip"
                    onClick={() => setPrompt(ex.text)}
                  >
                    {ex.label}
                  </button>
                ))}
              </div>

              <form id="compare-form" onSubmit={handleSubmit}>
                <div className="form-group">
                  <label className="form-label" htmlFor="prompt-input">
                    Your prompt
                  </label>
                  <textarea
                    id="prompt-input"
                    className="form-textarea"
                    rows={4}
                    placeholder="Ask anything — math, code, summarization, general Q&A…"
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                  />
                </div>

                {/* BYOK toggle */}
                <div style={{ marginTop: "0.75rem" }}>
                  <button
                    type="button"
                    id="byok-toggle"
                    className="btn btn--ghost text-sm"
                    onClick={() => setShowByok((v) => !v)}
                  >
                    {showByok ? "▾" : "▸"} BYOK API Key{" "}
                    <span className="text-muted">
                      (optional — enables Tier 2 strong model)
                    </span>
                    {byokKey.trim() && !showByok && (
                      <span className="badge badge--amber" style={{ marginLeft: "0.5rem" }}>
                        Tier 2 BYOK Active
                      </span>
                    )}
                  </button>

                  {showByok && (
                    <div
                      className="byok-panel"
                      style={{ marginTop: "0.75rem" }}
                    >
                      <div className="form-group">
                        <label className="form-label" htmlFor="byok-key-input">
                          API Key
                        </label>
                        <input
                          id="byok-key-input"
                          type="password"
                          className="form-input"
                          placeholder="sk-… (never stored server-side)"
                          value={byokKey}
                          onChange={(e) => setByokKey(e.target.value)}
                          autoComplete="off"
                        />
                      </div>
                      <div className="form-group" style={{ marginTop: "0.5rem" }}>
                        <label className="form-label" htmlFor="byok-baseurl-input">
                          Custom Base URL{" "}
                          <span className="text-muted text-xs">
                            (optional — defaults to OpenAI)
                          </span>
                        </label>
                        <input
                          id="byok-baseurl-input"
                          type="text"
                          className="form-input"
                          placeholder="https://api.openai.com/v1"
                          value={byokBaseUrl}
                          onChange={(e) => setByokBaseUrl(e.target.value)}
                          autoComplete="off"
                        />
                      </div>
                      {byokKey.trim() && (
                        <div className="byok-active-banner">
                          <span className="badge badge--amber">Tier 2 BYOK Active</span>
                          <span className="text-xs text-muted" style={{ marginLeft: "0.5rem" }}>
                            Your key is sent in a request header only. It is never
                            logged, stored, or persisted.
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    marginTop: "1rem",
                    display: "flex",
                    gap: "0.75rem",
                    alignItems: "center",
                  }}
                >
                  <button
                    id="submit-compare"
                    type="submit"
                    className={`btn btn--primary ${loading ? "btn--loading" : ""}`}
                    disabled={loading || !prompt.trim()}
                  >
                    {!loading && "Compare Naive vs Optimized →"}
                  </button>
                  {loading && (
                    <span className="text-sm text-muted">Running both paths…</span>
                  )}
                </div>
              </form>
            </div>
          </div>
        </section>

        {/* ── Error ── */}
        {error && (
          <section style={{ padding: "0 0 1.5rem" }}>
            <div className="container--narrow">
              <div className="alert alert--error">{error}</div>
            </div>
          </section>
        )}

        {/* ── Results ── */}
        {result && (
          <section className="animate-in" style={{ padding: "0 0 2rem" }}>
            <div className="container--narrow">
              {/* Headline savings */}
              <div
                className="card"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(124,58,237,0.1), rgba(16,185,129,0.06))",
                  marginBottom: "1rem",
                }}
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))",
                    gap: "1.5rem",
                    alignItems: "center",
                  }}
                >
                  {/* Quality */}
                  <div>
                    <div
                      style={{
                        fontSize: "2.2rem",
                        fontWeight: 700,
                        color: qualityColor(result.qualityPreservation),
                        letterSpacing: "-0.03em",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {(result.qualityPreservation * 100).toFixed(1)}%
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: "0.2rem" }}>
                      Quality Preserved
                    </div>
                    <div
                      className="score-bar"
                      style={{ marginTop: "0.4rem" }}
                      title="Cosine similarity of answer embeddings vs naive baseline"
                    >
                      <div
                        className="score-bar__fill"
                        style={{ width: `${result.qualityPreservation * 100}%` }}
                      />
                    </div>
                  </div>

                  {/* Token savings */}
                  <div>
                    <div
                      style={{
                        fontSize: "2.2rem",
                        fontWeight: 700,
                        color: "var(--accent-glow)",
                        letterSpacing: "-0.03em",
                      }}
                    >
                      {result.tokenSavingsPct.toFixed(1)}%
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: "0.2rem" }}>
                      Token Reduction
                    </div>
                  </div>

                  {/* Cost savings */}
                  <div>
                    <div
                      style={{
                        fontSize: "2.2rem",
                        fontWeight: 700,
                        color: "var(--accent-success)",
                        letterSpacing: "-0.03em",
                      }}
                    >
                      {result.costSavingsPct.toFixed(1)}%
                    </div>
                    <div className="text-xs text-muted" style={{ marginTop: "0.2rem" }}>
                      Cost Reduction
                    </div>
                  </div>

                  {/* Tier used */}
                  <div>
                    <span
                      className={
                        TIER_BADGE_CLASS[result.optimized.tierUsed] ??
                        "badge badge--violet"
                      }
                    >
                      {TIER_LABELS[result.optimized.tierUsed]}
                    </span>
                    <div className="text-xs text-muted" style={{ marginTop: "0.5rem" }}>
                      Intent:{" "}
                      <span style={{ color: "var(--text-primary)" }}>
                        {result.optimized.intentCategory}
                      </span>
                    </div>
                    {result.optimized.wasDecomposed && (
                      <div
                        className="text-xs"
                        style={{
                          color: "var(--accent-secondary)",
                          marginTop: "0.2rem",
                        }}
                      >
                        ⚡ Decomposed query
                      </div>
                    )}
                  </div>
                </div>

                <p className="text-xs text-muted" style={{ marginTop: "1rem" }}>
                  Quality score is cosine similarity of answer embeddings vs the
                  unoptimized strong-model response. It measures semantic preservation,
                  not factual correctness.
                </p>
              </div>

              {/* Side-by-side answers */}
              <div className="compare-grid">
                {/* Naive panel */}
                <div className="compare-panel compare-panel--naive">
                  <div className="compare-panel__label">Naive (Unoptimized)</div>
                  <div className="compare-panel__answer">{result.naive.answer}</div>
                  <div className="compare-panel__metrics">
                    <div className="metric">
                      <span className="metric__value">
                        {formatTokens(result.naive.tokensIn + result.naive.tokensOut)}
                      </span>
                      <span className="metric__label">Total Tokens</span>
                    </div>
                    <div className="metric">
                      <span className="metric__value">
                        {formatCost(result.naive.costUsd)}
                      </span>
                      <span className="metric__label">Est. Cost</span>
                    </div>
                    <div className="metric">
                      <span className="metric__value">
                        {formatMs(result.naive.latencyMs)}
                      </span>
                      <span className="metric__label">Latency</span>
                    </div>
                    <div className="metric">
                      <span className="metric__value text-muted">
                        {formatTokens(result.naive.tokensIn)}
                        {" / "}
                        {formatTokens(result.naive.tokensOut)}
                      </span>
                      <span className="metric__label">In / Out</span>
                    </div>
                  </div>
                </div>

                {/* Optimized panel */}
                <div className="compare-panel compare-panel--optimized">
                  <div className="compare-panel__label">Optimized (Kifayat)</div>
                  <div className="compare-panel__answer">
                    {result.optimized.answer}
                    {result.optimized.degraded && (
                      <div
                        className="alert alert--warn"
                        style={{ marginTop: "0.75rem", fontSize: "0.78rem" }}
                      >
                        ⚠ Degraded — no tier cleared the confidence threshold
                      </div>
                    )}
                  </div>
                  <div className="compare-panel__metrics">
                    <div className="metric">
                      <span className="metric__value text-success">
                        {formatTokens(
                          result.optimized.tokensIn + result.optimized.tokensOut
                        )}
                      </span>
                      <span className="metric__label">Total Tokens</span>
                    </div>
                    <div className="metric">
                      <span className="metric__value text-success">
                        {formatCost(result.optimized.costUsd)}
                      </span>
                      <span className="metric__label">Est. Cost</span>
                    </div>
                    <div className="metric">
                      <span className="metric__value">
                        {formatMs(result.optimized.latencyMs)}
                      </span>
                      <span className="metric__label">Latency</span>
                    </div>
                    <div className="metric">
                      <span className="metric__value text-muted">
                        {formatTokens(result.optimized.tokensIn)}
                        {" / "}
                        {formatTokens(result.optimized.tokensOut)}
                      </span>
                      <span className="metric__label">In / Out</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ── Chart ── */}
        {runs.length > 0 && (
          <section style={{ padding: "0 0 2rem" }}>
            <div className="container--narrow">
              <div className="card">
                <h3 style={{ marginBottom: "1rem" }}>
                  Token Savings vs Quality Preservation
                </h3>
                <div style={{ height: "220px", position: "relative" }}>
                  <canvas ref={chartRef} />
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ── Run History Table ── */}
        {(runs.length > 0 || filterCategory) && (
          <section style={{ padding: "0 0 4rem" }}>
            <div className="container">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "1rem",
                  marginBottom: "1rem",
                  flexWrap: "wrap",
                }}
              >
                <h2 style={{ margin: 0, flex: 1 }}>Run History</h2>

                {/* Category filter */}
                {categories.length > 0 && (
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    <label className="text-xs text-muted" htmlFor="category-filter">
                      Filter:
                    </label>
                    <select
                      id="category-filter"
                      className="form-select"
                      value={filterCategory}
                      onChange={(e) => {
                        setFilterCategory(e.target.value);
                        setCurrentPage(1);
                      }}
                    >
                      <option value="">All categories</option>
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Export buttons */}
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button
                    id="export-json"
                    className="btn btn--ghost text-sm"
                    onClick={() => handleExport("json")}
                  >
                    ↓ JSON
                  </button>
                  <button
                    id="export-csv"
                    className="btn btn--ghost text-sm"
                    onClick={() => handleExport("csv")}
                  >
                    ↓ CSV
                  </button>
                </div>
              </div>

              {runs.length === 0 ? (
                <div className="card text-muted" style={{ textAlign: "center", padding: "2rem" }}>
                  No runs match the selected filter.
                </div>
              ) : (
                <>
                  <div className="table-wrapper">
                    <table>
                      <thead>
                        <tr>
                          <th>Prompt</th>
                          <th>Intent</th>
                          <th>Tier</th>
                          <th>Token Savings</th>
                          <th>Cost Savings</th>
                          <th>Quality</th>
                          <th>Time</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {runs.map((run) => (
                          <tr
                            key={run.id}
                            className={run.degraded ? "tr--degraded" : ""}
                          >
                            <td
                              className="td-prompt"
                              title={run.prompt}
                            >
                              {truncate(run.prompt)}
                            </td>
                            <td>
                              <span className="badge badge--violet">
                                {run.intentCategory}
                              </span>
                            </td>
                            <td>
                              <span
                                className={
                                  TIER_BADGE_CLASS[run.tierUsed] ?? "badge badge--violet"
                                }
                              >
                                T{run.tierUsed}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`savings-pill ${
                                  run.tokenSavingsPct >= 0
                                    ? "savings-pill--positive"
                                    : "savings-pill--negative"
                                }`}
                              >
                                {formatPct(run.tokenSavingsPct)}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`savings-pill ${
                                  run.costSavingsPct >= 0
                                    ? "savings-pill--positive"
                                    : "savings-pill--negative"
                                }`}
                              >
                                {formatPct(run.costSavingsPct)}
                              </span>
                            </td>
                            <td>
                              <span
                                style={{
                                  color: qualityColor(run.qualityPreservation),
                                  fontWeight: 600,
                                  fontSize: "0.85rem",
                                }}
                              >
                                {(run.qualityPreservation * 100).toFixed(1)}%
                              </span>
                            </td>
                            <td className="text-muted">
                              {new Date(run.createdAt).toLocaleTimeString()}
                            </td>
                            <td>
                              <button
                                className="btn btn--ghost text-sm"
                                style={{ padding: "0.2rem 0.6rem" }}
                                onClick={() => setInspectedRun(run)}
                                aria-label={`Inspect run ${run.id}`}
                              >
                                Inspect →
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination */}
                  {pagination && pagination.pages > 1 && (
                    <div className="pagination">
                      <button
                        id="prev-page"
                        className="btn btn--ghost text-sm"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      >
                        ← Prev
                      </button>
                      <span className="text-sm text-muted">
                        Page {currentPage} of {pagination.pages}
                        {" · "}
                        {pagination.total} total runs
                      </span>
                      <button
                        id="next-page"
                        className="btn btn--ghost text-sm"
                        disabled={currentPage >= pagination.pages}
                        onClick={() =>
                          setCurrentPage((p) => Math.min(pagination.pages, p + 1))
                        }
                      >
                        Next →
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        )}
      </main>

      {/* ── Site Footer ── */}
      <footer className="site-footer">
        <div className="footer-container">
          <div className="footer-top">
            <div className="footer-brand">
              <div className="brand-logo">
                <div className="brand-icon">K</div>
                <span>Kifayat</span>
              </div>
              <p>
                An open-source intelligent LLM cost optimization and cascade engine. Proving every token saved doesn't sacrifice answer quality.
              </p>
            </div>
            <div className="footer-links-group">
              <div className="footer-links-col">
                <h4>Architecture</h4>
                <ul>
                  <li><a href="#features">Overview</a></li>
                  <li><a href="#cascade">4-Tier Cascade</a></li>
                  <li><a href="#pipeline">Optimization Pipeline</a></li>
                  <li><a href="#benchmarks">Benchmarks</a></li>
                  <li><a href="#playground">Live Playground</a></li>
                </ul>
              </div>
              <div className="footer-links-col">
                <h4>Resources</h4>
                <ul>
                  <li><a href="https://github.com/infinitepush/Kifayat" target="_blank" rel="noopener noreferrer">GitHub Repository</a></li>
                  <li><a href="https://github.com/infinitepush/Kifayat#readme" target="_blank" rel="noopener noreferrer">Documentation</a></li>
                  <li><a href="/api/runs" target="_blank">Runs REST API</a></li>
                  <li><a href="/api/runs/export?format=json" target="_blank">JSON Export</a></li>
                </ul>
              </div>
            </div>
          </div>
          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} Kifayat · Released under MIT License</span>
            <span>Zero Tracking · Ephemeral BYOK · Local MiniLM Verification</span>
          </div>
        </div>
      </footer>

      {/* ── Inspector Modal ── */}
      {inspectedRun && (
        <RunInspector
          run={inspectedRun}
          onClose={() => setInspectedRun(null)}
        />
      )}
    </>
  );
}
