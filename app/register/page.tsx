"use client";

import { useState, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Registration failed.");
        return;
      }
      router.push("/workspace");
      router.refresh();
    } catch {
      setError("Network error while creating account.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "420px",
          background: "var(--bg-surface)",
          border: "1px solid var(--bg-glass-border)",
          borderRadius: "var(--radius-lg)",
          padding: "32px",
          boxShadow: "var(--shadow-card)",
        }}
      >
        <div style={{ marginBottom: "24px", textAlign: "center" }}>
          <Link
            href="/"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "10px",
              textDecoration: "none",
              marginBottom: "14px",
            }}
          >
            <span className="lp-logo__mark">K</span>
            <span className="lp-logo__name">Kifayat</span>
          </Link>
          <h1 style={{ fontSize: "1.4rem", marginBottom: "6px" }}>Create Account</h1>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.9rem" }}>
            Start your own private Kifayat workspace with persistent chat threads.
          </p>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <label
              htmlFor="reg-name"
              style={{ display: "block", fontSize: "0.82rem", color: "var(--text-secondary)", marginBottom: "6px" }}
            >
              Name (optional)
            </label>
            <input
              id="reg-name"
              type="text"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ada Lovelace"
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--bg-glass-border)",
                background: "var(--bg-elevated)",
                color: "var(--text-primary)",
                fontSize: "0.95rem",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="reg-email"
              style={{ display: "block", fontSize: "0.82rem", color: "var(--text-secondary)", marginBottom: "6px" }}
            >
              Email
            </label>
            <input
              id="reg-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--bg-glass-border)",
                background: "var(--bg-elevated)",
                color: "var(--text-primary)",
                fontSize: "0.95rem",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="reg-password"
              style={{ display: "block", fontSize: "0.82rem", color: "var(--text-secondary)", marginBottom: "6px" }}
            >
              Password (8+ chars, letters & numbers)
            </label>
            <input
              id="reg-password"
              type="password"
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--bg-glass-border)",
                background: "var(--bg-elevated)",
                color: "var(--text-primary)",
                fontSize: "0.95rem",
              }}
            />
          </div>

          {error && (
            <div
              role="alert"
              style={{
                padding: "10px 12px",
                borderRadius: "var(--radius-sm)",
                background: "rgba(192, 68, 74, 0.14)",
                border: "1px solid rgba(192, 68, 74, 0.4)",
                color: "#f4b4b7",
                fontSize: "0.85rem",
              }}
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="lp-btn lp-btn--primary"
            style={{
              width: "100%",
              justifyContent: "center",
              cursor: loading ? "wait" : "pointer",
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? "Creating account..." : "Create Account"}
          </button>
        </form>

        <div
          style={{
            marginTop: "20px",
            paddingTop: "16px",
            borderTop: "1px solid var(--bg-glass-border)",
            display: "flex",
            justifyContent: "space-between",
            fontSize: "0.85rem",
            color: "var(--text-secondary)",
          }}
        >
          <Link href="/login" style={{ color: "var(--accent-glow)", textDecoration: "none" }}>
            Already have an account?
          </Link>
          <Link href="/engine" style={{ color: "var(--text-secondary)", textDecoration: "none" }}>
            Compare Dashboard →
          </Link>
        </div>
      </div>
    </div>
  );
}
