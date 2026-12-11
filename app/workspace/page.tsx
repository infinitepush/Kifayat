"use client";

import { useState, useEffect, useRef, FormEvent, KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BYOK_PRESETS } from "@/lib/engine/byok";
import type { ByokProvider } from "@/lib/engine/types";

interface UserInfo {
  id: string;
  email: string;
  name: string | null;
}

interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
}

interface QueryRunRecord {
  id: string;
  createdAt: string;
  conversationId?: string | null;
  messageId?: string | null;
  conversation?: { id: string; title: string } | null;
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
  tier0Source?: string | null;
  intentCategory: string;
  complexityLevel?: string | null;
  complexityScore?: number | null;
  selectedModel?: string | null;
  requestedModel?: string | null;
  confirmedModel?: string | null;
  provider?: string | null;
  effectiveBaseUrl?: string | null;
  byokUsed?: boolean | null;
  errorMessage?: string | null;
  routingReason?: string | null;
  wasDecomposed: boolean;
  subtaskCount: number;
  degraded: boolean;
  routingConfidence: number;
  qualityPreservation: number;
  tokenSavingsPct: number;
  costSavingsPct: number;
  savingsValid: boolean;
  savingsInvalidReason?: string | null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant" | string;
  content: string;
  queryRunId?: string | null;
  tierUsed?: number | null;
  tier0Source?: string | null;
  intentCategory?: string | null;
  complexityLevel?: string | null;
  complexityScore?: number | null;
  selectedModel?: string | null;
  requestedModel?: string | null;
  confirmedModel?: string | null;
  provider?: string | null;
  effectiveBaseUrl?: string | null;
  byokUsed?: boolean | null;
  errorMessage?: string | null;
  routingReason?: string | null;
  degraded?: boolean | null;
  tokensIn?: number | null;
  tokensOut?: number | null;
  costUsd?: number | null;
  latencyMs?: number | null;
  createdAt: string;
  queryRun?: QueryRunRecord | null;
}

interface ConversationAnalytics {
  totalExecutions: number;
  totalTokensIn: number;
  totalTokensOut: number;
  totalTokensProcessed: number;
  totalCostUsd: number;
  validSavingsCount: number;
  avgTokenSavingsPct: number | null;
  avgCostSavingsPct: number | null;
  avgQualityPreservation: number | null;
  avgLatencyMs: number | null;
  tierDistribution: Record<string, number>;
  modelDistribution: Record<string, number>;
  intentDistribution: Record<string, number>;
  complexityDistribution: Record<string, number>;
  runsOverTime: {
    id: string;
    createdAt: string;
    tokensIn: number;
    tokensOut: number;
    latencyMs: number;
    tierUsed: number;
    savingsValid: boolean;
    tokenSavingsPct: number | null;
    costSavingsPct: number | null;
    qualityPreservation: number | null;
  }[];
}

type WorkspaceTab = "chat" | "analytics" | "runs";

const SUGGESTED_PROMPTS = [
  "What is 15 * 4 + 120?",
  "Write a concise TypeScript function to debounce an async callback.",
  "Explain why adaptive multi-tier LLM routing reduces API costs without sacrificing quality.",
];

function formatTierLabel(
  tierUsed?: number | null,
  tier0Source?: string | null
): string {
  if (tierUsed === 0) {
    return tier0Source === "cache"
      ? "Tier 0 · Cache Hit"
      : "Tier 0 · Heuristic";
  }
  if (tierUsed === 1) return "Tier 1 · Fast";
  if (tierUsed === 2) return "Tier 2 · Strong";
  if (tierUsed === 3) return "Tier 3 · Fallback";
  return "Optimized";
}

function formatCost(cost?: number | null): string {
  if (cost === null || cost === undefined) return "N/A";
  if (cost === 0) return "$0.00";
  if (cost < 0.001) return `$${(cost * 1000).toFixed(3)}m`;
  return `$${cost.toFixed(4)}`;
}

function formatPct(val: number | null | undefined, valid: boolean): string {
  if (!valid || val === null || val === undefined || !Number.isFinite(val)) {
    return "N/A";
  }
  return `${val >= 0 ? "+" : ""}${val.toFixed(1)}%`;
}

function groupConversationsByDate(list: ConversationSummary[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oneDay = 86_400_000;
  const groups: Record<"Today" | "Yesterday" | "Previous 7 days" | "Older", ConversationSummary[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 days": [],
    Older: [],
  };

  for (const c of list) {
    const t = new Date(c.updatedAt).getTime();
    if (t >= startOfToday) groups.Today.push(c);
    else if (t >= startOfToday - oneDay) groups.Yesterday.push(c);
    else if (t >= startOfToday - 7 * oneDay) groups["Previous 7 days"].push(c);
    else groups.Older.push(c);
  }
  return groups;
}

export default function WorkspacePage() {
  const router = useRouter();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("chat");
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [convSearch, setConvSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);

  const [prompt, setPrompt] = useState("");
  const [compareBaseline, setCompareBaseline] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Rename state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");

  // Request-scoped BYOK (API key kept in React state only — never persisted)
  const [showByok, setShowByok] = useState(false);
  const [byokProvider, setByokProvider] = useState<ByokProvider>("groq");
  const [byokKey, setByokKey] = useState("");
  const [showByokKey, setShowByokKey] = useState(false);
  const [byokBaseUrl, setByokBaseUrl] = useState(BYOK_PRESETS.groq.baseUrl);
  const [byokModel, setByokModel] = useState(BYOK_PRESETS.groq.defaultModel);
  const [forceTier2, setForceTier2] = useState(false);

  // Responsive sidebar
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Expandable Run Inspector
  const [inspectedRun, setInspectedRun] = useState<QueryRunRecord | null>(null);
  const [inspectedConversationTitle, setInspectedConversationTitle] = useState<string | null>(null);

  // Conversation Analytics
  const [analytics, setAnalytics] = useState<ConversationAnalytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // All Runs state
  const [allRuns, setAllRuns] = useState<QueryRunRecord[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [runsPage, setRunsPage] = useState(1);
  const [runsTotalPages, setRunsTotalPages] = useState(1);
  const [runsTotal, setRunsTotal] = useState(0);
  const [runsSearch, setRunsSearch] = useState("");
  const [runsIntent, setRunsIntent] = useState("");
  const [runsTier, setRunsTier] = useState("");
  const [runsComplexity, setRunsComplexity] = useState("");
  const [runsFrom, setRunsFrom] = useState("");
  const [runsTo, setRunsTo] = useState("");
  const [runsSortBy, setRunsSortBy] = useState("createdAt");
  const [runsSortOrder, setRunsSortOrder] = useState<"asc" | "desc">("desc");
  const [runsCategories, setRunsCategories] = useState<string[]>([]);
  const [runsAggregates, setRunsAggregates] = useState<{
    totalRuns: number;
    validSavingsRuns: number;
    avgTokenSavingsPct: number | null;
    avgCostSavingsPct: number | null;
    avgQualityPreservation: number | null;
  } | null>(null);

  // Legacy localStorage history notice
  const [legacyRunsCount, setLegacyRunsCount] = useState(0);
  const [legacyStatus, setLegacyStatus] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setInspectedRun(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    try {
      const savedPrefs = localStorage.getItem("kifayat_byok_prefs");
      if (savedPrefs) {
        const prefs = JSON.parse(savedPrefs);
        if (prefs.provider && prefs.provider in BYOK_PRESETS) {
          setByokProvider(prefs.provider as ByokProvider);
        }
        if (typeof prefs.baseUrl === "string") setByokBaseUrl(prefs.baseUrl);
        if (typeof prefs.model === "string") setByokModel(prefs.model);
      }
    } catch {
      // Ignore malformed prefs
    }
    try {
      const raw = localStorage.getItem("kifayat_user_runs");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setLegacyRunsCount(parsed.length);
        }
      }
    } catch {
      // Ignore malformed localStorage
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) {
          router.replace("/login");
          return;
        }
        const data = await res.json();
        if (!active) return;
        setUser(data.user);
        setAuthChecked(true);

        const params = new URLSearchParams(window.location.search);
        const viewParam = params.get("view");
        const convParam = params.get("conversationId");
        const msgParam = params.get("messageId");
        const inspectParam = params.get("inspect") === "1";

        if (viewParam === "runs") {
          setActiveTab("runs");
        }

        await loadConversations(!convParam);
        if (convParam) {
          await openConversation(convParam, msgParam, inspectParam);
        }
      } catch {
        router.replace("/login");
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab === "chat" && !highlightedMessageId) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, sending, activeTab, highlightedMessageId]);

  useEffect(() => {
    if (activeTab === "analytics" && activeId) {
      void loadAnalytics(activeId);
    }
  }, [activeTab, activeId]);

  useEffect(() => {
    if (activeTab === "runs" && authChecked) {
      void loadAllRuns();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeTab,
    authChecked,
    runsPage,
    runsIntent,
    runsTier,
    runsComplexity,
    runsFrom,
    runsTo,
    runsSortBy,
    runsSortOrder,
  ]);

  async function loadConversations(selectFirst = false) {
    const res = await fetch("/api/conversations");
    if (!res.ok) return;
    const data = await res.json();
    const list: ConversationSummary[] = data.conversations ?? [];
    setConversations(list);
    if (selectFirst && list.length > 0) {
      await openConversation(list[0].id);
    }
  }

  async function openConversation(
    id: string,
    targetMessageId?: string | null,
    openInspectorForTarget = false
  ) {
    setActiveId(id);
    setActiveTab("chat");
    setError(null);
    setLoadingMessages(true);
    setHighlightedMessageId(targetMessageId ?? null);
    try {
      const res = await fetch(`/api/conversations/${id}`);
      if (!res.ok) {
        setError("Failed to load conversation.");
        return;
      }
      const data = await res.json();
      const loadedMessages: ChatMessage[] = data.conversation?.messages ?? [];
      setMessages(loadedMessages);

      if (targetMessageId) {
        setTimeout(() => {
          const el = messageRefs.current[targetMessageId];
          el?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 80);
        if (openInspectorForTarget) {
          const targetMsg = loadedMessages.find((m) => m.id === targetMessageId);
          if (targetMsg?.queryRun) {
            setInspectedRun(targetMsg.queryRun);
            setInspectedConversationTitle(data.conversation?.title ?? null);
          }
        }
      }
    } catch {
      setError("Network error loading conversation.");
    } finally {
      setLoadingMessages(false);
    }
  }

  async function loadAnalytics(conversationId: string) {
    setLoadingAnalytics(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/analytics`);
      if (res.ok) {
        const data = await res.json();
        setAnalytics(data.analytics ?? null);
      }
    } finally {
      setLoadingAnalytics(false);
    }
  }

  async function loadAllRuns(searchOverride?: string) {
    setRunsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(runsPage),
        limit: "15",
        sortBy: runsSortBy,
        sortOrder: runsSortOrder,
      });
      const q = searchOverride !== undefined ? searchOverride : runsSearch;
      if (q.trim()) params.set("q", q.trim());
      if (runsIntent) params.set("category", runsIntent);
      if (runsTier !== "") params.set("tier", runsTier);
      if (runsComplexity) params.set("complexity", runsComplexity);
      if (runsFrom) params.set("from", runsFrom);
      if (runsTo) params.set("to", runsTo);

      const res = await fetch(`/api/runs?${params.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      setAllRuns(data.runs ?? []);
      setRunsTotalPages(Math.max(1, data.pagination?.pages ?? 1));
      setRunsTotal(data.pagination?.total ?? 0);
      setRunsCategories(data.categories ?? []);
      setRunsAggregates(data.aggregates ?? null);
    } finally {
      setRunsLoading(false);
    }
  }

  async function createNewChat(): Promise<string | null> {
    setError(null);
    const res = await fetch("/api/conversations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "New Chat" }),
    });
    if (!res.ok) {
      setError("Failed to create conversation.");
      return null;
    }
    const data = await res.json();
    const created: ConversationSummary = data.conversation;
    setConversations((prev) => [created, ...prev]);
    setActiveId(created.id);
    setActiveTab("chat");
    setMessages([]);
    setHighlightedMessageId(null);
    return created.id;
  }

  async function handleRenameSubmit(id: string) {
    const trimmed = editingTitle.trim();
    setEditingId(null);
    if (!trimmed) return;
    const res = await fetch(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: trimmed }),
    });
    if (res.ok) {
      const data = await res.json();
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? { ...c, title: data.conversation.title } : c))
      );
    }
  }

  async function handleDeleteConversation(id: string) {
    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setError("Failed to delete conversation.");
      return;
    }
    const remaining = conversations.filter((c) => c.id !== id);
    setConversations(remaining);
    if (activeId === id) {
      if (remaining.length > 0) {
        await openConversation(remaining[0].id);
      } else {
        setActiveId(null);
        setMessages([]);
      }
    }
  }

  async function sendMessage(overridePrompt?: string) {
    const trimmed = (overridePrompt ?? prompt).trim();
    if (!trimmed || sending) return;

    setError(null);
    setHighlightedMessageId(null);
    setSending(true);

    try {
      let targetId = activeId;
      if (!targetId) {
        targetId = await createNewChat();
        if (!targetId) return;
      }

      const optimisticUser: ChatMessage = {
        id: `temp-${Date.now()}`,
        role: "user",
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);
      if (!overridePrompt) setPrompt("");

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (byokKey.trim()) {
        headers["X-BYOK-Key"] = byokKey.trim();
        headers["X-BYOK-Provider"] = byokProvider;
        if (byokBaseUrl.trim()) {
          headers["X-BYOK-BaseURL"] = byokBaseUrl.trim();
        }
        if (byokModel.trim()) {
          headers["X-BYOK-Model"] = byokModel.trim();
        }
      }

      const res = await fetch(`/api/conversations/${targetId}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          content: trimmed,
          compareBaseline,
          forceTier2: Boolean(byokKey.trim() && forceTier2),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
        if (!overridePrompt) setPrompt(trimmed);
        setError(data?.error || "Failed to send message.");
        return;
      }

      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        data.userMessage,
        data.assistantMessage,
      ]);

      if (data.conversation) {
        setConversations((prev) => {
          const others = prev.filter((c) => c.id !== data.conversation.id);
          return [data.conversation, ...others];
        });
      }
    } catch {
      setError("Network error sending message.");
    } finally {
      setSending(false);
    }
  }

  async function handleImportLegacyRuns() {
    setLegacyStatus(null);
    try {
      const raw = localStorage.getItem("kifayat_user_runs");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.length === 0) return;

      const res = await fetch("/api/runs/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runs: parsed, confirmedOwnership: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLegacyStatus(data?.error || "Import failed.");
        return;
      }
      localStorage.removeItem("kifayat_user_runs");
      setLegacyRunsCount(0);
      setLegacyStatus(
        `Imported ${data.imported} legacy run(s) (${data.skipped} skipped) into your account.`
      );
      await loadAllRuns();
    } catch {
      setLegacyStatus("Failed to import browser-local history.");
    }
  }

  function handleExportLegacyRuns() {
    const raw = localStorage.getItem("kifayat_user_runs");
    if (!raw) return;
    const blob = new Blob([raw], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kifayat-legacy-browser-runs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleClearLegacyRuns() {
    if (window.confirm("Remove legacy unimported runs from this browser?")) {
      localStorage.removeItem("kifayat_user_runs");
      setLegacyRunsCount(0);
    }
  }

  async function handleCopy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  if (!authChecked) {
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "var(--text-secondary)",
        }}
      >
        Loading workspace...
      </div>
    );
  }

  const activeConversation = conversations.find((c) => c.id === activeId);
  const filteredConversations = convSearch.trim()
    ? conversations.filter((c) =>
        c.title.toLowerCase().includes(convSearch.trim().toLowerCase())
      )
    : conversations;
  const groupedConversations = groupConversationsByDate(filteredConversations);

  const exportParams = new URLSearchParams();
  if (runsIntent) exportParams.set("category", runsIntent);
  if (runsTier !== "") exportParams.set("tier", runsTier);
  if (runsComplexity) exportParams.set("complexity", runsComplexity);
  if (runsSearch.trim()) exportParams.set("q", runsSearch.trim());

  return (
    <div
      style={{
        display: "flex",
        height: "100vh",
        overflow: "hidden",
        background: "var(--bg-base)",
      }}
    >
      {/* Left Sidebar */}
      {sidebarOpen && (
        <aside
          aria-label="Workspace navigation"
          style={{
            width: "290px",
            flexShrink: 0,
            background: "var(--bg-surface)",
            borderRight: "1px solid var(--bg-glass-border)",
            display: "flex",
            flexDirection: "column",
            height: "100%",
          }}
        >
          <div
            style={{
              padding: "16px",
              borderBottom: "1px solid var(--bg-glass-border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <Link
              href="/"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                textDecoration: "none",
              }}
            >
              <span className="lp-logo__mark">K</span>
              <span className="lp-logo__name" style={{ fontSize: "1rem" }}>
                Kifayat
              </span>
            </Link>
            <button
              type="button"
              onClick={() => void createNewChat()}
              style={{
                padding: "6px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--accent-primary)",
                background: "rgba(192, 157, 73, 0.14)",
                color: "var(--accent-glow)",
                fontSize: "0.82rem",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              + New Chat
            </button>
          </div>

          {/* Primary Workspace Navigation */}
          <div
            style={{
              padding: "10px 12px 6px",
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: "6px",
            }}
          >
            {(
              [
                { id: "chat", label: "Chat" },
                { id: "analytics", label: "Analytics" },
                { id: "runs", label: "All Runs" },
              ] as { id: WorkspaceTab; label: string }[]
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "6px 8px",
                    borderRadius: "var(--radius-sm)",
                    border: active
                      ? "1px solid rgba(192, 157, 73, 0.45)"
                      : "1px solid var(--bg-glass-border)",
                    background: active ? "rgba(192, 157, 73, 0.14)" : "transparent",
                    color: active ? "var(--accent-glow)" : "var(--text-secondary)",
                    fontSize: "0.78rem",
                    fontWeight: 500,
                    cursor: "pointer",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Search Conversations */}
          <div style={{ padding: "6px 12px 8px" }}>
            <input
              type="search"
              aria-label="Search conversations"
              value={convSearch}
              onChange={(e) => setConvSearch(e.target.value)}
              placeholder="Search conversations..."
              style={{
                width: "100%",
                padding: "7px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--bg-glass-border)",
                background: "var(--bg-elevated)",
                color: "var(--text-primary)",
                fontSize: "0.82rem",
              }}
            />
          </div>

          {/* Grouped Conversation History */}
          <div style={{ flex: 1, overflowY: "auto", padding: "4px 10px 10px" }}>
            {filteredConversations.length === 0 ? (
              <p
                style={{
                  color: "var(--text-secondary)",
                  fontSize: "0.82rem",
                  padding: "16px 8px",
                  textAlign: "center",
                }}
              >
                {convSearch.trim()
                  ? "No matching conversations."
                  : "No conversations yet. Start a new chat above."}
              </p>
            ) : (
              (Object.keys(groupedConversations) as (keyof typeof groupedConversations)[]).map(
                (groupName) => {
                  const items = groupedConversations[groupName];
                  if (items.length === 0) return null;
                  return (
                    <div key={groupName} style={{ marginBottom: "10px" }}>
                      <div
                        style={{
                          fontSize: "0.7rem",
                          textTransform: "uppercase",
                          letterSpacing: "0.06em",
                          color: "var(--text-secondary)",
                          padding: "4px 8px",
                        }}
                      >
                        {groupName}
                      </div>
                      {items.map((conv) => {
                        const isActive = conv.id === activeId && activeTab !== "runs";
                        const isEditing = editingId === conv.id;
                        return (
                          <div
                            key={conv.id}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "7px 10px",
                              marginBottom: "3px",
                              borderRadius: "var(--radius-sm)",
                              background: isActive ? "var(--bg-glass-hover)" : "transparent",
                              border: isActive
                                ? "1px solid rgba(192, 157, 73, 0.28)"
                                : "1px solid transparent",
                            }}
                          >
                            {isEditing ? (
                              <input
                                autoFocus
                                value={editingTitle}
                                onChange={(e) => setEditingTitle(e.target.value)}
                                onBlur={() => void handleRenameSubmit(conv.id)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") void handleRenameSubmit(conv.id);
                                  if (e.key === "Escape") setEditingId(null);
                                }}
                                style={{
                                  flex: 1,
                                  padding: "4px 6px",
                                  background: "var(--bg-elevated)",
                                  border: "1px solid var(--accent-primary)",
                                  borderRadius: "4px",
                                  color: "var(--text-primary)",
                                  fontSize: "0.84rem",
                                }}
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => void openConversation(conv.id)}
                                style={{
                                  flex: 1,
                                  textAlign: "left",
                                  background: "transparent",
                                  border: "none",
                                  color: isActive
                                    ? "var(--text-primary)"
                                    : "var(--text-secondary)",
                                  fontSize: "0.85rem",
                                  cursor: "pointer",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                                title={conv.title}
                              >
                                {conv.title}
                              </button>
                            )}
                            {!isEditing && (
                              <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
                                <button
                                  type="button"
                                  aria-label={`Rename ${conv.title}`}
                                  title="Rename conversation"
                                  onClick={() => {
                                    setEditingId(conv.id);
                                    setEditingTitle(conv.title);
                                  }}
                                  style={{
                                    background: "transparent",
                                    border: "none",
                                    color: "var(--text-secondary)",
                                    cursor: "pointer",
                                    fontSize: "0.75rem",
                                    padding: "2px 4px",
                                  }}
                                >
                                  ✎
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${conv.title}`}
                                  title="Delete conversation"
                                  onClick={() => void handleDeleteConversation(conv.id)}
                                  style={{
                                    background: "transparent",
                                    border: "none",
                                    color: "var(--text-secondary)",
                                    cursor: "pointer",
                                    fontSize: "0.75rem",
                                    padding: "2px 4px",
                                  }}
                                >
                                  ✕
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                }
              )
            )}
          </div>

          {/* Account Footer */}
          <div
            style={{
              padding: "12px 16px",
              borderTop: "1px solid var(--bg-glass-border)",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <Link
              href="/engine"
              style={{
                color: "var(--text-secondary)",
                fontSize: "0.8rem",
                textDecoration: "none",
              }}
            >
              Public Engine Demo →
            </Link>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
              }}
            >
              <div style={{ overflow: "hidden" }}>
                <div
                  style={{
                    fontSize: "0.84rem",
                    fontWeight: 500,
                    color: "var(--text-primary)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {user?.name || user?.email}
                </div>
                {user?.name && (
                  <div
                    style={{
                      fontSize: "0.74rem",
                      color: "var(--text-secondary)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {user.email}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleLogout()}
                style={{
                  padding: "5px 10px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                  background: "transparent",
                  color: "var(--text-secondary)",
                  fontSize: "0.78rem",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                Sign out
              </button>
            </div>
          </div>
        </aside>
      )}

      {/* Main Content */}
      <main style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        {/* Header */}
        <header
          style={{
            padding: "12px 20px",
            borderBottom: "1px solid var(--bg-glass-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            background: "var(--bg-surface)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
            <button
              type="button"
              aria-label="Toggle sidebar"
              onClick={() => setSidebarOpen((v) => !v)}
              style={{
                padding: "5px 9px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--bg-glass-border)",
                background: "transparent",
                color: "var(--text-secondary)",
                cursor: "pointer",
              }}
            >
              ☰
            </button>
            <h1
              style={{
                fontSize: "1rem",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {activeTab === "runs"
                ? "All Optimization Runs"
                : activeTab === "analytics"
                ? `Analytics · ${activeConversation?.title || "Select a Conversation"}`
                : activeConversation?.title || "Kifayat Workspace"}
            </h1>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            {activeTab === "chat" && (
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "0.78rem",
                  color: compareBaseline ? "var(--accent-glow)" : "var(--text-secondary)",
                  cursor: "pointer",
                  padding: "4px 8px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                }}
                title="When enabled, each message also runs the naive baseline to compute real token/cost savings and semantic quality preservation."
              >
                <input
                  type="checkbox"
                  checked={compareBaseline}
                  onChange={(e) => setCompareBaseline(e.target.checked)}
                />
                Compare Baseline
              </label>
            )}

            {activeTab === "chat" && byokKey.trim() && (
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "0.78rem",
                  color: forceTier2 ? "var(--accent-glow)" : "var(--text-secondary)",
                  cursor: "pointer",
                  padding: "4px 8px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                }}
                title="Force execution directly through your configured Tier 2 BYOK provider/model for testing."
              >
                <input
                  type="checkbox"
                  checked={forceTier2}
                  onChange={(e) => setForceTier2(e.target.checked)}
                />
                Force Tier 2
              </label>
            )}

            {byokKey.trim() && (
              <span
                style={{
                  fontSize: "0.75rem",
                  padding: "3px 8px",
                  borderRadius: "999px",
                  background: "rgba(74, 158, 114, 0.15)",
                  color: "#7ad6a5",
                  border: "1px solid rgba(74, 158, 114, 0.35)",
                }}
              >
                Tier 2 BYOK Active · {BYOK_PRESETS[byokProvider].label} · {byokModel || "No model"}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowByok((v) => !v)}
              style={{
                padding: "6px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--bg-glass-border)",
                background: showByok ? "var(--bg-glass-hover)" : "transparent",
                color: "var(--text-secondary)",
                fontSize: "0.8rem",
                cursor: "pointer",
              }}
            >
              BYOK Settings
            </button>
          </div>
        </header>

        {/* Optional BYOK Drawer */}
        {showByok && (
          <div
            style={{
              padding: "14px 20px",
              background: "var(--bg-elevated)",
              borderBottom: "1px solid var(--bg-glass-border)",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center" }}>
              <select
                aria-label="BYOK Provider"
                value={byokProvider}
                onChange={(e) => {
                  const nextProv = e.target.value as ByokProvider;
                  const prevDefault = BYOK_PRESETS[byokProvider].defaultModel;
                  const nextPreset = BYOK_PRESETS[nextProv];
                  setByokProvider(nextProv);
                  setByokBaseUrl(nextPreset.baseUrl);
                  const nextModel =
                    !byokModel.trim() || byokModel === prevDefault
                      ? nextPreset.defaultModel
                      : byokModel;
                  setByokModel(nextModel);
                  try {
                    localStorage.setItem(
                      "kifayat_byok_prefs",
                      JSON.stringify({
                        provider: nextProv,
                        baseUrl: nextPreset.baseUrl,
                        model: nextModel,
                      })
                    );
                  } catch {}
                }}
                style={{
                  padding: "8px 10px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                  background: "var(--bg-surface)",
                  color: "var(--text-primary)",
                  fontSize: "0.84rem",
                }}
              >
                <option value="groq">Groq</option>
                <option value="openai">OpenAI</option>
                <option value="openrouter">OpenRouter</option>
                <option value="custom">Custom OpenAI-Compatible</option>
              </select>

              <div style={{ flex: "1 1 220px", display: "flex", gap: "6px" }}>
                <input
                  type={showByokKey ? "text" : "password"}
                  value={byokKey}
                  onChange={(e) => setByokKey(e.target.value)}
                  placeholder="API Key (memory only — never saved)"
                  autoComplete="off"
                  style={{
                    flex: 1,
                    padding: "8px 10px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--bg-glass-border)",
                    background: "var(--bg-surface)",
                    color: "var(--text-primary)",
                    fontSize: "0.84rem",
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowByokKey((v) => !v)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--bg-glass-border)",
                    background: "transparent",
                    color: "var(--text-secondary)",
                    fontSize: "0.78rem",
                    cursor: "pointer",
                  }}
                >
                  {showByokKey ? "Hide" : "Show"}
                </button>
              </div>

              <input
                type="text"
                aria-label="BYOK Base URL"
                value={byokBaseUrl}
                onChange={(e) => {
                  const v = e.target.value;
                  setByokBaseUrl(v);
                  try {
                    localStorage.setItem(
                      "kifayat_byok_prefs",
                      JSON.stringify({ provider: byokProvider, baseUrl: v, model: byokModel })
                    );
                  } catch {}
                }}
                placeholder="Base URL (e.g. https://api.groq.com/openai/v1)"
                style={{
                  flex: "1 1 240px",
                  padding: "8px 10px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                  background: "var(--bg-surface)",
                  color: "var(--text-primary)",
                  fontSize: "0.84rem",
                }}
              />

              <input
                type="text"
                aria-label="BYOK Model ID"
                value={byokModel}
                onChange={(e) => {
                  const v = e.target.value;
                  setByokModel(v);
                  try {
                    localStorage.setItem(
                      "kifayat_byok_prefs",
                      JSON.stringify({ provider: byokProvider, baseUrl: byokBaseUrl, model: v })
                    );
                  } catch {}
                }}
                placeholder={BYOK_PRESETS[byokProvider].modelPlaceholder}
                style={{
                  flex: "1 1 210px",
                  padding: "8px 10px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                  background: "var(--bg-surface)",
                  color: "var(--text-primary)",
                  fontSize: "0.84rem",
                }}
              />

              <button
                type="button"
                onClick={() => {
                  setByokKey("");
                  setShowByokKey(false);
                  setByokProvider("groq");
                  setByokBaseUrl(BYOK_PRESETS.groq.baseUrl);
                  setByokModel(BYOK_PRESETS.groq.defaultModel);
                  setForceTier2(false);
                  try {
                    localStorage.removeItem("kifayat_byok_prefs");
                  } catch {}
                }}
                style={{
                  padding: "7px 10px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                  background: "transparent",
                  color: "var(--text-secondary)",
                  fontSize: "0.78rem",
                  cursor: "pointer",
                }}
              >
                Reset BYOK
              </button>
            </div>
            <div style={{ fontSize: "0.74rem", color: "var(--text-secondary)" }}>
              API keys stay in component memory only and are sent per-request. Non-secret provider/model preferences are saved locally.
            </div>
          </div>
        )}

        {/* TAB 1: CHAT VIEW */}
        {activeTab === "chat" && (
          <>
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                padding: "24px 20px",
                display: "flex",
                flexDirection: "column",
                gap: "18px",
                maxWidth: "920px",
                width: "100%",
                margin: "0 auto",
              }}
            >
              {loadingMessages ? (
                <div style={{ color: "var(--text-secondary)", textAlign: "center", marginTop: "40px" }}>
                  Loading messages...
                </div>
              ) : messages.length === 0 ? (
                <div
                  style={{
                    margin: "auto",
                    textAlign: "center",
                    maxWidth: "600px",
                    color: "var(--text-secondary)",
                  }}
                >
                  <h2 style={{ fontSize: "1.4rem", marginBottom: "8px" }}>
                    Adaptive AI Workspace
                  </h2>
                  <p style={{ fontSize: "0.92rem", marginBottom: "20px" }}>
                    Every response is routed through Kifayat&apos;s classifier, complexity estimator,
                    prompt optimizer, and 4-tier cascade with full execution inspection.
                  </p>
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    {SUGGESTED_PROMPTS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => void sendMessage(sp)}
                        style={{
                          textAlign: "left",
                          padding: "10px 14px",
                          borderRadius: "var(--radius-md)",
                          border: "1px solid var(--bg-glass-border)",
                          background: "var(--bg-surface)",
                          color: "var(--text-primary)",
                          fontSize: "0.86rem",
                          cursor: "pointer",
                        }}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === "user";
                  const run = msg.queryRun;
                  const isHighlighted = msg.id === highlightedMessageId;
                  const tier = run?.tierUsed ?? msg.tierUsed;
                  const tier0Source = run?.tier0Source ?? msg.tier0Source;
                  const intent = run?.intentCategory ?? msg.intentCategory;
                  const complexityLvl = run?.complexityLevel ?? msg.complexityLevel;
                  const complexityScr = run?.complexityScore ?? msg.complexityScore;
                  const model = run?.selectedModel ?? msg.selectedModel;
                  const degraded = run?.degraded ?? msg.degraded;
                  const tokensIn = run?.optimizedTokensIn ?? msg.tokensIn ?? 0;
                  const tokensOut = run?.optimizedTokensOut ?? msg.tokensOut ?? 0;
                  const latency = run?.optimizedLatencyMs ?? msg.latencyMs;
                  const costUsd = run?.optimizedCostUsd ?? msg.costUsd;
                  const validSavings = Boolean(run?.savingsValid && !degraded);

                  return (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        messageRefs.current[msg.id] = el;
                      }}
                      style={{
                        alignSelf: isUser ? "flex-end" : "flex-start",
                        maxWidth: isUser ? "78%" : "94%",
                        width: isUser ? undefined : "100%",
                        background: isUser ? "rgba(192, 157, 73, 0.14)" : "var(--bg-surface)",
                        border: isHighlighted
                          ? "1px solid var(--accent-primary)"
                          : isUser
                          ? "1px solid rgba(192, 157, 73, 0.35)"
                          : "1px solid var(--bg-glass-border)",
                        borderRadius: "var(--radius-md)",
                        padding: "14px 16px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: "6px",
                          fontSize: "0.72rem",
                          color: "var(--text-secondary)",
                        }}
                      >
                        <span>{isUser ? "You" : "Kifayat Assistant"}</span>
                        <div style={{ display: "flex", gap: "10px", alignItems: "center" }}>
                          <span>{new Date(msg.createdAt).toLocaleTimeString()}</span>
                          {!isUser && (
                            <button
                              type="button"
                              onClick={() => void handleCopy(msg.id, msg.content)}
                              style={{
                                background: "transparent",
                                border: "none",
                                color: "var(--text-secondary)",
                                cursor: "pointer",
                                fontSize: "0.72rem",
                              }}
                            >
                              {copiedId === msg.id ? "Copied" : "Copy"}
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        style={{
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          fontSize: "0.94rem",
                          color: "var(--text-primary)",
                        }}
                      >
                        {msg.content}
                      </div>

                      {/* Kifayat Optimization Summary directly beneath assistant response */}
                      {!isUser && (
                        <div
                          style={{
                            marginTop: "12px",
                            padding: "10px 12px",
                            borderRadius: "var(--radius-sm)",
                            background: "var(--bg-elevated)",
                            border: "1px solid var(--bg-glass-border)",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: "8px",
                              marginBottom: "8px",
                            }}
                          >
                            <span
                              style={{
                                fontSize: "0.68rem",
                                letterSpacing: "0.08em",
                                fontWeight: 600,
                                color: "var(--accent-glow)",
                              }}
                            >
                              KIFAYAT OPTIMIZATION
                            </span>
                            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", fontSize: "0.75rem" }}>
                              <span style={{ color: "var(--text-primary)" }}>
                                {formatTierLabel(tier, tier0Source)}
                              </span>
                              {model && (
                                <span style={{ color: "var(--text-secondary)" }}>· {model}</span>
                              )}
                              {intent && (
                                <span style={{ color: "var(--text-secondary)" }}>· {intent}</span>
                              )}
                              {complexityLvl && (
                                <span style={{ color: "var(--text-secondary)" }}>
                                  · {complexityLvl}
                                  {typeof complexityScr === "number"
                                    ? ` (${complexityScr.toFixed(2)})`
                                    : ""}
                                </span>
                              )}
                              {degraded && (
                                <span style={{ color: "#f4b4b7" }}>· Degraded</span>
                              )}
                            </div>
                          </div>

                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))",
                              gap: "8px",
                              marginBottom: "8px",
                              fontSize: "0.78rem",
                            }}
                          >
                            <div>
                              <div style={{ color: "var(--text-secondary)", fontSize: "0.7rem" }}>
                                Token Savings
                              </div>
                              <div style={{ fontWeight: 600 }}>
                                {formatPct(run?.tokenSavingsPct, validSavings)}
                              </div>
                            </div>
                            <div>
                              <div style={{ color: "var(--text-secondary)", fontSize: "0.7rem" }}>
                                Cost Savings
                              </div>
                              <div style={{ fontWeight: 600 }}>
                                {formatPct(run?.costSavingsPct, validSavings)}
                              </div>
                            </div>
                            <div>
                              <div style={{ color: "var(--text-secondary)", fontSize: "0.7rem" }}>
                                Quality
                              </div>
                              <div style={{ fontWeight: 600 }}>
                                {validSavings
                                  ? `${(run!.qualityPreservation * 100).toFixed(1)}%`
                                  : "N/A"}
                              </div>
                            </div>
                            <div>
                              <div style={{ color: "var(--text-secondary)", fontSize: "0.7rem" }}>
                                Est. Cost
                              </div>
                              <div style={{ fontWeight: 600 }}>{formatCost(costUsd)}</div>
                            </div>
                          </div>

                          <div
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: "8px",
                              fontSize: "0.74rem",
                              color: "var(--text-secondary)",
                            }}
                          >
                            <span>
                              {latency ?? 0} ms · {tokensIn} in / {tokensOut} out tokens
                            </span>
                            {run && (
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectedRun(run);
                                  setInspectedConversationTitle(
                                    activeConversation?.title ?? null
                                  );
                                }}
                                style={{
                                  padding: "4px 10px",
                                  borderRadius: "var(--radius-sm)",
                                  border: "1px solid rgba(192, 157, 73, 0.35)",
                                  background: "rgba(192, 157, 73, 0.1)",
                                  color: "var(--accent-glow)",
                                  fontSize: "0.74rem",
                                  cursor: "pointer",
                                }}
                              >
                                View execution details
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {sending && (
                <div
                  style={{
                    alignSelf: "flex-start",
                    padding: "12px 16px",
                    borderRadius: "var(--radius-md)",
                    background: "var(--bg-surface)",
                    border: "1px solid var(--bg-glass-border)",
                    color: "var(--text-secondary)",
                    fontSize: "0.88rem",
                  }}
                >
                  {compareBaseline
                    ? "Running naive baseline + Kifayat adaptive cascade..."
                    : "Routing through Kifayat cascade..."}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div
              style={{
                padding: "14px 20px 20px",
                borderTop: "1px solid var(--bg-glass-border)",
                background: "var(--bg-surface)",
              }}
            >
              <div style={{ maxWidth: "920px", margin: "0 auto" }}>
                {error && (
                  <div
                    role="alert"
                    style={{
                      marginBottom: "10px",
                      padding: "8px 12px",
                      borderRadius: "var(--radius-sm)",
                      background: "rgba(192, 68, 74, 0.14)",
                      border: "1px solid rgba(192, 68, 74, 0.4)",
                      color: "#f4b4b7",
                      fontSize: "0.84rem",
                    }}
                  >
                    {error}
                  </div>
                )}

                <form
                  onSubmit={handleFormSubmit}
                  style={{ display: "flex", gap: "10px", alignItems: "flex-end" }}
                >
                  <textarea
                    rows={2}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Ask Kifayat anything... (Enter to send, Shift+Enter for newline)"
                    style={{
                      flex: 1,
                      resize: "vertical",
                      minHeight: "48px",
                      maxHeight: "180px",
                      padding: "12px 14px",
                      borderRadius: "var(--radius-md)",
                      border: "1px solid var(--bg-glass-border)",
                      background: "var(--bg-elevated)",
                      color: "var(--text-primary)",
                      fontFamily: "var(--font-body)",
                      fontSize: "0.95rem",
                    }}
                  />
                  <button
                    type="submit"
                    disabled={sending || !prompt.trim()}
                    className="lp-btn lp-btn--primary"
                    style={{
                      height: "48px",
                      padding: "0 20px",
                      cursor: sending || !prompt.trim() ? "not-allowed" : "pointer",
                      opacity: sending || !prompt.trim() ? 0.6 : 1,
                    }}
                  >
                    {sending ? "Sending..." : "Send"}
                  </button>
                </form>
              </div>
            </div>
          </>
        )}

        {/* TAB 2: CONVERSATION ANALYTICS */}
        {activeTab === "analytics" && (
          <div style={{ flex: 1, overflowY: "auto", padding: "24px 20px" }}>
            <div style={{ maxWidth: "960px", margin: "0 auto" }}>
              {!activeId ? (
                <p style={{ color: "var(--text-secondary)" }}>
                  Select a conversation in the sidebar to view its analytics.
                </p>
              ) : loadingAnalytics ? (
                <p style={{ color: "var(--text-secondary)" }}>Loading conversation analytics...</p>
              ) : !analytics || analytics.totalExecutions === 0 ? (
                <div
                  style={{
                    padding: "32px",
                    textAlign: "center",
                    background: "var(--bg-surface)",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--bg-glass-border)",
                    color: "var(--text-secondary)",
                  }}
                >
                  No optimization executions recorded in this conversation yet.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
                  {/* Totals vs Averages */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                      gap: "12px",
                    }}
                  >
                    {[
                      { label: "Total Executions", value: String(analytics.totalExecutions) },
                      {
                        label: "Total Tokens Processed",
                        value: `${analytics.totalTokensProcessed.toLocaleString()} (${analytics.totalTokensIn} in / ${analytics.totalTokensOut} out)`,
                      },
                      {
                        label: "Avg Token Savings (Valid)",
                        value: formatPct(
                          analytics.avgTokenSavingsPct,
                          analytics.validSavingsCount > 0
                        ),
                      },
                      {
                        label: "Avg Cost Savings (Valid)",
                        value: formatPct(
                          analytics.avgCostSavingsPct,
                          analytics.validSavingsCount > 0
                        ),
                      },
                      {
                        label: "Avg Quality (Valid)",
                        value:
                          analytics.avgQualityPreservation !== null
                            ? `${(analytics.avgQualityPreservation * 100).toFixed(1)}%`
                            : "N/A",
                      },
                      {
                        label: "Avg Latency",
                        value:
                          analytics.avgLatencyMs !== null
                            ? `${Math.round(analytics.avgLatencyMs)} ms`
                            : "N/A",
                      },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        style={{
                          padding: "14px",
                          borderRadius: "var(--radius-md)",
                          background: "var(--bg-surface)",
                          border: "1px solid var(--bg-glass-border)",
                        }}
                      >
                        <div style={{ fontSize: "0.74rem", color: "var(--text-secondary)" }}>
                          {stat.label}
                        </div>
                        <div style={{ fontSize: "1.05rem", fontWeight: 600, marginTop: "4px" }}>
                          {stat.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Distributions */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                      gap: "12px",
                    }}
                  >
                    {[
                      { title: "Tier Distribution", data: analytics.tierDistribution },
                      { title: "Model Distribution", data: analytics.modelDistribution },
                      { title: "Intent Distribution", data: analytics.intentDistribution },
                      { title: "Complexity Distribution", data: analytics.complexityDistribution },
                    ].map((dist) => (
                      <div
                        key={dist.title}
                        style={{
                          padding: "14px",
                          borderRadius: "var(--radius-md)",
                          background: "var(--bg-surface)",
                          border: "1px solid var(--bg-glass-border)",
                        }}
                      >
                        <h3 style={{ fontSize: "0.86rem", marginBottom: "10px" }}>{dist.title}</h3>
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          {Object.entries(dist.data).map(([k, count]) => {
                            const pct = Math.round((count / analytics.totalExecutions) * 100);
                            return (
                              <div key={k} style={{ fontSize: "0.78rem" }}>
                                <div style={{ display: "flex", justifyContent: "space-between" }}>
                                  <span>{k}</span>
                                  <span style={{ color: "var(--text-secondary)" }}>
                                    {count} ({pct}%)
                                  </span>
                                </div>
                                <div
                                  style={{
                                    height: "5px",
                                    borderRadius: "999px",
                                    background: "var(--bg-elevated)",
                                    marginTop: "3px",
                                    overflow: "hidden",
                                  }}
                                >
                                  <div
                                    style={{
                                      width: `${pct}%`,
                                      height: "100%",
                                      background: "var(--accent-primary)",
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Runs Over Time */}
                  <div
                    style={{
                      padding: "16px",
                      borderRadius: "var(--radius-md)",
                      background: "var(--bg-surface)",
                      border: "1px solid var(--bg-glass-border)",
                    }}
                  >
                    <h3 style={{ fontSize: "0.9rem", marginBottom: "10px" }}>Executions Over Time</h3>
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8rem" }}>
                        <thead>
                          <tr style={{ color: "var(--text-secondary)", textAlign: "left" }}>
                            <th style={{ padding: "6px 8px" }}>Time</th>
                            <th style={{ padding: "6px 8px" }}>Tier</th>
                            <th style={{ padding: "6px 8px" }}>Tokens (In/Out)</th>
                            <th style={{ padding: "6px 8px" }}>Latency</th>
                            <th style={{ padding: "6px 8px" }}>Token Savings</th>
                            <th style={{ padding: "6px 8px" }}>Quality</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analytics.runsOverTime.map((r) => (
                            <tr
                              key={r.id}
                              style={{ borderTop: "1px solid var(--bg-glass-border)" }}
                            >
                              <td style={{ padding: "6px 8px" }}>
                                {new Date(r.createdAt).toLocaleString()}
                              </td>
                              <td style={{ padding: "6px 8px" }}>Tier {r.tierUsed}</td>
                              <td style={{ padding: "6px 8px" }}>
                                {r.tokensIn} / {r.tokensOut}
                              </td>
                              <td style={{ padding: "6px 8px" }}>{r.latencyMs} ms</td>
                              <td style={{ padding: "6px 8px" }}>
                                {formatPct(r.tokenSavingsPct, r.savingsValid)}
                              </td>
                              <td style={{ padding: "6px 8px" }}>
                                {r.qualityPreservation !== null
                                  ? `${(r.qualityPreservation * 100).toFixed(1)}%`
                                  : "N/A"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: ALL RUNS */}
        {activeTab === "runs" && (
          <div style={{ flex: 1, overflowY: "auto", padding: "24px 20px" }}>
            <div style={{ maxWidth: "1100px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "16px" }}>
              {/* Explicit Legacy Browser-Local History Banner */}
              {legacyRunsCount > 0 && (
                <div
                  style={{
                    padding: "14px 16px",
                    borderRadius: "var(--radius-md)",
                    background: "rgba(192, 157, 73, 0.1)",
                    border: "1px solid rgba(192, 157, 73, 0.35)",
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "12px",
                  }}
                >
                  <div style={{ fontSize: "0.84rem" }}>
                    <strong>Browser-local legacy history detected ({legacyRunsCount} runs).</strong>{" "}
                    These anonymous runs are stored only in this browser and are not part of your
                    server account unless you confirm ownership and import them.
                  </div>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => void handleImportLegacyRuns()}
                      className="lp-btn lp-btn--primary"
                      style={{ padding: "6px 12px", fontSize: "0.8rem" }}
                    >
                      Confirm Ownership &amp; Import
                    </button>
                    <button
                      type="button"
                      onClick={handleExportLegacyRuns}
                      style={{
                        padding: "6px 10px",
                        borderRadius: "var(--radius-sm)",
                        border: "1px solid var(--bg-glass-border)",
                        background: "transparent",
                        color: "var(--text-primary)",
                        fontSize: "0.8rem",
                        cursor: "pointer",
                      }}
                    >
                      Export Legacy JSON
                    </button>
                    <button
                      type="button"
                      onClick={handleClearLegacyRuns}
                      style={{
                        padding: "6px 10px",
                        borderRadius: "var(--radius-sm)",
                        border: "1px solid var(--bg-glass-border)",
                        background: "transparent",
                        color: "var(--text-secondary)",
                        fontSize: "0.8rem",
                        cursor: "pointer",
                      }}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              )}

              {legacyStatus && (
                <div style={{ fontSize: "0.84rem", color: "var(--accent-glow)" }}>{legacyStatus}</div>
              )}

              {/* User Aggregates Summary */}
              {runsAggregates && (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                    gap: "12px",
                  }}
                >
                  <div style={{ padding: "12px", borderRadius: "var(--radius-md)", background: "var(--bg-surface)", border: "1px solid var(--bg-glass-border)" }}>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Your Total Runs</div>
                    <div style={{ fontSize: "1.05rem", fontWeight: 600 }}>{runsAggregates.totalRuns}</div>
                  </div>
                  <div style={{ padding: "12px", borderRadius: "var(--radius-md)", background: "var(--bg-surface)", border: "1px solid var(--bg-glass-border)" }}>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Avg Token Savings</div>
                    <div style={{ fontSize: "1.05rem", fontWeight: 600 }}>
                      {formatPct(runsAggregates.avgTokenSavingsPct, runsAggregates.validSavingsRuns > 0)}
                    </div>
                  </div>
                  <div style={{ padding: "12px", borderRadius: "var(--radius-md)", background: "var(--bg-surface)", border: "1px solid var(--bg-glass-border)" }}>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Avg Cost Savings</div>
                    <div style={{ fontSize: "1.05rem", fontWeight: 600 }}>
                      {formatPct(runsAggregates.avgCostSavingsPct, runsAggregates.validSavingsRuns > 0)}
                    </div>
                  </div>
                  <div style={{ padding: "12px", borderRadius: "var(--radius-md)", background: "var(--bg-surface)", border: "1px solid var(--bg-glass-border)" }}>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)" }}>Avg Quality</div>
                    <div style={{ fontSize: "1.05rem", fontWeight: 600 }}>
                      {runsAggregates.avgQualityPreservation !== null
                        ? `${(runsAggregates.avgQualityPreservation * 100).toFixed(1)}%`
                        : "N/A"}
                    </div>
                  </div>
                </div>
              )}

              {/* Filters & Export */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "8px",
                  alignItems: "center",
                  padding: "12px",
                  borderRadius: "var(--radius-md)",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--bg-glass-border)",
                }}
              >
                <input
                  type="search"
                  placeholder="Search prompts..."
                  value={runsSearch}
                  onChange={(e) => setRunsSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      setRunsPage(1);
                      void loadAllRuns();
                    }
                  }}
                  style={{
                    flex: "1 1 180px",
                    padding: "7px 10px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--bg-glass-border)",
                    background: "var(--bg-elevated)",
                    color: "var(--text-primary)",
                    fontSize: "0.82rem",
                  }}
                />
                <select
                  aria-label="Filter by intent"
                  value={runsIntent}
                  onChange={(e) => {
                    setRunsPage(1);
                    setRunsIntent(e.target.value);
                  }}
                  style={{ padding: "7px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.8rem" }}
                >
                  <option value="">All Intents</option>
                  {runsCategories.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <select
                  aria-label="Filter by tier"
                  value={runsTier}
                  onChange={(e) => {
                    setRunsPage(1);
                    setRunsTier(e.target.value);
                  }}
                  style={{ padding: "7px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.8rem" }}
                >
                  <option value="">All Tiers</option>
                  <option value="0">Tier 0</option>
                  <option value="1">Tier 1</option>
                  <option value="2">Tier 2</option>
                  <option value="3">Tier 3</option>
                </select>
                <select
                  aria-label="Filter by complexity"
                  value={runsComplexity}
                  onChange={(e) => {
                    setRunsPage(1);
                    setRunsComplexity(e.target.value);
                  }}
                  style={{ padding: "7px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.8rem" }}
                >
                  <option value="">All Complexity</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
                <input
                  type="date"
                  aria-label="From date"
                  value={runsFrom}
                  onChange={(e) => {
                    setRunsPage(1);
                    setRunsFrom(e.target.value);
                  }}
                  style={{ padding: "6px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.78rem" }}
                />
                <input
                  type="date"
                  aria-label="To date"
                  value={runsTo}
                  onChange={(e) => {
                    setRunsPage(1);
                    setRunsTo(e.target.value);
                  }}
                  style={{ padding: "6px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.78rem" }}
                />
                <select
                  aria-label="Sort by"
                  value={runsSortBy}
                  onChange={(e) => setRunsSortBy(e.target.value)}
                  style={{ padding: "7px 8px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-primary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.8rem" }}
                >
                  <option value="createdAt">Sort: Date</option>
                  <option value="latency">Sort: Latency</option>
                  <option value="tokens">Sort: Output Tokens</option>
                  <option value="tokenSavings">Sort: Token Savings</option>
                  <option value="costSavings">Sort: Cost Savings</option>
                  <option value="quality">Sort: Quality</option>
                </select>
                <button
                  type="button"
                  onClick={() => setRunsSortOrder((o) => (o === "desc" ? "asc" : "desc"))}
                  style={{ padding: "7px 9px", borderRadius: "var(--radius-sm)", background: "var(--bg-elevated)", color: "var(--text-secondary)", border: "1px solid var(--bg-glass-border)", fontSize: "0.78rem", cursor: "pointer" }}
                >
                  {runsSortOrder === "desc" ? "↓" : "↑"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRunsPage(1);
                    void loadAllRuns();
                  }}
                  style={{ padding: "7px 12px", borderRadius: "var(--radius-sm)", background: "rgba(192, 157, 73, 0.14)", color: "var(--accent-glow)", border: "1px solid rgba(192, 157, 73, 0.35)", fontSize: "0.8rem", cursor: "pointer" }}
                >
                  Apply
                </button>
                <a
                  href={`/api/runs/export?format=json&${exportParams.toString()}`}
                  style={{ padding: "7px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--bg-glass-border)", color: "var(--text-secondary)", fontSize: "0.78rem", textDecoration: "none" }}
                >
                  JSON
                </a>
                <a
                  href={`/api/runs/export?format=csv&${exportParams.toString()}`}
                  style={{ padding: "7px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--bg-glass-border)", color: "var(--text-secondary)", fontSize: "0.78rem", textDecoration: "none" }}
                >
                  CSV
                </a>
              </div>

              {/* Runs Table */}
              <div
                style={{
                  borderRadius: "var(--radius-md)",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--bg-glass-border)",
                  overflowX: "auto",
                }}
              >
                {runsLoading ? (
                  <div style={{ padding: "24px", color: "var(--text-secondary)" }}>Loading runs...</div>
                ) : allRuns.length === 0 ? (
                  <div style={{ padding: "24px", color: "var(--text-secondary)", textAlign: "center" }}>
                    No runs match your filters.
                  </div>
                ) : (
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.8rem" }}>
                    <thead>
                      <tr style={{ color: "var(--text-secondary)", textAlign: "left" }}>
                        <th style={{ padding: "10px" }}>Prompt</th>
                        <th style={{ padding: "10px" }}>Conversation</th>
                        <th style={{ padding: "10px" }}>Date</th>
                        <th style={{ padding: "10px" }}>Intent</th>
                        <th style={{ padding: "10px" }}>Complexity</th>
                        <th style={{ padding: "10px" }}>Tier / Model</th>
                        <th style={{ padding: "10px" }}>Token Sav.</th>
                        <th style={{ padding: "10px" }}>Cost Sav.</th>
                        <th style={{ padding: "10px" }}>Quality</th>
                        <th style={{ padding: "10px" }}>Latency</th>
                        <th style={{ padding: "10px" }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {allRuns.map((run) => {
                        const valid = Boolean(run.savingsValid && !run.degraded);
                        return (
                          <tr
                            key={run.id}
                            onClick={() => {
                              if (run.conversationId && run.messageId) {
                                void openConversation(run.conversationId, run.messageId, true);
                              } else {
                                setInspectedRun(run);
                                setInspectedConversationTitle(
                                  run.conversation?.title ?? "Standalone / Legacy Run"
                                );
                              }
                            }}
                            style={{
                              borderTop: "1px solid var(--bg-glass-border)",
                              cursor: "pointer",
                            }}
                          >
                            <td style={{ padding: "10px", maxWidth: "220px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {run.prompt}
                            </td>
                            <td style={{ padding: "10px", color: "var(--text-secondary)" }}>
                              {run.conversation?.title || "Standalone / Legacy"}
                            </td>
                            <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                              {new Date(run.createdAt).toLocaleDateString()}
                            </td>
                            <td style={{ padding: "10px" }}>{run.intentCategory}</td>
                            <td style={{ padding: "10px" }}>{run.complexityLevel || "—"}</td>
                            <td style={{ padding: "10px" }}>
                              {formatTierLabel(run.tierUsed, run.tier0Source)}
                              {run.selectedModel ? ` · ${run.selectedModel}` : ""}
                            </td>
                            <td style={{ padding: "10px" }}>{formatPct(run.tokenSavingsPct, valid)}</td>
                            <td style={{ padding: "10px" }}>{formatPct(run.costSavingsPct, valid)}</td>
                            <td style={{ padding: "10px" }}>
                              {valid ? `${(run.qualityPreservation * 100).toFixed(1)}%` : "N/A"}
                            </td>
                            <td style={{ padding: "10px" }}>{run.optimizedLatencyMs} ms</td>
                            <td style={{ padding: "10px" }}>
                              {run.degraded ? (
                                <span style={{ color: "#f4b4b7" }}>Degraded</span>
                              ) : (
                                <span style={{ color: "#7ad6a5" }}>OK</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Pagination */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.82rem", color: "var(--text-secondary)" }}>
                <span>
                  Page {runsPage} of {runsTotalPages} ({runsTotal} matching runs)
                </span>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    type="button"
                    disabled={runsPage <= 1}
                    onClick={() => setRunsPage((p) => Math.max(1, p - 1))}
                    style={{ padding: "6px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--bg-glass-border)", background: "transparent", color: "var(--text-primary)", cursor: runsPage <= 1 ? "not-allowed" : "pointer", opacity: runsPage <= 1 ? 0.5 : 1 }}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={runsPage >= runsTotalPages}
                    onClick={() => setRunsPage((p) => Math.min(runsTotalPages, p + 1))}
                    style={{ padding: "6px 12px", borderRadius: "var(--radius-sm)", border: "1px solid var(--bg-glass-border)", background: "transparent", color: "var(--text-primary)", cursor: runsPage >= runsTotalPages ? "not-allowed" : "pointer", opacity: runsPage >= runsTotalPages ? 0.5 : 1 }}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Expandable Run Inspector Modal/Drawer */}
      {inspectedRun && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Execution Run Inspector"
          onClick={() => setInspectedRun(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.72)",
            display: "flex",
            justifyContent: "flex-end",
            zIndex: 1000,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(680px, 100vw)",
              height: "100%",
              overflowY: "auto",
              background: "var(--bg-surface)",
              borderLeft: "1px solid var(--bg-glass-border)",
              padding: "24px",
              display: "flex",
              flexDirection: "column",
              gap: "18px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ fontSize: "1.15rem" }}>Execution Details</h2>
              <button
                type="button"
                aria-label="Close execution details"
                onClick={() => setInspectedRun(null)}
                style={{
                  padding: "6px 12px",
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--bg-glass-border)",
                  background: "transparent",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                }}
              >
                Close (Esc)
              </button>
            </div>

            {/* A. Request */}
            <section style={{ padding: "14px", borderRadius: "var(--radius-md)", background: "var(--bg-elevated)", border: "1px solid var(--bg-glass-border)" }}>
              <h3 style={{ fontSize: "0.8rem", color: "var(--accent-glow)", marginBottom: "8px" }}>A. REQUEST</h3>
              <p style={{ fontSize: "0.86rem", whiteSpace: "pre-wrap", marginBottom: "8px" }}>{inspectedRun.prompt}</p>
              <div style={{ fontSize: "0.75rem", color: "var(--text-secondary)", display: "flex", flexWrap: "wrap", gap: "12px" }}>
                <span>ID: {inspectedRun.id}</span>
                <span>Time: {new Date(inspectedRun.createdAt).toLocaleString()}</span>
                <span>Conversation: {inspectedConversationTitle || "Standalone / Legacy"}</span>
              </div>
            </section>

            {/* B. Naive Baseline */}
            <section style={{ padding: "14px", borderRadius: "var(--radius-md)", background: "var(--bg-elevated)", border: "1px solid var(--bg-glass-border)" }}>
              <h3 style={{ fontSize: "0.8rem", color: "var(--accent-glow)", marginBottom: "8px" }}>B. NAIVE BASELINE</h3>
              {inspectedRun.naiveAnswer ? (
                <>
                  <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginBottom: "8px" }}>
                    Model: {inspectedRun.naiveModel || "openai/gpt-oss-120b"} · {inspectedRun.naiveTokensIn} in / {inspectedRun.naiveTokensOut} out · {formatCost(inspectedRun.naiveCostUsd)} · {inspectedRun.naiveLatencyMs} ms
                  </div>
                  <pre style={{ whiteSpace: "pre-wrap", fontSize: "0.82rem", fontFamily: "var(--font-body)", color: "var(--text-primary)" }}>
                    {inspectedRun.naiveAnswer}
                  </pre>
                </>
              ) : (
                <p style={{ fontSize: "0.82rem", color: "var(--text-secondary)" }}>
                  N/A — {inspectedRun.savingsInvalidReason || "No baseline comparison was executed for this turn."}
                </p>
              )}
            </section>

            {/* C. Kifayat Optimized Execution */}
            <section style={{ padding: "14px", borderRadius: "var(--radius-md)", background: "var(--bg-elevated)", border: "1px solid var(--bg-glass-border)" }}>
              <h3 style={{ fontSize: "0.8rem", color: "var(--accent-glow)", marginBottom: "8px" }}>C. KIFAYAT OPTIMIZED EXECUTION</h3>
              <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)", marginBottom: "8px", display: "flex", flexWrap: "wrap", gap: "10px" }}>
                <span>Tier: {formatTierLabel(inspectedRun.tierUsed, inspectedRun.tier0Source)}</span>
                <span>Provider: {inspectedRun.provider || "N/A"}</span>
                <span>BYOK Used: {inspectedRun.byokUsed ? "Yes" : "No"}</span>
                <span>Model: {inspectedRun.selectedModel || "N/A"}</span>
                {inspectedRun.requestedModel && (
                  <span>Requested Model: {inspectedRun.requestedModel}</span>
                )}
                {inspectedRun.confirmedModel && (
                  <span>Confirmed Model: {inspectedRun.confirmedModel}</span>
                )}
                {inspectedRun.effectiveBaseUrl && (
                  <span>Endpoint: {inspectedRun.effectiveBaseUrl}</span>
                )}
                <span>Intent: {inspectedRun.intentCategory}</span>
                <span>
                  Complexity: {inspectedRun.complexityLevel || "N/A"}
                  {typeof inspectedRun.complexityScore === "number"
                    ? ` (${inspectedRun.complexityScore.toFixed(2)})`
                    : ""}
                </span>
                <span>Tokens: {inspectedRun.optimizedTokensIn} in / {inspectedRun.optimizedTokensOut} out</span>
                <span>Cost: {formatCost(inspectedRun.optimizedCostUsd)}</span>
                <span>Latency: {inspectedRun.optimizedLatencyMs} ms</span>
              </div>
              {inspectedRun.errorMessage && (
                <div style={{ fontSize: "0.76rem", color: "#f4b4b7", marginBottom: "8px" }}>
                  Provider Note: {inspectedRun.errorMessage}
                </div>
              )}
              <pre style={{ whiteSpace: "pre-wrap", fontSize: "0.82rem", fontFamily: "var(--font-body)", color: "var(--text-primary)" }}>
                {inspectedRun.optimizedAnswer}
              </pre>
            </section>

            {/* D. Savings & Quality */}
            <section style={{ padding: "14px", borderRadius: "var(--radius-md)", background: "var(--bg-elevated)", border: "1px solid var(--bg-glass-border)" }}>
              <h3 style={{ fontSize: "0.8rem", color: "var(--accent-glow)", marginBottom: "8px" }}>D. SAVINGS &amp; QUALITY</h3>
              <div style={{ fontSize: "0.82rem", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                <div>
                  Token Savings:{" "}
                  <strong>
                    {formatPct(
                      inspectedRun.tokenSavingsPct,
                      inspectedRun.savingsValid && !inspectedRun.degraded
                    )}
                  </strong>
                </div>
                <div>
                  Cost Savings:{" "}
                  <strong>
                    {formatPct(
                      inspectedRun.costSavingsPct,
                      inspectedRun.savingsValid && !inspectedRun.degraded
                    )}
                  </strong>
                </div>
                <div>
                  Quality Similarity:{" "}
                  <strong>
                    {inspectedRun.savingsValid && !inspectedRun.degraded
                      ? `${(inspectedRun.qualityPreservation * 100).toFixed(1)}%`
                      : "N/A"}
                  </strong>
                </div>
                <div>
                  Savings Valid: <strong>{inspectedRun.savingsValid ? "Yes" : "No"}</strong>
                </div>
                <div>
                  Degraded: <strong>{inspectedRun.degraded ? "Yes (Fallback exhausted)" : "No"}</strong>
                </div>
                <div>
                  Decomposed:{" "}
                  <strong>
                    {inspectedRun.wasDecomposed ? `Yes (${inspectedRun.subtaskCount} subtasks)` : "No"}
                  </strong>
                </div>
              </div>
              {inspectedRun.savingsInvalidReason && (
                <div style={{ marginTop: "8px", fontSize: "0.76rem", color: "var(--text-secondary)" }}>
                  Note: {inspectedRun.savingsInvalidReason}
                </div>
              )}
            </section>

            {/* E. Routing Explanation */}
            <section style={{ padding: "14px", borderRadius: "var(--radius-md)", background: "var(--bg-elevated)", border: "1px solid var(--bg-glass-border)" }}>
              <h3 style={{ fontSize: "0.8rem", color: "var(--accent-glow)", marginBottom: "8px" }}>E. ROUTING EXPLANATION</h3>
              <p style={{ fontSize: "0.82rem", color: "var(--text-primary)", marginBottom: "6px" }}>
                {inspectedRun.routingReason ||
                  `Routed to ${formatTierLabel(inspectedRun.tierUsed, inspectedRun.tier0Source)} for intent "${inspectedRun.intentCategory}".`}
              </p>
              <p style={{ fontSize: "0.74rem", color: "var(--text-secondary)" }}>
                Internal routing confidence: {(inspectedRun.routingConfidence * 100).toFixed(1)}%
                {" "}(heuristic cascade signal only — not an accuracy measure).
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
