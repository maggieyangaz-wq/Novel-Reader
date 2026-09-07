import { z } from "zod";
import type { Book, BookDocument, Bookmark, Position } from "./reader-types";

export const positionSchema = z.object({ chapter: z.number().int().min(0).max(49999), block: z.number().int().min(0).max(999999), offset: z.number().min(0).max(1), progress: z.number().min(0).max(100) });
const text = (max: number) => z.string().max(max);
const bookSchema = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/), title: text(180).min(1), filename: text(300), format: z.enum(["txt", "md", "docx"]), words: z.number().int().min(1).max(3000000), chapters: z.number().int().min(1).max(50000), created: z.number().int().nonnegative(), updated: z.number().int().nonnegative(), position: positionSchema, preview: text(250) });
const documentSchema = z.object({ title: text(180).min(1), words: z.number().int().min(1).max(3000000), chapters: z.array(z.object({ title: text(180), level: z.number().int().min(1).max(6), words: z.number().int().min(1).max(3000000), start: z.number().int().nonnegative(), blocks: z.array(z.object({ html: text(15000000), text: text(10000000) })).min(1).max(1000000) })).min(1).max(50000) });
const bookmarkSchema = z.object({ id: text(100).min(1), bookId: z.string().regex(/^[a-f0-9]{64}$/), chapterTitle: text(180), excerpt: text(250), created: z.number().int().nonnegative(), position: positionSchema });
export type Preferences = { theme: "light" | "dark"; fontSize: number };
export type ShelfSnapshot = { books: Array<{ book: Book; document: BookDocument }>; bookmarks: Bookmark[]; preferences: Preferences };
export type Backup = ShelfSnapshot & { app: "shiye-reader"; version: 1; exportedAt: string; checksum: string };
const backupSchema = z.object({ app: z.literal("shiye-reader"), version: z.literal(1), exportedAt: z.string().datetime(), checksum: z.string().regex(/^[a-f0-9]{64}$/), books: z.array(z.object({ book: bookSchema, document: documentSchema })).max(10000), bookmarks: z.array(bookmarkSchema).max(100000), preferences: z.object({ theme: z.enum(["light", "dark"]), fontSize: z.number().int().min(16).max(30) }) }).strict();
export function positionFits(position: Position, document: BookDocument) { const chapter = document.chapters[position.chapter]; return !!chapter && position.block < chapter.blocks.length; }
function validateRelationships(data: ShelfSnapshot) {
  const books = new Map<string, BookDocument>();
  for (const entry of data.books) {
    if (books.has(entry.book.id) || entry.book.chapters !== entry.document.chapters.length || entry.book.words !== entry.document.words || !positionFits(entry.book.position, entry.document)) throw new Error("备份中的书籍或阅读位置不完整，未修改当前书架。");
    let start = 0;
    for (const chapter of entry.document.chapters) { if (chapter.start !== start) throw new Error("备份中的章节目录不完整，未修改当前书架。"); start += chapter.words; }
    if (start !== entry.document.words) throw new Error("备份中的正文统计不一致，未修改当前书架。");
    books.set(entry.book.id, entry.document);
  }
  const marks = new Set<string>();
  for (const mark of data.bookmarks) { const doc = books.get(mark.bookId); if (marks.has(mark.id) || !doc || !positionFits(mark.position, doc)) throw new Error("备份中的书签没有对应的正文，未修改当前书架。"); marks.add(mark.id); }
}
async function checksum(payload: unknown) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload))))].map(b => b.toString(16).padStart(2, "0")).join(""); }
export async function encodeBackup(snapshot: ShelfSnapshot): Promise<Backup> {
  const payload = { app: "shiye-reader" as const, version: 1 as const, exportedAt: new Date().toISOString(), books: snapshot.books, bookmarks: snapshot.bookmarks, preferences: snapshot.preferences };
  const result = { ...payload, checksum: await checksum(payload) };
  backupSchema.parse(result); validateRelationships(result);
  return result;
}
export async function decodeBackup(raw: string): Promise<Backup> {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("这份备份无法读取，请选择完整的拾页备份文件。"); }
  if (typeof value !== "object" || value === null || !("app" in value) || value.app !== "shiye-reader") throw new Error("这不是拾页书架备份，请选择导出的 .json 文件。");
  if (!("version" in value) || value.version !== 1) throw new Error("此备份版本暂不支持，请使用兼容版本的拾页阅读器。");
  const parsed = backupSchema.safeParse(value);
  if (!parsed.success) throw new Error("备份内容不完整或格式不正确，未修改当前书架。");
  const { checksum: expected, ...payload } = value as Backup;
  if (await checksum(payload) !== expected) throw new Error("备份完整性检查未通过，文件可能被改动或损坏。未修改当前书架。");
  validateRelationships(parsed.data);
  return parsed.data;
}
export function readPreferences(): Preferences {
  try {
    const n = Number(localStorage.getItem("shiye-font")), stored = localStorage.getItem("shiye-theme");
    const dark = stored ? stored === "dark" : typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;
    return { theme: dark ? "dark" : "light", fontSize: Number.isInteger(n) && n >= 16 && n <= 30 ? n : 20 };
  } catch { return { theme: "light", fontSize: 20 }; }
}
