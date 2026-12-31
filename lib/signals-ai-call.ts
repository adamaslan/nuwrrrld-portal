import "server-only";
import { fetchWithModelFallbackChecked } from "@/lib/openrouter";

/** Buffers a streamed completion to text. Same frame handling as the precompute route. */
export async function collectStreamText(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6).trim();
      if (payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload) as { choices?: Array<{ delta?: { content?: string } }> };
        text += parsed.choices?.[0]?.delta?.content ?? "";
      } catch {
        /* skip a malformed frame */
      }
    }
  }
  return text;
}

/** One model call for the signals card pack, through the shared free-model fallback chain. */
export async function callCardPackModel(apiKey: string, prompt: string, timeoutMs = 60_000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const { response } = await fetchWithModelFallbackChecked(
      apiKey,
      { max_tokens: 1200, stream: true, temperature: 0.2, messages: [{ role: "user", content: prompt }] },
      "NuWrrrld Signals - Card Pack",
      ctrl.signal,
    );
    return await collectStreamText(response.body!);
  } finally {
    clearTimeout(timer);
  }
}
