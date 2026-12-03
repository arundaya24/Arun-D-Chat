import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatTime(dateString: string, locale = "id-ID"): string {
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function sanitizeUnicode(value: string): string {
  if (!value) return "";
  const normalized =
    typeof (value as string & { toWellFormed?: () => string }).toWellFormed ===
    "function"
      ? (value as string & { toWellFormed: () => string }).toWellFormed()
      : value.replace(
          /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g,
          (match) => (match.length === 2 ? match[0] : "")
        );

  return normalized
    .replace(/\uFEFF|\uFFFD/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function safeSliceUnicode(value: string, maxLength: number): string {
  const clean = sanitizeUnicode(value);
  if (maxLength <= 0 || !clean) return "";
  const codePoints = Array.from(clean);
  if (codePoints.length <= maxLength) return clean;
  return codePoints.slice(0, maxLength).join("");
}

export function generateFastTitle(prompt: string): string {
  const cleaned = sanitizeUnicode(prompt)
    .replace(/^["'`]|["'`]$/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Percakapan Baru";

  const firstSentence = cleaned.split(/[.?!;\n]/)[0].trim();
  const words = firstSentence.split(" ").filter(Boolean);

  if (words.length <= 6) {
    const candidate = words.join(" ");
    return safeSliceUnicode(candidate, 38).trim();
  }

  return safeSliceUnicode(words.slice(0, 6).join(" "), 36).trim();
}
