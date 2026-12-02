import { Integration, Model, Plugin, Provider } from "@opencode/plugin";
import { parseCatalogue } from "./models.ts";
import { registerProgress } from "./progress.ts";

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
    const configuredKey = ctx.options.apiKey;
    if (configuredKey !== undefined && typeof configuredKey !== "string") throw new Error("Invalid llama-swap apiKey");
    const interval = ctx.options.refreshInterval ?? 60;
    const defaultOutput = ctx.options.defaultMaxOutputTokens ?? 16384;
    const aliases = ctx.options.aliases ?? ["title-generator", "small", "medium"];
    if (typeof interval !== "number" || !Number.isSafeInteger(interval) || interval < 1 || interval > 2147483 ||
        typeof defaultOutput !== "number" || !Number.isSafeInteger(defaultOutput) || defaultOutput < 1 ||
        !Array.isArray(aliases) || !aliases.every(alias => typeof alias === "string")) {
      throw new Error("Invalid llama-swap refreshInterval, defaultMaxOutputTokens or aliases");
    }
    const providerID = Provider.ID.make("llama-swap");
    const integrationID = Integration.ID.make("llama-swap");
    await ctx.integration.transform(editor => {
      editor.update(integrationID, integration => {
        integration.name = "llama-swap";
      });
      editor.method.update({ integrationID, method: { type: "key", label: "API key" } });
      editor.method.update({ integrationID, method: { type: "env", names: ["LLAMA_SWAP_API_KEY"] } });
    });
    let models: Model.Info[] = [];
    let sourceConnection: Awaited<ReturnType<typeof ctx.integration.connection.active>>;
    let apiKey: string | undefined;
    let initialized = false;
    let stopped = false;
    let refreshing = false;
    let pending = false;
    const controller = new AbortController();
    if (ctx.options.progress !== false) await registerProgress(ctx, endpoint, controller.signal);
    async function refresh() {
      if (stopped) return;
      if (refreshing) {
        pending = true;
        return;
      }
      refreshing = true;
      try {
        const connection = await ctx.integration.connection.active(integrationID);
        const credential = connection?.type === "credential"
          ? await ctx.integration.connection.resolve(connection)
          : undefined;
        if (stopped) return;
        const key = connection?.type === "credential"
          ? credential?.type === "key" ? credential.key : undefined
          : process.env.LLAMA_SWAP_API_KEY || configuredKey || undefined;
        const changed = !initialized || key !== apiKey ||
          JSON.stringify(connection) !== JSON.stringify(sourceConnection);
        if (changed) {
          models = [];
          apiKey = key;
          sourceConnection = connection;
          initialized = false;
          await ctx.provider.reload();
          initialized = true;
        }
        if (connection?.type === "credential" && !key) return;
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
        if (pending) {
          pending = false;
          void refresh();
        }
      }
    }
    await ctx.provider.transform(editor => {
      editor.add({
        info: {
          ...Provider.Info.empty(providerID),
          name: "llama-swap",
          activation: "enabled",
          integrationID,
          package: "@opencode/ai/providers/openai-compatible/responses",
          ...(ctx.options.progress === false ? {} : { body: { return_progress: true } }),
          settings: {
            baseURL: endpoint,
            ...(sourceConnection?.type === "credential" ? {} : { apiKey: apiKey || false }),
          },
        },
        models,
        sourceConnection,
      });
    });
    await refresh();
    const timer = setInterval(() => void refresh(), interval * 1000);
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["credential.updated", "credential.switched"],
          signal: controller.signal,
        })) {
          if (event.data.integrationID === integrationID) void refresh();
        }
      } catch (error) {
        if (!stopped) console.warn("llama-swap credential subscription failed:", error);
      }
    })();
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
    };
  },
});
