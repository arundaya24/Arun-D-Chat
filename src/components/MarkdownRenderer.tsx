"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import {
  Check,
  Copy,
  Monitor,
  Play,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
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

function isPythonLanguage(language: string): boolean {
  return ["py", "python"].includes(language.trim().toLowerCase());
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
  const securityHead = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>
    html { scrollbar-width: none !important; }
    html::-webkit-scrollbar, body::-webkit-scrollbar {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
    }
  </style>`;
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
    const safeCss = code.replace(/<\/style/gi, "\\3C /style");
    return `<!doctype html><html><head>${securityHead}<style>${safeCss}</style></head><body>
      <main class="preview-sample">
        <h1>CSS preview</h1>
        <p>Example content for your styles.</p>
        <button type="button">Example button</button>
      </main>
    </body></html>`;
  }

  const safeJs = code.replace(/<\/script/gi, "<\\/script");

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
    <script>${consoleBootstrap}</script><script>${safeJs}</script>
  </body></html>`;
}

const PYODIDE_BASE_URL =
  "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";

const PYTHON_EXECUTION_SCRIPT = `
import base64
import builtins
import contextlib
import io
import json
import traceback

class _LimitedOutput(io.StringIO):
    def __init__(self):
        super().__init__()
        self._written = 0

    def write(self, value):
        text = str(value)
        remaining = 50000 - self._written
        if remaining > 0:
            kept = text[:remaining]
            super().write(kept)
            self._written += len(kept)
        return len(text)

_stdout = _LimitedOutput()
_stderr = _LimitedOutput()
_error = None
_needs_input = False
_plots = []
_plot_module = None
_input_lines = _stdin_data.splitlines()
_input_index = 0

def _chat_input(prompt=""):
    global _input_index
    if prompt:
        _stdout.write(str(prompt))
    if _input_index >= len(_input_lines):
        raise EOFError(
            "No input values remain. Enter one value per line in Program input and run again."
        )
    value = _input_lines[_input_index]
    _input_index += 1
    _stdout.write("\\n")
    return value

builtins.input = _chat_input

if _capture_plots:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as _plot_module

    def _ignore_interactive_show(*args, **kwargs):
        return None

    _plot_module.show = _ignore_interactive_show

with contextlib.redirect_stdout(_stdout), contextlib.redirect_stderr(_stderr):
    try:
        exec(compile(_user_code, "<chat>", "exec"), {"__name__": "__main__"})
    except EOFError as error:
        _error = str(error)
        _needs_input = True
    except BaseException:
        _error = traceback.format_exc()

if _plot_module is not None:
    for _number in _plot_module.get_fignums()[:4]:
        _figure = _plot_module.figure(_number)
        _figure.set_size_inches(
            min(max(_figure.get_figwidth(), 1), 14),
            min(max(_figure.get_figheight(), 1), 9),
            forward=False,
        )
        _buffer = io.BytesIO()
        _figure.savefig(_buffer, format="png", dpi=90, bbox_inches="tight")
        _image = _buffer.getvalue()
        if len(_image) <= 3000000:
            _plots.append(base64.b64encode(_image).decode("ascii"))
        else:
            _stderr.write("A plot was omitted because it exceeded the size limit.\\n")

json.dumps({
    "stdout": _stdout.getvalue(),
    "stderr": _stderr.getvalue(),
    "error": _error,
    "needsInput": _needs_input,
    "plots": _plots,
})
`;

const PYTHON_WORKER_SOURCE = `
import { loadPyodide } from "${PYODIDE_BASE_URL}pyodide.mjs";

let pyodidePromise;

self.onmessage = async ({ data }) => {
  if (data?.type !== "run" || typeof data.code !== "string") return;
  const { runId, code } = data;
  const stdin = typeof data.stdin === "string" ? data.stdin : "";

  try {
    if (!pyodidePromise) {
      self.postMessage({ type: "status", status: "loading-runtime", runId });
      pyodidePromise = loadPyodide({ indexURL: "${PYODIDE_BASE_URL}" });
    }

    const pyodide = await pyodidePromise;
    self.postMessage({ type: "status", status: "loading-packages", runId });
    await pyodide.loadPackagesFromImports(code);

    const capturePlots =
      /\\b(?:matplotlib|plt)\\b|\\.\\s*plot\\s*\\(/.test(code);
    if (capturePlots) await pyodide.loadPackage("matplotlib");

    self.fetch = () => {
      throw new Error("Network access is disabled while Python code runs.");
    };
    self.XMLHttpRequest = undefined;
    self.WebSocket = undefined;
    self.EventSource = undefined;
    self.Worker = undefined;
    self.SharedWorker = undefined;

    pyodide.globals.set("_user_code", code);
    pyodide.globals.set("_capture_plots", capturePlots);
    pyodide.globals.set("_stdin_data", stdin);
    self.postMessage({ type: "status", status: "running", runId });
    const result = await pyodide.runPythonAsync(${JSON.stringify(
      PYTHON_EXECUTION_SCRIPT
    )});
    self.postMessage({ type: "complete", runId, ...JSON.parse(result) });
  } catch (error) {
    self.postMessage({
      type: "complete",
      runId,
      stdout: "",
      stderr: "",
      error: String(error?.message || error),
      needsInput: false,
      plots: [],
    });
  }
};
`;

type PythonRunStatus = "loading-runtime" | "loading-packages" | "running";

type PythonRunnerMessage =
  | {
      type: "status";
      runId: number;
      status: PythonRunStatus;
    }
  | {
      type: "complete";
      runId: number;
      stdout: string;
      stderr: string;
      error: string | null;
      needsInput: boolean;
      plots: string[];
    };

function parsePythonRunnerMessage(value: unknown): PythonRunnerMessage | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (typeof data.runId !== "number") return null;

  if (
    data.type === "status" &&
    (data.status === "loading-runtime" ||
      data.status === "loading-packages" ||
      data.status === "running")
  ) {
    return {
      type: "status",
      runId: data.runId,
      status: data.status,
    };
  }

  if (
    data.type === "complete" &&
    typeof data.stdout === "string" &&
    typeof data.stderr === "string" &&
    (typeof data.error === "string" || data.error === null) &&
    typeof data.needsInput === "boolean" &&
    Array.isArray(data.plots) &&
    data.plots.length <= 4 &&
    data.plots.every(
      (plot) => typeof plot === "string" && plot.length <= 4000000
    )
  ) {
    return {
      type: "complete",
      runId: data.runId,
      stdout: data.stdout.slice(0, 50000),
      stderr: data.stderr.slice(0, 50000),
      error: data.error?.slice(0, 50000) ?? null,
      needsInput: data.needsInput,
      plots: data.plots,
    };
  }

  return null;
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
  const [previewWidth, setPreviewWidth] = useState(1280);
  const [previewHeight, setPreviewHeight] = useState(800);
  const [previewStageWidth, setPreviewStageWidth] = useState(0);
  const previewStageRef = useRef<HTMLDivElement>(null);
  const canPreview = isPreviewableLanguage(language);
  const isPython = isPythonLanguage(language);
  const [pythonStatus, setPythonStatus] = useState<
    PythonRunStatus | "complete" | "idle"
  >("idle");
  const [pythonStdout, setPythonStdout] = useState("");
  const [pythonStderr, setPythonStderr] = useState("");
  const [pythonError, setPythonError] = useState<string | null>(null);
  const [pythonNeedsInput, setPythonNeedsInput] = useState(false);
  const [pythonPlots, setPythonPlots] = useState<string[]>([]);
  const [pythonStdin, setPythonStdin] = useState("");
  const pythonWorkerRef = useRef<Worker | null>(null);
  const pythonWorkerUrlRef = useRef<string | null>(null);
  const pythonTimeoutRef = useRef<number | null>(null);
  const pythonRunIdRef = useRef(0);

  useEffect(() => {
    const stage = previewStageRef.current;
    if (!isPreviewOpen || !stage) return;

    const updateStageWidth = () => setPreviewStageWidth(stage.clientWidth);
    updateStageWidth();
    const observer = new ResizeObserver(updateStageWidth);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [isPreviewOpen]);

  useEffect(() => {
    return () => {
      if (pythonTimeoutRef.current !== null) {
        window.clearTimeout(pythonTimeoutRef.current);
      }
      pythonWorkerRef.current?.terminate();
      if (pythonWorkerUrlRef.current) {
        URL.revokeObjectURL(pythonWorkerUrlRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Gagal menyalin kode:", err);
    }
  };

  const previewScale = previewStageWidth
    ? Math.min(1, previewStageWidth / previewWidth)
    : 1;

  const stopPythonWorker = () => {
    if (pythonTimeoutRef.current !== null) {
      window.clearTimeout(pythonTimeoutRef.current);
      pythonTimeoutRef.current = null;
    }
    pythonWorkerRef.current?.terminate();
    pythonWorkerRef.current = null;
    if (pythonWorkerUrlRef.current) {
      URL.revokeObjectURL(pythonWorkerUrlRef.current);
      pythonWorkerUrlRef.current = null;
    }
  };

  const runPython = () => {
    stopPythonWorker();
    const runId = pythonRunIdRef.current + 1;
    pythonRunIdRef.current = runId;
    setPythonStatus("loading-runtime");
    setPythonStdout("");
    setPythonStderr("");
    setPythonError(null);
    setPythonNeedsInput(false);
    setPythonPlots([]);
    setIsPreviewOpen(true);

    const workerUrl = URL.createObjectURL(
      new Blob([PYTHON_WORKER_SOURCE], { type: "text/javascript" })
    );
    let worker: Worker;
    try {
      worker = new Worker(workerUrl, { type: "module" });
    } catch (error) {
      URL.revokeObjectURL(workerUrl);
      setPythonStatus("complete");
      setPythonError(
        error instanceof Error ? error.message : "Python worker failed to start."
      );
      return;
    }
    pythonWorkerRef.current = worker;
    pythonWorkerUrlRef.current = workerUrl;

    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (pythonWorkerRef.current !== worker) return;
      const message = parsePythonRunnerMessage(data);
      if (!message || message.runId !== runId) return;

      if (message.type === "status") {
        setPythonStatus(message.status);
        return;
      }

      setPythonStatus("complete");
      setPythonStdout(message.stdout);
      setPythonStderr(message.stderr);
      setPythonNeedsInput(message.needsInput);
      setPythonError(message.needsInput ? null : message.error);
      setPythonPlots(message.plots);
      stopPythonWorker();
    };

    worker.onerror = (event) => {
      if (pythonWorkerRef.current !== worker) return;
      setPythonStatus("complete");
      setPythonError(event.message || "Python worker failed to start.");
      stopPythonWorker();
    };

    pythonTimeoutRef.current = window.setTimeout(() => {
      if (pythonWorkerRef.current !== worker) return;
      stopPythonWorker();
      setPythonStatus("complete");
      setPythonError(t("pythonTimeout"));
    }, 90000);

    worker.postMessage({ type: "run", runId, code, stdin: pythonStdin });
  };

  const closePreview = () => {
    setIsPreviewOpen(false);
    stopPythonWorker();
  };

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span className="code-language">{language || t("plainText")}</span>
        <div className="code-block-actions">
          {(canPreview || isPython) && (
            <button
              type="button"
              onClick={
                isPython
                  ? runPython
                  : () => {
                      setPreviewRun((run) => run + 1);
                      setIsPreviewOpen(true);
                    }
              }
              className="run-code-button active:scale-95"
              title={isPython ? t("runCode") : t("runPreview")}
              aria-expanded={isPreviewOpen}
            >
              <Play size={13} aria-hidden="true" />
              <span>{isPython ? t("runCode") : t("runPreview")}</span>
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
            <div className="code-preview-toolbar">
              <div
                className="code-preview-presets"
                role="group"
                aria-label={t("previewViewport")}
              >
                <button
                  type="button"
                  className={`code-preview-preset${previewWidth === 1280 && previewHeight === 800 ? " is-active" : ""}`}
                  onClick={() => {
                    setPreviewWidth(1280);
                    setPreviewHeight(800);
                  }}
                  aria-pressed={previewWidth === 1280 && previewHeight === 800}
                  title={t("previewDesktop")}
                >
                  <Monitor size={14} aria-hidden="true" />
                  <span>{t("previewDesktop")}</span>
                </button>
                <button
                  type="button"
                  className={`code-preview-preset${previewWidth === 768 && previewHeight === 1024 ? " is-active" : ""}`}
                  onClick={() => {
                    setPreviewWidth(768);
                    setPreviewHeight(1024);
                  }}
                  aria-pressed={previewWidth === 768 && previewHeight === 1024}
                  title={t("previewTablet")}
                >
                  <Tablet size={14} aria-hidden="true" />
                  <span>{t("previewTablet")}</span>
                </button>
                <button
                  type="button"
                  className={`code-preview-preset${previewWidth === 390 && previewHeight === 844 ? " is-active" : ""}`}
                  onClick={() => {
                    setPreviewWidth(390);
                    setPreviewHeight(844);
                  }}
                  aria-pressed={previewWidth === 390 && previewHeight === 844}
                  title={t("previewMobile")}
                >
                  <Smartphone size={14} aria-hidden="true" />
                  <span>{t("previewMobile")}</span>
                </button>
              </div>
              <button
                type="button"
                className="code-preview-close"
                onClick={closePreview}
                aria-label={t("closePreview")}
                title={t("closePreview")}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <div className="code-preview-sliders">
              <label className="code-preview-slider">
                <span>
                  {t("previewWidth")}: {previewWidth}px
                </span>
                <input
                  type="range"
                  min="320"
                  max="1280"
                  step="10"
                  value={previewWidth}
                  onChange={(event) => setPreviewWidth(Number(event.target.value))}
                  aria-label={t("previewWidth")}
                />
              </label>
              <label className="code-preview-slider">
                <span>
                  {t("previewHeight")}: {previewHeight}px
                </span>
                <input
                  type="range"
                  min="360"
                  max="1100"
                  step="10"
                  value={previewHeight}
                  onChange={(event) => setPreviewHeight(Number(event.target.value))}
                  aria-label={t("previewHeight")}
                />
              </label>
            </div>
            <span className="code-preview-note">{t("previewSandboxNotice")}</span>
          </div>
          <div
            ref={previewStageRef}
            className="code-preview-stage"
            style={{ height: `${Math.round(previewHeight * previewScale)}px` }}
          >
            <iframe
              key={previewRun}
              className="code-preview-frame"
              title={t("codePreview")}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={createPreviewDocument(language, code)}
              style={{
                width: `${previewWidth}px`,
                height: `${previewHeight}px`,
                left: "50%",
                marginLeft: `-${(previewWidth * previewScale) / 2}px`,
                transform: `scale(${previewScale})`,
                transformOrigin: "top left",
              }}
            />
          </div>
        </section>
      )}
      {isPreviewOpen && isPython && (
        <section className="code-preview python-result" aria-label={t("pythonOutput")}>
          <div className="python-result-header">
            <span className="code-preview-note">{t("pythonRuntimeNotice")}</span>
            <button
              type="button"
              className="code-preview-close"
              onClick={closePreview}
              aria-label={t("closePreview")}
              title={t("closePreview")}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="python-result-body" aria-live="polite">
            <label className="python-input-field">
              <span>{t("pythonInputHint")}</span>
              <textarea
                value={pythonStdin}
                onChange={(event) => setPythonStdin(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    pythonNeedsInput
                  ) {
                    event.preventDefault();
                    runPython();
                  }
                }}
                rows={3}
                spellCheck={false}
              />
            </label>
            {pythonNeedsInput && (
              <button
                type="button"
                className="run-code-button python-input-submit"
                onClick={runPython}
              >
                <Play size={13} aria-hidden="true" />
                <span>{t("pythonSubmitInput")}</span>
              </button>
            )}
            {pythonStatus !== "complete" && pythonStatus !== "idle" && (
              <p className="python-run-status">
                {pythonStatus === "loading-runtime"
                  ? t("pythonLoadingRuntime")
                  : pythonStatus === "loading-packages"
                    ? t("pythonLoadingPackages")
                    : t("pythonRunning")}
              </p>
            )}
            {pythonStdout && (
              <>
                <h3 className="python-output-heading">{t("pythonOutput")}</h3>
                <pre className="python-output-text">{pythonStdout}</pre>
              </>
            )}
            {pythonStderr && (
              <>
                <h3 className="python-output-heading">
                  {t("pythonDiagnostics")}
                </h3>
                <pre className="python-output-text is-warning">{pythonStderr}</pre>
              </>
            )}
            {pythonNeedsInput && (
              <p className="python-run-status">{t("pythonInputRequired")}</p>
            )}
            {pythonError && (
              <pre className="python-output-text is-error">{pythonError}</pre>
            )}
            {pythonPlots.map((plot, index) => (
              <figure className="python-output-plot" key={`${index}-${plot.length}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`data:image/png;base64,${plot}`}
                  alt={`${t("pythonPlot")} ${index + 1}`}
                />
              </figure>
            ))}
            {pythonStatus === "complete" &&
              !pythonStdout &&
              !pythonStderr &&
              !pythonNeedsInput &&
              !pythonError &&
              pythonPlots.length === 0 && (
                <p className="python-run-status">{t("pythonNoOutput")}</p>
              )}
          </div>
        </section>
      )}
    </div>
  );
}
