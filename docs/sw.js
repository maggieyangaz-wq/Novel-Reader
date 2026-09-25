// 拾页 · 离线缓存。安装后书架、正文和界面都从本机缓存启动，无需联网。
// 下面这行由 scripts/pwa-build.ts 在构建结束时改写，填入版本号与预缓存清单。
const BUILD = {
  "version": "3e470c176988",
  "files": [
    "./assets/index-CIXMZkjF.css",
    "./assets/index-Cc08JNNG.js",
    "./assets/lib-D6pqz4tC.js",
    "./assets/marked.esm-CRRS_Yra.js",
    "./favicon.svg",
    "./icons/apple-touch-icon.png",
    "./icons/icon-192.png",
    "./icons/icon-512.png",
    "./icons/maskable-512.png",
    "./index.html",
    "./manifest.webmanifest"
  ]
}; /* __SHIYE_BUILD__ */

const CACHE = `shiye-reader-${BUILD.version}`;
const SHELL = new URL("./index.html", self.location.href).href;
const offline = (message) => new Response(message, { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });

// 有的托管会把 index.html 重定向到目录地址，例如 Cloudflare Workers 把 /index.html 307 到 /。
// 带“重定向过”标记的响应不能拿来回应页面导航，Chrome 会直接报 ERR_FAILED，
// 所以存进缓存前重新包一层，去掉这个标记。
async function withoutRedirect(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    // 旧版本缓存了带重定向标记的首页，页面根本打不开，也就等不到“立即更新”；这时直接接管。
    const stale = await caches.match(SHELL);
    if (stale?.redirected) self.skipWaiting();
    const cache = await caches.open(CACHE);
    await Promise.all(BUILD.files.map(async (file) => {
      // cache: "reload" 跳过 HTTP 缓存，确保装进来的是这次发布的文件。
      const request = new Request(new URL(file, self.location.href), { cache: "reload" });
      const response = await fetch(request);
      if (!response.ok) throw new Error(`预缓存失败：${file} 返回 ${response.status}`);
      await cache.put(request, await withoutRedirect(response));
    }));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("shiye-reader-") && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

// 页面提示“有新版本”后，用户确认更新时发来。
self.addEventListener("message", (event) => { if (event.data === "skip-waiting") self.skipWaiting(); });

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(request.mode === "navigate" ? openShell(request) : cacheFirst(request));
});

// 单页应用：任何页面地址都回到缓存好的 index.html，查询参数由页面自己读取。
async function openShell(request) {
  const cached = await caches.match(SHELL, { cacheName: CACHE });
  if (cached) return withoutRedirect(cached);
  try { return await fetch(request); }
  catch { return offline("离线：应用还没有缓存完成，请联网后再打开一次。"); }
}

// 构建产物带内容哈希，命中缓存即可直接使用；未预缓存的同源文件取回后补进缓存。
async function cacheFirst(request) {
  const cached = await caches.match(request, { cacheName: CACHE });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  } catch { return offline("离线：这个文件不在缓存中。"); }
}
