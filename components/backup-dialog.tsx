"use client";
import { useEffect, useRef, useState } from "react";
import { Archive, Check, Download, FileUp, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { createBackup, restoreBackup, requestPersistentStorage } from "@/lib/local-shelf";
import { decodeBackup, type Backup, type Preferences } from "@/lib/backup-format";
import { toast } from "sonner";
import { isNativeApp, shareBackupFile } from "@/lib/native";

export function BackupDialog({ open, onOpenChange, onRestored }: { open: boolean; onOpenChange: (value: boolean) => void; onRestored: (preferences?: Preferences) => Promise<void> }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Backup | null>(null);
  const [preferBackup, setPreferBackup] = useState(false);
  const [restorePreferences, setRestorePreferences] = useState(true);
  const [download, setDownload] = useState<{ url: string; name: string; books: number; marks: number; text?: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (download?.url) URL.revokeObjectURL(download.url); }, [download]);
  useEffect(() => { if (!open && !busy) { setPreview(null); setError(""); setDownload(null); } }, [open, busy]);
  async function exportShelf() {
    setBusy("正在整理备份…"); setError(""); setDownload(null);
    try {
      const data = await createBackup();
      const text = JSON.stringify(data);
      const blob = new Blob([text], { type: "application/json;charset=utf-8" });
      if (blob.size > 200 * 1024 * 1024) throw new Error("当前书架超过单份备份 200 MB 的限制，请保留原始文档并分开管理书架。");
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const native = isNativeApp();
      // 安卓 app 不能用网页下载链接，保留文字，点按钮时交给系统分享面板。
      setDownload({ url: native ? "" : URL.createObjectURL(blob), name: `shiye-backup-${timestamp}.json`, books: data.books.length, marks: data.bookmarks.length, text: native ? text : undefined });
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  async function saveInApp() {
    if (!download?.text) return;
    setBusy("正在准备备份文件…"); setError("");
    try {
      if (await shareBackupFile(download.name, download.text)) toast.success("备份文件已交给你选的位置保存。");
    } catch (e) { setError(`没能打开分享面板：${(e as Error).message}`); }
    finally { setBusy(""); }
  }
  async function inspectBackup(file: File) {
    setBusy("正在检查备份…"); setError(""); setPreview(null);
    try {
      if (file.size > 200 * 1024 * 1024) throw new Error("单份备份文件不能超过 200 MB。");
      const data = await decodeBackup(await file.text());
      setPreview(data); setPreferBackup(false); setRestorePreferences(true);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); if (picker.current) picker.current.value = ""; }
  }
  async function restore() {
    if (!preview) return;
    setBusy("正在恢复书架…"); setError("");
    try {
      const result = await restoreBackup(preview, preferBackup);
      await onRestored(restorePreferences ? preview.preferences : undefined);
      void requestPersistentStorage();
      setPreview(null); setDownload(null);
      toast.success(`已恢复 ${result.added} 本书、合并 ${result.marksAdded} 个书签${result.updated ? `，更新 ${result.updated} 本书的进度` : result.kept ? `，保留 ${result.kept} 本已有书籍的进度` : ""}`, { duration: 6000 });
      onOpenChange(false);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(""); }
  }
  return <Dialog open={open} onOpenChange={v => { if (!busy) onOpenChange(v); }}><DialogContent className="backup-dialog" showCloseButton={!busy}><DialogHeader><DialogTitle className="flex items-center gap-2"><Archive size={21} />备份与恢复</DialogTitle><DialogDescription>{isNativeApp() ? "书架保存在这台手机上。卸载 app 或换手机前，请先保存一份备份。" : "书架保存在当前浏览器。换设备或清除网站数据前，请先保存一份备份。"}</DialogDescription></DialogHeader>
    <input type="file" ref={picker} className="sr-only" accept={isNativeApp() ? "*/*" : ".json,application/json"} aria-label="选择拾页备份文件" onChange={e => { if (e.target.files?.[0]) void inspectBackup(e.target.files[0]); }} />
    <section className="backup-section"><div><h3>导出完整书架</h3><p>包含小说正文、章节目录、阅读进度、书签和配色字号设置。</p></div><button className="secondary-button" disabled={!!busy} onClick={exportShelf}><Download size={16} />生成备份</button>
      {download && <div className="backup-ready" role="status"><span><Check size={16} />已整理 {download.books} 本书、{download.marks} 个书签</span>{download.text !== undefined ? <button className="primary-button" onClick={() => void saveInApp()} disabled={!!busy}>保存备份文件<Download size={16} /></button> : <a className="primary-button" href={download.url} download={download.name}>保存备份文件<Download size={16} /></a>}<small>{download.text !== undefined ? "会打开系统分享面板，可以存到“文件”、网盘，或发给自己。" : "请把文件存到“文件”、下载文件夹或自己的网盘中。"}</small></div>}
    </section>
    <section className="backup-section"><div><h3>从备份恢复</h3><p>选择拾页导出的 JSON 文件，在确认前会先检查文件完整性。</p></div><button className="secondary-button" disabled={!!busy} onClick={() => picker.current?.click()}><FileUp size={16} />选择备份文件</button>
      {preview && <div className="backup-preview"><div className="backup-stats"><strong>{preview.books.length}<small>本书</small></strong><strong>{preview.bookmarks.length}<small>个书签</small></strong></div><p>备份时间：{new Date(preview.exportedAt).toLocaleString("zh-CN")}</p><p>合并到现有书架，保留其他书籍；重复书签不会重复添加。</p><label className="backup-check"><Checkbox checked={preferBackup} onCheckedChange={v => setPreferBackup(v === true)} disabled={!!busy} /><span>重复书籍采用备份中的阅读进度</span></label><label className="backup-check"><Checkbox checked={restorePreferences} onCheckedChange={v => setRestorePreferences(v === true)} disabled={!!busy} /><span>同时恢复配色和字号</span></label><button className="primary-button w-full mt-3" onClick={restore} disabled={!!busy}>确认恢复</button></div>}
    </section>
    {busy && <p className="backup-busy" role="status"><Loader2 className="animate-spin" size={16} />{busy}</p>}
    {error && <p className="backup-error" role="alert">{error}</p>}
    <p className="backup-footnote">备份文件仅在你的设备上生成和读取；请妥善保存包含小说正文的备份文件。</p>
  </DialogContent></Dialog>;
}
