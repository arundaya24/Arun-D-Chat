import { generateText } from "ai";
import * as cheerio from "cheerio";
import JSZip from "jszip";
import mammoth from "mammoth";
import pdfParse from "pdf-parse";
import readXlsxFile from "read-excel-file/node";
import { createChatModel } from "@/lib/ai/provider";
import { getAIModelCatalog, isVisionCapableModel } from "@/lib/ai/models";
import {
  AISettingsScope,
  getProviderKey,
  loadAISettings,
} from "@/lib/ai/settings";
import { sanitizeUnicode } from "@/lib/utils";
import {
  ChatDocumentAttachment,
  chunkDocumentSections,
  DocumentExtractionMethod,
  DocumentFormat,
  DocumentSectionInput,
  getCanonicalDocumentMimeType,
  hasValidDocumentSignature,
  MAX_DOCUMENT_FILE_BYTES,
  normalizeDocumentFormat,
} from "./documents";

const PDF_OCR_TIMEOUT_MS = 28_000;
const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
const MAX_ZIP_COMPRESSION_RATIO = 120;
const MAX_XLSX_SHEETS = 50;
const MAX_PPTX_SLIDES = 200;

async function assertSafeZipArchive(bytes: Uint8Array): Promise<JSZip> {
  const zip = await JSZip.loadAsync(Buffer.from(bytes));
  const fileNames = Object.keys(zip.files);
  if (fileNames.length > MAX_ZIP_ENTRIES) {
    throw new DocumentExtractionError(
      "Dokumen berisi terlalu banyak komponen internal dan ditolak demi keamanan.",
      413
    );
  }

  let totalUncompressed = 0;
  for (const fileName of fileNames) {
    const entry = zip.files[fileName] as JSZip.JSZipObject & {
      _data?: { uncompressedSize?: number };
    };
    const uncompressedSize = entry?._data?.uncompressedSize;
    if (typeof uncompressedSize === "number" && Number.isFinite(uncompressedSize)) {
      if (uncompressedSize < 0 || uncompressedSize > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw new DocumentExtractionError(
          "Ukuran komponen internal dokumen melebihi batas aman.",
          413
        );
      }
      totalUncompressed += uncompressedSize;
      if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
        throw new DocumentExtractionError(
          "Total ukuran hasil dekompresi dokumen melebihi batas aman 40 MB.",
          413
        );
      }
    }
  }

  if (
    bytes.length > 0 &&
    totalUncompressed > Math.max(bytes.length * MAX_ZIP_COMPRESSION_RATIO, 20 * 1024 * 1024)
  ) {
    throw new DocumentExtractionError(
      "Rasio kompresi dokumen mencurigakan (indikasi zip bomb) dan ditolak.",
      413
    );
  }

  return zip;
}

export class DocumentExtractionError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "DocumentExtractionError";
    this.status = status;
  }
}

function decodeTextBuffer(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return sanitizeUnicode(new TextDecoder("utf-16le").decode(bytes.subarray(2)));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      // Convert UTF-16BE to UTF-16LE for built-in TextDecoder
      const swapped = new Uint8Array(bytes.length - 2);
      for (let i = 2; i + 1 < bytes.length; i += 2) {
        swapped[i - 2] = bytes[i + 1];
        swapped[i - 1] = bytes[i];
      }
      return sanitizeUnicode(new TextDecoder("utf-16le").decode(swapped));
    }
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return sanitizeUnicode(new TextDecoder("utf-8").decode(bytes.subarray(3)));
  }
  return sanitizeUnicode(new TextDecoder("utf-8", { fatal: false }).decode(bytes));
}

function escapeMarkdownTableCell(value: string): string {
  return sanitizeUnicode(value)
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function formatRowsAsMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) return "";
  const maxCols = Math.max(...rows.map((row) => row.length), 1);
  const normalizeRow = (row: string[]) =>
    Array.from({ length: maxCols }, (_, i) =>
      escapeMarkdownTableCell(row[i] ?? "")
    );

  const header = normalizeRow(rows[0]);
  const separator = Array.from({ length: maxCols }, () => "---");
  const lines: string[] = [
    `| ${header.join(" | ")} |`,
    `| ${separator.join(" | ")} |`,
  ];

  for (let r = 1; r < rows.length; r += 1) {
    const normalized = normalizeRow(rows[r]);
    lines.push(`| ${normalized.join(" | ")} |`);
  }
  return lines.join("\n");
}

function detectCsvDelimiter(sample: string): string {
  const candidates = [",", ";", "\t"] as const;
  const lines = sample
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5);
  if (lines.length === 0) return ",";

  let bestDelimiter = ",";
  let bestScore = -1;

  for (const delimiter of candidates) {
    const counts = lines.map((line) => {
      let inQuotes = false;
      let count = 0;
      for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (!inQuotes && ch === delimiter) {
          count += 1;
        }
      }
      return count;
    });
    const first = counts[0];
    if (first === 0) continue;
    const consistent = counts.every((c) => c === first);
    const score = first * (consistent ? 10 : 1);
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delimiter;
    }
  }

  return bestDelimiter;
}

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = i + 1 < text.length ? text[i + 1] : "";

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && next === "\n") i += 1;
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((value) => value.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

function extractTxtSections(bytes: Uint8Array): {
  sections: DocumentSectionInput[];
  unitLabel: string;
} {
  const text = decodeTextBuffer(bytes).replace(/\r\n/g, "\n").trim();
  if (!text) {
    throw new DocumentExtractionError(
      "File TXT kosong atau tidak berisi teks yang dapat dibaca."
    );
  }
  const lineCount = text.split("\n").length;
  return {
    sections: [{ label: "Isi Teks", text }],
    unitLabel: `${lineCount.toLocaleString("id-ID")} baris`,
  };
}

function extractCsvSections(bytes: Uint8Array): {
  sections: DocumentSectionInput[];
  unitLabel: string;
} {
  const text = decodeTextBuffer(bytes).trim();
  if (!text) {
    throw new DocumentExtractionError(
      "File CSV kosong atau tidak memiliki data."
    );
  }
  const delimiter = detectCsvDelimiter(text);
  const rows = parseCsvRows(text, delimiter);
  if (rows.length === 0) {
    throw new DocumentExtractionError(
      "Tidak ada baris data valid yang ditemukan dalam file CSV."
    );
  }

  const markdownTable = formatRowsAsMarkdownTable(rows);
  return {
    sections: [{ label: "Tabel CSV", text: markdownTable }],
    unitLabel: `${rows.length.toLocaleString("id-ID")} baris`,
  };
}

function formatExcelCellValue(
  value: string | number | boolean | Date | null | undefined
): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? ""
      : value.toISOString().slice(0, 10);
  }
  return String(value).trim();
}

async function extractXlsxSections(bytes: Uint8Array): Promise<{
  sections: DocumentSectionInput[];
  unitLabel: string;
}> {
  await assertSafeZipArchive(bytes);
  const sheets = await readXlsxFile(Buffer.from(bytes));
  if (sheets.length > MAX_XLSX_SHEETS) {
    throw new DocumentExtractionError(
      `File XLSX memiliki terlalu banyak sheet (maksimal ${MAX_XLSX_SHEETS} sheet).`,
      413
    );
  }

  const sections: DocumentSectionInput[] = [];
  let nonEmptySheetCount = 0;

  for (const sheet of sheets) {
    const rows: string[][] = [];
    for (const rawRow of sheet.data) {
      const rowValues = rawRow.map((cell) => formatExcelCellValue(cell));
      while (
        rowValues.length > 0 &&
        rowValues[rowValues.length - 1] === ""
      ) {
        rowValues.pop();
      }
      if (rowValues.some((cellText) => cellText.length > 0)) {
        rows.push(rowValues);
      }
    }

    if (rows.length > 0) {
      nonEmptySheetCount += 1;
      const sheetTitle =
        sanitizeUnicode(sheet.sheet).trim() || `Sheet ${nonEmptySheetCount}`;
      const table = formatRowsAsMarkdownTable(rows);
      sections.push({
        label: `Sheet: ${sheetTitle}`,
        text: `### Sheet: ${sheetTitle}\n\n${table}`,
      });
    }
  }

  if (sections.length === 0) {
    throw new DocumentExtractionError(
      "File XLSX tidak berisi sheet atau sel data yang dapat dibaca."
    );
  }

  return {
    sections,
    unitLabel: `${nonEmptySheetCount} sheet`,
  };
}

function htmlTableToMarkdown($: cheerio.CheerioAPI, tableEl: cheerio.Cheerio<any>): string {
  const rows: string[][] = [];
  tableEl.find("tr").each((_idx, tr) => {
    const cells: string[] = [];
    $(tr)
      .find("th, td")
      .each((_cIdx, cell) => {
        const text = $(cell).text().replace(/\s+/g, " ").trim();
        cells.push(text);
      });
    if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  });
  return formatRowsAsMarkdownTable(rows);
}

function convertDocxHtmlToSections(html: string): DocumentSectionInput[] {
  const $ = cheerio.load(`<div id="root">${html}</div>`);
  const sections: DocumentSectionInput[] = [];
  let currentLabel = "Dokumen DOCX";
  let currentBlocks: string[] = [];

  const flushSection = () => {
    const joined = currentBlocks.join("\n\n").trim();
    if (joined) {
      sections.push({ label: currentLabel, text: joined });
    }
    currentBlocks = [];
  };

  $("#root")
    .children()
    .each((_idx, element) => {
      const tag = (element.tagName || "").toLowerCase();
      const node = $(element);

      if (/^h[1-6]$/.test(tag)) {
        const level = Number(tag[1]);
        const headingText = sanitizeUnicode(node.text()).replace(/\s+/g, " ").trim();
        if (!headingText) return;
        if (level <= 2 && currentBlocks.length > 0) {
          flushSection();
        }
        if (level <= 2) {
          currentLabel = headingText.slice(0, 80);
        }
        currentBlocks.push(`${"#".repeat(level)} ${headingText}`);
        return;
      }

      if (tag === "table") {
        const mdTable = htmlTableToMarkdown($, node);
        if (mdTable) currentBlocks.push(mdTable);
        return;
      }

      if (tag === "ul" || tag === "ol") {
        const listLines: string[] = [];
        node.children("li").each((liIdx, li) => {
          const itemText = sanitizeUnicode($(li).text()).replace(/\s+/g, " ").trim();
          if (itemText) {
            listLines.push(tag === "ol" ? `${liIdx + 1}. ${itemText}` : `- ${itemText}`);
          }
        });
        if (listLines.length > 0) {
          currentBlocks.push(listLines.join("\n"));
        }
        return;
      }

      const paragraphText = sanitizeUnicode(node.text()).replace(/\s+/g, " ").trim();
      if (paragraphText) {
        currentBlocks.push(paragraphText);
      }
    });

  flushSection();
  return sections;
}

async function extractDocxSections(bytes: Uint8Array): Promise<{
  sections: DocumentSectionInput[];
  unitLabel: string;
}> {
  await assertSafeZipArchive(bytes);
  const buffer = Buffer.from(bytes);
  const htmlResult = await mammoth.convertToHtml({ buffer });
  let sections = htmlResult.value ? convertDocxHtmlToSections(htmlResult.value) : [];

  if (sections.length === 0) {
    const rawResult = await mammoth.extractRawText({ buffer });
    const rawText = sanitizeUnicode(rawResult.value || "").trim();
    if (rawText) {
      sections = [{ label: "Dokumen DOCX", text: rawText }];
    }
  }

  if (sections.length === 0) {
    throw new DocumentExtractionError(
      "File DOCX kosong atau tidak memiliki teks/tabel yang dapat diekstrak."
    );
  }

  return {
    sections,
    unitLabel: `${sections.length} bagian`,
  };
}

function extractXmlParagraphText(
  $: cheerio.CheerioAPI,
  pNode: cheerio.Cheerio<any>
): string {
  const parts: string[] = [];
  pNode.find("a\\:t, t").each((_idx, tEl) => {
    parts.push($(tEl).text());
  });
  return sanitizeUnicode(parts.join("")).replace(/\s+/g, " ").trim();
}

function parsePptxSlideXml(slideXml: string): string {
  const $ = cheerio.load(slideXml, { xmlMode: true });
  const blocks: string[] = [];

  // Extract tables cleanly first and mark their paragraphs so they aren't duplicated
  const tableParagraphNodes = new Set<unknown>();
  $("a\\:tbl, tbl").each((_idx, tblEl) => {
    const rows: string[][] = [];
    $(tblEl)
      .find("a\\:tr, tr")
      .each((_rIdx, trEl) => {
        const rowCells: string[] = [];
        $(trEl)
          .find("a\\:tc, tc")
          .each((_cIdx, tcEl) => {
            const cellParagraphs: string[] = [];
            $(tcEl)
              .find("a\\:p, p")
              .each((_pIdx, pEl) => {
                tableParagraphNodes.add(pEl);
                const text = extractXmlParagraphText($, $(pEl));
                if (text) cellParagraphs.push(text);
              });
            rowCells.push(cellParagraphs.join(" / "));
          });
        if (rowCells.some((c) => c.length > 0)) {
          rows.push(rowCells);
        }
      });
    const tableMd = formatRowsAsMarkdownTable(rows);
    if (tableMd) blocks.push(tableMd);
  });

  // Extract remaining text paragraphs (titles, bullets, shapes)
  const textLines: string[] = [];
  $("a\\:p, p").each((_idx, pEl) => {
    if (tableParagraphNodes.has(pEl)) return;
    const text = extractXmlParagraphText($, $(pEl));
    if (text) textLines.push(text);
  });

  const combinedText = textLines.join("\n").trim();
  if (combinedText && blocks.length > 0) {
    return `${combinedText}\n\n${blocks.join("\n\n")}`;
  }
  return combinedText || blocks.join("\n\n");
}

function parsePptxNotesXml(notesXml: string): string {
  const $ = cheerio.load(notesXml, { xmlMode: true });
  const lines: string[] = [];
  $("a\\:p, p").each((_idx, pEl) => {
    const text = extractXmlParagraphText($, $(pEl));
    if (text && !/^\d+$/.test(text)) {
      lines.push(text);
    }
  });
  return lines.join("\n").trim();
}

async function extractPptxSections(
  bytes: Uint8Array,
  preloadedZip?: JSZip
): Promise<{
  sections: DocumentSectionInput[];
  unitLabel: string;
}> {
  const zip = preloadedZip || (await assertSafeZipArchive(bytes));
  const slideEntries = Object.keys(zip.files)
    .map((path) => {
      const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(path);
      return match ? { path, slideNumber: Number(match[1]) } : null;
    })
    .filter((entry): entry is { path: string; slideNumber: number } => entry !== null)
    .sort((a, b) => a.slideNumber - b.slideNumber);

  if (slideEntries.length === 0) {
    throw new DocumentExtractionError(
      "File PPTX tidak memiliki slide yang dapat dibaca."
    );
  }
  if (slideEntries.length > MAX_PPTX_SLIDES) {
    throw new DocumentExtractionError(
      `File PPTX memiliki terlalu banyak slide (maksimal ${MAX_PPTX_SLIDES} slide).`,
      413
    );
  }

  const sections: DocumentSectionInput[] = [];
  for (const entry of slideEntries) {
    const slideFile = zip.file(entry.path);
    if (!slideFile) continue;
    const slideXml = await slideFile.async("string");
    const slideBody = parsePptxSlideXml(slideXml);

    let notesBody = "";
    const relsPath = `ppt/slides/_rels/slide${entry.slideNumber}.xml.rels`;
    const relsFile = zip.file(relsPath);
    if (relsFile) {
      const relsXml = await relsFile.async("string");
      const $rels = cheerio.load(relsXml, { xmlMode: true });
      let notesTarget = "";
      $rels("Relationship").each((_idx, relEl) => {
        const type = $rels(relEl).attr("Type") || "";
        const target = $rels(relEl).attr("Target") || "";
        if (type.includes("notesSlide") && target) {
          notesTarget = target.replace(/^(\.\.\/)+/, "ppt/").replace(/^\/+/, "");
          if (!notesTarget.startsWith("ppt/")) {
            notesTarget = `ppt/notesSlides/${notesTarget.split("/").pop()}`;
          }
        }
      });
      if (notesTarget && zip.file(notesTarget)) {
        const notesXml = await zip.file(notesTarget)!.async("string");
        notesBody = parsePptxNotesXml(notesXml);
      }
    }

    const parts: string[] = [`## Slide ${entry.slideNumber}`];
    if (slideBody) parts.push(slideBody);
    if (notesBody) parts.push(`### Catatan Presenter\n${notesBody}`);

    if (slideBody || notesBody) {
      sections.push({
        label: `Slide ${entry.slideNumber}`,
        text: parts.join("\n\n"),
      });
    }
  }

  if (sections.length === 0) {
    throw new DocumentExtractionError(
      "Slide dalam file PPTX tidak mengandung teks atau tabel yang terbaca."
    );
  }

  return {
    sections,
    unitLabel: `${slideEntries.length} slide`,
  };
}

function extractEmbeddedJpegsFromPdf(bytes: Uint8Array, maxImages = 6): Uint8Array[] {
  const images: Uint8Array[] = [];
  let cursor = 0;

  while (cursor + 4 < bytes.length && images.length < maxImages * 2) {
    if (bytes[cursor] === 0xff && bytes[cursor + 1] === 0xd8 && bytes[cursor + 2] === 0xff) {
      let end = cursor + 3;
      while (end + 1 < bytes.length) {
        if (bytes[end] === 0xff && bytes[end + 1] === 0xd9) {
          const slice = bytes.subarray(cursor, end + 2);
          if (slice.length >= 4096) {
            images.push(slice);
          }
          cursor = end + 2;
          break;
        }
        end += 1;
      }
      if (end + 1 >= bytes.length) break;
    } else {
      cursor += 1;
    }
  }

  return images
    .sort((a, b) => b.length - a.length)
    .slice(0, maxImages);
}

function splitOcrTextIntoPageSections(ocrText: string): DocumentSectionInput[] {
  const clean = sanitizeUnicode(ocrText).trim();
  if (!clean) return [];

  const markerRegex = /(?:^|\n)(?:---|###)\s*Halaman\s+(\d+)\s*(?:---)?\s*\n/gi;

  const sections: DocumentSectionInput[] = [];
  let lastIndex = 0;
  let lastLabel = "Halaman 1 (OCR)";
  let match: RegExpExecArray | null;

  markerRegex.lastIndex = 0;
  while ((match = markerRegex.exec(clean)) !== null) {
    if (match.index > lastIndex) {
      const body = clean.slice(lastIndex, match.index).trim();
      if (body) sections.push({ label: lastLabel, text: body });
    }
    lastLabel = `Halaman ${match[1]} (OCR)`;
    lastIndex = match.index + match[0].length;
  }

  const tail = clean.slice(lastIndex).trim();
  if (tail) {
    sections.push({ label: lastLabel, text: tail });
  }

  return sections.length > 0 ? sections : [{ label: "Hasil OCR PDF", text: clean }];
}

async function runScannedPdfOcrFallback(
  bytes: Uint8Array,
  pageCount: number,
  settingsScope?: AISettingsScope | null
): Promise<{
  sections: DocumentSectionInput[];
  method: DocumentExtractionMethod;
} | null> {
  try {
    const settings = await loadAISettings(settingsScope);
    const catalog = await getAIModelCatalog(settings);
    const googleKey = getProviderKey(settings, "google");

    const ocrPrompt =
      "Kamu adalah mesin OCR dokumen presisi tinggi. Transkripsikan seluruh teks, angka, judul, daftar, dan tabel (format tabel sebagai Markdown table) dari PDF scan ini apa adanya, halaman demi halaman, dengan format pemisah `--- Halaman N ---` di awal setiap halaman. JANGAN meringkas, JANGAN menambah komentar, dan JANGAN mengarang teks yang tidak terlihat.";

    if (googleKey) {
      const googleModel =
        catalog.models.find(
          (m) => m.provider === "google" && isVisionCapableModel(m)
        ) ||
        ({
          id: "gemini-2.5-flash",
          displayName: "Gemini 2.5 Flash",
          provider: "google",
          contextLimit: 1_048_576,
          outputLimit: 8_192,
          capabilities: ["text", "vision"],
          availability: "active",
          tier: "free",
        } as const);

      const { text } = await generateText({
        model: createChatModel(googleModel, googleKey),
        abortSignal: AbortSignal.timeout(PDF_OCR_TIMEOUT_MS),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: ocrPrompt },
              {
                type: "file",
                data: bytes,
                mimeType: "application/pdf",
              },
            ],
          },
        ],
      });

      const sections = splitOcrTextIntoPageSections(text);
      if (sections.length > 0) {
        return { sections, method: "ocr-gemini" };
      }
    }

    // Secondary fallback: extract embedded JPEG scans if present and use any vision model
    const embeddedImages = extractEmbeddedJpegsFromPdf(bytes, Math.min(6, Math.max(2, pageCount)));
    if (embeddedImages.length > 0) {
      const visionModel = catalog.models.find((m) => isVisionCapableModel(m));
      const visionKey = visionModel
        ? getProviderKey(settings, visionModel.provider)
        : undefined;
      if (visionModel && visionKey) {
        const { text } = await generateText({
          model: createChatModel(visionModel, visionKey),
          abortSignal: AbortSignal.timeout(PDF_OCR_TIMEOUT_MS),
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: ocrPrompt },
                ...embeddedImages.map((imgBytes) => ({
                  type: "image" as const,
                  image: imgBytes,
                  mimeType: "image/jpeg",
                })),
              ],
            },
          ],
        });
        const sections = splitOcrTextIntoPageSections(text);
        if (sections.length > 0) {
          return { sections, method: "ocr-vision" };
        }
      }
    }
  } catch (ocrError) {
    console.warn(
      "OCR PDF scan gagal dijalankan:",
      ocrError instanceof Error ? ocrError.message : "unknown error"
    );
  }

  return null;
}

async function extractPdfSections(
  bytes: Uint8Array,
  settingsScope?: AISettingsScope | null
): Promise<{
  sections: DocumentSectionInput[];
  unitLabel: string;
  extractionMethod: DocumentExtractionMethod;
  warning?: string;
}> {
  const pageSections: DocumentSectionInput[] = [];
  const result = await pdfParse(Buffer.from(bytes), {
    pagerender: async (pageData) => {
      const textContent = await pageData.getTextContent({
        normalizeWhitespace: false,
        disableCombineTextItems: false,
      });

      let lastY: number | undefined;
      let pageText = "";
      for (const item of textContent.items) {
        const str = typeof item.str === "string" ? item.str : "";
        const y = Array.isArray(item.transform) ? item.transform[5] : undefined;
        if (lastY === undefined || y === lastY) {
          pageText += str;
        } else {
          pageText += `\n${str}`;
        }
        lastY = y;
      }

      const cleanedPage = sanitizeUnicode(pageText).trim();
      const pageNum = pageSections.length + 1;
      if (cleanedPage) {
        pageSections.push({
          label: `Halaman ${pageNum}`,
          text: cleanedPage,
        });
      }
      return cleanedPage;
    },
  });

  const pageCount = Math.max(1, result.numpages || pageSections.length || 1);
  const meaningfulChars = pageSections
    .map((p) => p.text.replace(/\s+/g, ""))
    .join("").length;
  const isLikelyScanned =
    pageSections.length === 0 ||
    meaningfulChars < Math.max(40, pageCount * 20);

  if (!isLikelyScanned) {
    return {
      sections: pageSections,
      unitLabel: `${pageCount} halaman`,
      extractionMethod: "text",
    };
  }

  const ocrOutcome = await runScannedPdfOcrFallback(
    bytes,
    pageCount,
    settingsScope
  );
  if (ocrOutcome) {
    return {
      sections: ocrOutcome.sections,
      unitLabel: `${pageCount} halaman (OCR)`,
      extractionMethod: ocrOutcome.method,
      warning:
        "PDF terdeteksi sebagai dokumen scan; teks diekstrak menggunakan OCR.",
    };
  }

  if (pageSections.length > 0 && meaningfulChars > 0) {
    return {
      sections: pageSections,
      unitLabel: `${pageCount} halaman`,
      extractionMethod: "text",
      warning:
        "Sebagian besar halaman PDF tampak berupa gambar scan dan OCR otomatis tidak tersedia.",
    };
  }

  throw new DocumentExtractionError(
    "PDF ini tampak berupa dokumen hasil scan tanpa teks tertanam, dan OCR gagal/belum terkonfigurasi (aktifkan provider Google Gemini di Pengaturan AI untuk OCR PDF otomatis).",
    422
  );
}

export async function extractDocumentAttachment(params: {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  id?: string;
  settingsScope?: AISettingsScope | null;
}): Promise<ChatDocumentAttachment> {
  const cleanName = sanitizeUnicode(params.fileName).trim().slice(0, 180) || "dokumen";
  if (params.bytes.length === 0) {
    throw new DocumentExtractionError("File dokumen kosong.");
  }
  if (params.bytes.length > MAX_DOCUMENT_FILE_BYTES) {
    throw new DocumentExtractionError(
      "Ukuran file dokumen melebihi batas maksimal 10 MB.",
      413
    );
  }

  const format: DocumentFormat | null = normalizeDocumentFormat(
    params.mimeType,
    cleanName
  );
  if (!format) {
    throw new DocumentExtractionError(
      "Format file tidak didukung. Gunakan PDF, DOCX, TXT, XLSX, CSV, atau PPTX.",
      415
    );
  }

  if (!hasValidDocumentSignature(params.bytes, format)) {
    throw new DocumentExtractionError(
      `Isi file "${cleanName}" tidak sesuai dengan format ${format.toUpperCase()} yang valid.`,
      400
    );
  }

  let sections: DocumentSectionInput[];
  let unitLabel: string;
  let extractionMethod: DocumentExtractionMethod = "structured";
  let warning: string | undefined;

  try {
    if (format === "txt") {
      const res = extractTxtSections(params.bytes);
      sections = res.sections;
      unitLabel = res.unitLabel;
      extractionMethod = "text";
    } else if (format === "csv") {
      const res = extractCsvSections(params.bytes);
      sections = res.sections;
      unitLabel = res.unitLabel;
    } else if (format === "xlsx") {
      const res = await extractXlsxSections(params.bytes);
      sections = res.sections;
      unitLabel = res.unitLabel;
    } else if (format === "docx") {
      const res = await extractDocxSections(params.bytes);
      sections = res.sections;
      unitLabel = res.unitLabel;
    } else if (format === "pptx") {
      const res = await extractPptxSections(params.bytes);
      sections = res.sections;
      unitLabel = res.unitLabel;
    } else {
      const res = await extractPdfSections(params.bytes, params.settingsScope);
      sections = res.sections;
      unitLabel = res.unitLabel;
      extractionMethod = res.extractionMethod;
      warning = res.warning;
    }
  } catch (error) {
    if (error instanceof DocumentExtractionError) throw error;
    console.warn(
      `Document extraction error (${format}):`,
      error instanceof Error ? error.message : String(error)
    );
    throw new DocumentExtractionError(
      `Gagal mengekstrak isi dokumen "${cleanName}". File mungkin rusak atau terproteksi password.`,
      422
    );
  }

  const chunked = chunkDocumentSections(sections);
  if (chunked.chunks.length === 0) {
    throw new DocumentExtractionError(
      `Dokumen "${cleanName}" tidak mengandung teks yang dapat dibaca.`,
      422
    );
  }

  return {
    id: params.id || `doc_${crypto.randomUUID()}`,
    name: cleanName,
    format,
    mimeType: getCanonicalDocumentMimeType(format),
    size: params.bytes.length,
    unitLabel,
    extractionMethod,
    charCount: chunked.charCount,
    totalChunks: chunked.chunks.length,
    ...(chunked.truncated ? { truncated: true } : {}),
    ...(warning ? { warning } : {}),
    chunks: chunked.chunks,
  };
}
