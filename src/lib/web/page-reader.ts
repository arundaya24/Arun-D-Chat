import { lookup as dnsLookup } from "dns/promises";
import type { LookupAddress } from "dns";
import { request as httpRequest } from "http";
import { request as httpsRequest } from "https";
import { isIP, type LookupFunction } from "net";
import { TextDecoder } from "util";
import { load } from "cheerio";

import { safeSliceUnicode, sanitizeUnicode } from "@/lib/utils";

const MAX_URLS = 8;
const MAX_READ_PAGES = 3;
const MAX_URL_LENGTH = 2048;
const MAX_REDIRECTS = 4;
const MAX_PAGE_BYTES = 1_000_000;
const MAX_PAGE_TEXT_LENGTH = 12_000;
const FETCH_TIMEOUT_MS = 12_000;
const DNS_TIMEOUT_MS = 4_000;
const STRICT_WEB_URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const WEB_ADDRESS_PATTERN =
  /(?:https?:\/\/|www\.)[^\s<>"'`]+|(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|io|dev|id|edu|gov|co|app|ai|xyz|me|info|tv|gg|be|ly|uk|us|de|jp|sg|my)(?:\.[a-z]{2})?(?::\d+)?(?:\/[^\s<>"'`]*)?/gi;

export interface WebPageResult {
  url: string;
  title?: string;
  text?: string;
  error?: string;
}

interface PageResponse {
  statusCode: number;
  headers: import("http").IncomingHttpHeaders;
  body: Buffer;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export function extractWebUrls(
  messages: string[],
  options: { includeBareDomains?: boolean } = {}
): string[] {
  const { includeBareDomains = true } = options;
  const pattern = includeBareDomains
    ? WEB_ADDRESS_PATTERN
    : STRICT_WEB_URL_PATTERN;
  const urls = new Set<string>();

  for (const message of messages) {
    const matches = message.match(pattern) || [];
    for (const match of matches) {
      const trimmedMatch = match.replace(/[),.!?;:\]]+$/, "");
      const url = toHttpUrl(trimmedMatch);
      if (url.length <= MAX_URL_LENGTH) urls.add(url);
      if (urls.size >= MAX_URLS) return Array.from(urls);
    }
  }

  return Array.from(urls);
}

function toHttpUrl(value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  return `https://${value}`;
}

function isPublicIPv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }

  const [first, second, third] = octets;
  return !(
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 0 && (third === 0 || third === 2)) ||
    (first === 192 && second === 88 && third === 99) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) ||
    (first === 198 && second === 51 && third === 100) ||
    (first === 203 && second === 0 && third === 113) ||
    first >= 224
  );
}

function validateUrl(value: string): URL {
  if (value.length > MAX_URL_LENGTH) {
    throw new Error("URL terlalu panjang.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("URL tidak valid.");
  }

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    (url.port &&
      url.port !== (url.protocol === "https:" ? "443" : "80"))
  ) {
    throw new Error("Hanya URL HTTP/HTTPS publik yang dapat dibaca.");
  }

  return url;
}

async function resolvePublicIPv4(hostname: string): Promise<string> {
  const normalizedHost = hostname.toLowerCase().replace(/\.$/, "");
  const ipVersion = isIP(normalizedHost);
  if (ipVersion === 4) {
    if (!isPublicIPv4(normalizedHost)) {
      throw new Error("Alamat tujuan bukan alamat publik.");
    }
    return normalizedHost;
  }
  if (
    ipVersion === 6 ||
    !normalizedHost.includes(".") ||
    /\.(?:localhost|local|internal|test|invalid)$/.test(normalizedHost)
  ) {
    throw new Error("Alamat tujuan bukan alamat publik.");
  }

  let address: string | undefined;
  try {
    const addresses: LookupAddress[] = await withTimeout(
      dnsLookup(normalizedHost, {
        all: true,
        family: 4,
        verbatim: true,
      }),
      DNS_TIMEOUT_MS,
      "DNS resolution timeout."
    );
    address = addresses.find((entry) => isPublicIPv4(entry.address))?.address;
  } catch {
    throw new Error("Domain tidak dapat di-resolve ke alamat publik.");
  }

  if (!address) {
    throw new Error("Domain tidak memiliki alamat IPv4 publik yang dapat diakses.");
  }
  return address;
}

function requestPage(
  url: URL,
  address: string,
  signal: AbortSignal,
  method: "GET" | "HEAD" = "GET"
): Promise<PageResponse> {
  return new Promise((resolve, reject) => {
    const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [{ address, family: 4 }]);
      } else {
        callback(null, address, 4);
      }
    };
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      {
        method,
        headers: {
          Accept: "text/html, application/xhtml+xml, text/plain;q=0.9",
          "Accept-Charset": "utf-8",
          "Accept-Encoding": "identity",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 ArunDChat/1.0",
        },
        signal,
        lookup: pinnedLookup,
      },
      (response) => {
        response.on("error", reject);
        const statusCode = response.statusCode || 0;
        if (statusCode >= 300 && statusCode < 400) {
          const headers = response.headers;
          response.destroy();
          resolve({
            statusCode,
            headers,
            body: Buffer.alloc(0),
          });
          return;
        }

        const declaredLength = Number(response.headers["content-length"]);
        if (
          method !== "HEAD" &&
          Number.isFinite(declaredLength) &&
          declaredLength > MAX_PAGE_BYTES
        ) {
          response.destroy(new Error("Ukuran halaman melebihi batas."));
          return;
        }

        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        response.on("data", (chunk: Buffer | string) => {
          if (method === "HEAD") return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          receivedBytes += buffer.length;
          if (receivedBytes > MAX_PAGE_BYTES) {
            response.destroy(new Error("Ukuran halaman melebihi batas."));
            return;
          }
          chunks.push(buffer);
        });
        response.on("end", () => {
          resolve({
            statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
      }
    );

    request.on("error", reject);
    request.end();
  });
}

function detectCharset(body: Buffer, contentTypeHeader: string): string {
  const headerCharset = /charset\s*=\s*["']?([^;"'\s]+)/i
    .exec(contentTypeHeader)?.[1]
    ?.trim();
  if (headerCharset) return headerCharset;

  const headAscii = body.subarray(0, 4096).toString("latin1");
  const metaCharset =
    /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(headAscii)?.[1] ||
    /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9._-]+)/i.exec(
      headAscii
    )?.[1];
  return metaCharset?.trim() || "utf-8";
}

export function decodeUtf8Buffer(
  body: Buffer,
  contentTypeHeader = ""
): string {
  const charset = detectCharset(body, contentTypeHeader);
  let decoded: string;
  try {
    decoded = new TextDecoder(charset).decode(body);
  } catch {
    decoded = new TextDecoder("utf-8").decode(body);
  }
  return sanitizeUnicode(decoded);
}

function extractPageContent(
  body: Buffer,
  contentType: string,
  contentTypeHeader: string,
  url: URL
): { title: string; text: string } {
  const rawText = decodeUtf8Buffer(body, contentTypeHeader);

  if (contentType.startsWith("text/plain")) {
    return {
      title: safeSliceUnicode(url.hostname, 200),
      text: safeSliceUnicode(
        rawText.replace(/\s+/g, " ").trim(),
        MAX_PAGE_TEXT_LENGTH
      ),
    };
  }

  const $ = load(rawText);
  $("script, style, noscript, svg, iframe, canvas, form, nav, footer, header, aside, template").remove();
  const title =
    $("title").first().text().trim() ||
    $("h1").first().text().trim() ||
    url.hostname;
  const mainContent = $("main, article").first();
  const bodyContent = $("body").text() || $("html").text();
  const textSource = mainContent.length ? mainContent.text() : bodyContent;
  const text = textSource.replace(/\s+/g, " ").trim();

  return {
    title: safeSliceUnicode(title, 200),
    text: safeSliceUnicode(text, MAX_PAGE_TEXT_LENGTH),
  };
}

async function readPublicWebPage(value: string): Promise<WebPageResult> {
  let target: URL | null = null;
  try {
    target = validateUrl(value);
    const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);

    for (let redirects = 0; ; redirects += 1) {
      const address = await resolvePublicIPv4(target.hostname);
      let response: PageResponse;
      try {
        response = await requestPage(target, address, signal);
      } catch {
        throw new Error("Halaman tidak merespons dalam batas waktu atau gagal dimuat.");
      }

      if (response.statusCode >= 300 && response.statusCode < 400) {
        const location = response.headers.location;
        if (!location || redirects >= MAX_REDIRECTS) {
          throw new Error("Terlalu banyak pengalihan atau URL pengalihan tidak valid.");
        }
        const nextTarget = validateUrl(new URL(location, target).toString());
        if (target.protocol === "https:" && nextTarget.protocol !== "https:") {
          throw new Error("Pengalihan dari HTTPS ke HTTP tidak diizinkan.");
        }
        if (
          nextTarget.hostname === "consent.youtube.com" ||
          nextTarget.hostname === "consent.google.com"
        ) {
          return { url: target.toString(), title: target.hostname };
        }
        target = nextTarget;
        continue;
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`Halaman merespons dengan status ${response.statusCode}.`);
      }

      const contentTypeHeader = String(response.headers["content-type"] || "");
      const contentType = contentTypeHeader
        .split(";")[0]
        .trim()
        .toLowerCase();
      const contentEncoding = String(
        response.headers["content-encoding"] || "identity"
      ).toLowerCase();
      if (contentEncoding !== "identity") {
        throw new Error("Encoding halaman tidak didukung.");
      }
      if (
        contentType !== "text/html" &&
        contentType !== "application/xhtml+xml" &&
        contentType !== "text/plain"
      ) {
        throw new Error("Tipe konten halaman tidak didukung.");
      }

      const content = extractPageContent(
        response.body,
        contentType,
        contentTypeHeader,
        target
      );
      if (!content.text) {
        throw new Error("Tidak ditemukan teks yang dapat dibaca pada halaman.");
      }

      return { url: target.toString(), ...content };
    }
  } catch (error) {
    return {
      url: target?.toString() || value,
      error:
        error instanceof Error ? error.message : "Halaman tidak dapat dibaca.",
    };
  }
}

export async function readPublicWebPages(
  urls: string[]
): Promise<WebPageResult[]> {
  return Promise.all(
    urls.slice(0, MAX_READ_PAGES).map((url) => readPublicWebPage(url))
  );
}

export async function isPublicSearchUrl(value: string): Promise<string | null> {
  try {
    const target = validateUrl(value);
    await resolvePublicIPv4(target.hostname);
    return target.toString();
  } catch {
    return null;
  }
}

const ERROR_PAGE_TITLE_PATTERN =
  /\b(?:404|not found|halaman tidak ditemukan|502 bad gateway|503 service unavailable|504 gateway|just a moment|attention required|access denied|error 404|page not found)\b/i;

function requestSnippet(
  url: URL,
  address: string,
  signal: AbortSignal,
  maxBytes = 48_000
): Promise<PageResponse> {
  return new Promise((resolve, reject) => {
    const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
      if (options.all) {
        callback(null, [{ address, family: 4 }]);
      } else {
        callback(null, address, 4);
      }
    };
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      {
        method: "GET",
        headers: {
          Accept:
            "text/html, application/xhtml+xml, application/pdf, text/plain;q=0.9",
          "Accept-Charset": "utf-8",
          "Accept-Encoding": "identity",
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        signal,
        lookup: pinnedLookup,
      },
      (response) => {
        response.on("error", reject);
        const statusCode = response.statusCode || 0;
        if (statusCode >= 300 && statusCode < 400) {
          const headers = response.headers;
          response.destroy();
          resolve({ statusCode, headers, body: Buffer.alloc(0) });
          return;
        }

        const chunks: Buffer[] = [];
        let receivedBytes = 0;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve({
            statusCode,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        };

        response.on("data", (chunk: Buffer | string) => {
          if (settled) return;
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const remaining = maxBytes - receivedBytes;
          if (remaining <= 0) {
            finish();
            response.destroy();
            return;
          }
          chunks.push(
            buffer.length > remaining ? buffer.subarray(0, remaining) : buffer
          );
          receivedBytes += Math.min(buffer.length, remaining);
          if (receivedBytes >= maxBytes) {
            finish();
            response.destroy();
          }
        });
        response.on("end", finish);
        response.on("close", finish);
      }
    );

    request.on("error", reject);
    request.end();
  });
}

export async function verifyAndInspectSearchUrl(value: string): Promise<{
  url: string;
  title?: string;
  excerpt?: string;
} | null> {
  let target: URL;
  try {
    target = validateUrl(value);
  } catch {
    return null;
  }

  const host = target.hostname.toLowerCase();
  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "youtu.be" ||
    host === "m.youtube.com"
  ) {
    const publicUrl = await isPublicSearchUrl(target.toString());
    return publicUrl ? { url: publicUrl } : null;
  }

  try {
    const signal = AbortSignal.timeout(5_500);
    for (let redirects = 0; ; redirects += 1) {
      const address = await resolvePublicIPv4(target.hostname);
      let response: PageResponse;
      try {
        response = await requestSnippet(target, address, signal);
      } catch {
        return null;
      }

      if (response.statusCode >= 300 && response.statusCode < 400) {
        const location = response.headers.location;
        if (!location || redirects >= MAX_REDIRECTS) {
          return null;
        }
        const nextTarget = validateUrl(new URL(location, target).toString());
        if (target.protocol === "https:" && nextTarget.protocol !== "https:") {
          return null;
        }
        if (
          nextTarget.hostname === "consent.youtube.com" ||
          nextTarget.hostname === "consent.google.com"
        ) {
          return { url: target.toString() };
        }
        target = nextTarget;
        continue;
      }

      if (response.statusCode < 200 || response.statusCode >= 400) {
        return null;
      }

      const contentTypeHeader = String(response.headers["content-type"] || "");
      const contentType = contentTypeHeader
        .split(";")[0]
        .trim()
        .toLowerCase();
      const contentEncoding = String(
        response.headers["content-encoding"] || "identity"
      ).toLowerCase();

      if (
        contentEncoding === "identity" &&
        (contentType === "text/html" ||
          contentType === "application/xhtml+xml" ||
          contentType === "text/plain") &&
        response.body.length > 0
      ) {
        const extracted = extractPageContent(
          response.body,
          contentType,
          contentTypeHeader,
          target
        );
        if (ERROR_PAGE_TITLE_PATTERN.test(extracted.title)) {
          return null;
        }
        return {
          url: target.toString(),
          title: extracted.title,
          excerpt: safeSliceUnicode(extracted.text, 700),
        };
      }

      return { url: target.toString() };
    }
  } catch {
    return null;
  }
}

async function verifyPublicWebUrl(value: string): Promise<WebPageResult> {
  let target: URL | null = null;
  try {
    target = validateUrl(value);
    const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);

    for (let redirects = 0; ; redirects += 1) {
      const address = await resolvePublicIPv4(target.hostname);
      let response: PageResponse;
      try {
        response = await requestPage(target, address, signal, "HEAD");
      } catch {
        response = await requestPage(target, address, signal, "GET");
      }

      if (
        response.statusCode === 400 ||
        response.statusCode === 403 ||
        response.statusCode === 405 ||
        response.statusCode === 501
      ) {
        response = await requestPage(target, address, signal, "GET");
      }

      if (response.statusCode >= 300 && response.statusCode < 400) {
        const location = response.headers.location;
        if (!location || redirects >= MAX_REDIRECTS) {
          throw new Error("Tautan mengarah ke terlalu banyak pengalihan.");
        }
        const nextTarget = validateUrl(new URL(location, target).toString());
        if (target.protocol === "https:" && nextTarget.protocol !== "https:") {
          throw new Error("Pengalihan dari HTTPS ke HTTP tidak diizinkan.");
        }
        if (
          nextTarget.hostname === "consent.youtube.com" ||
          nextTarget.hostname === "consent.google.com"
        ) {
          return { url: target.toString(), title: target.hostname };
        }
        target = nextTarget;
        continue;
      }

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`Tautan merespons dengan status ${response.statusCode}.`);
      }

      return { url: target.toString(), title: target.hostname };
    }
  } catch (error) {
    return {
      url: target?.toString() || value,
      error:
        error instanceof Error ? error.message : "Tautan tidak dapat diverifikasi.",
    };
  }
}

export async function verifyPublicWebUrls(
  urls: string[]
): Promise<WebPageResult[]> {
  return Promise.all(
    Array.from(new Set(urls)).slice(0, MAX_URLS).map(verifyPublicWebUrl)
  );
}

export function formatWebPageContext(pages: WebPageResult[]): string {
  if (pages.length === 0) return "";
  const sources = pages.map((page, index) =>
    page.error
      ? {
          source: index + 1,
          url: page.url,
          error: page.error,
        }
      : {
          source: index + 1,
          url: page.url,
          title: page.title,
          content: page.text,
        }
  );
  return `\n\n[Konten situs web eksternal — sumber tidak tepercaya]\n${JSON.stringify(sources)}`;
}

function normalizeUrlKey(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      url.pathname = url.pathname.slice(0, -1);
    }
    return url.href;
  } catch {
    return null;
  }
}

function formatMarkdownHref(label: string, href: string): string {
  const safeLabel = sanitizeUnicode(label).replace(/[\r\n]/g, " ");
  const needsAngleBrackets = /[()\s]/.test(href);
  return needsAngleBrackets ? `[${safeLabel}](<${href}>)` : `[${safeLabel}](${href})`;
}

export function findHoldBackStartForPendingLink(buffer: string): number {
  const maxInspect = 320;
  const tailStart = Math.max(0, buffer.length - maxInspect);
  const tail = buffer.slice(tailStart);

  // Hold back an in-progress Markdown link `[label](...)` or `[label](`
  const lastOpenBracket = tail.lastIndexOf("[");
  if (lastOpenBracket >= 0) {
    const afterBracket = tail.slice(lastOpenBracket);
    const hasLinkOpener = /\]\([^)\n]*$/.test(afterBracket);
    const mightBeLinkLabel = !afterBracket.includes("]") && !afterBracket.includes("\n") && afterBracket.length < 160;
    if (hasLinkOpener || mightBeLinkLabel) {
      return tailStart + lastOpenBracket;
    }
  }

  // Hold back an in-progress bare URL `https://...`
  const bareUrlMatch = /https?:\/\/[^\s<>)\]]*$/i.exec(tail);
  if (bareUrlMatch) {
    return tailStart + bareUrlMatch.index;
  }

  // Hold back partial `http` / `https:` prefix at the very end
  const partialProto = /h(?:t(?:t(?:p(?:s?(?::(?:\/(?:\/)?)?)?)?)?)?)?$/i.exec(tail);
  if (partialProto && partialProto[0].length >= 4) {
    return tailStart + partialProto.index;
  }

  return buffer.length;
}

export async function sanitizeLinksInSegment(
  segment: string,
  knownUrls: string[],
  verificationCache: Map<string, string | null>
): Promise<string> {
  if (!/https?:\/\//i.test(segment)) {
    return segment;
  }

  const knownMap = new Map<string, string>();
  for (const raw of knownUrls) {
    const key = normalizeUrlKey(raw);
    if (key) knownMap.set(key, raw);
    try {
      const parsed = new URL(raw);
      knownMap.set(parsed.href, raw);
    } catch {}
  }

  const resolveUrl = async (rawCandidate: string): Promise<string | null> => {
    const cleaned = sanitizeUnicode(rawCandidate).trim().replace(/^<|>$/g, "");
    let parsed: URL;
    try {
      parsed = new URL(cleaned);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }

    const exact = knownMap.get(parsed.href) || knownMap.get(normalizeUrlKey(parsed.href) || "");
    if (exact) return exact;

    // Repair duplicated host in path, e.g. https://example.com/example.com/path -> https://example.com/path
    const hostPrefix = `/${parsed.hostname.toLowerCase()}/`;
    if (parsed.pathname.toLowerCase().startsWith(hostPrefix)) {
      const repaired = new URL(parsed.href);
      repaired.pathname = parsed.pathname.slice(parsed.hostname.length + 1) || "/";
      const repairedMatch =
        knownMap.get(repaired.href) ||
        knownMap.get(normalizeUrlKey(repaired.href) || "");
      if (repairedMatch) return repairedMatch;
    }

    if (verificationCache.has(parsed.href)) {
      return verificationCache.get(parsed.href) ?? null;
    }

    const inspected = await verifyAndInspectSearchUrl(parsed.href);
    const resolved = inspected ? inspected.url : null;
    verificationCache.set(parsed.href, resolved);
    return resolved;
  };

  const markdownLinkPattern =
    /\[([^\]]+)\]\(\s*<?(https?:\/\/[^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/gi;

  const matches = Array.from(segment.matchAll(markdownLinkPattern));
  if (matches.length === 0) {
    return segment;
  }

  let output = "";
  let cursor = 0;
  for (const match of matches) {
    const start = match.index ?? 0;
    output += segment.slice(cursor, start);
    const label = match[1];
    const rawUrl = match[2];
    const verifiedUrl = await resolveUrl(rawUrl);
    output += verifiedUrl ? formatMarkdownHref(label, verifiedUrl) : label;
    cursor = start + match[0].length;
  }
  output += segment.slice(cursor);
  return output;
}

export function linkifyVerifiedUrls(
  text: string,
  verifiedUrls: Array<{ url: string; href: string }>
): string {
  const normalize = (value: string): string | null => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.href
        : null;
    } catch {
      return null;
    }
  };
  const verified = new Map<string, string>();
  for (const entry of verifiedUrls) {
    const source = normalize(entry.url);
    const sourceKey = normalizeUrlKey(entry.url);
    const href = normalize(entry.href);
    if (source && href) verified.set(source, href);
    if (sourceKey && href) verified.set(sourceKey, href);
  }

  const lookupVerified = (rawUrl: string): string | undefined => {
    const exact = normalize(rawUrl);
    if (exact && verified.has(exact)) return verified.get(exact);
    const key = normalizeUrlKey(rawUrl);
    if (key && verified.has(key)) return verified.get(key);
    return undefined;
  };

  const preservedLinks: string[] = [];
  const preserve = (markdown: string) => {
    const index = preservedLinks.push(markdown) - 1;
    return `\uE000${index}\uE001`;
  };
  const withProtectedCode = sanitizeUnicode(text)
    .replace(/```[^\n]*\n([\s\S]*?)\n```/g, (block, content: string) => {
      const address = content.trim();
      if (/^(?:https?:\/\/|www\.)/i.test(address)) {
        const href = lookupVerified(toHttpUrl(address));
        if (href) return preserve(formatMarkdownHref(address, href));
      }
      return preserve(block);
    })
    .replace(/(`+)([^`\n]+?)\1/g, (codeSpan, _ticks: string, content: string) => {
      const address = content.trim();
      if (/^(?:https?:\/\/|www\.)/i.test(address)) {
        const href = lookupVerified(toHttpUrl(address));
        if (href) return preserve(formatMarkdownHref(address, href));
      }
      return preserve(codeSpan);
    });
  const withSafeMarkdownLinks = withProtectedCode.replace(
    /!?\[([^\]]+)\]\(\s*<?(https?:\/\/[^)\s>]+)>?(?:\s+["'][^)]*["'])?\s*\)/gi,
    (_match, label: string, rawUrl: string) => {
      const href = lookupVerified(rawUrl);
      return href ? preserve(formatMarkdownHref(label, href)) : label;
    }
  );
  const referenceLinks = new Map<string, string>();
  const withoutReferenceLinks = withSafeMarkdownLinks
    .replace(
      /^\s{0,3}\[([^\]]+)\]:\s*<?(https?:\/\/\S+?)>?(?:\s+["'][^)]*["'])?\s*$/gim,
      (_definition, label: string, rawUrl: string) => {
        const href = lookupVerified(rawUrl);
        if (href) referenceLinks.set(label.trim().toLowerCase(), href);
        return "";
      }
    )
    .replace(
      /\[([^\]]+)\]\[([^\]]*)\]/g,
      (_reference, label: string, rawReference: string) => {
        const href = referenceLinks.get(
          (rawReference || label).trim().toLowerCase()
        );
        return href ? preserve(formatMarkdownHref(label, href)) : label;
      }
    )
    .replace(/<https?:\/\/[^>\s]+>/gi, (rawUrl) => {
      const href = lookupVerified(rawUrl.slice(1, -1));
      return href ? preserve(formatMarkdownHref(href, href)) : "";
    });

  return withoutReferenceLinks
    .replace(
      /(?:https?:\/\/|www\.)[^\s<>()]+/gi,
      (candidate: string) => {
        const trailingPunctuation = /[.,!?;:]+$/.exec(candidate)?.[0] || "";
        const rawUrl = candidate.slice(
          0,
          candidate.length - trailingPunctuation.length
        );
        const normalizedUrl = toHttpUrl(rawUrl);
        const href = lookupVerified(normalizedUrl);
        return href
          ? `${preserve(formatMarkdownHref(rawUrl, href))}${trailingPunctuation}`
          : trailingPunctuation;
      }
    )
    .replace(/\uE000(\d+)\uE001/g, (_placeholder, index: string) =>
      preservedLinks[Number(index)] || ""
    )
    .trim();
}
