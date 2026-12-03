import { load } from "cheerio";
import { safeSliceUnicode, sanitizeUnicode } from "@/lib/utils";
import { decodeUtf8Buffer, isPublicSearchUrl } from "@/lib/web/page-reader";
import { wantsYouTubeSearch, type WebSearchSource } from "@/lib/web/search-common";

const TAVILY_API_URL = "https://api.tavily.com/search";
const DUCKDUCKGO_HTML_URL = "https://html.duckduckgo.com/html/";
const DUCKDUCKGO_LITE_URL = "https://lite.duckduckgo.com/lite/";
const YOUTUBE_SEARCH_URL = "https://www.youtube.com/results";
const SEARCH_TIMEOUT_MS = 10_000;
const MAX_SEARCH_RESULTS = 6;
const MAX_RESPONSE_BYTES = 1_500_000;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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
  const cleanQuery = sanitizeUnicode(query).trim();
  if (!cleanQuery) return { sources: [], status: "empty" };

  const tavilyOutcome = await searchWithTavily(cleanQuery, acceptLanguage);
  if (tavilyOutcome.status === "ok" && tavilyOutcome.sources.length > 0) {
    return tavilyOutcome;
  }

  const publicOutcome = await searchPublicWeb(cleanQuery, acceptLanguage);
  if (publicOutcome.status === "ok" && publicOutcome.sources.length > 0) {
    return publicOutcome;
  }

  if (tavilyOutcome.status === "empty" || publicOutcome.status === "empty") {
    return { sources: [], status: "empty" };
  }

  return {
    sources: [],
    status:
      publicOutcome.status === "failed" || tavilyOutcome.status === "failed"
        ? "failed"
        : "empty",
  };
}

async function searchWithTavily(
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
        "Content-Type": "application/json; charset=utf-8",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: safeSliceUnicode(query, 1500),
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

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      console.warn("Tavily web search response exceeded the size limit.");
      return { sources: [], status: "failed" };
    }

    const responseText = decodeUtf8Buffer(
      buffer,
      response.headers.get("content-type") || "application/json; charset=utf-8"
    );
    const payload = JSON.parse(responseText) as TavilySearchResponse;
    const candidates = Array.isArray(payload.results)
      ? payload.results
          .filter(isTavilyResult)
          .map(toCandidate)
          .filter((result): result is WebSearchSource => result !== null)
      : [];

    const sources = await validateSearchCandidates(candidates);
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

async function searchPublicWeb(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  const isYouTube = wantsYouTubeSearch(query);
  const youtubePromise = isYouTube
    ? searchYouTube(query, acceptLanguage)
    : Promise.resolve<WebSearchOutcome>({ sources: [], status: "empty" });
  const ddgPromise = searchDuckDuckGo(query, acceptLanguage);

  const [youtubeOutcome, ddgOutcome] = await Promise.all([
    youtubePromise,
    ddgPromise,
  ]);

  const merged = isYouTube
    ? [...youtubeOutcome.sources, ...ddgOutcome.sources]
    : [...ddgOutcome.sources, ...youtubeOutcome.sources];
  const sources = await validateSearchCandidates(merged);

  if (sources.length > 0) {
    return { sources, status: "ok" };
  }

  if (
    youtubeOutcome.status === "failed" &&
    ddgOutcome.status === "failed"
  ) {
    return { sources: [], status: "failed" };
  }

  return {
    sources: [],
    status:
      youtubeOutcome.status === "failed" || ddgOutcome.status === "failed"
        ? "failed"
        : "empty",
  };
}

async function fetchPublicText(
  url: string,
  init: RequestInit = {}
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      cache: "no-store",
      headers: {
        "User-Agent": BROWSER_USER_AGENT,
        "Accept-Charset": "utf-8",
        ...(init.headers || {}),
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      return decodeUtf8Buffer(
        buffer.subarray(0, MAX_RESPONSE_BYTES),
        response.headers.get("content-type") || ""
      );
    }

    return decodeUtf8Buffer(
      buffer,
      response.headers.get("content-type") || ""
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function searchYouTube(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  try {
    const cleanQuery = query
      .replace(/\b(?:kasih|berikan|minta|carikan|tolong|link|url|tautan|di youtube|youtube)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim() || query;
    const url = `${YOUTUBE_SEARCH_URL}?search_query=${encodeURIComponent(cleanQuery)}`;
    const html = await fetchPublicText(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      },
    });

    const initialData = extractYouTubeInitialData(html);
    if (!initialData) {
      return { sources: [], status: "empty" };
    }

    const candidates = extractYouTubeCandidates(initialData);
    return {
      sources: candidates,
      status: candidates.length > 0 ? "ok" : "empty",
    };
  } catch (error) {
    console.warn(
      "YouTube public search failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sources: [], status: "failed" };
  }
}

function extractYouTubeInitialData(html: string): unknown | null {
  const markers = [
    "var ytInitialData = ",
    'window["ytInitialData"] = ',
    "ytInitialData = ",
  ];

  for (const marker of markers) {
    const markerIndex = html.indexOf(marker);
    if (markerIndex < 0) continue;

    const jsonStart = html.indexOf("{", markerIndex + marker.length);
    if (jsonStart < 0) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = jsonStart; i < html.length; i += 1) {
      const ch = html[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(jsonStart, i + 1));
          } catch {
            break;
          }
        }
      }
    }
  }

  return null;
}

function readYouTubeText(value: unknown): string {
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  if (typeof record.simpleText === "string") {
    return sanitizeUnicode(record.simpleText).trim();
  }
  if (Array.isArray(record.runs)) {
    return sanitizeUnicode(
      record.runs
        .map((run) =>
          run && typeof run === "object" && typeof (run as { text?: unknown }).text === "string"
            ? (run as { text: string }).text
            : ""
        )
        .join("")
    ).trim();
  }
  return "";
}

function extractYouTubeChannelUrl(renderer: Record<string, unknown>): string | undefined {
  const owners = [
    renderer.ownerText,
    renderer.longBylineText,
    renderer.shortBylineText,
  ];
  for (const owner of owners) {
    if (!owner || typeof owner !== "object") continue;
    const runs = (owner as { runs?: unknown[] }).runs;
    if (!Array.isArray(runs)) continue;
    for (const run of runs) {
      const endpoint = (
        run as {
          navigationEndpoint?: {
            commandMetadata?: { webCommandMetadata?: { url?: unknown } };
            browseEndpoint?: { canonicalBaseUrl?: unknown };
          };
        }
      )?.navigationEndpoint;
      const candidatePath =
        endpoint?.browseEndpoint?.canonicalBaseUrl ||
        endpoint?.commandMetadata?.webCommandMetadata?.url;
      if (typeof candidatePath === "string" && candidatePath.startsWith("/")) {
        return `https://www.youtube.com${candidatePath}`;
      }
    }
  }
  return undefined;
}

function extractYouTubeCandidates(root: unknown): WebSearchSource[] {
  const results: WebSearchSource[] = [];
  const seenUrls = new Set<string>();
  const channelExtras: WebSearchSource[] = [];

  const addResult = (target: WebSearchSource[], item: WebSearchSource | null) => {
    if (!item || seenUrls.has(item.url)) return;
    seenUrls.add(item.url);
    target.push(item);
  };

  const visit = (node: unknown) => {
    if (!node || typeof node !== "object" || results.length >= MAX_SEARCH_RESULTS) {
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
        if (results.length >= MAX_SEARCH_RESULTS) break;
      }
      return;
    }

    const record = node as Record<string, unknown>;

    if (record.channelRenderer && typeof record.channelRenderer === "object") {
      const ch = record.channelRenderer as Record<string, unknown>;
      const title = readYouTubeText(ch.title);
      const navUrl = (
        ch.navigationEndpoint as {
          commandMetadata?: { webCommandMetadata?: { url?: unknown } };
        }
      )?.commandMetadata?.webCommandMetadata?.url;
      if (title && typeof navUrl === "string" && navUrl.startsWith("/")) {
        const subText = readYouTubeText(ch.subscriberCountText);
        const descText = readYouTubeText(ch.descriptionSnippet);
        const snippet = [
          "Channel YouTube resmi",
          subText,
          descText,
        ]
          .filter(Boolean)
          .join(" — ");
        addResult(
          results,
          normalizeCandidate({
            title: `${title} (YouTube Channel)`,
            url: `https://www.youtube.com${navUrl}`,
            snippet: snippet || `Channel YouTube ${title}`,
          })
        );
      }
    }

    if (record.videoRenderer && typeof record.videoRenderer === "object") {
      const v = record.videoRenderer as Record<string, unknown>;
      const videoId = typeof v.videoId === "string" ? v.videoId.trim() : "";
      const title = readYouTubeText(v.title);
      if (videoId && title) {
        const channelName =
          readYouTubeText(v.ownerText) || readYouTubeText(v.longBylineText);
        const channelUrl = extractYouTubeChannelUrl(v);
        const duration = readYouTubeText(v.lengthText);
        const views = readYouTubeText(v.viewCountText);
        const published = readYouTubeText(v.publishedTimeText);
        const snippetRuns = Array.isArray(v.detailedMetadataSnippets)
          ? readYouTubeText(
              (v.detailedMetadataSnippets[0] as { snippetText?: unknown })
                ?.snippetText
            )
          : "";
        const metaParts = [
          channelName ? `Channel: ${channelName}` : "",
          channelUrl ? `Link channel: ${channelUrl}` : "",
          duration ? `Durasi: ${duration}` : "",
          views,
          snippetRuns,
        ].filter(Boolean);

        addResult(
          results,
          normalizeCandidate({
            title: channelName ? `${title} — ${channelName}` : title,
            url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
            snippet:
              metaParts.join(" | ") ||
              `Video YouTube: ${title}`,
            ...(published ? { publishedDate: published } : {}),
          })
        );

        if (channelUrl && channelName && channelExtras.length < 2) {
          addResult(
            channelExtras,
            normalizeCandidate({
              title: `Channel YouTube ${channelName}`,
              url: channelUrl,
              snippet: `Channel YouTube ${channelName} yang membahas ${title}.`,
            })
          );
        }
      }
    }

    for (const value of Object.values(record)) {
      if (value && typeof value === "object") {
        visit(value);
        if (results.length >= MAX_SEARCH_RESULTS) break;
      }
    }
  };

  visit(root);
  return [...results, ...channelExtras].slice(0, MAX_SEARCH_RESULTS);
}

async function searchDuckDuckGo(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  try {
    const formBody = new URLSearchParams({ q: safeSliceUnicode(query, 400) });
    const html = await fetchPublicText(DUCKDUCKGO_HTML_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        Referer: "https://html.duckduckgo.com/",
      },
      body: formBody.toString(),
    });

    const htmlCandidates = parseDuckDuckGoHtml(html);
    if (htmlCandidates.length > 0) {
      return { sources: htmlCandidates, status: "ok" };
    }

    const liteHtml = await fetchPublicText(
      `${DUCKDUCKGO_LITE_URL}?q=${encodeURIComponent(safeSliceUnicode(query, 400))}`,
      {
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
        },
      }
    );
    const liteCandidates = parseDuckDuckGoLite(liteHtml);
    return {
      sources: liteCandidates,
      status: liteCandidates.length > 0 ? "ok" : "empty",
    };
  } catch (error) {
    console.warn(
      "DuckDuckGo public search failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sources: [], status: "failed" };
  }
}

function unwrapDuckDuckGoHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;

  try {
    const parsed = trimmed.startsWith("//")
      ? new URL(`https:${trimmed}`)
      : trimmed.startsWith("/")
        ? new URL(trimmed, "https://duckduckgo.com")
        : new URL(trimmed);

    if (
      parsed.hostname.endsWith("duckduckgo.com") &&
      parsed.pathname.startsWith("/l/")
    ) {
      const target = parsed.searchParams.get("uddg");
      return target || null;
    }

    if (parsed.hostname.endsWith("duckduckgo.com")) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

function parseDuckDuckGoHtml(html: string): WebSearchSource[] {
  const $ = load(html);
  const candidates: WebSearchSource[] = [];

  $(".result").each((_idx, el) => {
    const row = $(el);
    if (row.hasClass("result--ad")) return;
    const anchor = row.find("a.result__a").first();
    const title = anchor.text().replace(/\s+/g, " ").trim();
    const rawHref = anchor.attr("href") || "";
    const resolvedUrl = unwrapDuckDuckGoHref(rawHref);
    const snippet = row.find(".result__snippet").first().text().replace(/\s+/g, " ").trim();

    if (!title || !resolvedUrl) return;
    const candidate = normalizeCandidate({
      title,
      url: resolvedUrl,
      snippet: snippet || title,
    });
    if (candidate) candidates.push(candidate);
  });

  return candidates.slice(0, MAX_SEARCH_RESULTS);
}

function parseDuckDuckGoLite(html: string): WebSearchSource[] {
  const $ = load(html);
  const candidates: WebSearchSource[] = [];

  $("a.result-link").each((_idx, el) => {
    const anchor = $(el);
    const title = anchor.text().replace(/\s+/g, " ").trim();
    const resolvedUrl = unwrapDuckDuckGoHref(anchor.attr("href") || "");
    const snippet = anchor
      .closest("tr")
      .nextAll("tr")
      .first()
      .find(".result-snippet")
      .text()
      .replace(/\s+/g, " ")
      .trim();

    if (!title || !resolvedUrl) return;
    const candidate = normalizeCandidate({
      title,
      url: resolvedUrl,
      snippet: snippet || title,
    });
    if (candidate) candidates.push(candidate);
  });

  return candidates.slice(0, MAX_SEARCH_RESULTS);
}

async function validateSearchCandidates(
  candidates: WebSearchSource[]
): Promise<WebSearchSource[]> {
  const uniqueCandidates = candidates.filter(
    (candidate, index, available) =>
      available.findIndex((other) => other.url === candidate.url) === index
  );
  if (uniqueCandidates.length === 0) return [];

  const sliced = uniqueCandidates.slice(0, MAX_SEARCH_RESULTS);
  const validatedUrls = await Promise.all(
    sliced.map((candidate) => isPublicSearchUrl(candidate.url))
  );

  return sliced.flatMap((candidate, index) => {
    const validUrl = validatedUrls[index];
    return validUrl ? [{ ...candidate, url: validUrl }] : [];
  });
}

function isTavilyResult(value: unknown): value is TavilySearchResult {
  return typeof value === "object" && value !== null;
}

function toCandidate(result: TavilySearchResult): WebSearchSource | null {
  if (
    typeof result.url !== "string" ||
    typeof result.title !== "string" ||
    typeof result.content !== "string"
  ) {
    return null;
  }

  return normalizeCandidate({
    title: result.title,
    url: result.url,
    snippet: result.content,
    ...(typeof result.published_date === "string"
      ? { publishedDate: result.published_date }
      : {}),
  });
}

function normalizeCandidate(input: {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}): WebSearchSource | null {
  let url: URL;
  try {
    url = new URL(sanitizeUnicode(input.url).trim());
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

  const title = safeSliceUnicode(
    input.title.replace(/\s+/g, " ").trim(),
    240
  );
  const snippet = safeSliceUnicode(
    input.snippet.replace(/\s+/g, " ").trim(),
    1000
  );
  if (!title || !snippet) return null;

  const publishedDate = input.publishedDate
    ? safeSliceUnicode(input.publishedDate.trim(), 100) || undefined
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
