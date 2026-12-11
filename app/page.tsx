"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { BookOpen, Library, Bookmark as BookmarkIcon, BookmarkPlus, Sun, Moon, Plus, Upload, ArrowUpRight, ArrowLeft, ChevronLeft, ChevronRight, List, Type, Trash2, Check, HardDrive, Archive, Loader2, FileText, X, PanelLeftClose, RefreshCw, Download } from "lucide-react";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Slider } from "@/components/ui/slider";
import { Progress } from "@/components/ui/progress";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";
import { toast } from "sonner";
import { parseFile, sanitize } from "@/lib/document-parser";
import { START, countWords, wordLabel, percent, type Book, type Bookmark, type BookDocument, type Position } from "@/lib/reader-types";
import { SAMPLE } from "@/lib/sample";
import { BackupDialog } from "@/components/backup-dialog";
import { addBook, addBookmark, listShelf, readBook, removeBook, removeBookmark, rememberPosition, savePosition, requestPersistentStorage } from "@/lib/local-shelf";
import type { Preferences } from "@/lib/backup-format";
import { isNativeApp, onBackButton, syncSystemBars } from "@/lib/native";
import { applyUpdate, consumeLaunchFiles, needsManualInstall, registerServiceWorker, showInstallPrompt, takeLaunchIntent, watchInstall } from "@/lib/pwa";

const dateLabel = (t: number) => new Date(t).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
const covers = ["#195748", "#3c506b", "#785246", "#57506b", "#37646b", "#5e663d"];
function Cover({ book, small = false, onClick }: { book: Book; small?: boolean; onClick?: () => void }) {
  const style = { "--cover": covers[parseInt(book.id.slice(0, 2), 16) % covers.length] } as CSSProperties;
  const inside = <><span className="cover-label">SHIYE · READING</span><span className="cover-title serif">{book.title}</span><span className="cover-bottom"><span>{book.format.toUpperCase()}</span><BookOpen size={16} strokeWidth={1.3} /></span></>;
  return small ? <div className="book-cover cover-small" style={style} aria-hidden="true">{inside}</div> : <button className="book-cover" style={style} onClick={onClick} aria-label={`阅读《${book.title}》`}>{inside}</button>;
}
function ThemeButton({ night, toggle }: { night: boolean; toggle: () => void }) {
  return <button className="theme-button" onClick={toggle} aria-label={night ? "切换到日间模式" : "切换到夜间模式"}>{night ? <Moon /> : <Sun />}<span>{night ? "夜间模式" : "日间模式"}</span></button>;
}
function Navigation({ view, setView, books, marks }: { view: string; setView: (s: "shelf" | "marks") => void; books: number; marks: number }) {
  const { setOpenMobile } = useSidebar();
  return <Sidebar className="app-sidebar"><SidebarHeader><div className="brand"><span className="brand-symbol"><BookOpen size={24} strokeWidth={1.6} /></span><div><span className="brand-name serif">拾页</span><span className="brand-en">SHIYE READER</span></div><button className="icon-button mobile-only sidebar-close" onClick={() => setOpenMobile(false)} aria-label="关闭导航"><X /></button></div></SidebarHeader><SidebarContent><p className="nav-label">我的阅读空间</p><SidebarMenu>{([{ key: "shelf", label: "我的书架", icon: Library, count: books }, { key: "marks", label: "我的书签", icon: BookmarkIcon, count: marks }] as const).map(item => <SidebarMenuItem key={item.key}><SidebarMenuButton isActive={view === item.key} onClick={() => { setView(item.key); setOpenMobile(false); }}><item.icon /><span>{item.label}</span><span className="nav-count">{item.count}</span></SidebarMenuButton></SidebarMenuItem>)}</SidebarMenu></SidebarContent><SidebarFooter><div className="sidebar-foot"><strong><HardDrive size={15} />本机书架</strong>{isNativeApp() ? <>书籍、进度与书签保存在这台手机上<br />卸载 app 或换手机前，记得导出备份。</> : <>书籍、进度与书签保存在此浏览器<br />换设备前，记得导出备份。</>}</div></SidebarFooter></Sidebar>;
}

const WEB_ACCEPT = ".md,.markdown,.txt,.docx,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// 安卓的文件管理器常把 .md 和聊天软件收到的文件标成未知类型，按扩展名过滤会让它们变灰选不了；
// app 里放开所有文件，导入时仍按格式检查，不支持的会提示。
const NATIVE_ACCEPT = "*/*";

export default function Home() {
  const [books, setBooks] = useState<Book[]>([]);
  const [marks, setMarks] = useState<Bookmark[]>([]);
  const [view, setView] = useState<"shelf" | "marks">("shelf");
  const [active, setActive] = useState<{ book: Book; document: BookDocument; jump?: Position } | null>(null);
  const [night, setNight] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [dragging, setDragging] = useState(false);
  const [remove, setRemove] = useState<Book | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const failedFiles = useRef<File[]>([]);
  const [retryCount, setRetryCount] = useState(0);
  const [installable, setInstallable] = useState(false);
  useEffect(() => { try { const stored = localStorage.getItem("shiye-theme"); setNight(stored ? stored === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches); } catch {} }, []);
  useEffect(() => { document.documentElement.classList.toggle("dark", night); syncSystemBars(night); }, [night]);
  function changeTheme(value: boolean) { setNight(value); try { localStorage.setItem("shiye-theme", value ? "dark" : "light"); } catch {} }
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { const result = await listShelf(); setBooks(result.books); setMarks(result.bookmarks); }
    catch (e) { setError((e as Error).message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function openBook(book: Book, jump?: Position) {
    if (busy) return;
    setBusy(`正在打开《${book.title}》`);
    try { const result = await readBook(book.id); setActive({ ...result, jump }); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(""); }
  }
  async function importFiles(input: FileList | File[]) {
    if (busy || !input.length) return;
    const files = Array.from(input); const failed: File[] = [];
    let first: { book: Book; document: BookDocument } | null = null, imported = 0;
    for (let i = 0; i < files.length; i++) {
      const file = files[i]; setBusy(`正在导入 ${i + 1}/${files.length} · ${file.name}`);
      try {
        const parsed = await parseFile(file);
        const result = await addBook(parsed.hash, file.name, parsed.format, parsed.document);
        setBooks(prev => [result.book, ...prev.filter(b => b.id !== result.book.id)]);
        if (!first) first = result.duplicate ? await readBook(result.book.id) : { book: result.book, document: parsed.document };
        imported++;
        if (result.duplicate) toast.info(`《${result.book.title}》已在书架，保留原阅读进度。`);
      } catch (e) { failed.push(file); toast.error(`${file.name}：${(e as Error).message}`, { duration: 6500 }); }
    }
    failedFiles.current = failed; setRetryCount(failed.length); setBusy("");
    if (imported) { void requestPersistentStorage(); setError(""); toast.success(`已将 ${imported} 本书保存到书架`); if (files.length === 1 && first) setActive(first); }
    if (fileInput.current) fileInput.current.value = "";
  }
  async function deleteBook() {
    if (!remove) return; setDeleting(true);
    try { await removeBook(remove.id); setBooks(prev => prev.filter(b => b.id !== remove.id)); setMarks(prev => prev.filter(m => m.bookId !== remove.id)); setRemove(null); toast.success("已移出书架"); }
    catch (e) { toast.error((e as Error).message); }
    finally { setDeleting(false); }
  }
  async function deleteMark(id: string) {
    try { await removeBookmark(id); setMarks(prev => prev.filter(m => m.id !== id)); toast.success("已删除书签"); }
    catch (e) { toast.error((e as Error).message); }
  }
  async function afterRestore(preferences?: Preferences) {
    if (preferences) {
      changeTheme(preferences.theme === "dark");
      try { localStorage.setItem("shiye-font", String(preferences.fontSize)); } catch {}
    }
    setView("shelf"); await load();
  }
  const lastRead = [...books].filter(b => b.position.progress > 0 && b.position.progress < 100).sort((a, b) => b.updated - a.updated)[0];
  const sorted = [...books].sort((a, b) => b.updated - a.updated);
  const picker = () => fileInput.current?.click();
  const importRef = useRef(importFiles); importRef.current = importFiles;
  // 系统里用「打开方式 → 拾页」或拖到应用图标上的小说，直接进书架。
  useEffect(() => consumeLaunchFiles(files => void importRef.current(files)), []);
  useEffect(() => { if (takeLaunchIntent() === "import") picker(); }, []);
  useEffect(() => watchInstall(setInstallable), []);
  // 安卓返回键：在书签页时回到书架（阅读页和对话框由各自处理）。
  const backState = useRef({ active: false, view: "shelf" as "shelf" | "marks" }); backState.current = { active: !!active, view };
  useEffect(() => onBackButton(() => { if (backState.current.active || backState.current.view !== "marks") return false; setView("shelf"); return true; }), []);
  useEffect(() => registerServiceWorker(() => toast("拾页有新版本", { description: "更新后重新打开即可继续阅读，书架不受影响。", duration: Infinity, action: { label: "立即更新", onClick: () => void applyUpdate() } })), []);
  async function install() {
    const outcome = await showInstallPrompt();
    if (outcome === "accepted") toast.success("正在安装，桌面或应用列表里会出现「拾页」。");
    else if (outcome === "unavailable") toast.info("在 Safari 点击分享按钮，选择「添加到主屏幕」即可安装。", { duration: 7000 });
  }
  return <>
    <Toaster theme={night ? "dark" : "light"} richColors position="top-center" offset={{ top: "calc(24px + env(safe-area-inset-top))" }} mobileOffset={{ top: "calc(16px + env(safe-area-inset-top))" }} />
    <input ref={fileInput} className="sr-only" aria-label="选择小说文件" type="file" accept={isNativeApp() ? NATIVE_ACCEPT : WEB_ACCEPT} multiple onChange={e => e.target.files && void importFiles(e.target.files)} />
    {active ? <Reader key={active.book.id} book={active.book} novel={active.document} jump={active.jump} night={night} setNight={changeTheme} marks={marks.filter(m => m.bookId === active.book.id)} onMark={mark => setMarks(prev => [mark, ...prev.filter(m => m.id !== mark.id)])} onDeleteMark={deleteMark} onBookUpdate={b => setBooks(prev => prev.map(old => old.id === b.id ? b : old))} onExit={() => setActive(null)} /> :
      <SidebarProvider style={{ "--sidebar-width": "238px" } as CSSProperties}>
        <Navigation view={view} setView={setView} books={books.length} marks={marks.length} />
        <SidebarInset><header className="app-topbar"><span className="topbar-caption">一页一页，读进故事里。</span><span className="mobile-only mobile-brand serif"><SidebarTrigger aria-label="打开导航" />拾页</span><div className="header-actions">{(installable || needsManualInstall()) && <button className="theme-button install-button" onClick={() => void install()} aria-label="安装应用" title="把拾页安装到桌面或主屏幕"><Download /><span>安装应用</span></button>}<button className="theme-button" onClick={() => setBackupOpen(true)} disabled={!!busy}><Archive /><span>备份与恢复</span></button><ThemeButton night={night} toggle={() => changeTheme(!night)} /></div></header>
          <div className={`shelf-body ${dragging ? "drop-active" : ""}`} onDragOver={e => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }} onDrop={e => { e.preventDefault(); setDragging(false); void importFiles(e.dataTransfer.files); }}>
            <div className="shelf-heading"><div><h1>{view === "shelf" ? "我的书架" : "我的书签"}</h1><p className="subtle">{view === "shelf" ? `${books.length ? `共 ${books.length} 本书` : "你的故事，收在这里"} · 随时接着上次读` : `${marks.length} 个书签 · 收藏每一个想回来的瞬间`}</p></div><button className="primary-button" onClick={picker} disabled={!!busy}><Plus /><span>导入书籍</span></button></div>
            {error && <div className="status-box" role="alert"><span>{error}</span><button className="secondary-button" onClick={load}><RefreshCw size={15} />重新加载</button></div>}
            {retryCount > 0 && <div className="status-box"><span>{retryCount} 个文件尚未导入，已保留本次选择。</span><button className="text-button" onClick={() => importFiles(failedFiles.current)} disabled={!!busy}>重试导入</button></div>}
            {loading ? <div className="book-grid" aria-label="正在加载书架">{[1, 2, 3].map(n => <div key={n}><Skeleton className="aspect-[3/4] w-full rounded-xl" /><Skeleton className="mt-4 h-5 w-3/4" /></div>)}</div> : view === "shelf" ? <>
              {!books.length ? <><Empty className="import-empty"><EmptyHeader><div className="empty-icon"><BookOpen /></div><EmptyTitle className="serif">下一段故事，从这里开始</EmptyTitle><EmptyDescription>{isNativeApp() ? "从手机里选择小说文件，" : "将小说文件拖到这里，或从设备中选择。"}<br />导入后自动整理目录，保存到你的书架。</EmptyDescription></EmptyHeader><button className="primary-button" onClick={picker} disabled={!!busy}><Upload />选择本地文件</button><div className="format-tags"><span>MARKDOWN</span><span>TXT</span><span>DOCX</span></div></Empty><div className="import-footer"><span><FileText size={14} />支持多本导入 · 单个文件最大 20 MB</span><button className="text-button" disabled={!!busy} onClick={() => importFiles([new File([SAMPLE], "山海来信.md", { type: "text/markdown" })])}>先试读一个故事<ArrowUpRight size={15} /></button></div></> : <>
                {lastRead && <div className="continue-card"><Cover book={lastRead} small /><div className="continue-info"><div className="continue-badge"><BookOpen size={14} />继续上次阅读</div><h2 className="serif">{lastRead.title}</h2><p className="subtle">第 {lastRead.position.chapter + 1} / {lastRead.chapters} 节 · {wordLabel(lastRead.words)}</p><div className="continue-progress"><Progress value={lastRead.position.progress} aria-label="上次阅读进度" /><span>已读 {percent(lastRead.position.progress)}</span></div></div><button className="primary-button" onClick={() => openBook(lastRead)}>继续阅读<ChevronRight size={17} /></button></div>}
                <div className="section-caption"><span>全部书籍 <span className="subtle">{books.length}</span></span><small>按最近阅读排列</small></div><div className="book-grid">{sorted.map(book => <article className="book-card" key={book.id}><Cover book={book} onClick={() => openBook(book)} /><div className="book-details"><h3><button onClick={() => openBook(book)}>{book.title}</button></h3><div className="book-meta"><span>{wordLabel(book.words)}</span><span>·</span><span>{book.chapters} 节</span></div><div className="book-progress"><Progress value={book.position.progress} aria-label={`${book.title}阅读进度`} /><span>{book.position.progress === 0 ? "未开始" : book.position.progress >= 100 ? "已读完" : percent(book.position.progress)}</span></div></div><button className="remove-book" onClick={() => setRemove(book)} aria-label={`移除《${book.title}》`} title="移出书架"><Trash2 size={14} /></button></article>)}<button className="add-card" onClick={picker} disabled={!!busy}><Plus size={28} strokeWidth={1.2} /><span>再添一本书</span></button></div>
              </>}
            </> : <>{marks.length ? <div className="mark-list">{marks.map(mark => { const book = books.find(b => b.id === mark.bookId); return <article className="mark-card" key={mark.id}><BookmarkIcon size={20} strokeWidth={1.5} /><button className="mark-main" onClick={() => book && openBook(book, mark.position)}><div className="mark-meta"><span>{book?.title || "未知书籍"}</span><span>{percent(mark.position.progress)}</span></div><h3 className="mt-2">{mark.chapterTitle}</h3><p>{mark.excerpt}</p><span className="mark-meta">{dateLabel(mark.created)} · 点击回到书签位置</span></button><button className="icon-button" aria-label="删除书签" onClick={() => deleteMark(mark.id)}><Trash2 size={16} /></button></article>; })}</div> : <Empty className="import-empty"><EmptyHeader><div className="empty-icon"><BookmarkIcon /></div><EmptyTitle className="serif">给喜欢的一页，留个记号</EmptyTitle><EmptyDescription>阅读时点击顶部的“添加书签”，<br />下次就能从这里回到那一页。</EmptyDescription></EmptyHeader><button className="secondary-button" onClick={() => setView("shelf")}>去书架选一本书<ChevronRight size={15} /></button></Empty>}</>}
            <footer className="library-bottom"><span>拾页 SHIYE<span className="desktop-only">　/　让阅读回到阅读本身</span></span><span>{isNativeApp() ? "书籍与记录仅保存在这台手机上" : "书籍与记录仅保存在当前浏览器"}</span></footer>
          </div>
        </SidebarInset>
      </SidebarProvider>}
    <BackupDialog open={backupOpen} onOpenChange={setBackupOpen} onRestored={afterRestore} />
    {busy && <div className="busy-banner" role="status"><Loader2 className="animate-spin shrink-0" size={17} /><span className="truncate">{busy}</span></div>}
    <AlertDialog open={!!remove} onOpenChange={v => { if (!v && !deleting) setRemove(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>将《{remove?.title}》移出书架？</AlertDialogTitle><AlertDialogDescription>这本书的阅读进度和书签也会被删除，设备里的原文件不受影响。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel><AlertDialogAction className="bg-destructive text-white" onClick={e => { e.preventDefault(); void deleteBook(); }} disabled={deleting}>{deleting ? "正在移除…" : "移出书架"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </>;
}

type ReaderProps = { book: Book; novel: BookDocument; jump?: Position; night: boolean; setNight: (v: boolean) => void; marks: Bookmark[]; onMark: (m: Bookmark) => void; onDeleteMark: (id: string) => void; onBookUpdate: (b: Book) => void; onExit: () => void };
function Reader({ book, novel, jump, night, setNight, marks, onMark, onDeleteMark, onBookUpdate, onExit }: ReaderProps) {
  const initial = jump || book.position;
  const safeInitial = { ...initial, chapter: Math.min(initial.chapter, novel.chapters.length - 1) };
  const [position, setPosition] = useState<Position>(safeInitial);
  const [chapterIndex, setChapterIndex] = useState(safeInitial.chapter);
  const [jumpTick, setJumpTick] = useState(0);
  const [drawer, setDrawer] = useState(false);
  const [settings, setSettings] = useState(false);
  const [showOutline, setShowOutline] = useState(true);
  const [fontSize, setFontSize] = useState(20);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "failed">("saved");
  const [markBusy, setMarkBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const [seek, setSeek] = useState<number | null>(null);
  const [tab, setTab] = useState("toc");
  const scroller = useRef<HTMLDivElement>(null);
  const target = useRef<Position | null>(safeInitial);
  const current = useRef<Position>(safeInitial);
  const pending = useRef<{ position: Position; timestamp: number } | null>(jump ? { position: safeInitial, timestamp: Date.now() } : null);
  const restoring = useRef(true);
  const inFlight = useRef(false);
  const savingPromise = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);
  const chapter = novel.chapters[chapterIndex];
  const html = useMemo(() => chapter.blocks.map(b => sanitize(b.html)), [chapter]);
  const weights = useMemo(() => { const a = [0]; chapter.blocks.forEach(b => a.push(a[a.length - 1] + countWords(b.text))); return a; }, [chapter]);
  const updateCallback = useRef(onBookUpdate); updateCallback.current = onBookUpdate;
  useEffect(() => {
    try { const s = Number(localStorage.getItem("shiye-font")); if (s >= 16 && s <= 30) setFontSize(s); } catch {}
    mounted.current = true; return () => { mounted.current = false; };
  }, []);
  const queue = useCallback((p: Position) => {
    const timestamp = Date.now(); rememberPosition(book.id, p, timestamp); current.current = p; pending.current = { position: p, timestamp }; setPosition(p); setSaveState("pending");
  }, [book.id]);
  const save = useCallback(async (keepalive = false): Promise<boolean> => {
    if (!pending.current) return true;
    if (inFlight.current && !keepalive) {
      await savingPromise.current;
      if (!pending.current) return true;
    }
    const payload = pending.current; inFlight.current = true;
    if (mounted.current) setSaveState("saving");
    try {
      const request = savePosition(book.id, payload.position, payload.timestamp);
      savingPromise.current = request.then(() => true, () => false);
      const savedBook = await request;
      if (!savedBook) throw new Error("这本书已被移出书架。");
      if (pending.current?.timestamp === payload.timestamp) pending.current = null;
      updateCallback.current(savedBook);
      if (mounted.current) setSaveState(pending.current ? "pending" : "saved");
      return true;
    } catch { if (mounted.current) setSaveState("failed"); return false; }
    finally { inFlight.current = false; }
  }, [book]);
  useEffect(() => {
    const t = window.setTimeout(() => { if (pending.current) void save(); }, 250);
    return () => clearTimeout(t);
  }, [position, save]);
  useEffect(() => {
    const interval = window.setInterval(() => { if (pending.current) void save(); }, 2000);
    const flush = () => { if (pending.current) void save(true); };
    const visibility = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush); document.addEventListener("visibilitychange", visibility);
    return () => { clearInterval(interval); window.removeEventListener("pagehide", flush); document.removeEventListener("visibilitychange", visibility); };
  }, [save]);
  function measure() {
    const root = scroller.current;
    if (!root || restoring.current) return;
    const blocks = root.querySelectorAll<HTMLElement>("[data-reading-block]");
    if (!blocks.length) return;
    const baseline = root.getBoundingClientRect().top + 20;
    let lo = 0, hi = blocks.length - 1;
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (blocks[mid].getBoundingClientRect().top <= baseline) lo = mid; else hi = mid - 1; }
    const rect = blocks[lo].getBoundingClientRect();
    const offset = Math.max(0, Math.min(1, (baseline - rect.top) / Math.max(1, rect.height)));
    let words = weights[lo] + (weights[lo + 1] - weights[lo]) * offset;
    if (root.scrollTop === 0) words = 0;
    if (root.scrollHeight > root.clientHeight + 5 && root.scrollTop + root.clientHeight >= root.scrollHeight - 4) words = chapter.words;
    const p = { chapter: chapterIndex, block: lo, offset, progress: Math.min(100, (chapter.start + words) / novel.words * 100) };
    if (Math.abs(p.progress - current.current.progress) > .005 || p.block !== current.current.block || Math.abs(p.offset - current.current.offset) > .01) queue(p);
  }
  useEffect(() => {
    restoring.current = true;
    const frame = requestAnimationFrame(() => {
      const root = scroller.current, p = target.current || current.current;
      if (root) {
        const block = root.querySelector<HTMLElement>(`[data-reading-block="${p.block}"]`);
        if (p.block === 0 && p.offset === 0) root.scrollTop = 0;
        else if (block) root.scrollTop += block.getBoundingClientRect().top - root.getBoundingClientRect().top + p.offset * block.getBoundingClientRect().height - 20;
        else root.scrollTop = 0;
      }
      target.current = null;
      requestAnimationFrame(() => { restoring.current = false; });
    });
    return () => cancelAnimationFrame(frame);
  }, [chapterIndex, jumpTick, fontSize, showOutline]);
  function go(p: Position) {
    const c = Math.max(0, Math.min(novel.chapters.length - 1, p.chapter));
    const bounded = { ...p, chapter: c, block: Math.min(p.block, novel.chapters[c].blocks.length - 1) };
    restoring.current = true; target.current = bounded; queue(bounded); setChapterIndex(c); setJumpTick(t => t + 1); setDrawer(false);
  }
  function goChapter(index: number) { const c = novel.chapters[index]; if (c) go({ chapter: index, block: 0, offset: 0, progress: c.start / novel.words * 100 }); }
  function seekTo(value: number) {
    const words = value / 100 * novel.words;
    let ci = novel.chapters.findIndex(c => c.start + c.words > words); if (ci < 0) ci = novel.chapters.length - 1;
    const c = novel.chapters[ci]; let remaining = Math.max(0, words - c.start), bi = 0;
    while (bi < c.blocks.length - 1 && remaining > countWords(c.blocks[bi].text)) { remaining -= countWords(c.blocks[bi].text); bi++; }
    go({ chapter: ci, block: bi, offset: Math.min(1, remaining / Math.max(1, countWords(c.blocks[bi].text))), progress: value }); setSeek(null);
  }
  async function addMark() {
    if (markBusy) return;
    const p = current.current;
    const duplicate = marks.find(m => m.position.chapter === p.chapter && m.position.block === p.block && Math.abs(m.position.offset - p.offset) < .08);
    if (duplicate) { toast.info("这个位置已经有书签了"); setTab("marks"); if (window.innerWidth < 901) setDrawer(true); else setShowOutline(true); return; }
    setMarkBusy(true);
    try {
      const bookmark = await addBookmark({ id: crypto.randomUUID(), bookId: book.id, chapterTitle: chapter.title, excerpt: chapter.blocks[p.block]?.text.slice(0, 180) || chapter.title, position: p, created: Date.now() });
      onMark(bookmark); toast.success("书签已保存，下次可以从这里继续。");
    } catch (e) { toast.error((e as Error).message); }
    finally { setMarkBusy(false); }
  }
  async function leave(finish = false) {
    if (closing) return; setClosing(true);
    if (finish) queue({ ...current.current, progress: 100 });
    const ok = await save();
    if (ok) onExit(); else { toast.error("阅读位置尚未保存，请稍后重试返回。"); setClosing(false); }
  }
  // 安卓返回键：保存进度后回到书架，和点左上角的返回一样。
  const leaveRef = useRef(leave); leaveRef.current = leave;
  useEffect(() => onBackButton(() => { void leaveRef.current(); return true; }), []);
  const toc = <Tabs value={tab} onValueChange={setTab} className="outline-tabs"><TabsList><TabsTrigger value="toc"><List size={15} />目录</TabsTrigger><TabsTrigger value="marks"><BookmarkIcon size={14} />书签 {marks.length > 0 && marks.length}</TabsTrigger></TabsList><TabsContent value="toc"><p className="outline-label">共 {novel.chapters.length} 节</p>{novel.chapters.map((c, i) => <button key={i} className={`chapter-button ${i === chapterIndex ? "active" : ""} ${c.level > 2 ? "nested" : ""}`} onClick={() => goChapter(i)} aria-current={i === chapterIndex ? "location" : undefined}><span>{String(i + 1).padStart(2, "0")}</span><span>{c.title}</span></button>)}</TabsContent><TabsContent value="marks">{marks.length ? marks.map(m => <div className="reader-small-mark" key={m.id}><button onClick={() => go(m.position)}><strong>{m.chapterTitle}</strong><p>{m.excerpt}</p><small>{percent(m.position.progress)} · {dateLabel(m.created)}</small></button><button className="icon-button" aria-label="删除书签" onClick={() => onDeleteMark(m.id)}><X size={13} /></button></div>) : <p className="subtle p-3">还没有书签。<br />点击阅读页上方的书签图标，留住当前的位置。</p>}</TabsContent></Tabs>;
  return <div className="reader">
    <header className="reader-topbar"><div className="reader-title"><button className="icon-button" onClick={() => leave()} disabled={closing} title="返回书架" aria-label="保存进度并返回书架">{closing ? <Loader2 className="animate-spin" /> : <ArrowLeft />}</button><div><h1>{book.title}</h1><small>{wordLabel(book.words)} · {book.format.toUpperCase()}</small></div></div><div className="reader-tools"><button className="icon-button desktop-only" onClick={() => { target.current = current.current; setShowOutline(v => !v); }} title="显示或隐藏目录" aria-label="显示或隐藏目录"><PanelLeftClose /></button><button className="icon-button mobile-only reader-mobile" onClick={() => setDrawer(true)} aria-label="打开目录与书签"><List /></button><button className="bookmark-add" onClick={addMark} disabled={markBusy} aria-label="添加当前阅读位置书签">{markBusy ? <Loader2 className="animate-spin" size={17} /> : <BookmarkPlus />}<span>添加书签</span></button><button className="icon-button" onClick={() => setSettings(true)} aria-label="阅读设置" title="阅读设置"><Type /></button><button className="icon-button" onClick={() => setNight(!night)} aria-label={night ? "切换日间模式" : "切换夜间模式"} title={night ? "日间模式" : "夜间模式"}>{night ? <Moon /> : <Sun />}</button></div></header>
    <div className="reader-middle">{showOutline && <aside className="reader-outline">{toc}</aside>}<div className="read-scroll" ref={scroller} onScroll={measure} tabIndex={0} aria-label="小说正文" onKeyDown={e => { if (e.target !== e.currentTarget) return; if (e.key === "ArrowRight") { e.preventDefault(); goChapter(chapterIndex + 1); } if (e.key === "ArrowLeft") { e.preventDefault(); goChapter(chapterIndex - 1); } }}><article className="reading-page"><div className="chapter-overline"><span>SHIYE · 阅读时光</span><span>{String(chapterIndex + 1).padStart(2, "0")} / {String(novel.chapters.length).padStart(2, "0")}</span></div><h2 className="chapter-heading serif">{chapter.title}</h2><div className="reading-content serif" style={{ fontSize: `${fontSize / 16}rem` }}>{html.map((h, i) => <div className="reading-block" data-reading-block={i} key={i} dangerouslySetInnerHTML={{ __html: h }} />)}</div><p className="chapter-end">{chapterIndex === novel.chapters.length - 1 ? "— 全书完 —" : "— 本节完 —"}</p><div className="chapter-actions"><button className="secondary-button" disabled={chapterIndex === 0} onClick={() => goChapter(chapterIndex - 1)}><ChevronLeft size={16} />上一节</button>{chapterIndex < novel.chapters.length - 1 ? <button className="primary-button" onClick={() => goChapter(chapterIndex + 1)}>下一节<ChevronRight size={16} /></button> : <button className="primary-button" onClick={() => leave(true)} disabled={closing}>读完本书<Check size={16} /></button>}</div></article></div></div>
    <footer className="reader-footer"><div className="progress-info">阅读进度<strong>{percent(seek ?? position.progress)}</strong></div><div className="progress-control"><Slider value={[seek ?? position.progress]} min={0} max={100} step={.1} onValueChange={v => setSeek(v[0])} onValueCommit={v => seekTo(v[0])} aria-label="全书阅读进度，拖动可跳转" /><span>{chapterIndex + 1} / {novel.chapters.length} 节</span></div><button className={`save-state ${saveState === "failed" ? "failed" : ""}`} onClick={() => { if (saveState === "failed") void save(); }} aria-live="polite">{saveState === "saved" ? <Check size={14} /> : saveState === "failed" ? <RefreshCw size={13} /> : <Loader2 className="animate-spin" size={13} />}{saveState === "saved" ? "已保存到本机" : saveState === "failed" ? "重试保存" : "正在保存"}</button></footer>
    <Sheet open={drawer} onOpenChange={setDrawer}><SheetContent side="left" className="outline-sheet"><SheetHeader className="px-2"><SheetTitle className="serif">{book.title}</SheetTitle><SheetDescription>目录与已保存的书签</SheetDescription></SheetHeader>{toc}</SheetContent></Sheet>
    <Sheet open={settings} onOpenChange={setSettings}><SheetContent className="settings-sheet"><SheetHeader className="p-0 mb-3"><SheetTitle>阅读设置</SheetTitle><SheetDescription>调到你喜欢的阅读方式。</SheetDescription></SheetHeader><div className="settings-row"><label>字号<span>{fontSize}</span></label><Slider min={16} max={30} step={1} value={[fontSize]} onValueChange={v => { target.current = current.current; setFontSize(v[0]); try { localStorage.setItem("shiye-font", String(v[0])); } catch {} }} aria-label="正文字号" /><div className="flex justify-between subtle mt-4"><span>小</span><span>大</span></div></div><div className="settings-row"><label>页面配色</label><div className="mode-options"><button className={!night ? "active" : ""} onClick={() => setNight(false)}><Sun size={22} />日间</button><button className={night ? "active" : ""} onClick={() => setNight(true)}><Moon size={22} />夜间</button></div></div></SheetContent></Sheet>
  </div>;
}
