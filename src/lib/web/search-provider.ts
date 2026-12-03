import { load } from "cheerio";
import { safeSliceUnicode, sanitizeUnicode } from "@/lib/utils";
import {
  decodeUtf8Buffer,
  verifyAndInspectSearchUrl,
} from "@/lib/web/page-reader";
import {
  wantsAcademicSearch,
  wantsYouTubeSearch,
  type WebSearchSource,
} from "@/lib/web/search-common";

const TAVILY_API_URL = "https://api.tavily.com/search";
const BING_RSS_URL = "https://www.bing.com/search";
const DUCKDUCKGO_HTML_URL = "https://html.duckduckgo.com/html/";
const DUCKDUCKGO_LITE_URL = "https://lite.duckduckgo.com/lite/";
const YOUTUBE_SEARCH_URL = "https://www.youtube.com/results";
const OPENALEX_API_URL = "https://api.openalex.org/works";
const CROSSREF_API_URL = "https://api.crossref.org/works";
const SEARCH_TIMEOUT_MS = 6_500;
const MAX_CANDIDATES_TO_VERIFY = 10;
const MAX_SEARCH_RESULTS = 6;
const MAX_RESPONSE_BYTES = 1_500_000;
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const APP_USER_AGENT =
  "ArunDChat/1.0 (https://github.com/arundaya24/Arun-D-Chat)";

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

function buildCleanSearchQuery(query: string): string {
  const cleaned = query
    .replace(
      /\b(?:tolong|coba|yang|dong|nih|bre|bro|gan|min|kak|bang|cariin|carikan|cari|nyari|kasih|beri|berikan|minta|rekomendasi(?:kan|in)?|referensiin|tunjukkan|tunjukin|bagikan|info(?:kan)?|link|tautan|url|di youtube|youtube|versi|tentang|mengenai|soal|buat|untuk|aja|saja|dong)\b/gi,
      " "
    )
    .replace(/\b(?:bahasa\s+indo|b\.?\s*indo)\b/gi, "bahasa indonesia")
    .replace(/[?!.,;:()[\]"']+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length >= 3 ? cleaned : query.trim();
}

async function searchWithTavily(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  const apiKey = process.env.TAVILY_API_KEY?.trim();
  if (!apiKey) return { sources: [], status: "not_configured" };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 9_000);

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
        max_results: MAX_CANDIDATES_TO_VERIFY,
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

    const sources = await verifySearchCandidates(candidates);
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
  const isAcademic = wantsAcademicSearch(query);
  const cleanQuery = buildCleanSearchQuery(query);

  const tasks: Array<Promise<WebSearchOutcome>> = [
    searchDuckDuckGo(cleanQuery, acceptLanguage),
    searchBingRss(cleanQuery, acceptLanguage),
  ];

  if (isYouTube) {
    tasks.unshift(searchYouTube(cleanQuery, acceptLanguage));
  }

  if (isAcademic) {
    tasks.unshift(searchOpenAlex(cleanQuery));
    tasks.push(searchCrossref(cleanQuery));
  }

  if (!isYouTube) {
    tasks.push(searchWikipedia(cleanQuery, query));
  }

  const outcomes = await Promise.all(tasks);
  const merged = prioritizeCandidates(
    outcomes.flatMap((outcome) => outcome.sources),
    cleanQuery
  );
  const sources = await verifySearchCandidates(merged);

  if (sources.length > 0) {
    return { sources, status: "ok" };
  }

  const anyFailed = outcomes.some((outcome) => outcome.status === "failed");
  const anyEmpty = outcomes.some((outcome) => outcome.status === "empty");
  return {
    sources: [],
    status: anyFailed && !anyEmpty ? "failed" : anyFailed ? "failed" : "empty",
  };
}

function prioritizeCandidates(
  candidates: WebSearchSource[],
  cleanQuery: string
): WebSearchSource[] {
  const queryTerms = cleanQuery
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length >= 3);

  const unique: WebSearchSource[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (!seen.has(item.url)) {
      seen.add(item.url);
      unique.push(item);
    }
  }

  return unique.sort((a, b) => scoreCandidate(b, queryTerms) - scoreCandidate(a, queryTerms));
}

function scoreCandidate(source: WebSearchSource, queryTerms: string[]): number {
  const haystack = `${source.title} ${source.snippet} ${source.url}`.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    if (haystack.includes(term)) score += 2;
  }
  if (/scribd\.com|slideshare\.net|coursehero\.com/i.test(source.url)) {
    score -= 3;
  }
  if (/youtube\.com\/(?:watch|playlist|@)/i.test(source.url)) {
    score += 1;
  }
  return score;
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

async function searchBingRss(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  try {
    const url = `${BING_RSS_URL}?q=${encodeURIComponent(safeSliceUnicode(query, 300))}&format=rss`;
    const xml = await fetchPublicText(url, {
      headers: {
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9",
        "Accept-Language":
          acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
      },
    });
    const $ = load(xml, { xmlMode: true });
    const candidates: WebSearchSource[] = [];
    $("item").each((_idx, el) => {
      const row = $(el);
      const title = row.find("title").first().text().trim();
      const link = row.find("link").first().text().trim();
      const description = row.find("description").first().text().trim();
      const pubDate = row.find("pubDate").first().text().trim();
      const candidate = normalizeCandidate({
        title,
        url: link,
        snippet: description || title,
        ...(pubDate ? { publishedDate: pubDate } : {}),
      });
      if (candidate) candidates.push(candidate);
    });
    return {
      sources: candidates.slice(0, MAX_CANDIDATES_TO_VERIFY),
      status: candidates.length > 0 ? "ok" : "empty",
    };
  } catch (error) {
    console.warn(
      "Bing RSS search failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sources: [], status: "failed" };
  }
}

async function searchOpenAlex(query: string): Promise<WebSearchOutcome> {
  try {
    const academicQuery = query.replace(/\b(?:jurnal|paper|makalah|riset|penelitian)\b/gi, " ").replace(/\s+/g, " ").trim() || query;
    const url = `${OPENALEX_API_URL}?search=${encodeURIComponent(safeSliceUnicode(academicQuery, 250))}&per-page=6`;
    const jsonText = await fetchPublicText(url, {
      headers: {
        "User-Agent": APP_USER_AGENT,
        Accept: "application/json",
      },
    });
    const payload = JSON.parse(jsonText) as {
      results?: Array<{
        title?: string;
        doi?: string | null;
        publication_year?: number;
        primary_location?: {
          landing_page_url?: string | null;
          source?: { display_name?: string | null } | null;
        } | null;
        open_access?: { oa_url?: string | null } | null;
      }>;
    };

    const candidates: WebSearchSource[] = [];
    for (const work of payload.results || []) {
      const targetUrl =
        work.open_access?.oa_url ||
        work.primary_location?.landing_page_url ||
        work.doi;
      if (!work.title || !targetUrl) continue;
      const venue = work.primary_location?.source?.display_name;
      const snippet = [
        "Artikel ilmiah OpenAlex",
        venue ? `Sumber: ${venue}` : "",
        work.publication_year ? `Tahun: ${work.publication_year}` : "",
        work.doi ? `DOI: ${work.doi}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      const candidate = normalizeCandidate({
        title: work.title,
        url: targetUrl,
        snippet,
        ...(work.publication_year
          ? { publishedDate: String(work.publication_year) }
          : {}),
      });
      if (candidate) candidates.push(candidate);
    }

    return {
      sources: candidates,
      status: candidates.length > 0 ? "ok" : "empty",
    };
  } catch (error) {
    console.warn(
      "OpenAlex search failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sources: [], status: "failed" };
  }
}

async function searchCrossref(query: string): Promise<WebSearchOutcome> {
  try {
    const academicQuery = query.replace(/\b(?:jurnal|paper|makalah|riset|penelitian)\b/gi, " ").replace(/\s+/g, " ").trim() || query;
    const url = `${CROSSREF_API_URL}?query=${encodeURIComponent(safeSliceUnicode(academicQuery, 250))}&rows=5`;
    const jsonText = await fetchPublicText(url, {
      headers: {
        "User-Agent": APP_USER_AGENT,
        Accept: "application/json",
      },
    });
    const payload = JSON.parse(jsonText) as {
      message?: {
        items?: Array<{
          title?: string[];
          URL?: string;
          "container-title"?: string[];
          published?: { "date-parts"?: number[][] };
        }>;
      };
    };

    const candidates: WebSearchSource[] = [];
    for (const item of payload.message?.items || []) {
      const title = item.title?.[0];
      const targetUrl = item.URL;
      if (!title || !targetUrl) continue;
      const journal = item["container-title"]?.[0];
      const year = item.published?.["date-parts"]?.[0]?.[0];
      const candidate = normalizeCandidate({
        title,
        url: targetUrl,
        snippet: [
          "Publikasi ilmiah Crossref",
          journal ? `Jurnal: ${journal}` : "",
          year ? `Tahun: ${year}` : "",
        ]
          .filter(Boolean)
          .join(" | "),
        ...(year ? { publishedDate: String(year) } : {}),
      });
      if (candidate) candidates.push(candidate);
    }

    return {
      sources: candidates,
      status: candidates.length > 0 ? "ok" : "empty",
    };
  } catch (error) {
    console.warn(
      "Crossref search failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return { sources: [], status: "failed" };
  }
}

async function searchWikipedia(
  cleanQuery: string,
  rawQuery: string
): Promise<WebSearchOutcome> {
  const isIndonesian =
    /\b(?:indonesia|bahasa|apa|cara|sejarah|jurnal|penjajahan|tutorial|panduan)\b/i.test(
      rawQuery
    );
  const host = isIndonesian ? "id.wikipedia.org" : "en.wikipedia.org";
  try {
    const url = `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      safeSliceUnicode(cleanQuery, 200)
    )}&format=json&srlimit=3`;
    const jsonText = await fetchPublicText(url, {
      headers: {
        "User-Agent": APP_USER_AGENT,
        Accept: "application/json",
      },
    });
    const payload = JSON.parse(jsonText) as {
      query?: {
        search?: Array<{ title?: string; snippet?: string; timestamp?: string }>;
      };
    };

    const candidates: WebSearchSource[] = [];
    for (const item of payload.query?.search || []) {
      if (!item.title) continue;
      const pageUrl = `https://${host}/wiki/${encodeURIComponent(
        item.title.replace(/ /g, "_")
      )}`;
      const cleanSnippet = item.snippet
        ? load(`<span>${item.snippet}</span>`).text().trim()
        : item.title;
      const candidate = normalizeCandidate({
        title: `${item.title} — Wikipedia`,
        url: pageUrl,
        snippet: cleanSnippet || item.title,
      });
      if (candidate) candidates.push(candidate);
    }

    return {
      sources: candidates,
      status: candidates.length > 0 ? "ok" : "empty",
    };
  } catch {
    return { sources: [], status: "failed" };
  }
}

async function searchYouTube(
  query: string,
  acceptLanguage?: string
): Promise<WebSearchOutcome> {
  try {
    const cleanQuery = query.trim();
    const url = `${YOUTUBE_SEARCH_URL}?search_query=${encodeURIComponent(cleanQuery)}`;
    const html = await fetchPublicText(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language":
          acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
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
          run &&
          typeof run === "object" &&
          typeof (run as { text?: unknown }).text === "string"
            ? (run as { text: string }).text
            : ""
        )
        .join("")
    ).trim();
  }
  return "";
}

function extractYouTubeChannelUrl(
  renderer: Record<string, unknown>
): string | undefined {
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

  const addResult = (
    target: WebSearchSource[],
    item: WebSearchSource | null
  ) => {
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
        const snippet = ["Channel YouTube resmi", subText, descText]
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
            snippet: metaParts.join(" | ") || `Video YouTube: ${title}`,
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
        "Accept-Language":
          acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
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
          "Accept-Language":
            acceptLanguage || "id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7",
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
    const snippet = row
      .find(".result__snippet")
      .first()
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

  return candidates.slice(0, MAX_CANDIDATES_TO_VERIFY);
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

  return candidates.slice(0, MAX_CANDIDATES_TO_VERIFY);
}

async function verifySearchCandidates(
  candidates: WebSearchSource[]
): Promise<WebSearchSource[]> {
  const uniqueCandidates = candidates.filter(
    (candidate, index, available) =>
      available.findIndex((other) => other.url === candidate.url) === index
  );
  if (uniqueCandidates.length === 0) return [];

  const toInspect = uniqueCandidates.slice(0, MAX_CANDIDATES_TO_VERIFY);
  const inspectedList = await Promise.all(
    toInspect.map((candidate) => verifyAndInspectSearchUrl(candidate.url))
  );

  const verified: WebSearchSource[] = [];
  const seenFinalUrls = new Set<string>();

  for (let i = 0; i < toInspect.length; i += 1) {
    const candidate = toInspect[i];
    const inspected = inspectedList[i];
    if (!inspected) continue;
    if (seenFinalUrls.has(inspected.url)) continue;
    seenFinalUrls.add(inspected.url);

    const enrichedSnippet =
      inspected.excerpt && inspected.excerpt.length > candidate.snippet.length
        ? `${candidate.snippet} — Isi halaman: ${inspected.excerpt}`
        : candidate.snippet;

    verified.push({
      ...candidate,
      url: inspected.url,
      title:
        inspected.title && candidate.title.length < 10
          ? safeSliceUnicode(inspected.title, 240)
          : candidate.title,
      snippet: safeSliceUnicode(enrichedSnippet, 1000),
    });

    if (verified.length >= MAX_SEARCH_RESULTS) break;
  }

  return verified;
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
