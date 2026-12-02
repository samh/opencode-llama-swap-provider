import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCatalogue } from "./models.ts";

const entry = {
  id: "example",
  context_length: 16384,
  architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  capabilities: { function_calling: true },
  meta: { llamaswap: { type: "model", reasoning: true, reasoningEfforts: ["none", "high", "unknown"] } },
};

test("uses advertised limits and exact supported effort variants", () => {
  const [model] = parseCatalogue({ data: [entry] }, 16384, []);
  assert.deepEqual(model.limit, { context: 16384, output: 8192 });
  assert.deepEqual(model.variants.map(variant => variant.body), [
    { reasoning: { effort: "none" } },
    { reasoning: { effort: "high" } },
  ]);
  assert.deepEqual(model.capabilities.input, ["text", "image"]);
});

test("includes only selected aliases without reasoning variants", () => {
  const alias = { ...entry, id: "title-generator", meta: { llamaswap: { ...entry.meta.llamaswap, type: "alias" } } };
  const models = parseCatalogue({ data: [alias, { ...alias, id: "example:high" }] }, 16384, ["title-generator"]);
  assert.deepEqual(models.map(model => [model.id, model.variants]), [["title-generator", []]]);
});

test("excludes non-chat, non-tool and invalid-context primary models", () => {
  const data = [
    { ...entry, capabilities: { function_calling: false } },
    { ...entry, architecture: { input_modalities: ["text"], output_modalities: ["audio"] } },
    { ...entry, context_length: -1 },
  ];
  assert.deepEqual(parseCatalogue({ data }, 16384, []), []);
  assert.throws(() => parseCatalogue({}, 16384, []));
});
