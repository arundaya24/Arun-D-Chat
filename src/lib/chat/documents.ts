import { safeSliceUnicode, sanitizeUnicode } from "@/lib/utils";

export const ALLOWED_DOCUMENT_FORMATS = [
  "pdf",
  "docx",
  "txt",
  "xlsx",
  "csv",
  "pptx",
] as const;

export type DocumentFormat = (typeof ALLOWED_DOCUMENT_FORMATS)[number];

export const DOCUMENT_ACCEPT_ATTRIBUTE =
  ".pdf,.docx,.txt,.xlsx,.csv,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,application/vnd.openxmlformats-officedocument.presentationml.presentation";

export const MAX_DOCUMENT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_MESSAGE = 3;
export const MAX_STORED_DOCUMENT_CHARS = 180_000;
export const DEFAULT_DOCUMENT_CHUNK_CHARS = 3_500;
export const DEFAULT_DOCUMENT_CHUNK_OVERLAP = 240;

export interface DocumentChunk {
  index: number;
  section: string;
  content: string;
}

export type DocumentExtractionMethod =
  | "text"
  | "structured"
  | "ocr-gemini"
  | "ocr-vision";

export interface ChatDocumentAttachment {
  id: string;
  name: string;
  format: DocumentFormat;
  mimeType: string;
  size: number;
  unitLabel?: string;
  extractionMethod?: DocumentExtractionMethod;
  charCount: number;
  totalChunks: number;
  truncated?: boolean;
  warning?: string;
  chunks: DocumentChunk[];
}

export interface DocumentSectionInput {
  label: string;
  text: string;
}

const DOCUMENT_MIME_BY_FORMAT: Record<DocumentFormat, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const FORMAT_BY_MIME: Record<string, DocumentFormat> = {
  "application/pdf": "pdf",
  "application/x-pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/csv": "csv",
  "application/csv": "csv",
  "text/x-csv": "csv",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
};

const DOCUMENT_METADATA_PATTERN =
  /\n*<!-- arun-documents:v1:([A-Za-z0-9%_.!~*'()-]+) -->/g;

export function isAllowedDocumentFormat(value: string): value is DocumentFormat {
  return (ALLOWED_DOCUMENT_FORMATS as readonly string[]).includes(
    value.toLowerCase()
  );
}

export function normalizeDocumentFormat(
  mimeType = "",
  fileName = ""
): DocumentFormat | null {
  const lowerMime = mimeType.toLowerCase().trim().split(";")[0];
  const ext = fileName.toLowerCase().trim().split(".").pop() || "";

  if (isAllowedDocumentFormat(ext)) {
    if (
      !lowerMime ||
      lowerMime === "application/octet-stream" ||
      lowerMime === "binary/octet-stream" ||
      FORMAT_BY_MIME[lowerMime] === ext ||
      (ext === "csv" &&
        (lowerMime === "application/vnd.ms-excel" ||
          lowerMime === "text/plain")) ||
      (ext === "txt" && lowerMime.startsWith("text/"))
    ) {
      return ext;
    }
  }

  if (lowerMime && FORMAT_BY_MIME[lowerMime]) {
    const mimeFormat = FORMAT_BY_MIME[lowerMime];
    if (!ext || ext === mimeFormat) {
      return mimeFormat;
    }
  }

  return null;
}

export function getCanonicalDocumentMimeType(format: DocumentFormat): string {
  return DOCUMENT_MIME_BY_FORMAT[format];
}

export function hasValidDocumentSignature(
  bytes: Uint8Array,
  format: DocumentFormat
): boolean {
  if (bytes.length === 0) return false;

  if (format === "pdf") {
    const probeLength = Math.min(bytes.length, 32);
    const header = new TextDecoder("latin1").decode(
      bytes.subarray(0, probeLength)
    );
    return header.includes("%PDF-");
  }

  if (format === "docx" || format === "xlsx" || format === "pptx") {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
        (bytes[2] === 0x05 && bytes[3] === 0x06) ||
        (bytes[2] === 0x07 && bytes[3] === 0x08))
    );
  }

  // TXT / CSV: reject binary files containing NUL bytes unless UTF-16 BOM
  const hasUtf16Bom =
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) ||
      (bytes[0] === 0xfe && bytes[1] === 0xff));
  if (hasUtf16Bom) return true;

  const checkLen = Math.min(bytes.length, 8192);
  for (let i = 0; i < checkLen; i += 1) {
    if (bytes[i] === 0x00) return false;
  }
  return true;
}

function isMarkdownTableLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.endsWith("|");
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|(?:\s*:?-{2,}:?\s*\|)+$/.test(trimmed);
}

function splitSectionTextIntoChunks(
  sectionLabel: string,
  rawText: string,
  maxChunkChars: number,
  overlapChars: number
): Array<{ section: string; content: string }> {
  const cleanText = sanitizeUnicode(rawText).replace(/\r\n/g, "\n").trim();
  if (!cleanText) return [];
  if (cleanText.length <= maxChunkChars) {
    return [{ section: sectionLabel, content: cleanText }];
  }

  const lines = cleanText.split("\n");
  const results: Array<{ section: string; content: string }> = [];

  let currentLines: string[] = [];
  let currentLength = 0;
  let activeTableHeader: [string, string] | null = null;

  const flushCurrent = () => {
    const joined = currentLines.join("\n").trim();
    if (joined) {
      results.push({ section: sectionLabel, content: joined });
    }
    currentLines = [];
    currentLength = 0;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const nextLine = i + 1 < lines.length ? lines[i + 1] : "";

    if (isMarkdownTableLine(line) && isMarkdownTableSeparator(nextLine)) {
      activeTableHeader = [line, nextLine];
    } else if (!isMarkdownTableLine(line) && line.trim() !== "") {
      activeTableHeader = null;
    }

    if (line.length > maxChunkChars) {
      flushCurrent();
      let offset = 0;
      while (offset < line.length) {
        const slice = safeSliceUnicode(line.slice(offset), maxChunkChars);
        if (!slice) break;
        results.push({ section: sectionLabel, content: slice });
        const step = Math.max(1, slice.length - overlapChars);
        offset += step;
        if (offset >= line.length) break;
      }
      continue;
    }

    const addedLen = (currentLines.length > 0 ? 1 : 0) + line.length;
    if (currentLength + addedLen > maxChunkChars && currentLines.length > 0) {
      const prevLines = [...currentLines];
      flushCurrent();

      if (activeTableHeader && isMarkdownTableLine(line)) {
        // Repeat Markdown table header on continued chunk so AI preserves columns.
        currentLines.push(activeTableHeader[0], activeTableHeader[1]);
        currentLength =
          activeTableHeader[0].length + 1 + activeTableHeader[1].length;
      } else if (overlapChars > 0) {
        const tail: string[] = [];
        let tailLen = 0;
        for (let k = prevLines.length - 1; k >= 0; k -= 1) {
          const candidate = prevLines[k];
          if (tailLen + candidate.length + 1 > overlapChars) break;
          tail.unshift(candidate);
          tailLen += candidate.length + 1;
        }
        if (tail.length > 0) {
          currentLines.push(...tail);
          currentLength = tailLen;
        }
      }
    }

    currentLines.push(line);
    currentLength += (currentLines.length > 1 ? 1 : 0) + line.length;
  }

  flushCurrent();
  return results;
}

export function chunkDocumentSections(
  sections: DocumentSectionInput[],
  options?: {
    maxChunkChars?: number;
    overlapChars?: number;
    maxTotalChars?: number;
  }
): {
  chunks: DocumentChunk[];
  charCount: number;
  truncated: boolean;
} {
  const maxChunkChars = options?.maxChunkChars ?? DEFAULT_DOCUMENT_CHUNK_CHARS;
  const overlapChars = options?.overlapChars ?? DEFAULT_DOCUMENT_CHUNK_OVERLAP;
  const maxTotalChars = options?.maxTotalChars ?? MAX_STORED_DOCUMENT_CHARS;

  const rawChunks: Array<{ section: string; content: string }> = [];
  for (const section of sections) {
    const label = sanitizeUnicode(section.label).trim() || "Dokumen";
    const split = splitSectionTextIntoChunks(
      label,
      section.text,
      maxChunkChars,
      overlapChars
    );
    rawChunks.push(...split);
  }

  // Merge tiny consecutive chunks under the same or small sections when helpful
  const merged: Array<{ section: string; content: string }> = [];
  for (const item of rawChunks) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.content.length + item.content.length + item.section.length + 12 <=
        maxChunkChars
    ) {
      const sameSection = prev.section === item.section;
      prev.content = sameSection
        ? `${prev.content}\n\n${item.content}`
        : `${prev.content}\n\n[${item.section}]\n${item.content}`;
      if (!sameSection && !prev.section.includes("–")) {
        prev.section = `${prev.section} – ${item.section}`;
      } else if (!sameSection) {
        const firstPart = prev.section.split(" – ")[0];
        prev.section = `${firstPart} – ${item.section}`;
      }
    } else {
      merged.push({ ...item });
    }
  }

  const finalChunks: DocumentChunk[] = [];
  let charCount = 0;
  let truncated = false;

  for (const item of merged) {
    if (charCount >= maxTotalChars) {
      truncated = true;
      break;
    }
    const remaining = maxTotalChars - charCount;
    if (item.content.length > remaining) {
      const clipped = safeSliceUnicode(item.content, remaining).trim();
      if (clipped) {
        finalChunks.push({
          index: finalChunks.length,
          section: item.section,
          content: clipped,
        });
        charCount += clipped.length;
      }
      truncated = true;
      break;
    }
    finalChunks.push({
      index: finalChunks.length,
      section: item.section,
      content: item.content,
    });
    charCount += item.content.length;
  }

  return { chunks: finalChunks, charCount, truncated };
}

export function parseValidatedDocumentAttachment(
  input: unknown
): ChatDocumentAttachment | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;

  const name =
    typeof record.name === "string"
      ? sanitizeUnicode(record.name).trim().slice(0, 180)
      : "";
  const formatRaw =
    typeof record.format === "string" ? record.format.toLowerCase().trim() : "";
  const format = isAllowedDocumentFormat(formatRaw)
    ? formatRaw
    : normalizeDocumentFormat(
        typeof record.mimeType === "string" ? record.mimeType : "",
        name
      );
  if (!name || !format) return null;

  const size =
    typeof record.size === "number" &&
    Number.isFinite(record.size) &&
    record.size > 0 &&
    record.size <= MAX_DOCUMENT_FILE_BYTES
      ? Math.round(record.size)
      : 0;
  if (size <= 0) return null;

  const rawChunks = Array.isArray(record.chunks) ? record.chunks : [];
  const chunks: DocumentChunk[] = [];
  let totalChars = 0;

  for (const rawChunk of rawChunks) {
    if (!rawChunk || typeof rawChunk !== "object") continue;
    const chunkObj = rawChunk as Record<string, unknown>;
    const content =
      typeof chunkObj.content === "string"
        ? sanitizeUnicode(chunkObj.content).trim()
        : "";
    if (!content) continue;
    const section =
      typeof chunkObj.section === "string" && chunkObj.section.trim()
        ? sanitizeUnicode(chunkObj.section).trim().slice(0, 120)
        : `Bagian ${chunks.length + 1}`;
    const remaining = MAX_STORED_DOCUMENT_CHARS - totalChars;
    if (remaining <= 0) break;
    const boundedContent =
      content.length > remaining
        ? safeSliceUnicode(content, remaining)
        : content;
    chunks.push({
      index: chunks.length,
      section,
      content: boundedContent,
    });
    totalChars += boundedContent.length;
  }

  if (chunks.length === 0) return null;

  const id =
    typeof record.id === "string" && record.id.trim()
      ? record.id.trim().slice(0, 80)
      : `doc_${Math.random().toString(36).slice(2, 10)}`;

  const extractionMethod =
    record.extractionMethod === "text" ||
    record.extractionMethod === "structured" ||
    record.extractionMethod === "ocr-gemini" ||
    record.extractionMethod === "ocr-vision"
      ? record.extractionMethod
      : "text";

  return {
    id,
    name,
    format,
    mimeType:
      typeof record.mimeType === "string" && record.mimeType.trim()
        ? sanitizeUnicode(record.mimeType).trim().slice(0, 140)
        : getCanonicalDocumentMimeType(format),
    size,
    ...(typeof record.unitLabel === "string" && record.unitLabel.trim()
      ? { unitLabel: sanitizeUnicode(record.unitLabel).trim().slice(0, 60) }
      : {}),
    extractionMethod,
    charCount:
      typeof record.charCount === "number" &&
      Number.isFinite(record.charCount) &&
      record.charCount > 0
        ? Math.round(record.charCount)
        : totalChars,
    totalChunks:
      typeof record.totalChunks === "number" &&
      Number.isFinite(record.totalChunks) &&
      record.totalChunks >= chunks.length
        ? Math.round(record.totalChunks)
        : chunks.length,
    ...(record.truncated === true ? { truncated: true } : {}),
    ...(typeof record.warning === "string" && record.warning.trim()
      ? { warning: sanitizeUnicode(record.warning).trim().slice(0, 240) }
      : {}),
    chunks,
  };
}

export function appendDocumentAttachments(
  content: string,
  documents: ChatDocumentAttachment[]
): string {
  const cleanContent = sanitizeUnicode(content).trimEnd();
  if (documents.length === 0) return cleanContent;

  const encoded = encodeURIComponent(JSON.stringify(documents));
  const trailer = `<!-- arun-documents:v1:${encoded} -->`;
  return cleanContent ? `${cleanContent}\n\n${trailer}` : trailer;
}

export function extractDocumentAttachments(content: string): {
  content: string;
  documents: ChatDocumentAttachment[];
} {
  if (!content) return { content: "", documents: [] };

  const collected: ChatDocumentAttachment[] = [];
  const seen = new Set<string>();

  const stripped = content
    .replace(DOCUMENT_METADATA_PATTERN, (_full, encoded: string) => {
      try {
        const parsed: unknown = JSON.parse(decodeURIComponent(encoded));
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            const validated = parseValidatedDocumentAttachment(item);
            if (validated) {
              const dedupeKey = `${validated.name}:${validated.size}:${validated.charCount}`;
              if (!seen.has(dedupeKey)) {
                seen.add(dedupeKey);
                collected.push(validated);
              }
            }
          }
        }
      } catch {
        // Ignore malformed document metadata blocks cleanly.
      }
      return "";
    })
    .trimEnd();

  return {
    content: stripped,
    documents: collected.slice(0, MAX_DOCUMENTS_PER_MESSAGE),
  };
}

export function stripDocumentAttachments(content: string): string {
  return extractDocumentAttachments(content).content;
}

function tokenizeQuery(query: string): string[] {
  const stopWords = new Set([
    "yang",
    "dan",
    "atau",
    "dari",
    "untuk",
    "pada",
    "dengan",
    "dalam",
    "ini",
    "itu",
    "adalah",
    "tolong",
    "mohon",
    "jelaskan",
    "analisis",
    "berdasarkan",
    "dokumen",
    "file",
    "the",
    "and",
    "for",
    "with",
    "from",
    "this",
    "that",
    "what",
    "how",
    "about",
    "please",
  ]);
  const tokens = sanitizeUnicode(query)
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter((token) => token.length >= 2 && !stopWords.has(token));
  return Array.from(new Set(tokens));
}

function isBroadSummaryQuery(query: string): boolean {
  return /\b(?:ringkas|rangkum|ringkasan|rangkuman|kesimpulan|ikhtisar|inti|poin|overview|summary|summarize|tl;dr|tldr|semua|seluruh|isi\s+dokumen|jelaskan\s+dokumen)\b/i.test(
    query
  );
}

function scoreChunkForQuery(
  chunk: DocumentChunk,
  queryTokens: string[],
  rawQueryLower: string
): number {
  let score = chunk.index === 0 ? 4 : 0;
  const sectionLower = chunk.section.toLowerCase();
  const contentLower = chunk.content.toLowerCase();

  // Direct section/page/slide/sheet reference match (e.g. "halaman 5", "slide 3", "sheet penjualan")
  const sectionRefMatches = rawQueryLower.match(
    /\b(?:halaman|page|slide|sheet|bagian|bab|pasal)\s*[a-z0-9_-]+/gi
  );
  if (sectionRefMatches) {
    for (const ref of sectionRefMatches) {
      if (sectionLower.includes(ref.toLowerCase())) {
        score += 25;
      }
    }
  }

  for (const token of queryTokens) {
    if (sectionLower.includes(token)) score += 6;
    if (contentLower.includes(token)) {
      const occurrences = contentLower.split(token).length - 1;
      score += 3 + Math.min(occurrences, 5);
    }
  }

  return score;
}

export function selectChunksForDocument(
  doc: ChatDocumentAttachment,
  query: string,
  charBudget: number
): {
  selectedChunks: DocumentChunk[];
  omittedCount: number;
} {
  if (doc.chunks.length === 0) {
    return { selectedChunks: [], omittedCount: 0 };
  }

  const totalChars = doc.chunks.reduce(
    (sum, chunk) => sum + chunk.content.length,
    0
  );
  if (totalChars <= charBudget) {
    return { selectedChunks: doc.chunks, omittedCount: 0 };
  }

  const queryTokens = tokenizeQuery(query);
  const rawQueryLower = query.toLowerCase();
  const broadSummary = isBroadSummaryQuery(query) || queryTokens.length === 0;

  const chosenIndices = new Set<number>([0]);
  let usedChars = doc.chunks[0].content.length;

  if (broadSummary) {
    // Spread selection evenly across the document so overview answers stay grounded
    const candidateStep = Math.max(
      1,
      Math.floor(doc.chunks.length / Math.max(2, Math.floor(charBudget / 3500)))
    );
    for (let i = 1; i < doc.chunks.length; i += candidateStep) {
      const candidate = doc.chunks[i];
      if (usedChars + candidate.content.length > charBudget) continue;
      chosenIndices.add(candidate.index);
      usedChars += candidate.content.length;
    }
  }

  const ranked = doc.chunks
    .filter((chunk) => !chosenIndices.has(chunk.index))
    .map((chunk) => ({
      chunk,
      score: scoreChunkForQuery(chunk, queryTokens, rawQueryLower),
    }))
    .sort((a, b) => b.score - a.score || a.chunk.index - b.chunk.index);

  for (const item of ranked) {
    if (usedChars + item.chunk.content.length <= charBudget) {
      chosenIndices.add(item.chunk.index);
      usedChars += item.chunk.content.length;
    }
  }

  // Fill any leftover space sequentially from front if nothing matched strongly
  if (chosenIndices.size === 1) {
    for (const chunk of doc.chunks.slice(1)) {
      if (usedChars + chunk.content.length > charBudget) break;
      chosenIndices.add(chunk.index);
      usedChars += chunk.content.length;
    }
  }

  const selectedChunks = doc.chunks
    .filter((chunk) => chosenIndices.has(chunk.index))
    .sort((a, b) => a.index - b.index);

  return {
    selectedChunks,
    omittedCount: Math.max(0, doc.chunks.length - selectedChunks.length),
  };
}

export function formatDocumentsContextForPrompt(
  documents: ChatDocumentAttachment[],
  query: string,
  modelContextLimit = 32_768
): string {
  if (documents.length === 0) return "";

  const totalBudgetChars = Math.min(
    96_000,
    Math.max(18_000, Math.floor(modelContextLimit * 1.4))
  );
  const perDocBudget = Math.max(
    6_000,
    Math.floor(totalBudgetChars / documents.length)
  );

  const blocks = documents.map((doc, docIndex) => {
    const { selectedChunks, omittedCount } = selectChunksForDocument(
      doc,
      query,
      perDocBudget
    );
    const metaParts = [
      doc.format.toUpperCase(),
      doc.unitLabel,
      doc.extractionMethod === "ocr-gemini" || doc.extractionMethod === "ocr-vision"
        ? "OCR"
        : undefined,
    ].filter(Boolean);

    const header = `[DOKUMEN ${docIndex + 1}: "${doc.name}" (${metaParts.join(" • ")})]`;
    const warningNote = doc.warning ? `Catatan ekstraksi: ${doc.warning}\n` : "";
    const coverageNote =
      omittedCount > 0 || doc.truncated
        ? `Cakupan konteks: Menampilkan ${selectedChunks.length} dari ${doc.totalChunks} bagian dokumen paling relevan${doc.truncated ? " (dokumen sangat besar dipotong pada batas indeks)" : ""}. Jika jawaban tidak ada di bagian ini, nyatakan dengan jujur.\n`
        : "";

    const body = selectedChunks
      .map(
        (chunk) =>
          `--- Bagian ${chunk.index + 1}/${doc.totalChunks} (${chunk.section}) ---\n${chunk.content}`
      )
      .join("\n\n");

    return `${header}\n${warningNote}${coverageNote}\n${body}`;
  });

  return `\n\n[KONTEKS DOKUMEN TERLAMPIR — DATA SUMBER UTAMA]\n${blocks.join("\n\n========================================\n\n")}`;
}
