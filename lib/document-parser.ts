import { countWords, detectHeading, type BookDocument, type Chapter } from "./reader-types";
import DOMPurify from "dompurify";
const CLEAN = { ALLOWED_TAGS: ["p", "br", "strong", "b", "em", "i", "u", "s", "del", "blockquote", "pre", "code", "ul", "ol", "li", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub", "a"], ALLOWED_ATTR: ["href", "title", "start", "colspan", "rowspan"], ALLOW_DATA_ATTR: false };
export function sanitize(html: string) { return DOMPurify.sanitize(html, CLEAN); }
function escapeHtml(t: string) { return t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;"); }
export function decodeText(bytes: ArrayBuffer): string {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  const sample = b.slice(0, 1000);
  if (sample.length > 20) {
    let even = 0, odd = 0;
    for (let i = 0; i < sample.length; i++) if (sample[i] === 0) { if (i % 2) odd++; else even++; }
    if (odd > sample.length * .22) return new TextDecoder("utf-16le").decode(b);
    if (even > sample.length * .22) return new TextDecoder("utf-16be").decode(b);
  }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); }
  catch { return new TextDecoder("gb18030").decode(b); }
}
export function parseHtml(html: string, filename: string): BookDocument {
  const dom = new DOMParser().parseFromString(sanitize(html), "text/html");
  let title = filename.replace(/\.[^.]+$/, "");
  const nodes = [...dom.body.children];
  if (nodes[0]?.tagName === "H1" && !detectHeading(nodes[0].textContent || "")) title = (nodes.shift()!.textContent || title).trim().slice(0, 180);
  const chapters: Chapter[] = [];
  let current: Chapter = { title: "正文", level: 1, blocks: [], words: 0, start: 0 };
  let total = 0, chars = 0, continuation = 1;
  function flush() {
    if (!current.blocks.length) return;
    current.words = Math.max(1, current.blocks.reduce((n, b) => n + countWords(b.text), 0));
    current.start = total; total += current.words; chapters.push(current); chars = 0;
  }
  for (const node of nodes) {
    const text = (node.textContent || "").trim();
    if (!text && node.tagName !== "HR") continue;
    const level = /^H[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : node.tagName === "P" ? detectHeading(text) : 0;
    if (level) {
      if (current.blocks.length) flush();
      else if (current.title !== "正文") { current.blocks = [{ html: `<p>${escapeHtml(current.title)}</p>`, text: current.title }]; flush(); }
      current = { title: text.slice(0, 180), level, blocks: [], words: 0, start: 0 }; continuation = 1;
    } else {
      if (chars > 24000) {
        const base = current.title.replace(/（续 \d+）$/, "");
        flush(); current = { title: `${base}（续 ${continuation++}）`, level: current.level, blocks: [], words: 0, start: 0 };
      }
      current.blocks.push({ html: node.outerHTML, text }); chars += text.length;
    }
  }
  if (!current.blocks.length && current.title !== "正文") current.blocks.push({ html: "<p>本节无正文。</p>", text: "本节无正文。" });
  flush();
  if (!chapters.length) throw new Error("文档里没有可阅读的文字，请检查文件内容。");
  return { title: title || "未命名书籍", chapters, words: total };
}
export async function parseFile(file: File): Promise<{ document: BookDocument; hash: string; format: string }> {
  const format = file.name.split(".").pop()?.toLowerCase() || "";
  if (!["txt", "md", "markdown", "docx"].includes(format)) throw new Error("支持 .txt、.md、.markdown 和 .docx；旧版 .doc 请先另存为 .docx。");
  if (file.size > 20 * 1024 * 1024) throw new Error("单个文件请控制在 20 MB 以内。");
  if (!file.size) throw new Error("这是一个空文件。");
  const bytes = await file.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(n => n.toString(16).padStart(2, "0")).join("");
  let html: string;
  if (format === "docx") {
    const mammoth = await import("mammoth");
    try {
      const result = await mammoth.convertToHtml({ arrayBuffer: bytes }, { styleMap: ["p[style-name='标题 1'] => h1:fresh", "p[style-name='标题 2'] => h2:fresh", "p[style-name='标题 3'] => h3:fresh", "p[style-name='Title'] => h1:fresh", "p[style-name='标题'] => h1:fresh"], convertImage: mammoth.images.imgElement(async () => ({ src: "" })) });
      html = result.value;
    } catch { throw new Error("无法解析此 Word 文档，请确认它是未加密且完整的 .docx 文件。"); }
  } else {
    const text = decodeText(bytes).replace(/^\uFEFF/, "").replaceAll("\u0000", "").replace(/\r\n?/g, "\n");
    if (format === "txt") html = text.split("\n").filter(t => t.trim()).map(t => `<p>${escapeHtml(t.trim())}</p>`).join("\n");
    else {
      const { marked } = await import("marked");
      html = await marked.parse(text.replace(/^---\n[\s\S]*?\n---\s*\n/, ""), { gfm: true, breaks: true });
    }
  }
  const document = parseHtml(html, file.name);
  if (document.words > 3000000) throw new Error("这份文档超过 300 万字，请按卷拆分后导入。");
  return { document, hash, format: format === "markdown" ? "md" : format };
}
