"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BYOK_PRESETS } from "@/lib/engine/byok";
import type { ByokProvider } from "@/lib/engine/types";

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
    tier0Source?: "cache" | "arithmetic";
    complexity?: { level: "low" | "medium" | "high"; score: number; signals: string[] };
    selectedModel?: string;
    routingReason?: string;
    cacheHit?: boolean;
    intentCategory: string;
    wasDecomposed: boolean;
    degraded: boolean;
  };
  qualityPreservation: number;
  tokenSavingsPct: number | null;
  costSavingsPct: number | null;
  savingsValid?: boolean;
  savingsInvalidReason?: string;
}

interface RunRecord {
  id: string;
  createdAt: string;
  prompt: string;
  naiveModel?: string | null;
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
  tier0Source?: "cache" | "arithmetic";
  complexity?: { level: "low" | "medium" | "high"; score: number; signals: string[] };
  selectedModel?: string;
  routingReason?: string;
  intentCategory: string;
  wasDecomposed: boolean;
  subtaskCount: number;
  degraded: boolean;
  routingConfidence: number;
  qualityPreservation: number;
  tokenSavingsPct: number | null;
  costSavingsPct: number | null;
  savingsValid?: boolean;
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

function getTierLabel(tierUsed: number, tier0Source?: "cache" | "arithmetic"): string {
  if (tierUsed === 0) {
    return tier0Source === "cache" ? "Tier 0 · Cache Hit" : "Tier 0 · Heuristic";
  }
  return TIER_LABELS[tierUsed] ?? `Tier ${tierUsed}`;
}

function getTierModelLabel(tierUsed: number, tier0Source?: "cache" | "arithmetic"): string {
  if (tierUsed === 0) {
    return tier0Source === "cache"
      ? "Exact-match cache (no API call)"
      : "Local heuristic (no API call)";
  }
  return TIER_MODEL_LABELS[tierUsed] ?? "Unknown";
}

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

function formatPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "N/A";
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
    if (run.tierUsed === 0) {
      return [run.tier0Source === "cache" ? "Tier 0 (Exact-Match Cache Hit)" : "Tier 0 (Heuristic)"];
    }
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
                    {getTierLabel(run.tierUsed, run.tier0Source)}
                  </span>
                </span>
              </div>
              <div className="inspector-kv">
                <span className="inspector-kv__key">Model</span>
                <span className="inspector-kv__val text-muted">
                  {run.selectedModel ?? getTierModelLabel(run.tierUsed, run.tier0Source)}
                </span>
              </div>
              {run.complexity && (
                <div className="inspector-kv">
                  <span className="inspector-kv__key">Complexity</span>
                  <span className="inspector-kv__val">
                    <span className="badge badge--slate" style={{ textTransform: "uppercase" }}>
                      {run.complexity.level} ({run.complexity.score.toFixed(2)})
                    </span>
                    {run.complexity.signals.length > 0 && (
                      <span className="text-xs text-muted" style={{ marginLeft: "0.5rem" }}>
                        {run.complexity.signals.join(", ")}
                      </span>
                    )}
                  </span>
                </div>
              )}
              {run.routingReason && (
                <div className="inspector-kv">
                  <span className="inspector-kv__key">Routing Reason</span>
                  <span className="inspector-kv__val text-muted">{run.routingReason}</span>
                </div>
              )}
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
                    color: run.tokenSavingsPct === null ? "var(--text-muted)" : run.tokenSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)",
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
                    color: run.costSavingsPct === null ? "var(--text-muted)" : run.costSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)",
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
  const router = useRouter();
  const [authUser, setAuthUser] = useState<{ id: string; email: string; name: string | null } | null>(null);
  const [prompt, setPrompt] = useState("");
  const [byokProvider, setByokProvider] = useState<ByokProvider>("groq");
  const [byokKey, setByokKey] = useState("");
  const [showByokKey, setShowByokKey] = useState(false);
  const [byokBaseUrl, setByokBaseUrl] = useState(BYOK_PRESETS.groq.baseUrl);
  const [byokModel, setByokModel] = useState(BYOK_PRESETS.groq.defaultModel);
  const [forceTier2, setForceTier2] = useState(false);
  const [showByok, setShowByok] = useState(false);
  const [loading, setLoading] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [result, setResult] = useState<CompareResult | null>(null);
  const [lastRun, setLastRun] = useState<RunRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [legacyBrowserCount, setLegacyBrowserCount] = useState(0);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.user) setAuthUser(d.user);
      })
      .catch(() => {});

    try {
      const saved = localStorage.getItem("kifayat_user_runs");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLegacyBrowserCount(parsed.length);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loading) return;

    setLoading(true);
    setError(null);
    setResult(null);
    setLastRun(null);

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (authUser && byokKey.trim()) {
        headers["X-BYOK-Key"] = byokKey.trim();
        headers["X-BYOK-Provider"] = byokProvider;
        if (byokBaseUrl.trim()) headers["X-BYOK-BaseURL"] = byokBaseUrl.trim();
        if (byokModel.trim()) headers["X-BYOK-Model"] = byokModel.trim();
      }

      const res = await fetch("/api/compare", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt,
          forceTier2: Boolean(authUser && byokKey.trim() && forceTier2),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Request failed");
        return;
      }

      setResult(data as CompareResult);
      if (data.run) {
        setLastRun(data.run as RunRecord);
      }
    } catch {
      setError("Network error — check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleContinueInWorkspace = async () => {
    if (!result || continuing) return;
    setContinuing(true);
    try {
      const res = await fetch("/api/conversations/from-demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: lastRun?.id,
          prompt: lastRun?.prompt ?? prompt,
          optimizedAnswer: result.optimized.answer,
          tierUsed: result.optimized.tierUsed,
          tier0Source: result.optimized.tier0Source,
          intentCategory: result.optimized.intentCategory,
          complexityLevel: result.optimized.complexity?.level,
          complexityScore: result.optimized.complexity?.score,
          selectedModel: result.optimized.selectedModel,
          routingReason: result.optimized.routingReason,
          degraded: result.optimized.degraded,
          optimizedTokensIn: result.optimized.tokensIn,
          optimizedTokensOut: result.optimized.tokensOut,
          optimizedCostUsd: result.optimized.costUsd,
          optimizedLatencyMs: result.optimized.latencyMs,
          naiveModel: lastRun?.naiveModel,
          naiveTokensIn: result.naive.tokensIn,
          naiveTokensOut: result.naive.tokensOut,
          naiveCostUsd: result.naive.costUsd,
          naiveLatencyMs: result.naive.latencyMs,
          naiveAnswer: result.naive.answer,
          qualityPreservation: result.qualityPreservation,
          tokenSavingsPct: result.tokenSavingsPct,
          costSavingsPct: result.costSavingsPct,
          savingsValid: result.savingsValid,
          savingsInvalidReason: result.savingsInvalidReason,
        }),
      });
      const data = await res.json();
      if (res.ok && data.conversationId) {
        router.push(`/workspace?conversationId=${data.conversationId}&messageId=${data.messageId}`);
      } else {
        setError(data?.error || "Could not open conversation in workspace.");
      }
    } finally {
      setContinuing(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthUser(null);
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
            <Link href="/" className="lp-nav__link">Home</Link>
            {authUser ? (
              <>
                <Link href="/workspace" className="lp-nav__link">Workspace</Link>
                <Link href="/workspace?view=runs" className="lp-nav__link">All Runs</Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="lp-nav__link"
                  style={{ background: "transparent", border: "none", cursor: "pointer" }}
                >
                  Sign Out
                </button>
              </>
            ) : (
              <>
                <Link href="/login" className="lp-nav__link">Sign In</Link>
                <Link href="/register" className="lp-nav__link">Create Account</Link>
                <a
                  href="https://github.com/infinitepush/Kifayat"
                  className="lp-nav__link"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub
                </a>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="eng-main">
        {/* ── Page Title ── */}
        <div className="eng-title-row">
          <div>
            <h1 className="eng-title">Public Optimization Demo</h1>
            <p className="eng-subtitle">
              Test Kifayat&apos;s 4-tier adaptive cascade side-by-side against a naive frontier baseline.
              {authUser
                ? " Save or continue any comparison directly in your private Workspace."
                : " Anonymous demo requests are rate-limited; sign in to save persistent conversations and run history."}
            </p>
          </div>
        </div>

        {legacyBrowserCount > 0 && (
          <div className="card" style={{ marginBottom: "1.25rem", borderColor: "rgba(192, 157, 73, 0.35)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.75rem" }}>
              <span className="text-sm">
                You have <strong>{legacyBrowserCount}</strong> legacy browser-local run(s). Sign in and visit{" "}
                <Link href="/workspace?view=runs" style={{ color: "var(--accent-glow)" }}>Workspace → All Runs</Link>{" "}
                to import, export, or clear them safely.
              </span>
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

            {authUser ? (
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
                    <span className="badge badge--gold" style={{ marginLeft: "0.5rem" }}>
                      Tier 2 BYOK Active · {BYOK_PRESETS[byokProvider].label} · {byokModel || "No model"}
                    </span>
                  )}
                </button>

                {showByok && (
                  <div className="byok-panel" style={{ marginTop: "0.75rem" }}>
                    <div className="form-group">
                      <label className="form-label" htmlFor="byok-provider-select">Provider</label>
                      <select
                        id="byok-provider-select"
                        className="form-input"
                        value={byokProvider}
                        onChange={(e) => {
                          const nextProv = e.target.value as ByokProvider;
                          const prevDefault = BYOK_PRESETS[byokProvider].defaultModel;
                          const nextPreset = BYOK_PRESETS[nextProv];
                          setByokProvider(nextProv);
                          setByokBaseUrl(nextPreset.baseUrl);
                          if (!byokModel.trim() || byokModel === prevDefault) {
                            setByokModel(nextPreset.defaultModel);
                          }
                        }}
                      >
                        <option value="groq">Groq</option>
                        <option value="openai">OpenAI</option>
                        <option value="openrouter">OpenRouter</option>
                        <option value="custom">Custom OpenAI-Compatible</option>
                      </select>
                    </div>
                    <div className="form-group" style={{ marginTop: "0.5rem" }}>
                      <label className="form-label" htmlFor="byok-key-input">API Key</label>
                      <div style={{ display: "flex", gap: "0.5rem" }}>
                        <input
                          id="byok-key-input"
                          type={showByokKey ? "text" : "password"}
                          className="form-input"
                          placeholder="sk-… / gsk_… (never stored server-side)"
                          value={byokKey}
                          onChange={(e) => setByokKey(e.target.value)}
                          autoComplete="off"
                        />
                        <button
                          type="button"
                          className="btn btn--ghost text-xs"
                          onClick={() => setShowByokKey((v) => !v)}
                        >
                          {showByokKey ? "Hide" : "Show"}
                        </button>
                      </div>
                    </div>
                    <div className="form-group" style={{ marginTop: "0.5rem" }}>
                      <label className="form-label" htmlFor="byok-baseurl-input">
                        Base URL
                      </label>
                      <input
                        id="byok-baseurl-input"
                        type="text"
                        className="form-input"
                        placeholder="https://api.groq.com/openai/v1"
                        value={byokBaseUrl}
                        onChange={(e) => setByokBaseUrl(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                    <div className="form-group" style={{ marginTop: "0.5rem" }}>
                      <label className="form-label" htmlFor="byok-model-input">
                        Model ID
                      </label>
                      <input
                        id="byok-model-input"
                        type="text"
                        className="form-input"
                        placeholder={BYOK_PRESETS[byokProvider].modelPlaceholder}
                        value={byokModel}
                        onChange={(e) => setByokModel(e.target.value)}
                        autoComplete="off"
                      />
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.65rem", flexWrap: "wrap", gap: "0.5rem" }}>
                      <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", fontSize: "0.8rem", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={forceTier2}
                          onChange={(e) => setForceTier2(e.target.checked)}
                        />
                        Force Tier 2 (direct BYOK test)
                      </label>
                      <button
                        type="button"
                        className="btn btn--ghost text-xs"
                        onClick={() => {
                          setByokKey("");
                          setShowByokKey(false);
                          setByokProvider("groq");
                          setByokBaseUrl(BYOK_PRESETS.groq.baseUrl);
                          setByokModel(BYOK_PRESETS.groq.defaultModel);
                          setForceTier2(false);
                        }}
                      >
                        Reset BYOK
                      </button>
                    </div>
                    {byokKey.trim() && (
                      <div className="byok-active-banner" style={{ marginTop: "0.6rem" }}>
                        <span className="badge badge--gold">
                          Tier 2 BYOK Active · {BYOK_PRESETS[byokProvider].label} · {byokModel || "No model"}
                        </span>
                        <span className="text-xs text-muted" style={{ marginLeft: "0.5rem" }}>
                          Your key is sent in a request header only. It is never logged, stored, or persisted.
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted" style={{ marginTop: "0.75rem" }}>
                Public demo mode uses the free-tier cascade. <Link href="/login" style={{ color: "var(--accent-glow)" }}>Sign in</Link> to use private BYOK keys and persistent conversations.
              </p>
            )}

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
                <div className="savings-item__val" style={{ color: result.tokenSavingsPct === null ? "var(--text-muted)" : result.tokenSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)" }}>
                  {formatPct(result.tokenSavingsPct)}
                </div>
                <div className="savings-item__lbl">Token Savings</div>
              </div>
              <div className="savings-item">
                <div className="savings-item__val" style={{ color: result.costSavingsPct === null ? "var(--text-muted)" : result.costSavingsPct >= 0 ? "var(--accent-success)" : "var(--accent-danger)" }}>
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
                    {getTierLabel(result.optimized.tierUsed, result.optimized.tier0Source)}
                  </span>
                </div>
                <div className="savings-item__lbl">
                  {result.optimized.tierUsed === 0 && result.optimized.tier0Source === "cache"
                    ? "Exact-Match Cache"
                    : "Tier Used"}
                </div>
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

            {/* Continue in Workspace CTA for authenticated users */}
            <div style={{ marginTop: "1.25rem", display: "flex", justifyContent: "flex-end", gap: "0.75rem", flexWrap: "wrap" }}>
              {authUser ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={continuing}
                  onClick={() => void handleContinueInWorkspace()}
                >
                  {continuing ? "Opening Workspace..." : "Continue in Workspace →"}
                </button>
              ) : (
                <Link href="/register" className="btn btn--primary">
                  Create Account to Save &amp; Continue →
                </Link>
              )}
            </div>
          </div>
        )}
      </main>
    </>
  );
}
