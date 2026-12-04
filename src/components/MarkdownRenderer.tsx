"use client";

import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, Play, X } from "lucide-react";
import { useLanguage } from "./LanguageProvider";
import { sanitizeUnicode } from "@/lib/utils";

interface MarkdownRendererProps {
  content: string;
}

interface HastNode {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const DISALLOWED_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "svg",
  "math",
  "meta",
  "link",
  "base",
  "template",
]);

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

export function sanitizeHref(rawHref?: string | null): string | null {
  if (typeof rawHref !== "string") return null;
  const trimmed = sanitizeUnicode(rawHref).trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeMarkdownUrl(url: string): string {
  return sanitizeHref(url) || "";
}

function sanitizeHastNode(node: HastNode): HastNode | null {
  if (!node || typeof node !== "object") return null;

  if (node.type === "raw") {
    return null;
  }

  if (node.type === "element") {
    const tag = (node.tagName || "").toLowerCase();
    if (!tag || DISALLOWED_TAGS.has(tag)) {
      return null;
    }

    const nextProps: Record<string, unknown> = {};
    if (node.properties && typeof node.properties === "object") {
      for (const [key, value] of Object.entries(node.properties)) {
        const lowerKey = key.toLowerCase();
        if (
          lowerKey.startsWith("on") ||
          lowerKey === "style" ||
          lowerKey === "srcdoc" ||
          lowerKey === "formaction" ||
          lowerKey === "xlinkhref"
        ) {
          continue;
        }
        if (lowerKey === "href" || lowerKey === "src") {
          const safe =
            typeof value === "string" ? sanitizeHref(value) : null;
          if (!safe) continue;
          nextProps[key] = safe;
          continue;
        }
        nextProps[key] = value;
      }
    }

    const nextChildren = Array.isArray(node.children)
      ? node.children
          .map(sanitizeHastNode)
          .filter((child): child is HastNode => child !== null)
      : undefined;

    return {
      ...node,
      properties: nextProps,
      ...(nextChildren ? { children: nextChildren } : {}),
    };
  }

  if (Array.isArray(node.children)) {
    return {
      ...node,
      children: node.children
        .map(sanitizeHastNode)
        .filter((child): child is HastNode => child !== null),
    };
  }

  return node;
}

function rehypeSanitizeAst() {
  return (tree: HastNode) => {
    sanitizeHastTreeInPlace(tree);
  };
}

function sanitizeHastTreeInPlace(node: HastNode): void {
  if (!Array.isArray(node.children)) return;
  const sanitized: HastNode[] = [];
  for (const child of node.children) {
    const safeChild = sanitizeHastNode(child);
    if (safeChild) sanitized.push(safeChild);
  }
  node.children = sanitized;
}

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content,
}: MarkdownRendererProps) {
  const safeContent = useMemo(() => sanitizeUnicode(content), [content]);

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitizeAst, rehypeHighlight]}
        urlTransform={sanitizeMarkdownUrl}
        components={{
          code({ className, children, ...props }: any) {
            const match = /language-([^\s]+)/.exec(className || "");
            const rawCode = getTextContent(children);
            const codeString = rawCode.replace(/\n$/, "");
            const isBlock = Boolean(match) || rawCode.includes("\n");

            if (isBlock) {
              return (
                <CodeBlock
                  language={match?.[1] || ""}
                  code={codeString}
                  highlightedCode={children}
                />
              );
            }

            return (
              <code className="markdown-inline-code" {...props}>
                {children}
              </code>
            );
          },
          pre({ children }: { children?: React.ReactNode }) {
            const childNodes = React.Children.toArray(children);
            if (
              childNodes.length === 1 &&
              React.isValidElement(childNodes[0]) &&
              childNodes[0].type === CodeBlock
            ) {
              return childNodes[0];
            }
            return <pre>{children}</pre>;
          },
          table({ children }: any) {
            return (
              <div className="markdown-table-wrap">
                <table className="markdown-table">{children}</table>
              </div>
            );
          },
          thead({ children }: any) {
            return <thead>{children}</thead>;
          },
          th({ children }: any) {
            return <th>{children}</th>;
          },
          td({ children }: any) {
            return <td>{children}</td>;
          },
          blockquote({ children }: any) {
            return <blockquote>{children}</blockquote>;
          },
          a({ href, children }: any) {
            const safeHref = sanitizeHref(href);
            if (!safeHref) {
              return <span>{children}</span>;
            }
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                {children}
              </a>
            );
          },
          ul({ children }: any) {
            return <ul>{children}</ul>;
          },
          ol({ children }: any) {
            return <ol>{children}</ol>;
          },
          h1({ children }: any) {
            return <h1>{children}</h1>;
          },
          h2({ children }: any) {
            return <h2>{children}</h2>;
          },
          h3({ children }: any) {
            return <h3>{children}</h3>;
          },
          h4({ children }: any) {
            return <h4>{children}</h4>;
          },
        }}
      >
        {safeContent}
      </ReactMarkdown>
    </div>
  );
});

function getTextContent(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(getTextContent).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return getTextContent(node.props.children);
  }
  return "";
}

function isPreviewableLanguage(language: string): boolean {
  return ["html", "htm", "css", "js", "javascript"].includes(
    language.trim().toLowerCase()
  );
}

function createPreviewDocument(language: string, code: string): string {
  const csp = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    "connect-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "navigate-to 'none'",
  ].join("; ");
  const securityHead = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const normalizedLanguage = language.trim().toLowerCase();

  if (normalizedLanguage === "html" || normalizedLanguage === "htm") {
    const headTag = /<head(?:\s[^>]*)?>/i;
    if (headTag.test(code)) {
      return code.replace(headTag, (head) => `${head}${securityHead}`);
    }

    const htmlTag = /<html(?:\s[^>]*)?>/i;
    if (htmlTag.test(code)) {
      return code.replace(htmlTag, (html) => `${html}<head>${securityHead}</head>`);
    }

    return `<!doctype html><html><head>${securityHead}</head><body>${code}</body></html>`;
  }

  if (normalizedLanguage === "css") {
    return `<!doctype html><html><head>${securityHead}<style>${code}</style></head><body>
      <main class="preview-sample">
        <h1>CSS preview</h1>
        <p>Example content for your styles.</p>
        <button type="button">Example button</button>
      </main>
    </body></html>`;
  }

  const consoleBootstrap = `(() => {
    const output = document.getElementById("preview-console");
    const toText = (value) => {
      if (typeof value === "string") return value;
      try {
        return JSON.stringify(value) ?? String(value);
      } catch {
        return String(value);
      }
    };
    ["log", "info", "warn", "error"].forEach((level) => {
      const original = console[level].bind(console);
      console[level] = (...values) => {
        if (output.textContent.length < 10000) {
          output.textContent += values.map(toText).join(" ") + "\\n";
        }
        original(...values);
      };
    });
    window.addEventListener("error", (event) => {
      if (output.textContent.length < 10000) {
        output.textContent += "Error: " + event.message + "\\n";
      }
    });
  })();`;

  return `<!doctype html><html><head>${securityHead}<style>
    body { margin: 0; padding: 12px; font: 13px ui-monospace, monospace; }
    #preview-console { white-space: pre-wrap; overflow-wrap: anywhere; }
  </style></head><body><main id="preview-root"></main><pre id="preview-console"></pre>
    <script>${consoleBootstrap}</script><script>${code}</script>
  </body></html>`;
}

function CodeBlock({
  language,
  code,
  highlightedCode,
}: {
  language: string;
  code: string;
  highlightedCode: React.ReactNode;
}) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewRun, setPreviewRun] = useState(0);
  const canPreview = isPreviewableLanguage(language);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Gagal menyalin kode:", err);
    }
  };

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="code-language">{language || t("plainText")}</span>
        <div className="code-block-actions">
          {canPreview && (
            <button
              type="button"
              onClick={() => {
                setPreviewRun((run) => run + 1);
                setIsPreviewOpen(true);
              }}
              className="run-code-button active:scale-95"
              title={t("runPreview")}
              aria-expanded={isPreviewOpen}
            >
              <Play size={13} aria-hidden="true" />
              <span>{t("runPreview")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="copy-code-button active:scale-95"
            title={copied ? t("copiedCode") : t("copyCode")}
          >
            {copied ? (
              <>
                <Check size={14} />
                <span>{t("copiedCode")}</span>
              </>
            ) : (
              <>
                <Copy size={14} />
                <span>{t("copy")}</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre>
        <code className="hljs">{highlightedCode}</code>
      </pre>
      {isPreviewOpen && canPreview && (
        <section className="code-preview" aria-label={t("codePreview")}>
          <div className="code-preview-header">
            <span className="code-preview-note">{t("previewSandboxNotice")}</span>
            <button
              type="button"
              className="code-preview-close"
              onClick={() => setIsPreviewOpen(false)}
              aria-label={t("closePreview")}
              title={t("closePreview")}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <iframe
            key={previewRun}
            className="code-preview-frame"
            title={t("codePreview")}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={createPreviewDocument(language, code)}
          />
        </section>
      )}
    </div>
  );
}
