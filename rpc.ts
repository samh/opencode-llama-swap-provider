import { Rpc } from "@opencode/plugin/rpc";

export const Progress = Rpc.define({
  id: "llama-swap.progress",
  methods: {},
  events: {
    updated: {
      schema: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          message: { type: "string" },
        },
        required: ["sessionID", "message"],
        additionalProperties: false,
      },
    },
  },
});
