import { Model, Provider } from "@opencode/plugin";

const providerID = Provider.ID.make("llama-swap");
const efforts = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function parseCatalogue(payload: unknown, defaultOutput: number, aliases: readonly string[]): Model.Info[] {
  const data = record(payload).data;
  if (!Array.isArray(data)) throw new Error("Expected llama-swap catalogue data array");
  const models = new Map<string, Model.Info>();

  for (const value of data) {
    const entry = record(value);
    const meta = record(entry.meta);
    const swap = record(meta.llamaswap);
    const architecture = record(entry.architecture);
    const capabilities = record(entry.capabilities);
    const id = entry.id;
    if (typeof id !== "string" || !id || id.includes("#")) continue;
    const auxiliary = swap.type === "alias" && aliases.includes(id);
    if (swap.type !== "model" && !auxiliary) continue;
    const input = strings(architecture.input_modalities);
    const output = strings(architecture.output_modalities);
    if (!input.includes("text") || !output.includes("text")) continue;
    if (!auxiliary && capabilities.function_calling !== true) continue;
    const context = positive(entry.context_length) ?? positive(entry.context_window) ?? positive(meta.n_ctx);
    if (!context || context < 2) continue;
    const advertised = strings(swap.reasoningEfforts);
    const variants = !auxiliary && swap.reasoning === true
      ? efforts.filter(effort => advertised.includes(effort)).map(effort => ({
          id: Model.VariantID.make(effort),
          body: { reasoning: { effort } },
        }))
      : [];
    models.set(id, {
      ...Model.Info.default(providerID, Model.ID.make(id)),
      name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : id,
      capabilities: { tools: capabilities.function_calling === true, input, output },
      variants,
      limit: {
        context,
        output: Math.min(
          positive(swap.maxOutputTokens) ?? positive(entry.max_output_tokens) ?? Math.min(defaultOutput, Math.floor(context / 2)),
          context - 1,
        ),
      },
    });
  }
  return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
}
