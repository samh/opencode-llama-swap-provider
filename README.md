# OpenCode llama-swap provider

An OpenCode V2 server plugin that discovers model definitions from llama-swap
and uses OpenCode's native OpenAI-compatible Responses runtime.

## Configuration

Install dependencies with `npm install`, then add the local package to your
OpenCode configuration:

```jsonc
{
  "plugins": [{
    "package": "/absolute/path/to/opencode-llama-swap-provider",
    "options": {
      "baseURL": "http://localhost:8001/v1",
      "refreshInterval": 60,
      "defaultMaxOutputTokens": 16384,
      "aliases": ["title-generator", "small", "medium"]
    }
  }]
}
```

`baseURL` can also be supplied through `LLAMA_SWAP_BASE_URL`. The refresh
interval is in seconds. The last successful catalogue remains available during
fetch failures for the same connection.

### Authentication

For authenticated servers, use `/connect` and select **llama-swap**, or run
`opencode auth login llama-swap --method key`. OpenCode manages the saved
credential and active account. The catalogue refreshes when accounts change.

Credentials are selected in this order:

1. Active saved OpenCode account.
2. `LLAMA_SWAP_API_KEY` in the OpenCode server environment.
3. Optional `apiKey` plugin option (supports OpenCode config substitutions,
   such as `{file:~/.secrets/llama-swap-key}`).
4. No authentication if none of the above is supplied.

For unauthenticated servers, omit `apiKey` or leave it empty. No login is
required.

The plugin selects primary text-generating models with advertised tool support
and explicitly selected text aliases. It uses public context and modality
metadata, and creates variants from the advertised `reasoningEfforts` only.
Variants send `reasoning.effort` to the Responses API. Auxiliary aliases retain
their server-defined behaviour and have no effort variants.

Output limits use `meta.llamaswap.maxOutputTokens` or `max_output_tokens` when
available; otherwise the configured fallback is capped at half the context.

### Progress display

The TUI shows model loading status from llama-swap's `/api/events` feed and
prompt processing progress from Responses SSE telemetry alongside the prompt
footer. Prompt progress excludes cached tokens and includes an ETA when
available. The display clears when generation begins or the request ends.
Backends without telemetry continue normally. Set the plugin option
`"progress": false` to disable progress monitoring and the request flag.

## Development

```sh
npm run typecheck
npm test
opencode models --standalone
```

Backend support for Responses, modalities and individual reasoning efforts
depends on the server implementation; discovery does not load models to probe
these capabilities.
