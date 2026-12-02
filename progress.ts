import type { Plugin } from "@opencode/plugin";
import { Progress } from "./rpc.ts";

function number(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function formatPrompt(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return;
  const { total, processed, cache = 0, time_ms } = value as Record<string, unknown>;
  if (!number(total) || !number(processed) || !number(cache)) return;
  const remaining = Math.max(0, total - cache);
  const done = Math.min(remaining, Math.max(0, processed - cache));
  const percent = remaining ? Math.round(100 * done / remaining) : 100;
  const eta = number(time_ms) && done > 0 && done < remaining
    ? ` · ETA ${Math.max(1, Math.ceil((remaining - done) * time_ms / done / 1000))}s`
    : "";
  return `Prompt ${percent}% · ${done}/${remaining} uncached tokens${eta}`;
}

export function formatLoading(data: unknown, modelID: string): string {
  if (!Array.isArray(data)) return "";
  const model = data.find(item => item?.id === modelID)
    ?? data.find(item => Array.isArray(item?.aliases) && item.aliases.includes(modelID));
  if (model?.state !== "starting") return "";
  const percent = number(model.loadingProgress) && model.loadingProgress <= 1
    ? ` ${Math.round(model.loadingProgress * 100)}%` : "";
  const detail = typeof model.loadingMessage === "string"
    ? model.loadingMessage.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").trim().slice(0, 120) : "";
  return `Loading model${percent}${detail ? ` · ${detail}` : ""}`;
}

// Observe SSE without consuming or changing the bytes passed to OpenCode.
export function observeSSE(body: ReadableStream<Uint8Array>, onData: (data: unknown) => void,
  onEnd: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let finished = false;
  function end() {
    if (finished) return;
    finished = true;
    reader.releaseLock();
    onEnd();
  }
  function line(text: string) {
    if (!text.startsWith("data:")) return;
    try { onData(JSON.parse(text.slice(5))); } catch { /* Optional telemetry. */ }
  }
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          line(pending + decoder.decode());
          end();
          controller.close();
          return;
        }
        const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
        pending = lines.pop() ?? "";
        for (const text of lines) line(text);
        controller.enqueue(value);
      } catch (error) {
        end();
        controller.error(error);
      }
    },
    async cancel(reason) {
      try { await reader.cancel(reason); } finally { end(); }
    },
  });
}

async function watchLoading(request: Request, endpoint: string, modelID: string,
  signal: AbortSignal, report: (message: string) => void) {
  try {
    const url = new URL(endpoint);
    url.pathname = url.pathname.replace(/\/v1\/?$/, "") + "/api/events";
    const headers = new Headers({ accept: "text/event-stream" });
    const auth = request.headers.get("authorization");
    if (auth) headers.set("authorization", auth);
    const response = await fetch(url, { headers, signal, redirect: "error" });
    if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) {
      await response.body?.cancel();
      return;
    }
    const stream = observeSSE(response.body, value => {
      const event = value as { type?: string; data?: string };
      if (event?.type === "modelStatus" && typeof event.data === "string") {
        report(formatLoading(JSON.parse(event.data), modelID));
      }
    }, () => {});
    const reader = stream.getReader();
    try {
      while (!(await reader.read()).done) { /* Drain event feed. */ }
    } finally {
      reader.releaseLock();
    }
  } catch { /* Loading status is optional. */ }
  finally { report(""); }
}

export async function registerProgress(ctx: Plugin.Context, endpoint: string, signal: AbortSignal) {
  const rpc = await ctx.rpc.register(Progress, {});
  const active = new Map<string, { loading: AbortController; message: string; kind: string }>();
  function report(sessionID: string, state: NonNullable<ReturnType<typeof active.get>>, message: string) {
    if (active.get(sessionID) !== state || state.message === message) return;
    state.message = message;
    void rpc.events.emit("updated", { sessionID, message }).catch(() => {});
  }
  function clear(sessionID: string) {
    const state = active.get(sessionID);
    if (!state) return;
    state.loading.abort();
    report(sessionID, state, "");
    active.delete(sessionID);
  }
  const scope = { providerID: "llama-swap" };
  await ctx.session.hook("http.request", event => {
    if (event.kind !== "primary" && event.kind !== "compaction") return;
    const url = new URL(event.request.url);
    const configured = new URL(endpoint);
    if (url.origin !== configured.origin ||
        url.pathname !== `${configured.pathname.replace(/\/+$/, "")}/responses`) return;
    clear(event.sessionID);
    const state = { loading: new AbortController(), message: "", kind: event.kind };
    active.set(event.sessionID, state);
    const watchSignal = AbortSignal.any([state.loading.signal, signal, event.request.signal]);
    void watchLoading(event.request, endpoint, event.model.id, watchSignal, message => {
      if (!watchSignal.aborted) report(event.sessionID, state, message);
    });
  }, scope);
  await ctx.session.hook("http.response", event => {
    const state = active.get(event.sessionID);
    if (!state || state.kind !== event.kind) return;
    state.loading.abort();
    report(event.sessionID, state, "");
    if (!event.response.ok || !event.response.body ||
        !event.response.headers.get("content-type")?.includes("text/event-stream")) {
      clear(event.sessionID);
      return;
    }
    let output = false;
    const body = observeSSE(event.response.body, value => {
      const item = value as { type?: string; prompt_progress?: unknown };
      if (!item || typeof item !== "object") return;
      if (item.type === "response.output_item.added" || item.type?.includes(".delta")) {
        output = true;
        report(event.sessionID, state, "");
      }
      if (!output) {
        const message = formatPrompt(item.prompt_progress);
        if (message) report(event.sessionID, state, message);
      }
    }, () => {
      if (active.get(event.sessionID) === state) clear(event.sessionID);
    });
    event.response = new Response(body, {
      status: event.response.status,
      statusText: event.response.statusText,
      headers: event.response.headers,
    });
  }, scope);
  await ctx.session.hook("retry", event => {
    clear(event.sessionID);
  }, scope);
  void (async () => {
    try {
      for await (const event of ctx.event.subscribe({
        types: ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"],
        signal,
      })) clear(event.data.sessionID);
    } catch { /* Plugin unload. */ }
  })();
  signal.addEventListener("abort", () => {
    for (const sessionID of active.keys()) clear(sessionID);
  }, { once: true });
}
