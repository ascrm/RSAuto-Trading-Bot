import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/utils/cn";

type Block =
  | { kind: "code"; lang: string; code: string }
  | { kind: "text"; lines: string[] };

function isWordOrAsterisk(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_*]/.test(ch);
}

function findSafeItalicClose(text: string, fromIdx: number): number {
  for (let i = fromIdx; i < text.length; i += 1) {
    if (text[i] === "*" && text[i - 1] !== "*" && text[i + 1] !== "*") {
      const prev = text[i - 1];
      const next = text[i + 1];
      if (prev && !/\s/.test(prev) && !isWordOrAsterisk(next)) {
        return i;
      }
    }
  }
  return -1;
}

function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let buf = "";
  let keyIdx = 0;

  const flush = () => {
    if (buf) {
      out.push(<Fragment key={`t${keyIdx++}`}>{buf}</Fragment>);
      buf = "";
    }
  };

  while (i < text.length) {
    // 1) 行内代码
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flush();
        out.push(
          <code
            key={`c${keyIdx++}`}
            className="break-all rounded border border-line/60 bg-canvas px-1.5 py-0.5 font-mono text-[11.5px] text-accent-soft"
          >
            {text.slice(i + 1, end)}
          </code>
        );
        i = end + 1;
        continue;
      }
    }

    // 2) 安全白名单链接（仅允许 http / https）
    if (text[i] === "[") {
      const closeBracket = text.indexOf("]", i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === "(") {
        const closeParen = text.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = text.slice(i + 1, closeBracket);
          const url = text.slice(closeBracket + 2, closeParen).trim();
          if (/^https?:\/\//i.test(url)) {
            flush();
            out.push(
              <a
                key={`a${keyIdx++}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-accent-soft underline underline-offset-2 hover:text-ink"
              >
                {renderInline(label)}
              </a>
            );
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // 3) 加粗（递归解析内部行内代码等）
    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        out.push(
          <strong key={`b${keyIdx++}`} className="font-semibold text-ink">
            {renderInline(text.slice(i + 2, end))}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // 4) 删除线
    if (text.startsWith("~~", i)) {
      const end = text.indexOf("~~", i + 2);
      if (end > i + 2) {
        flush();
        out.push(
          <del key={`d${keyIdx++}`} className="text-muted line-through">
            {renderInline(text.slice(i + 2, end))}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // 5) 斜体（收紧起止边界，保留量化公式中的乘号如 2 * ATR * 1.5 或 2*ATR*1.5）
    if (text[i] === "*" && text[i + 1] !== "*") {
      const prev = text[i - 1];
      const next = text[i + 1];
      if (!isWordOrAsterisk(prev) && next && !/\s/.test(next)) {
        const end = findSafeItalicClose(text, i + 2);
        if (end > i + 1) {
          flush();
          out.push(
            <em key={`e${keyIdx++}`} className="italic text-ink/90">
              {renderInline(text.slice(i + 1, end))}
            </em>
          );
          i = end + 1;
          continue;
        }
      }
    }

    buf += text[i];
    i += 1;
  }

  flush();
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    void navigator.clipboard
      ?.writeText(code)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setCopied(false);
        }, 1500);
      })
      .catch(() => undefined);
  };

  return (
    <div className="overflow-hidden rounded-md border border-line bg-canvas">
      <div className="flex items-center justify-between border-b border-line/70 bg-elevated/50 px-2.5 py-1 text-[10.5px] text-muted">
        <span className="font-mono uppercase tracking-wide">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:bg-hover hover:text-ink"
        >
          {copied ? <Check className="h-3 w-3 text-up" /> : <Copy className="h-3 w-3" />}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11.5px] leading-relaxed text-ink">
        {code}
      </pre>
    </div>
  );
}

function parseBlocks(content: string): Block[] {
  const lines = content.split(/\r?\n/);
  const blocks: Block[] = [];
  let textBuf: string[] = [];
  let inCode = false;
  let codeLang = "";
  let codeBuf: string[] = [];

  const flushText = () => {
    if (textBuf.length > 0) {
      blocks.push({ kind: "text", lines: textBuf });
      textBuf = [];
    }
  };

  const flushCode = () => {
    blocks.push({ kind: "code", lang: codeLang, code: codeBuf.join("\n") });
    inCode = false;
    codeLang = "";
    codeBuf = [];
  };

  for (const line of lines) {
    if (!inCode) {
      const openMatch = line.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);
      if (openMatch) {
        flushText();
        inCode = true;
        codeLang = openMatch[1] ?? "";
        codeBuf = [];
        continue;
      }
      textBuf.push(line);
    } else {
      if (/^\s*```\s*$/.test(line)) {
        flushCode();
        continue;
      }
      codeBuf.push(line);
    }
  }

  if (inCode) {
    // 流式输出尚未收到闭合围栏时直接作为代码块渲染，避免跳动
    flushCode();
  } else {
    flushText();
  }

  return blocks;
}

function parseTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let cur = "";
  let inCode = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      cur += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-") || !trimmed.includes("|")) return false;
  const cells = parseTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function looksNumericCell(raw: string): boolean {
  const plain = raw.replace(/\*\*/g, "").replace(/`/g, "").trim();
  if (!plain || plain === "--") return false;
  return /^[+-]?[\d,]+(\.\d+)?(%|x|U|USDT|B|K|M|天|折|笔|h)?(\s*\/\s*.*)?$/i.test(plain);
}

function renderTextLines(lines: string[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      out.push(<div key={`${keyPrefix}-sp-${i}`} className="h-1.5" />);
      i += 1;
      continue;
    }

    // GFM 表格块解析
    if (trimmed.includes("|") && i + 1 < lines.length && isSeparatorLine(lines[i + 1])) {
      const headers = parseTableRow(trimmed);
      const sepCells = parseTableRow(lines[i + 1]);
      const aligns = sepCells.map((cell) => {
        if (cell.startsWith(":") && cell.endsWith(":")) return "center";
        if (cell.endsWith(":")) return "right";
        return "left";
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i].trim();
        if (!rowLine || !rowLine.includes("|")) break;
        bodyRows.push(parseTableRow(rowLine));
        i += 1;
      }

      const numericCols = headers.map((_, colIdx) => {
        const samples = bodyRows.map((r) => r[colIdx] ?? "").filter(Boolean);
        if (!samples.length) return false;
        const numHits = samples.filter(looksNumericCell).length;
        return numHits / samples.length >= 0.6;
      });

      out.push(
        <div
          key={`${keyPrefix}-tbl-${i}`}
          className="my-1.5 overflow-x-auto rounded-md border border-line bg-canvas/60"
        >
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="border-b border-line bg-elevated/80 text-muted">
              <tr>
                {headers.map((h, ci) => (
                  <th
                    key={ci}
                    className={cn(
                      "whitespace-nowrap px-3 py-1.5 font-medium",
                      aligns[ci] === "right" || numericCols[ci]
                        ? "text-right"
                        : aligns[ci] === "center"
                          ? "text-center"
                          : "text-left"
                    )}
                  >
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-hover/40">
                  {headers.map((_, ci) => {
                    const cellVal = row[ci] ?? "";
                    const isNum = numericCols[ci] || aligns[ci] === "right";
                    return (
                      <td
                        key={ci}
                        className={cn(
                          "break-words px-3 py-1.5 align-top text-ink/95",
                          isNum && "num whitespace-nowrap text-right",
                          aligns[ci] === "center" && "text-center"
                        )}
                      >
                        {renderInline(cellVal)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      out.push(<hr key={`${keyPrefix}-hr-${i}`} className="my-2 border-line/70" />);
      i += 1;
      continue;
    }

    if (trimmed.startsWith("> ")) {
      out.push(
        <blockquote
          key={`${keyPrefix}-bq-${i}`}
          className="break-words border-l-2 border-accent/60 bg-accent/5 px-2.5 py-1 text-muted"
        >
          {renderInline(trimmed.slice(2))}
        </blockquote>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith("#### ")) {
      out.push(
        <div key={`${keyPrefix}-h4-${i}`} className="pt-1 text-[12px] font-semibold text-ink/90">
          {renderInline(trimmed.slice(5))}
        </div>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith("### ")) {
      out.push(
        <div key={`${keyPrefix}-h3-${i}`} className="pt-1.5 text-[12.5px] font-semibold text-accent-soft">
          {renderInline(trimmed.slice(4))}
        </div>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith("## ")) {
      out.push(
        <div key={`${keyPrefix}-h2-${i}`} className="pt-2 text-[13.5px] font-semibold text-ink">
          {renderInline(trimmed.slice(3))}
        </div>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith("# ")) {
      out.push(
        <div key={`${keyPrefix}-h1-${i}`} className="pt-2 text-[14.5px] font-semibold text-ink">
          {renderInline(trimmed.slice(2))}
        </div>
      );
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      out.push(
        <div key={`${keyPrefix}-ul-${i}`} className="flex gap-2 pl-1">
          <span className="mt-0.5 text-muted">•</span>
          <div className="min-w-0 flex-1 break-words">
            {renderInline(trimmed.replace(/^[-*]\s+/, ""))}
          </div>
        </div>
      );
      i += 1;
      continue;
    }

    const olMatch = trimmed.match(/^(\d+\.)\s+(.*)$/);
    if (olMatch) {
      out.push(
        <div key={`${keyPrefix}-ol-${i}`} className="flex gap-2 pl-1">
          <span className="num shrink-0 text-muted">{olMatch[1]}</span>
          <div className="min-w-0 flex-1 break-words">{renderInline(olMatch[2])}</div>
        </div>
      );
      i += 1;
      continue;
    }

    out.push(
      <p key={`${keyPrefix}-p-${i}`} className="break-words">
        {renderInline(line)}
      </p>
    );
    i += 1;
  }

  return out;
}

export function MarkdownRenderer({
  content,
  className,
}: {
  content: string;
  className?: string;
}) {
  const blocks = parseBlocks(content);
  return (
    <div className={cn("space-y-1.5 text-[13px] leading-relaxed text-ink/95", className)}>
      {blocks.map((blk, bIdx) =>
        blk.kind === "code" ? (
          <CodeBlock key={bIdx} lang={blk.lang} code={blk.code} />
        ) : (
          <div key={bIdx} className="space-y-1">
            {renderTextLines(blk.lines, `b${bIdx}`)}
          </div>
        )
      )}
    </div>
  );
}
