import { START, type Book, type BookDocument, type Bookmark, type Position } from "./reader-types";
import { encodeBackup, positionFits, positionSchema, readPreferences, type Backup, type ShelfSnapshot } from "./backup-format";

const DB_NAME = "shiye-reader-local";
const JOURNAL = "shiye-position:";
type BookRecord = Book & { positionTime: number };
type DocumentRecord = { id: string; document: BookDocument };
let connection: Promise<IDBDatabase> | null = null;
class ShelfError extends Error {}
function errorMessage(error: unknown) {
  if (error instanceof ShelfError) return error;
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  return new Error(name === "QuotaExceededError" ? "设备可用存储空间不足。请先导出备份，再移除不需要的书籍后重试。" : name === "SecurityError" || name === "InvalidStateError" ? "浏览器暂不允许保存书架，请使用普通浏览模式并允许网站存储。" : "本机书架暂时无法保存，请关闭其他拾页标签后重试。当前内容仍保留在页面中。");
}
export function openShelf(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("此浏览器不支持本地书架，请换用较新的浏览器。")); return; }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("books", { keyPath: "id" });
      db.createObjectStore("documents", { keyPath: "id" });
      const marks = db.createObjectStore("bookmarks", { keyPath: "id" });
      marks.createIndex("bookId", "bookId");
    };
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("请关闭其他拾页标签，再重新加载书架。")); };
    request.onerror = () => reject(errorMessage(request.error));
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => { request.result.close(); connection = null; };
      resolve(request.result);
    };
  }).catch(error => { connection = null; throw error; });
  return connection;
}
export async function closeShelf() { const current = connection; connection = null; (await current)?.close(); }
function request<T>(r: IDBRequest<T>): Promise<T> { return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
async function transaction<T>(stores: string[], mode: IDBTransactionMode, action: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await openShelf();
  const tx = db.transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error || new Error("Transaction aborted")); });
  try { const [result] = await Promise.all([action(tx), done]); return result; }
  catch (error) { try { tx.abort(); } catch {} await done.catch(() => {}); throw errorMessage(error); }
}
function publicBook({ positionTime: _time, ...book }: BookRecord): Book { return book; }
export function rememberPosition(id: string, position: Position, timestamp: number) { try { localStorage.setItem(JOURNAL + id, JSON.stringify({ position, timestamp })); } catch {} }
function forgetPosition(id: string, timestamp?: number) {
  try { const key = JOURNAL + id; const current = localStorage.getItem(key); if (timestamp === undefined || (current && JSON.parse(current).timestamp === timestamp)) localStorage.removeItem(key); } catch {}
}
async function recoverPendingPositions() {
  const queued: { id: string; position: Position; timestamp: number }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i); if (!key?.startsWith(JOURNAL)) continue;
      try { const value = JSON.parse(localStorage.getItem(key) || "{}"); if (positionSchema.safeParse(value.position).success && Number.isFinite(value.timestamp)) queued.push({ id: key.slice(JOURNAL.length), position: value.position, timestamp: value.timestamp }); } catch {}
    }
  } catch {}
  for (const item of queued) {
    const saved = await savePosition(item.id, item.position, item.timestamp, false);
    if (!saved) forgetPosition(item.id, item.timestamp);
  }
}
export async function listShelf() {
  await recoverPendingPositions();
  return transaction(["books", "bookmarks"], "readonly", async tx => {
    const [books, bookmarks] = await Promise.all([request<BookRecord[]>(tx.objectStore("books").getAll()), request<Bookmark[]>(tx.objectStore("bookmarks").getAll())]);
    return { books: books.map(publicBook).sort((a, b) => b.updated - a.updated), bookmarks: bookmarks.sort((a, b) => b.created - a.created) };
  });
}
export async function readBook(id: string) {
  const result = await transaction(["books", "documents"], "readonly", async tx => {
    const [book, document] = await Promise.all([request<BookRecord | undefined>(tx.objectStore("books").get(id)), request<DocumentRecord | undefined>(tx.objectStore("documents").get(id))]);
    return book && document ? { book: publicBook(book), document: document.document } : null;
  });
  if (!result) throw new Error("本机书架没有这本书，请重新导入。");
  return result;
}
export async function addBook(id: string, filename: string, format: string, document: BookDocument) {
  return transaction(["books", "documents"], "readwrite", async tx => {
    const old = await request<BookRecord | undefined>(tx.objectStore("books").get(id));
    if (old) return { book: publicBook(old), duplicate: true };
    const now = Date.now();
    const book: BookRecord = { id, filename, format, title: document.title, words: document.words, chapters: document.chapters.length, preview: document.chapters[0].blocks[0]?.text.slice(0, 130) || "", position: { ...START }, created: now, updated: now, positionTime: 0 };
    await request(tx.objectStore("books").add(book));
    await request(tx.objectStore("documents").add({ id, document }));
    return { book: publicBook(book), duplicate: false };
  });
}
export async function savePosition(id: string, position: Position, timestamp: number, journal = true) {
  if (!positionSchema.safeParse(position).success || !Number.isFinite(timestamp)) throw new Error("阅读位置无效。");
  if (journal) rememberPosition(id, position, timestamp);
  const saved = await transaction(["books", "documents"], "readwrite", async tx => {
    const store = tx.objectStore("books");
    const book = await request<BookRecord | undefined>(store.get(id));
    const doc = await request<DocumentRecord | undefined>(tx.objectStore("documents").get(id));
    if (!book || !doc || !positionFits(position, doc.document)) return null;
    if (timestamp >= book.positionTime) { book.position = position; book.positionTime = timestamp; book.updated = timestamp; await request(store.put(book)); }
    return publicBook(book);
  });
  forgetPosition(id, timestamp); return saved;
}
export async function removeBook(id: string) {
  await transaction(["books", "documents", "bookmarks"], "readwrite", async tx => {
    const marks = tx.objectStore("bookmarks");
    const keys = await request(marks.index("bookId").getAllKeys(id));
    await request(tx.objectStore("books").delete(id));
    await request(tx.objectStore("documents").delete(id));
    for (const key of keys) await request(marks.delete(key));
  });
  forgetPosition(id);
}
export async function addBookmark(mark: Bookmark) {
  await transaction(["books", "documents", "bookmarks"], "readwrite", async tx => {
    const doc = await request<DocumentRecord | undefined>(tx.objectStore("documents").get(mark.bookId));
    if (!doc || !positionFits(mark.position, doc.document)) throw new ShelfError("书签对应的正文已移除或位置无效。");
    await request(tx.objectStore("bookmarks").put(mark));
  });
  return mark;
}
export async function removeBookmark(id: string) { await transaction(["bookmarks"], "readwrite", async tx => { await request(tx.objectStore("bookmarks").delete(id)); }); }
export async function createBackup() {
  await recoverPendingPositions();
  const snapshot = await transaction(["books", "documents", "bookmarks"], "readonly", async tx => {
    const [books, documents, bookmarks] = await Promise.all([request<BookRecord[]>(tx.objectStore("books").getAll()), request<DocumentRecord[]>(tx.objectStore("documents").getAll()), request<Bookmark[]>(tx.objectStore("bookmarks").getAll())]);
    const docs = new Map(documents.map(d => [d.id, d.document]));
    return { books: books.map(book => { const document = docs.get(book.id); if (!document) throw new ShelfError("书籍正文不完整，请重新导入这本书后再备份。"); return { book: publicBook(book), document }; }), bookmarks, preferences: readPreferences() } satisfies ShelfSnapshot;
  });
  return encodeBackup(snapshot);
}
export async function restoreBackup(backup: Backup, preferBackupProgress = false) {
  await recoverPendingPositions();
  return transaction(["books", "documents", "bookmarks"], "readwrite", async tx => {
    const bookStore = tx.objectStore("books"), docStore = tx.objectStore("documents"), markStore = tx.objectStore("bookmarks");
    const [oldBooks, oldDocs, oldMarks] = await Promise.all([request<BookRecord[]>(bookStore.getAll()), request<DocumentRecord[]>(docStore.getAll()), request<Bookmark[]>(markStore.getAll())]);
    const existing = new Map(oldBooks.map(b => [b.id, b])), markIds = new Map(oldMarks.map(m => [m.id, m]));
    const documents = new Map(oldDocs.map(d => [d.id, d.document]));
    const location = (m: Bookmark) => `${m.bookId}/${m.position.chapter}/${m.position.block}/${m.position.offset.toFixed(5)}`;
    const locations = new Set(oldMarks.map(location));
    let added = 0, kept = 0, updated = 0, marksAdded = 0;
    for (const entry of backup.books) {
      const old = existing.get(entry.book.id);
      if (old) {
        if (preferBackupProgress) {
          const document = documents.get(old.id);
          if (!document || !positionFits(entry.book.position, document)) throw new ShelfError("备份中的阅读进度与本机正文不匹配。恢复已取消，当前书架未修改。");
          const now = Date.now();
          await request(bookStore.put({ ...old, position: entry.book.position, updated: now, positionTime: now })); updated++;
        }
        else kept++;
      } else {
        await request(bookStore.add({ ...entry.book, positionTime: entry.book.updated }));
        await request(docStore.add({ id: entry.book.id, document: entry.document }));
        documents.set(entry.book.id, entry.document); added++;
      }
    }
    for (const mark of backup.bookmarks) {
      if (locations.has(location(mark))) continue;
      const document = documents.get(mark.bookId);
      if (!document || !positionFits(mark.position, document)) throw new ShelfError("备份中的书签与本机正文不匹配。恢复已取消，当前书架未修改。");
      let id = mark.id;
      if (markIds.has(id)) id = crypto.randomUUID();
      await request(markStore.add({ ...mark, id })); locations.add(location(mark)); markIds.set(id, mark); marksAdded++;
    }
    return { added, kept, updated, marksAdded };
  });
}
export async function requestPersistentStorage() { try { await navigator.storage?.persist?.(); } catch {} }
