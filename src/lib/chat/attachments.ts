import { sanitizeUnicode } from "@/lib/utils";
import { stripDocumentAttachments } from "@/lib/chat/documents";

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_IMAGE_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGES_PER_MESSAGE = 4;

export interface ChatImageAttachment {
  id: string;
  name: string;
  mimeType: AllowedImageMimeType;
  size: number;
  dataUrl: string;
}

const ATTACHMENT_METADATA_PATTERN =
  /\n*<!-- arun-attachments:v1:([A-Za-z0-9%_.!~*'()-]+) -->/g;

const DATA_URL_PATTERN =
  /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

export function isAllowedImageMimeType(
  mimeType: string
): mimeType is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(
    mimeType.toLowerCase()
  );
}

export function normalizeImageMimeType(
  mimeType: string,
  fileName = ""
): AllowedImageMimeType | null {
  const lower = mimeType.toLowerCase().trim();
  if (lower === "image/jpg") return "image/jpeg";
  if (isAllowedImageMimeType(lower)) return lower;

  const ext = fileName.toLowerCase().split(".").pop() || "";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return null;
}

function hasValidImageMagicBytes(
  bytes: Uint8Array,
  mimeType: AllowedImageMimeType
): boolean {
  if (mimeType === "image/jpeg") {
    return (
      bytes.length >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }
  if (mimeType === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (mimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return Uint8Array.from(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function parseValidatedImageAttachment(input: {
  id?: unknown;
  name?: unknown;
  mimeType?: unknown;
  contentType?: unknown;
  size?: unknown;
  dataUrl?: unknown;
  url?: unknown;
}): ChatImageAttachment | null {
  const rawUrl =
    typeof input.dataUrl === "string"
      ? input.dataUrl
      : typeof input.url === "string"
        ? input.url
        : "";
  const trimmedUrl = rawUrl.trim();
  const match = DATA_URL_PATTERN.exec(trimmedUrl);
  if (!match) return null;

  const declaredMime = match[1].toLowerCase() as AllowedImageMimeType;
  const cleanBase64 = match[2].replace(/\s+/g, "");
  if (!cleanBase64) return null;

  const bytes = decodeBase64ToBytes(cleanBase64);
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_FILE_BYTES) {
    return null;
  }

  if (!hasValidImageMagicBytes(bytes, declaredMime)) {
    return null;
  }

  const rawName =
    typeof input.name === "string" && input.name.trim()
      ? sanitizeUnicode(input.name).trim().slice(0, 140)
      : `image.${declaredMime === "image/jpeg" ? "jpg" : declaredMime.split("/")[1]}`;

  const id =
    typeof input.id === "string" && input.id.trim()
      ? input.id.trim().slice(0, 80)
      : `img_${Math.random().toString(36).slice(2, 10)}`;

  return {
    id,
    name: rawName,
    mimeType: declaredMime,
    size: bytes.length,
    dataUrl: `data:${declaredMime};base64,${cleanBase64}`,
  };
}

export function appendImageAttachments(
  content: string,
  attachments: ChatImageAttachment[]
): string {
  const cleanContent = sanitizeUnicode(content).trimEnd();
  if (attachments.length === 0) return cleanContent;

  const minimal = attachments.map((att) => ({
    id: att.id,
    name: att.name,
    mimeType: att.mimeType,
    size: att.size,
    dataUrl: att.dataUrl,
  }));
  const encoded = encodeURIComponent(JSON.stringify(minimal));
  const trailer = `<!-- arun-attachments:v1:${encoded} -->`;
  return cleanContent ? `${cleanContent}\n\n${trailer}` : trailer;
}

export function extractImageAttachments(content: string): {
  content: string;
  attachments: ChatImageAttachment[];
} {
  if (!content) return { content: "", attachments: [] };

  const collected: ChatImageAttachment[] = [];
  const seen = new Set<string>();

  const stripped = content
    .replace(ATTACHMENT_METADATA_PATTERN, (_full, encoded: string) => {
      try {
        const parsed: unknown = JSON.parse(decodeURIComponent(encoded));
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (!item || typeof item !== "object") continue;
            const validated = parseValidatedImageAttachment(
              item as Record<string, unknown>
            );
            if (validated && !seen.has(validated.dataUrl)) {
              seen.add(validated.dataUrl);
              collected.push(validated);
            }
          }
        }
      } catch {
        // Ignore malformed attachment metadata blocks cleanly.
      }
      return "";
    })
    .trimEnd();

  return {
    content: stripped,
    attachments: collected.slice(0, MAX_IMAGES_PER_MESSAGE),
  };
}

export function stripImageAttachments(content: string): string {
  return extractImageAttachments(content).content;
}

export function stripAllMessageAttachments(content: string): string {
  return stripDocumentAttachments(stripImageAttachments(content));
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
