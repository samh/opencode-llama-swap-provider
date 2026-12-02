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

`baseURL` and optional `apiKey` can also be supplied through
`LLAMA_SWAP_BASE_URL` and `LLAMA_SWAP_API_KEY`. The refresh interval is in
seconds. The last successful catalogue remains available during fetch failures.

The plugin selects primary text-generating models with advertised tool support
and explicitly selected text aliases. It uses public context and modality
metadata, and creates variants from the advertised `reasoningEfforts` only.
Variants send `reasoning.effort` to the Responses API. Auxiliary aliases retain
their server-defined behaviour and have no effort variants.

Output limits use `meta.llamaswap.maxOutputTokens` or `max_output_tokens` when
available; otherwise the configured fallback is capped at half the context.

## Development

```sh
npm run typecheck
npm test
opencode models --standalone
```

Backend support for Responses, modalities and individual reasoning efforts
depends on the server implementation; discovery does not load models to probe
these capabilities.
