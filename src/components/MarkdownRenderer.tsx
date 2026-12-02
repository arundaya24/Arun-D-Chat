"use client";

import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy } from "lucide-react";
import { useLanguage } from "./LanguageProvider";

interface MarkdownRendererProps {
  content: string;
}

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content,
}: MarkdownRendererProps) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          code({ className, children, ...props }: any) {
            const match = /language-(\w+)/.exec(className || "");
            const codeString = getTextContent(children).replace(/\n$/, "");

            if (match) {
              return (
                <CodeBlock
                  language={match[1]}
                  code={codeString}
                  highlightedCode={children}
                />
              );
            }

            return (
              <code
                className="markdown-inline-code"
                {...props}
              >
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
                <table className="markdown-table">
                  {children}
                </table>
              </div>
            );
          },
          thead({ children }: any) {
            return (
              <thead>{children}</thead>
            );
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
            return (
              <a
                href={href}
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
        }}
      >
        {content}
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
