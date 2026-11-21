"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Chart, registerables } from "chart.js";
import Link from "next/link";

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
  0: "badge badge--teal",
  1: "badge badge--green",
  2: "badge badge--gold",
  3: "badge badge--slate",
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
          <section className="inspector-section">
            <div className="inspector-section__label">Prompt</div>
            <div className="inspector-code">{run.prompt}</div>
          </section>

          <section className="inspector-section">
            <div className="inspector-section__label">Classification & Routing</div>
            <div className="inspector-row-grid">
              <div className="inspector-kv">
                <span className="inspector-kv__key">Intent</span>
                <span className="inspector-kv__val">
                  <span className="badge badge--slate">{run.intentCategory}</span>
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Tier Used</span>
                <span className="inspector-kv__val">
                  <span className={TIER_BADGE_CLASS[run.tierUsed] ?? "badge badge--slate"}>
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
                  {run.wasDecomposed ? `Yes (${run.subtaskCount} subtasks)` : "No"}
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
                    ? formatPct(((run.naiveTokensIn - run.optimizedTokensIn) / run.naiveTokensIn) * 100)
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
                <span>{formatTokens(run.naiveTokensIn + run.naiveTokensOut)}</span>
                <span>{formatTokens(run.optimizedTokensIn + run.optimizedTokensOut)}</span>
                <span
                  style={{
                    color: run.tokenSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)",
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
                    color: run.costSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)",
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
              <div className="score-bar" style={{ flex: 1 }} title="Cosine similarity of answer embeddings vs naive baseline">
                <div className="score-bar__fill" style={{ width: `${run.qualityPreservation * 100}%` }} />
              </div>
            </div>
            <p className="text-xs text-muted">
              Cosine similarity of answer embeddings vs the unoptimized strong-model response.
              Measures semantic preservation, not factual correctness.
            </p>
          </section>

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

// ─── Engine Page ──────────────────────────────────────────────────────────

export default function EnginePage() {
  const [prompt, setPrompt] = useState("");
  const [byokKey, setByokKey] = useState("");
  const [byokBaseUrl, setByokBaseUrl] = useState("");
  const [showByok, setShowByok] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [filterCategory, setFilterCategory] = useState<string>("");
  const [inspectedRun, setInspectedRun] = useState<RunRecord | null>(null);

  const chartRef = useRef<HTMLCanvasElement>(null);
  const chartInstance = useRef<Chart | null>(null);

  // ── Load private runs from browser localStorage on mount ────────────────
  useEffect(() => {
    try {
      const saved = localStorage.getItem("kifayat_user_runs");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setRuns(parsed);
        }
      }
    } catch {
      // Ignore JSON error
    }
  }, []);

  // Compute derived state
  const categories = Array.from(
    new Set(runs.map((r) => r.intentCategory).filter(Boolean))
  );

  const filteredRuns = filterCategory
    ? runs.filter((r) => r.intentCategory === filterCategory)
    : runs;

  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(filteredRuns.length / pageSize));
  const paginatedRuns = filteredRuns.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const aggregates: AggregateStats | null =
    runs.length > 0
      ? {
          totalRuns: runs.length,
          avgTokenSavingsPct:
            runs.reduce((acc, r) => acc + r.tokenSavingsPct, 0) / runs.length,
          avgCostSavingsPct:
            runs.reduce((acc, r) => acc + r.costSavingsPct, 0) / runs.length,
          avgQualityPreservation:
            runs.reduce((acc, r) => acc + r.qualityPreservation, 0) / runs.length,
        }
      : null;

  useEffect(() => {
    if (!chartRef.current) return;
    if (runs.length === 0) {
      if (chartInstance.current) {
        chartInstance.current.destroy();
        chartInstance.current = null;
      }
      return;
    }

    const chartRuns = runs.slice(0, 15).reverse();
    const labels = chartRuns.map((_, i) => `Run ${i + 1}`);
    const tokenData = chartRuns.map((r) => r.tokenSavingsPct);
    const qualityData = chartRuns.map((r) => r.qualityPreservation * 100);

    if (chartInstance.current) chartInstance.current.destroy();

    chartInstance.current = new Chart(chartRef.current, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Token Savings %",
            data: tokenData,
            backgroundColor: "rgba(192, 157, 73, 0.4)",
            borderColor: "rgba(192, 157, 73, 0.9)",
            borderWidth: 1,
            borderRadius: 4,
            yAxisID: "y",
          },
          {
            label: "Quality Preservation %",
            data: qualityData,
            backgroundColor: "rgba(61, 122, 111, 0.15)",
            borderColor: "rgba(61, 122, 111, 0.85)",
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
              color: "#9b8f80",
              font: { family: "Inter", size: 12 },
              boxWidth: 12,
            },
          },
          tooltip: {
            backgroundColor: "rgba(14, 12, 10, 0.95)",
            borderColor: "rgba(192, 157, 73, 0.3)",
            borderWidth: 1,
            titleColor: "#f0ece4",
            bodyColor: "#9b8f80",
            callbacks: {
              label: (ctx) => `${ctx.dataset.label}: ${(ctx.parsed.y ?? 0).toFixed(1)}%`,
            },
          },
        },
        scales: {
          x: {
            grid: { color: "rgba(255,255,255,0.03)" },
            ticks: { color: "#4a4440", font: { size: 11 } },
          },
          y: {
            min: 0,
            max: 100,
            grid: { color: "rgba(255,255,255,0.03)" },
            ticks: {
              color: "#4a4440",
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (byokKey.trim()) headers["X-BYOK-Key"] = byokKey.trim();
      if (byokBaseUrl.trim()) headers["X-BYOK-BaseURL"] = byokBaseUrl.trim();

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

      // Create new private run record
      const newRun: RunRecord = data.run ?? {
        id: `run_${Date.now()}`,
        createdAt: new Date().toISOString(),
        prompt,
        naiveTokensIn: data.naive.tokensIn,
        naiveTokensOut: data.naive.tokensOut,
        naiveCostUsd: data.naive.costUsd,
        naiveLatencyMs: data.naive.latencyMs,
        naiveAnswer: data.naive.answer,
        optimizedTokensIn: data.optimized.tokensIn,
        optimizedTokensOut: data.optimized.tokensOut,
        optimizedCostUsd: data.optimized.costUsd,
        optimizedLatencyMs: data.optimized.latencyMs,
        optimizedAnswer: data.optimized.answer,
        tierUsed: data.optimized.tierUsed,
        intentCategory: data.optimized.intentCategory,
        wasDecomposed: data.optimized.wasDecomposed,
        subtaskCount: 1,
        degraded: data.optimized.degraded,
        routingConfidence: 0.9,
        qualityPreservation: data.qualityPreservation,
        tokenSavingsPct: data.tokenSavingsPct,
        costSavingsPct: data.costSavingsPct,
      };

      setRuns((prev) => {
        const next = [newRun, ...prev];
        try {
          localStorage.setItem("kifayat_user_runs", JSON.stringify(next.slice(0, 200)));
        } catch {
          // Ignore
        }
        return next;
      });

      setCurrentPage(1);
      setFilterCategory("");
    } catch {
      setError("Network error — check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleClearHistory = () => {
    if (typeof window !== "undefined" && window.confirm("Clear your private run history from this browser?")) {
      try {
        localStorage.removeItem("kifayat_user_runs");
      } catch {}
      setRuns([]);
      setCurrentPage(1);
      setFilterCategory("");
    }
  };

  const handleExport = (format: "json" | "csv") => {
    const dataToExport = filterCategory
      ? runs.filter((r) => r.intentCategory === filterCategory)
      : runs;

    if (dataToExport.length === 0) return;

    if (format === "json") {
      const blob = new Blob([JSON.stringify(dataToExport, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kifayat-history-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const headers = [
        "ID",
        "Date",
        "Prompt",
        "Intent",
        "Tier",
        "NaiveTokens",
        "OptimizedTokens",
        "TokenSavingsPct",
        "CostSavingsPct",
        "QualityPreservation",
      ];
      const rows = dataToExport.map((r) => [
        r.id,
        new Date(r.createdAt).toISOString(),
        `"${r.prompt.replace(/"/g, '""')}"`,
        r.intentCategory,
        r.tierUsed,
        r.naiveTokensIn + r.naiveTokensOut,
        r.optimizedTokensIn + r.optimizedTokensOut,
        r.tokenSavingsPct.toFixed(1),
        r.costSavingsPct.toFixed(1),
        (r.qualityPreservation * 100).toFixed(1),
      ]);
      const csvContent = [headers.join(","), ...rows.map((row) => row.join(","))].join("\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `kifayat-history-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  return (
    <>
      {/* ── Engine Navbar ── */}
      <header className="eng-nav">
        <div className="eng-nav__inner">
          <Link href="/" className="lp-logo">
            <span className="lp-logo__mark">K</span>
            <span className="lp-logo__name">Kifayat</span>
            <span className="lp-logo__tag">Engine</span>
          </Link>

          <nav className="eng-nav__links">
            <a
              href="https://github.com/infinitepush/Kifayat"
              className="lp-nav__link"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
            </a>
            <Link href="/" className="lp-nav__link">← Back to Home</Link>
          </nav>
        </div>
      </header>

      <main className="eng-main">
        {/* ── Page Title ── */}
        <div className="eng-title-row">
          <div>
            <h1 className="eng-title">Live Optimization Engine</h1>
            <p className="eng-subtitle">
              Run any prompt through Kifayat&apos;s 4-tier cascade and compare it against a naive frontier baseline.
            </p>
          </div>
        </div>

        {/* ── Aggregate Stats ── */}
        {aggregates && aggregates.totalRuns > 0 && (
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-card__value">{aggregates.totalRuns}</div>
              <div className="stat-card__label">Validated Runs</div>
            </div>
            <div className="stat-card">
              <div className="stat-card__value">{aggregates.avgTokenSavingsPct.toFixed(1)}%</div>
              <div className="stat-card__label">Avg Token Savings</div>
            </div>
            <div className="stat-card">
              <div className="stat-card__value">{aggregates.avgCostSavingsPct.toFixed(1)}%</div>
              <div className="stat-card__label">Avg Cost Savings</div>
            </div>
            <div className="stat-card">
              <div className="stat-card__value">{(aggregates.avgQualityPreservation * 100).toFixed(1)}%</div>
              <div className="stat-card__label">Avg Quality Score</div>
            </div>
          </div>
        )}

        {/* ── Compare Form ── */}
        <div className="card card--glow" style={{ marginBottom: "2rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.5rem" }}>
            <h2 style={{ margin: 0 }}>Try it live</h2>
            <span className="text-xs text-muted">Real-time side-by-side execution</span>
          </div>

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
              <label className="form-label" htmlFor="prompt-input">Your prompt</label>
              <textarea
                id="prompt-input"
                className="form-textarea"
                rows={4}
                placeholder="Ask anything — math, code, summarization, general Q&A…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </div>

            <div style={{ marginTop: "0.75rem" }}>
              <button
                type="button"
                id="byok-toggle"
                className="btn btn--ghost text-sm"
                onClick={() => setShowByok((v) => !v)}
              >
                {showByok ? "▾" : "▸"} BYOK API Key{" "}
                <span className="text-muted">(optional — enables Tier 2 strong model)</span>
                {byokKey.trim() && !showByok && (
                  <span className="badge badge--gold" style={{ marginLeft: "0.5rem" }}>Tier 2 BYOK Active</span>
                )}
              </button>

              {showByok && (
                <div className="byok-panel" style={{ marginTop: "0.75rem" }}>
                  <div className="form-group">
                    <label className="form-label" htmlFor="byok-key-input">API Key</label>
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
                      <span className="text-muted text-xs">(optional — defaults to OpenAI)</span>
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
                      <span className="badge badge--gold">Tier 2 BYOK Active</span>
                      <span className="text-xs text-muted" style={{ marginLeft: "0.5rem" }}>
                        Your key is sent in a request header only. It is never logged, stored, or persisted.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div style={{ marginTop: "1rem", display: "flex", gap: "0.75rem", alignItems: "center" }}>
              <button
                id="submit-compare"
                type="submit"
                className={`btn btn--primary ${loading ? "btn--loading" : ""}`}
                disabled={loading || !prompt.trim()}
              >
                {!loading && "Compare Naive vs Optimized →"}
              </button>
              {loading && <span className="text-sm text-muted">Running both paths…</span>}
            </div>
          </form>
        </div>

        {/* ── Error ── */}
        {error && (
          <div className="error-banner" style={{ marginBottom: "1.5rem" }}>
            <strong>Error:</strong> {error}
          </div>
        )}

        {/* ── Results ── */}
        {result && (
          <div className="results-wrapper" style={{ marginBottom: "2rem" }}>
            {/* Savings summary */}
            <div className="savings-banner">
              <div className="savings-item">
                <div className="savings-item__val" style={{ color: result.tokenSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)" }}>
                  {formatPct(result.tokenSavingsPct)}
                </div>
                <div className="savings-item__lbl">Token Savings</div>
              </div>
              <div className="savings-item">
                <div className="savings-item__val" style={{ color: result.costSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)" }}>
                  {formatPct(result.costSavingsPct)}
                </div>
                <div className="savings-item__lbl">Cost Savings</div>
              </div>
              <div className="savings-item">
                <div className="savings-item__val" style={{ color: qualityColor(result.qualityPreservation) }}>
                  {(result.qualityPreservation * 100).toFixed(1)}%
                </div>
                <div className="savings-item__lbl">Quality Preserved</div>
              </div>
              <div className="savings-item">
                <div className="savings-item__val">
                  <span className={TIER_BADGE_CLASS[result.optimized.tierUsed] ?? "badge badge--slate"}>
                    {TIER_LABELS[result.optimized.tierUsed]}
                  </span>
                </div>
                <div className="savings-item__lbl">Tier Used</div>
              </div>
            </div>

            {/* Side-by-side */}
            <div className="compare-grid" style={{ marginTop: "1rem" }}>
              <div className="compare-panel compare-panel--naive">
                <div className="compare-panel__label">Naive (Unoptimized)</div>
                <div className="compare-panel__answer">{result.naive.answer}</div>
                <div className="compare-panel__metrics">
                  <div className="metric">
                    <div className="metric__value">{formatTokens(result.naive.tokensIn + result.naive.tokensOut)}</div>
                    <div className="metric__label">Total Tokens</div>
                  </div>
                  <div className="metric">
                    <div className="metric__value">{formatCost(result.naive.costUsd)}</div>
                    <div className="metric__label">Est. Cost</div>
                  </div>
                  <div className="metric">
                    <div className="metric__value">{formatMs(result.naive.latencyMs)}</div>
                    <div className="metric__label">Latency</div>
                  </div>
                  <div className="metric">
                    <div className="metric__value">{formatTokens(result.naive.tokensIn)}</div>
                    <div className="metric__label">Tokens In</div>
                  </div>
                </div>
              </div>

              <div className="compare-panel compare-panel--optimized">
                <div className="compare-panel__label">Optimized (Kifayat)</div>
                <div className="compare-panel__answer">{result.optimized.answer}</div>
                <div className="compare-panel__metrics">
                  <div className="metric">
                    <div className="metric__value">{formatTokens(result.optimized.tokensIn + result.optimized.tokensOut)}</div>
                    <div className="metric__label">Total Tokens</div>
                  </div>
                  <div className="metric">
                    <div className="metric__value">{formatCost(result.optimized.costUsd)}</div>
                    <div className="metric__label">Est. Cost</div>
                  </div>
                  <div className="metric">
                    <div className="metric__value">{formatMs(result.optimized.latencyMs)}</div>
                    <div className="metric__label">Latency</div>
                  </div>
                  <div className="metric">
                    <div className="metric__value">{result.optimized.intentCategory}</div>
                    <div className="metric__label">Intent</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Chart ── */}
        {runs.length > 0 && (
          <div className="card" style={{ marginBottom: "2rem" }}>
            <h3 style={{ marginBottom: "1rem" }}>Token Savings vs Quality (Last 15 Runs)</h3>
            <div style={{ height: "280px" }}>
              <canvas ref={chartRef} />
            </div>
          </div>
        )}

        {/* ── Run History ── */}
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem", flexWrap: "wrap", gap: "0.75rem" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
              <h3 style={{ margin: 0 }}>Run History</h3>
              <span className="badge badge--slate text-xs" style={{ fontWeight: 500 }}>
                🔒 Private to your browser
              </span>
            </div>
            <div style={{ display: "flex", gap: "0.5rem", alignItems: "center", flexWrap: "wrap" }}>
              {categories.length > 0 && (
                <select
                  className="form-input"
                  style={{ width: "auto", padding: "0.4rem 0.75rem", fontSize: "0.8rem" }}
                  value={filterCategory}
                  onChange={(e) => { setFilterCategory(e.target.value); setCurrentPage(1); }}
                >
                  <option value="">All Categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              )}
              {runs.length > 0 && (
                <>
                  <button className="btn btn--ghost text-sm" onClick={() => handleExport("json")}>Export JSON</button>
                  <button className="btn btn--ghost text-sm" onClick={() => handleExport("csv")}>Export CSV</button>
                  <button
                    className="btn btn--ghost text-sm"
                    style={{ color: "var(--accent-danger)" }}
                    onClick={handleClearHistory}
                    title="Clear history from this browser"
                  >
                    Clear History
                  </button>
                </>
              )}
            </div>
          </div>

          {runs.length === 0 ? (
            <p className="text-muted text-sm" style={{ textAlign: "center", padding: "2rem 0" }}>
              No runs in this browser yet. Submit a prompt above to see your private history.
            </p>
          ) : (
            <>
              <div style={{ overflowX: "auto" }}>
                <table className="runs-table">
                  <thead>
                    <tr>
                      <th>Prompt</th>
                      <th>Intent</th>
                      <th>Tier</th>
                      <th>Token Savings</th>
                      <th>Cost Savings</th>
                      <th>Quality</th>
                      <th>Date</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedRuns.map((run) => (
                      <tr key={run.id} className={run.degraded ? "run-row--degraded" : ""}>
                        <td className="run-prompt-cell">{truncate(run.prompt, 60)}</td>
                        <td><span className="badge badge--slate">{run.intentCategory}</span></td>
                        <td><span className={TIER_BADGE_CLASS[run.tierUsed] ?? "badge badge--slate"}>{TIER_LABELS[run.tierUsed]}</span></td>
                        <td style={{ color: run.tokenSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)", fontVariantNumeric: "tabular-nums" }}>
                          {formatPct(run.tokenSavingsPct)}
                        </td>
                        <td style={{ color: run.costSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)", fontVariantNumeric: "tabular-nums" }}>
                          {formatPct(run.costSavingsPct)}
                        </td>
                        <td style={{ color: qualityColor(run.qualityPreservation), fontVariantNumeric: "tabular-nums" }}>
                          {(run.qualityPreservation * 100).toFixed(1)}%
                        </td>
                        <td className="text-muted text-xs">{new Date(run.createdAt).toLocaleDateString()}</td>
                        <td>
                          <button className="btn btn--ghost text-xs" onClick={() => setInspectedRun(run)}>
                            Inspect →
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalPages > 1 && (
                <div className="pagination">
                  <button className="btn btn--ghost text-sm" disabled={currentPage <= 1} onClick={() => setCurrentPage((p) => p - 1)}>
                    ← Prev
                  </button>
                  <span className="text-muted text-sm">
                    Page {currentPage} of {totalPages} · {filteredRuns.length} runs
                  </span>
                  <button className="btn btn--ghost text-sm" disabled={currentPage >= totalPages} onClick={() => setCurrentPage((p) => p + 1)}>
                    Next →
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* ── Inspector Modal ── */}
      {inspectedRun && <RunInspector run={inspectedRun} onClose={() => setInspectedRun(null)} />}
    </>
  );
}
