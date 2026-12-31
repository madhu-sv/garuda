# Models

Claude, Gemini, OpenAI-compatible providers, local models, prices and context windows.

## Models

`-m` (or `GARUDA_MODEL`) takes a Claude model id, or `<provider>/<model>` for other providers:

```sh
g -m claude-sonnet-5-6               # Anthropic (ANTHROPIC_API_KEY)
g -m ollama/qwen3-coder:30b          # Ollama on this machine
g -m lmstudio/<model>                # LM Studio (also: llamacpp/…, vllm/…)
g -m google/gemini-4-hydrogen        # Google's Gemini API (GEMINI_API_KEY)
g -m openrouter/qwen/qwen3-coder     # OpenRouter (OPENROUTER_API_KEY)
g eval -m ollama/qwen3-coder:30b -s hard   # measure an open model on the eval tasks
```

Set the context window, price and output limit per model, and add providers, in `~/.garuda/models.json`:

```json
{
  "providers": { "lab": { "type": "openai-compatible", "baseUrl": "https://llm.example.com/v1", "apiKeyEnv": "LAB_KEY" } },
  "models": { "ollama/qwen3-coder:30b": { "contextWindow": 65536, "maxTokens": 8192 } },
  "default": "ollama/qwen3-coder:30b"
}
```

- Only this file in your home folder can define providers; a project cannot send your code elsewhere.
  Keys come from environment variables. Plain http works only to this machine (or with
  `"allowInsecureHttp": true`).
- `"default"` is the model when neither `--model` nor `GARUDA_MODEL` names one. `garuda setup` writes
  it, and offers Claude Sonnet 5.6 first (0.24). An update of Garuda does not change your default: run
  `garuda setup` again, or edit this line.
- Some small models write a tool call as JSON text. When the whole reply is such a call to a known
  tool, Garuda runs it as a real call, with the usual approvals. For a model that also writes
  sentences around the call (for example `qwen2.5-coder:7b`), set `"textToolCalls": "lines"` for that
  model: then a call on its own line runs too. A call in the middle of a sentence never runs.
- Without a `contextWindow`, Garuda assumes 32 768 tokens for open models and says so. The server must
  allow the window too: for Ollama, start it with `OLLAMA_CONTEXT_LENGTH=65536 ollama serve`.
- Local models cost $0. Tool calling quality varies by model: measure a model with `g eval` first.

## Gemini (0.25)

Get a key in Google AI Studio, then run `garuda setup` and pick **Google (Gemini)**, or set
`GEMINI_API_KEY`. The model's name starts with `google/`:

| Model | $ per million tokens (in / out) | `/thinking` |
| --- | --- | --- |
| `google/gemini-4-hydrogen` | 1.50 / 7.50 | low, medium, high, xhigh |
| `google/gemini-helium` | 1.50 / 7.50 | low, medium, high, xhigh |
| `google/gemini-4-neon` (paid key only) | 3 / 15 | low, medium, high, xhigh |
| `google/gemini-4-carbon` (paid key only) | 4 / 20 | low, medium, high |
| `google/gemini-3.8-flash`, `google/gemini-3.6-flash` | 1.50 / 7.50 (from January 1, 2027) | low, medium, high |
| `google/gemini-3.5-flash-lite` | 0.30 / 2.50 | low, medium, high |
| `google/gemini-3.1-pro-preview` (paid key only) | 2 / 12 (4 / 18 for prompts over 200k tokens) | low, medium, high |

Other Gemini ids work too; Garuda then shows the cost as unknown.

- **Free keys and private code.** Google may use what you send with a free key to improve its products.
  With a paid key it does not. Use a key of a project with billing for private code.
- A free key also has limits per minute and per day, and a coding agent can use them up fast: each step
  sends the whole conversation again.
- The thinking's text does not come, so `/thinking show` does not apply.
- Google bills cache writes on Gemini 4 from January 12, 2027, but does not report them here: the real
  cost can then be a little higher than Garuda's.
- Claude's own web search and the Batch API are for Claude only. Set up another search provider for
  `web_search` (see [MCP, web and code intelligence](tools.md)).
- Garuda's evals have not measured Gemini yet: try `garuda eval -s hard -m google/gemini-4-hydrogen`.
