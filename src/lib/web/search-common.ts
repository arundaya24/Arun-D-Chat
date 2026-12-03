import { safeSliceUnicode, sanitizeUnicode } from "@/lib/utils";

export interface WebSearchSource {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

const SEARCH_TERMS =
  /\b(?:terkini|terbaru|saat ini|sekarang|hari ini|minggu ini|bulan ini|tahun ini|berita|kabar|harga|kurs|cuaca|jadwal|skor|hasil|rilis|update|tutorial|panduan|dokumentasi|docs?|referensi|rujukan|sumber|sitasi|jurnal|makalah|paper|skripsi|artikel|penelitian|riset|carikan|cariin|cari web|telusuri|search|latest|current|right now|today|this week|this month|this year|news|price|pricing|exchange rate|weather|schedule|score|release|documentation|reference|references|sources|citation|citations|journal|guide|look up|find online|how to)\b/i;

const HOW_TO_TERMS =
  /\b(?:bagaimana cara|cara (?:membuat|menggunakan|install|menginstal|memasang|setup|konfigurasi|deploy|membangun|memperbaiki)|how to)\b/i;

const WEB_MEDIA_TERMS =
  /\b(?:youtube|youtu\.be|channel\s+youtube|video\s+youtube|video\s+tutorial|tautan|link\s+(?:video|youtube|tutorial|belajar|kursus|resmi|situs|website|web|jurnal|artikel))\b/i;

const RECOMMENDATION_LINK_TERMS =
  /\b(?:kasih|beri|berikan|minta|carikan|cariin|cari|nyari|rekomendasi(?:kan|in)?|referensi(?:in)?|daftar|kumpulan|tunjukkan|tunjukin|bagikan|info(?:kan)?)\b[^\n]{0,70}\b(?:link|tautan|url|youtube|video|channel|website|web|situs|artikel|jurnal|makalah|paper|penelitian|dokumen|dokumentasi|pdf|ebook|kursus|belajar)\b/i;

const SEARCH_METADATA_PATTERN =
  /\n*<!-- arun-web-sources:v1:([A-Za-z0-9%_.!~*'()-]+) -->\s*$/;

export function shouldSearchWeb(query: string): boolean {
  return (
    /(?:https?:\/\/|www\.)/i.test(query) ||
    SEARCH_TERMS.test(query) ||
    HOW_TO_TERMS.test(query) ||
    WEB_MEDIA_TERMS.test(query) ||
    RECOMMENDATION_LINK_TERMS.test(query)
  );
}

export function wantsYouTubeSearch(query: string): boolean {
  return /\b(?:youtube|youtu\.be|video|channel|playlist|tonton|nonton)\b/i.test(
    query
  );
}

export function wantsAcademicSearch(query: string): boolean {
  return /\b(?:jurnal|journal|makalah|paper|skripsi|tesis|riset|penelitian|ilmiah|doi|scholar|akademik|academic|research)\b/i.test(
    query
  );
}

export function appendWebSearchSources(
  content: string,
  sources: WebSearchSource[]
): string {
  const cleanContent = sanitizeUnicode(content);
  if (sources.length === 0) return cleanContent;
  const sanitizedSources = sources.map((source) => ({
    title: safeSliceUnicode(source.title, 240),
    url: sanitizeUnicode(source.url),
    snippet: safeSliceUnicode(source.snippet, 1000),
    ...(source.publishedDate
      ? { publishedDate: safeSliceUnicode(source.publishedDate, 100) }
      : {}),
  }));
  const encoded = encodeURIComponent(JSON.stringify(sanitizedSources));
  return `${cleanContent.trimEnd()}\n\n<!-- arun-web-sources:v1:${encoded} -->`;
}

export function extractWebSearchSources(content: string): {
  content: string;
  sources: WebSearchSource[];
} {
  const match = SEARCH_METADATA_PATTERN.exec(content);
  if (!match || match.index === undefined) {
    return { content, sources: [] };
  }

  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(match[1]));
    if (!Array.isArray(parsed)) return { content, sources: [] };

    const sources = parsed.filter(isWebSearchSource);
    return {
      content: content.slice(0, match.index).trimEnd(),
      sources,
    };
  } catch {
    return { content, sources: [] };
  }
}

export function stripWebSearchSources(content: string): string {
  return extractWebSearchSources(content).content;
}

function isWebSearchSource(value: unknown): value is WebSearchSource {
  if (typeof value !== "object" || value === null) return false;
  const source = value as Record<string, unknown>;
  if (
    typeof source.title !== "string" ||
    typeof source.url !== "string" ||
    typeof source.snippet !== "string"
  ) {
    return false;
  }

  try {
    const url = new URL(source.url);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      !url.username &&
      !url.password &&
      (source.publishedDate === undefined ||
        typeof source.publishedDate === "string")
    );
  } catch {
    return false;
  }
}
