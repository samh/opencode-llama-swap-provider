import { Plugin } from "@opencode/plugin/tui";
import { createSignal, Show } from "solid-js";
import { Progress } from "./rpc.ts";

export default Plugin.define({
  id: "llama-swap.discovery",
  setup(ctx) {
    if (ctx.options.progress === false) return;
    const [messages, setMessages] = createSignal<Record<string, string>>({});
    const unsubscribe = ctx.client.rpc(Progress).events.on("updated", event => {
      const { sessionID, message } = event.data as { sessionID: string; message: string };
      setMessages(previous => {
        const next = { ...previous };
        if (message) next[sessionID] = message;
        else delete next[sessionID];
        return next;
      });
    });
    ctx.ui.slot({
      append: "prompt.footer.status",
      render: ({ sessionID }) => (
        <Show when={sessionID && messages()[sessionID]}>
          {message => <text fg={ctx.theme.text.muted}>{message()}</text>}
        </Show>
      ),
    });
    return unsubscribe;
  },
});
