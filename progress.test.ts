import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLoading, formatPrompt, observeSSE } from "./progress.ts";

test("progress excludes cached tokens and estimates remaining time", () => {
  assert.equal(formatPrompt({ total: 100, cache: 20, processed: 60, time_ms: 5000 }),
    "Prompt 50% · 40/80 uncached tokens · ETA 5s");
  assert.equal(formatPrompt({ total: 100, cache: 100, processed: 100 }),
    "Prompt 100% · 0/0 uncached tokens");
  assert.equal(formatPrompt({ total: -1, processed: 2 }), undefined);
});

test("loading status matches aliases and sanitizes status text", () => {
  const models = [{ id: "example", aliases: ["small"], state: "starting",
    loadingProgress: 0.42, loadingMessage: "Loading\nweights" }];
  assert.equal(formatLoading(models, "small"), "Loading model 42% · Loading weights");
  assert.equal(formatLoading(models, "other"), "");
});

test("SSE observation preserves bytes across chunk boundaries and clears on completion", async () => {
  const chunks = ["data: {\"prompt_", "progress\":{\"total\":4,\"processed\":2}}\n\n",
    "data: [DONE]\n\n"];
  const encoder = new TextEncoder();
  const events: unknown[] = [];
  let ended = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  const result = await new Response(observeSSE(body, event => events.push(event), () => ended++)).text();
  assert.equal(result, chunks.join(""));
  assert.deepEqual(events, [{ prompt_progress: { total: 4, processed: 2 } }]);
  assert.equal(ended, 1);
});

test("cancelling observation cancels upstream and clears progress", async () => {
  let cancelled = false;
  let ended = false;
  const body = new ReadableStream<Uint8Array>({ cancel() { cancelled = true; } });
  const stream = observeSSE(body, () => {}, () => { ended = true; });
  await stream.cancel();
  assert.equal(cancelled, true);
  assert.equal(ended, true);
});
