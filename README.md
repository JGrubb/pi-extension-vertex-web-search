# pi-extension-vertex-web-search

A [pi](https://github.com/mariozechner/pi) extension that adds a **web search** tool powered by Google Search via the Vertex AI Gemini API with search grounding. Uses GCP Application Default Credentials — no extra API keys needed.

## Prerequisites

- A GCP project with the Vertex AI API enabled
- `gcloud` CLI authenticated: `gcloud auth application-default login`
- At least one of these environment variables set:

| Variable | Description |
|---|---|
| `VERTEX_WEB_SEARCH_PROJECT` | GCP project ID (takes priority) |
| `ANTHROPIC_VERTEX_PROJECT_ID` | Falls back to this if the above isn't set |

### Optional

| Variable | Default | Description |
|---|---|---|
| `VERTEX_WEB_SEARCH_REGION` | `us-central1` | Vertex AI region |
| `VERTEX_WEB_SEARCH_MODEL` | `gemini-2.5-flash` | Gemini model to use for grounded search |

## Install

```bash
pi install git:github.com/JGrubb/pi-extension-vertex-web-search
```

## Tool: `vertex_web_search`

Searches the web using Google Search with Gemini grounding. Returns a summary with cited sources, URLs, and relevant excerpts.

### Parameters

| Parameter | Required | Description |
|---|---|---|
| `query` | yes | The search query |
| `context` | no | Additional context to guide result extraction |

### Example

```
Search for the latest Node.js LTS release version
```

## How it works

The extension calls the Vertex AI `generateContent` endpoint with `googleSearch` grounding enabled. Gemini performs the search, synthesizes a summary, and returns structured grounding metadata (sources, URLs, relevant text segments) which are formatted into a readable output for the LLM.

If ADC tokens expire, the extension automatically runs `gcloud auth application-default login` to re-authenticate via browser.
