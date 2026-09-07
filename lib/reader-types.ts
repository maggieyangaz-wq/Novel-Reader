export type Position = { chapter: number; block: number; offset: number; progress: number };
export type Block = { html: string; text: string };
export type Chapter = { title: string; level: number; blocks: Block[]; words: number; start: number };
export type BookDocument = { title: string; chapters: Chapter[]; words: number };
export type Book = { id: string; title: string; filename: string; format: string; words: number; chapters: number; created: number; updated: number; position: Position; preview: string };
export type Bookmark = { id: string; bookId: string; chapterTitle: string; excerpt: string; created: number; position: Position };
export const START: Position = { chapter: 0, block: 0, offset: 0, progress: 0 };
export function countWords(text: string) { return (text.match(/[\u3400-\u9fff\uf900-\ufaff]|[a-zA-Z0-9]+(?:['’-][a-zA-Z0-9]+)*/g) || []).length; }
export function wordLabel(n: number) { return n >= 10000 ? `${(n / 10000).toFixed(1)} 万字` : `${n.toLocaleString("zh-CN")} 字`; }
export function percent(n: number) { return `${Math.max(0, Math.min(100, n)).toFixed(1)}%`; }
export function detectHeading(text: string): number {
  const s = text.trim();
  if (!s || s.length > 90) return 0;
  if (/^第\s*[〇零一二三四五六七八九十百千万两\d０-９]+\s*[卷部篇](?:\s|[：:、.．—-]|$|[^，。！？；])/u.test(s)) return 1;
  if (/^第\s*[〇零一二三四五六七八九十百千万两\d０-９]+\s*[章节回幕](?:\s|[：:、.．—-]|$|[^，。！？；])/u.test(s)) return 2;
  if (/^(?:序章|序言|前言|楔子|引子|序幕|终章|尾声|后记|番外)(?:\s|[：:、（(]|$)/u.test(s)) return 2;
  if (/^(?:chapter|part|book|volume)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)(?:\b|[.:—-])/i.test(s)) return 2;
  return 0;
}
