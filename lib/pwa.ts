// 把拾页装成应用：安装提示、Service Worker 更新、以及用系统“打开方式”送来的文件。
// 这里只做浏览器交互，阅读器本身不依赖任何一项，接口缺失时全部安静跳过。

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
type LaunchParams = { files?: FileSystemFileHandle[] };
type LaunchQueue = { setConsumer: (consumer: (params: LaunchParams) => void) => void };

const browser = typeof window !== "undefined";
let pending: InstallPrompt | null = null;
const watchers = new Set<(ready: boolean) => void>();
const announce = () => watchers.forEach(watcher => watcher(!!pending));

if (browser) {
  // 事件可能早于 React 挂载，所以在模块载入时就接住它。
  window.addEventListener("beforeinstallprompt", event => { event.preventDefault(); pending = event as InstallPrompt; announce(); });
  window.addEventListener("appinstalled", () => { pending = null; announce(); });
}

/** 已经作为独立窗口（桌面应用或主屏图标）打开。 */
export function isInstalled() {
  if (!browser) return false;
  const standalone = ["standalone", "minimal-ui", "fullscreen", "window-controls-overlay"].some(mode => window.matchMedia(`(display-mode: ${mode})`).matches);
  return standalone || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iOS 的 Safari 没有安装事件，只能引导用户走“分享 → 添加到主屏幕”。 */
export function needsManualInstall() {
  if (!browser || isInstalled()) return false;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return ios && !pending;
}

/** 订阅“现在可以一键安装”，回调会立即收到当前状态；返回取消订阅。 */
export function watchInstall(watcher: (ready: boolean) => void) {
  watchers.add(watcher);
  watcher(!!pending);
  return () => { watchers.delete(watcher); };
}

export async function showInstallPrompt(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const prompt = pending;
  if (!prompt) return "unavailable";
  pending = null; announce(); // 浏览器只允许用一次
  await prompt.prompt();
  const { outcome } = await prompt.userChoice;
  return outcome;
}

let reloading = false;
/** 注册离线缓存；发现新版本时调用 onUpdate，由界面提示用户。仅在构建产物中运行。 */
export function registerServiceWorker(onUpdate: () => void) {
  if (!browser || !import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  void navigator.serviceWorker.register("./sw.js").then(registration => {
    // 有 controller 才说明是“换版本”，首次安装不打扰用户。
    if (registration.waiting && navigator.serviceWorker.controller) onUpdate();
    registration.addEventListener("updatefound", () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) onUpdate();
      });
    });
  }).catch(() => {});
}

/** 让等待中的新版本立刻接管，然后重新载入页面。 */
export async function applyUpdate() {
  if (reloading) return;
  reloading = true;
  const registration = await navigator.serviceWorker?.getRegistration();
  const waiting = registration?.waiting;
  if (!waiting) { window.location.reload(); return; }
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
  waiting.postMessage("skip-waiting");
}

let launchHandler: ((files: File[]) => void) | null = null;
let consuming = false;
/** 接收由系统“打开方式”或拖到应用图标上的小说文件。 */
export function consumeLaunchFiles(handler: (files: File[]) => void) {
  launchHandler = handler;
  const queue = (window as Window & { launchQueue?: LaunchQueue }).launchQueue;
  if (queue && !consuming) {
    consuming = true; // setConsumer 每个页面只应调用一次
    queue.setConsumer(params => {
      if (!params.files?.length) return;
      void Promise.all(params.files.map(handle => handle.getFile())).then(files => launchHandler?.(files)).catch(() => {});
    });
  }
  return () => { launchHandler = null; };
}

/** 读取并清除应用快捷方式带来的意图，例如 manifest 里的“导入书籍”。 */
export function takeLaunchIntent(): string | null {
  if (!browser) return null;
  const params = new URLSearchParams(window.location.search);
  const intent = params.get("open");
  if (!intent) return null;
  params.delete("open");
  const query = params.toString();
  window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : "") + window.location.hash);
  return intent;
}
