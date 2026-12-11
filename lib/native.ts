// 拾页的安卓 app（Capacitor）专用：系统栏配色、返回键、切到后台时保存进度、用分享面板保存备份。
// 在浏览器里这些函数全部安静跳过，网页版行为不变。
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

/** 正在安卓 app 里运行（而不是浏览器）。 */
export function isNativeApp() {
  return typeof window !== "undefined" && Capacitor.isNativePlatform();
}

/** 状态栏和导航栏的图标颜色跟随阅读器的日夜配色，而不是系统配色。 */
export function syncSystemBars(night: boolean) {
  if (!isNativeApp()) return;
  void SystemBars.setStyle({ style: night ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

/** 关掉最上层打开的对话框或抽屉。Radix 在 document 上监听 Escape，所以模拟一次按键即可。 */
export function closeTopLayer(doc: Document = document) {
  const open = doc.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');
  if (!open.length) return false;
  const target = (doc.activeElement as HTMLElement | null) ?? doc.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  return true;
}

type BackHandler = () => boolean;
const handlers: BackHandler[] = [];

/**
 * 依次询问：先关对话框和抽屉，再交给后注册的处理函数（例如阅读页返回书架），
 * 都不处理时把 app 退到后台，而不是直接结束（结束会丢掉内存里的状态）。
 */
export function handleBack(doc: Document = document, list: BackHandler[] = handlers) {
  if (closeTopLayer(doc)) return "closed-layer";
  for (let i = list.length - 1; i >= 0; i--) if (list[i]()) return "handled";
  return "minimize";
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  void App.addListener("backButton", () => {
    if (handleBack() === "minimize") void App.minimizeApp().catch(() => {});
  });
  // 切到后台时让阅读页立刻写入进度（阅读页本来就在 pagehide 时保存）。
  void App.addListener("pause", () => window.dispatchEvent(new Event("pagehide")));
}

/** 注册安卓返回键的处理函数，返回 true 表示已经处理；返回取消注册的函数。 */
export function onBackButton(handler: BackHandler) {
  if (!isNativeApp()) return () => {};
  listen();
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** 把很长的字符串切成小段，避免一次通过原生桥传几十 MB。 */
export function chunkText(text: string, size = 2 * 1024 * 1024) {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks.length ? chunks : [""];
}

/**
 * 安卓 WebView 不支持网页的“下载”链接，所以 app 里把备份写进 app 的缓存目录，
 * 再打开系统分享面板，由用户存到“文件”、网盘或发给自己。返回 false 表示用户取消了分享。
 */
export async function shareBackupFile(name: string, text: string) {
  const dir = "backups";
  await Filesystem.rmdir({ path: dir, directory: Directory.Cache, recursive: true }).catch(() => {});
  await Filesystem.mkdir({ path: dir, directory: Directory.Cache, recursive: true }).catch(() => {});
  const path = `${dir}/${name}`;
  const [first, ...rest] = chunkText(text);
  await Filesystem.writeFile({ path, data: first, directory: Directory.Cache, encoding: Encoding.UTF8 });
  for (const chunk of rest) await Filesystem.appendFile({ path, data: chunk, directory: Directory.Cache, encoding: Encoding.UTF8 });
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache });
  try {
    await Share.share({ title: "拾页书架备份", dialogTitle: "保存拾页备份", files: [uri] });
    return true;
  } catch (e) {
    if (/cancel/i.test((e as Error)?.message ?? "")) return false;
    throw e;
  }
}
