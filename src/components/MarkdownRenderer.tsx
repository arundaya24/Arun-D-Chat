"use client";

import React, { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy } from "lucide-react";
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
      <pre>
        <code className="hljs">{highlightedCode}</code>
      </pre>
    </div>
  );
}
