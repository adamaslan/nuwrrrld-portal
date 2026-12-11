"use client";
import { useState, useRef, useEffect } from "react";
import { NU_AI_DISCLAIMER } from "@/lib/nuai";
import type { ChatMessage } from "@/lib/nuai";
import { consumeSSE } from "@/lib/shared/sse";
import { aiErrorCopy } from "@/lib/ai-error-copy";
import { MarkdownLite } from "@/components/MarkdownLite";
import "./nuai.css";

const SUGGESTED_PROMPTS = [
  "Explain today's signals",
  "What's the market tone?",
  "Is my watchlist overconcentrated?",
  "What does RSI indicate right now?",
];

export function NuAIChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleSend(overrideText?: string) {
    const text = (overrideText ?? input).trim();
    if (!text || loading) return;
    const userMsg: ChatMessage = { role: "user", content: text, timestamp: new Date().toISOString() };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setLoading(true);
    setError(null);

    // Add a streaming assistant placeholder
    const assistantPlaceholder: ChatMessage = { role: "assistant", content: "", timestamp: new Date().toISOString() };
    setMessages(m => [...m, assistantPlaceholder]);

    try {
      const res = await fetch("/api/nuai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "text/event-stream, application/json" },
        body: JSON.stringify({ messages: next }),
      });

      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error === "upgrade_required"
          ? "Nu AI requires a Pro subscription. Upgrade to continue."
          : `HTTP 403`);
      }
      if (!res.ok) {
        // The 503 body carries error/reason/lastStatus — name the cause
        // (provider outage, rate limit, quota) instead of the raw "HTTP 503"
        // the 2026-12-08 outage surfaced as the chat answer.
        const data = await res.json().catch(() => ({}));
        const specific = aiErrorCopy({ status: res.status, code: data?.error, reason: data?.reason });
        throw new Error(specific || "Nu AI is unavailable — try again shortly.");
      }

      const contentType = res.headers.get("content-type") ?? "";

      if (contentType.includes("text/event-stream")) {
        // Streaming path: use shared consumeSSE parser
        await consumeSSE(res, (_delta, accumulated) => {
          setMessages(m => {
            const copy = [...m];
            const lastIdx = copy.map(msg => msg.role).lastIndexOf("assistant");
            if (lastIdx !== -1) copy[lastIdx] = { ...copy[lastIdx], content: accumulated };
            return copy;
          });
        });
      } else {
        // Fallback: non-streaming JSON response
        const data = await res.json();
        setMessages(m => {
          const copy = [...m];
          copy[copy.length - 1] = data.message;
          return copy;
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reach Nu AI");
      // Restore the failed message to the input so the send button
      // re-enables and the user can retry without retyping.
      setInput(text);
      // Remove the empty placeholder on error
      setMessages(m => m.filter((_, i) => i !== m.length - 1 || m[m.length - 1].content !== ""));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="nuai-container">
      {messages.length === 0 && (
        <div className="nuai-empty">
          <p className="nuai-empty-emoji">✦</p>
          <p className="nuai-empty-title">Nu AI</p>
          <p className="nuai-empty-sub">Ask about your portfolio, signals, or market concepts.</p>
          <div className="nuai-chips">
            {SUGGESTED_PROMPTS.map(p => (
              <button key={p} className="nuai-chip" onClick={() => handleSend(p)}>
                {p}
              </button>
            ))}
          </div>
          <p className="nuai-disclaimer">{NU_AI_DISCLAIMER}</p>
        </div>
      )}

      <div className="nuai-messages">
        {messages.map((m, i) => (
          <div key={i} className={`nuai-bubble nuai-bubble--${m.role}`}>
            {m.role === "assistant" && m.content === "" && loading ? (
              <p className="nuai-typing">Nu AI is thinking…</p>
            ) : m.role === "assistant" ? (
              <MarkdownLite className="nuai-bubble-text" text={m.content} />
            ) : (
              <p className="nuai-bubble-text">{m.content}</p>
            )}
          </div>
        ))}
        {error && <p className="nuai-error">{error}</p>}
        <div ref={bottomRef} />
      </div>

      <div className="nuai-input-row">
        <textarea
          className="nuai-input"
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="Ask Nu AI…"
          rows={2}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); handleSend(); } }}
        />
        <button className="nuai-send" onClick={() => handleSend()} disabled={loading || !input.trim()}>↑</button>
      </div>
      <p className="nuai-footer-disclaimer">Not financial advice · <a href="/terms-of-service">Terms</a></p>
    </div>
  );
}
