import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Type } from "@sinclair/typebox";
import { execSync } from "node:child_process";

const PROJECT = process.env.VERTEX_WEB_SEARCH_PROJECT ?? process.env.ANTHROPIC_VERTEX_PROJECT_ID ?? "";
const REGION = process.env.VERTEX_WEB_SEARCH_REGION ?? "us-central1";
const MODEL = process.env.VERTEX_WEB_SEARCH_MODEL ?? "gemini-2.5-flash";

// ---------------------------------------------------------------------------
// Auth — ADC via gcloud with automatic reauth
// ---------------------------------------------------------------------------

function isReauthError(error: any): boolean {
  const stderr = error?.stderr?.toString?.() || error?.message || "";
  return stderr.includes("Reauthentication") || stderr.includes("invalid_rapt");
}

function refreshADC(): void {
  console.log("[vertex-web-search] ADC expired — launching gcloud auth application-default login...");
  execSync("gcloud auth application-default login --quiet", {
    encoding: "utf-8",
    timeout: 120_000,
    stdio: "inherit",
  });
}

function fetchToken(): string {
  return execSync("gcloud auth print-access-token", { encoding: "utf-8" }).trim();
}

function getAccessToken(): string {
  try {
    return fetchToken();
  } catch (error: any) {
    if (!isReauthError(error)) throw error;
    try {
      refreshADC();
    } catch {
      throw new Error(
        "Automatic re-authentication failed. Please run manually:\n" +
        "  gcloud auth application-default login",
      );
    }
    return fetchToken();
  }
}

interface GroundingChunk {
  web?: { uri: string; title: string; domain: string };
}

interface GroundingSupport {
  segment: { startIndex?: number; endIndex?: number; text: string };
  groundingChunkIndices: number[];
}

interface SearchResult {
  title: string;
  domain: string;
  url: string;
  snippets: string[];
}

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "vertex_web_search",
    label: "Web Search",
    description:
      "Search the web using Google Search. Returns relevant results with titles, URLs, snippets, and a summary. Use this when you need current information, facts, documentation, or anything not in your training data.",
    promptGuidelines: [
      "Use vertex_web_search when the user asks about current events, prices, weather, news, or any real-time information.",
      "Use vertex_web_search to look up documentation, APIs, or technical references you're unsure about.",
      "You can make multiple searches to gather comprehensive information on a topic.",
    ],
    parameters: Type.Object({
      query: Type.String({ description: "The search query to execute" }),
      context: Type.Optional(
        Type.String({
          description:
            "Optional additional context to help the search model understand what information to extract. E.g. 'Focus on pricing details' or 'Look for official documentation'",
        })
      ),
    }),

    async execute(toolCallId, params, signal) {
      const { query, context } = params;

      const accessToken = getAccessToken();
      const url = `https://${REGION}-aiplatform.googleapis.com/v1beta1/projects/${PROJECT}/locations/${REGION}/publishers/google/models/${MODEL}:generateContent`;

      const promptText = context
        ? `Search for: ${query}\n\nContext: ${context}\n\nProvide a comprehensive answer based on search results.`
        : `Search for: ${query}\n\nProvide a comprehensive answer based on search results.`;

      const requestBody = {
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        tools: [{ googleSearch: {} }],
        generationConfig: { maxOutputTokens: 2048 },
      };

      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(requestBody),
        signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Vertex AI API error (${response.status}): ${errorText}`);
      }

      const data = await response.json();
      const candidate = data.candidates?.[0];

      if (!candidate) {
        throw new Error("No response from search API");
      }

      const summary = candidate.content?.parts?.[0]?.text ?? "No summary available";
      const grounding = candidate.groundingMetadata;

      // Extract structured search results
      const chunks: GroundingChunk[] = grounding?.groundingChunks ?? [];
      const supports: GroundingSupport[] = grounding?.groundingSupports ?? [];

      // Build per-source results with their associated snippets
      const resultMap = new Map<number, SearchResult>();
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        if (chunk.web) {
          resultMap.set(i, {
            title: chunk.web.title,
            domain: chunk.web.domain,
            url: chunk.web.uri,
            snippets: [],
          });
        }
      }

      for (const support of supports) {
        for (const idx of support.groundingChunkIndices) {
          const result = resultMap.get(idx);
          if (result && support.segment.text) {
            result.snippets.push(support.segment.text);
          }
        }
      }

      const results = Array.from(resultMap.values());

      // Format output for the LLM
      let output = `## Search Results for: "${query}"\n\n`;
      output += `### Summary\n${summary}\n\n`;

      if (results.length > 0) {
        output += `### Sources (${results.length})\n`;
        for (const r of results) {
          output += `\n**${r.title}** (${r.domain})\n`;
          output += `URL: ${r.url}\n`;
          if (r.snippets.length > 0) {
            output += `Relevant excerpts:\n`;
            for (const s of r.snippets) {
              output += `  - ${s}\n`;
            }
          }
        }
      }

      const queries = grounding?.webSearchQueries ?? [];

      return {
        content: [{ type: "text" as const, text: output }],
        details: {
          query,
          searchQueries: queries,
          resultCount: results.length,
          sources: results.map((r) => ({ title: r.title, domain: r.domain, url: r.url })),
        },
      };
    },
  });
}
