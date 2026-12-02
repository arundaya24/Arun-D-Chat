import { verifyPublicWebUrls } from "@/lib/web/page-reader";
import type { WebSearchSource } from "@/lib/web/search-common";

const TAVILY_API_URL = "https://api.tavily.com/search";
const SEARCH_TIMEOUT_MS = 10_000;
const MAX_SEARCH_RESULTS = 5;
const MAX_VERIFIED_RESULTS = 3;
const MAX_RESPONSE_BYTES = 512_000;

interface TavilySearchResult {
  title?: unknown;
  url?: unknown;
  content?: unknown;
  published_date?: unknown;
}

interface TavilySearchResponse {
  results?: unknown;
}

export type WebSearchOutcome = {
  sources: WebSearchSource[];
  status: "ok" | "not_configured" | "failed" | "empty";
};

export async function searchWeb(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) return { sources: [], status: "not_configured" };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);

  try {
    const language = acceptLanguage
      ?.split(",")[0]
      ?.split("-")[0]
      ?.toLowerCase();
    const response = await fetch(TAVILY_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: query.slice(0, 1500),
        topic: isNewsQuery(query) ? "news" : "general",
        search_depth: "basic",
        max_results: MAX_SEARCH_RESULTS,
        include_answer: false,
        include_raw_content: false,
        include_published_date: true,
        ...(language && /^[a-z]{2}$/.test(language) ? { language } : {}),
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!response.ok) {
      console.warn("Tavily web search returned HTTP", response.status);
      return { sources: [], status: "failed" };
    }

    const responseText = await response.text();
    if (Buffer.byteLength(responseText, "utf8") > MAX_RESPONSE_BYTES) {
      console.warn("Tavily web search response exceeded the size limit.");
      return { sources: [], status: "failed" };
    }

    const payload = JSON.parse(responseText) as TavilySearchResponse;
    const candidates = Array.isArray(payload.results)
      ? payload.results
          .filter(isTavilyResult)
          .map(toCandidate)
          .filter((result): result is SearchCandidate => result !== null)
          .slice(0, MAX_SEARCH_RESULTS)
      : [];
    const uniqueCandidates = candidates.filter(
      (candidate, index, available) =>
        available.findIndex((other) => other.url === candidate.url) === index
    );
    if (uniqueCandidates.length === 0) {
      return { sources: [], status: "empty" };
    }

    const candidatesToVerify = uniqueCandidates.slice(
      0,
      MAX_VERIFIED_RESULTS
    );
    const verified = await verifyPublicWebUrls(
      candidatesToVerify.map((candidate) => candidate.url)
    );
    const sources = candidatesToVerify.flatMap((candidate, index) => {
      const verifiedUrl = verified[index];
      if (!verifiedUrl || verifiedUrl.error) return [];
      return [
        {
          ...candidate,
          url: verifiedUrl.url,
        },
      ];
    });

    return {
      sources,
      status: sources.length > 0 ? "ok" : "empty",
    };
  } catch (error) {
    console.warn(
      "Tavily web search failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sources: [], status: "failed" };
  } finally {
    clearTimeout(timeout);
  }
}

type SearchCandidate = WebSearchSource;

function isTavilyResult(value: unknown): value is TavilySearchResult {
  return typeof value === "object" && value !== null;
}

function toCandidate(result: TavilySearchResult): SearchCandidate | null {
  if (
    typeof result.url !== "string" ||
    typeof result.title !== "string" ||
    typeof result.content !== "string"
  ) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(result.url);
  } catch {
    return null;
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password
  ) {
    return null;
  }

  const title = result.title.replace(/\s+/g, " ").trim().slice(0, 200);
  const snippet = result.content.replace(/\s+/g, " ").trim().slice(0, 1000);
  if (!title || !snippet) return null;

  const publishedDate =
    typeof result.published_date === "string"
      ? result.published_date.trim().slice(0, 100) || undefined
      : undefined;

  return {
    title,
    url: url.toString(),
    snippet,
    ...(publishedDate ? { publishedDate } : {}),
  };
}

function isNewsQuery(query: string): boolean {
  return /\b(?:news|berita|kabar|breaking|headline|recently|baru-baru ini)\b/i.test(
    query
  );
}
