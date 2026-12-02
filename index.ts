import { Model, Plugin, Provider } from "@opencode/plugin";
import { parseCatalogue } from "./models.ts";

export default Plugin.define({
  id: "llama-swap.discovery",
  async setup(ctx) {
    const baseURL = ctx.options.baseURL ?? process.env.LLAMA_SWAP_BASE_URL;
    if (typeof baseURL !== "string") throw new Error("llama-swap baseURL is required");
    const url = new URL(baseURL);
    if (!["http:", "https:"].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
      throw new Error("llama-swap baseURL must be an HTTP(S) API URL");
    }
    const endpoint = url.href.replace(/\/+$/, "");
    const apiKey = ctx.options.apiKey ?? process.env.LLAMA_SWAP_API_KEY;
    if (apiKey !== undefined && typeof apiKey !== "string") throw new Error("Invalid llama-swap apiKey");
    const interval = ctx.options.refreshInterval ?? 60;
    const defaultOutput = ctx.options.defaultMaxOutputTokens ?? 16384;
    const aliases = ctx.options.aliases ?? ["title-generator", "small", "medium"];
    if (typeof interval !== "number" || !Number.isSafeInteger(interval) || interval < 1 || interval > 2147483 ||
        typeof defaultOutput !== "number" || !Number.isSafeInteger(defaultOutput) || defaultOutput < 1 ||
        !Array.isArray(aliases) || !aliases.every(alias => typeof alias === "string")) {
      throw new Error("Invalid llama-swap refreshInterval, defaultMaxOutputTokens or aliases");
    }
    const providerID = Provider.ID.make("llama-swap");
    let models: Model.Info[] = [];
    let stopped = false;
    let refreshing = false;
    const controller = new AbortController();
    async function refresh() {
      if (stopped || refreshing) return;
      refreshing = true;
      try {
        const response = await fetch(`${endpoint}/models`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const next = parseCatalogue(await response.json(), defaultOutput as number, aliases as string[]);
        if (stopped || JSON.stringify(next) === JSON.stringify(models)) return;
        const previous = models;
        models = next;
        try {
          await ctx.provider.reload();
        } catch (error) {
          models = previous;
          throw error;
        }
      } catch (error) {
        if (!stopped) console.warn("llama-swap catalogue refresh failed:", error);
      } finally {
        refreshing = false;
      }
    }
    await ctx.provider.transform(editor => {
      editor.add({
        info: {
          ...Provider.Info.empty(providerID),
          name: "llama-swap",
          activation: "enabled",
          package: "@opencode/ai/providers/openai-compatible/responses",
          settings: { baseURL: endpoint, apiKey: apiKey || false },
        },
        models,
      });
    });
    await refresh();
    const timer = setInterval(() => void refresh(), interval * 1000);
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
    };
  },
});
