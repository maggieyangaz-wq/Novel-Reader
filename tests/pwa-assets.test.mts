import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { listOutput, precacheFiles, stampServiceWorker } from '../scripts/pwa-build.ts';
import { build } from 'vite';
const root = new URL('..', import.meta.url).pathname;
const read = (file: string) => readFile(path.join(root, file), 'utf8');
const json = async (file: string) => JSON.parse(await read(file));
/** 读取 PNG 的 IHDR，确认图标的实际像素与 manifest 声明一致。 */
async function pngSize(file: string) {
 const bytes = await readFile(path.join(root, file));
 assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG', `${file} 不是 PNG`);
 return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}
/** 从构建好的 sw.js 中取回注入的清单。 */
async function stampOf(file: string) {
 const source = await read(file);
 const body = source.match(/^const BUILD = (\{[\s\S]*?\}); \/\* __SHIYE_BUILD__ \*\/$/m);
 assert.ok(body, `${file} 没有可读的预缓存清单`);
 return JSON.parse(body[1]) as { version: string; files: string[] };
}

test('manifest 用相对地址，安装后可在自定义域名和 /仓库名/ 子路径下运行',async()=>{
 const manifest=await json('public/manifest.webmanifest');
 for(const url of [manifest.id,manifest.start_url,manifest.scope,manifest.file_handlers[0].action,...manifest.shortcuts.map((s:{url:string})=>s.url),...manifest.icons.map((i:{src:string})=>i.src)]) assert.match(url,/^\.\//,`${url} 不是相对地址`);
 assert.equal(manifest.display,'standalone');assert.equal(manifest.short_name,'拾页');
 // 快捷方式和文件关联都必须落在 scope 之内，否则浏览器会忽略整段声明。
 const scope=new URL(manifest.scope,'https://example.com/repo/').href;
 for(const url of [manifest.start_url,manifest.file_handlers[0].action,manifest.shortcuts[0].url]) assert.ok(new URL(url,'https://example.com/repo/').href.startsWith(scope));
 assert.deepEqual(Object.values(manifest.file_handlers[0].accept).flat().sort(),['.docx','.markdown','.md','.txt']);
});
test('manifest 声明的图标都存在，尺寸与声明相符，并且包含可裁剪图标',async()=>{
 const manifest=await json('public/manifest.webmanifest');
 const purposes=new Set(manifest.icons.map((i:{purpose:string})=>i.purpose));
 assert.ok(purposes.has('maskable'),'缺少 maskable 图标');
 for(const icon of manifest.icons as {src:string;sizes:string;type:string}[]){
  const file='public/'+icon.src.replace(/^\.\//,'');
  if(icon.type!=='image/png'){await read(file);continue;}
  assert.equal(await pngSize(file),icon.sizes,`${file} 尺寸与 manifest 不符`);
 }
 assert.equal(await pngSize('public/icons/apple-touch-icon.png'),'180x180');
});
test('页面声明了 manifest、主题色和 iOS 安装所需的标记',async()=>{
 const html=await read('index.html');
 for(const needle of ['rel="manifest" href="./manifest.webmanifest"','rel="apple-touch-icon"','name="theme-color"','name="apple-mobile-web-app-title" content="拾页"','name="mobile-web-app-capable"']) assert.ok(html.includes(needle),`index.html 缺少 ${needle}`);
});
test('预缓存清单只收网页资源，不收 sw.js 自身',()=>{
 assert.deepEqual(precacheFiles(['index.html','sw.js','.nojekyll','assets/index-abc.js','assets/index-abc.css','icons/icon-192.png','favicon.svg','manifest.webmanifest','notes.txt']),
  ['./assets/index-abc.css','./assets/index-abc.js','./favicon.svg','./icons/icon-192.png','./index.html','./manifest.webmanifest']);
});
test('构建会把清单和版本号写进 sw.js，内容变化时版本号随之改变',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'shiye-sw-'));
 await mkdir(path.join(dir,'assets'));
 await writeFile(path.join(dir,'sw.js'),await read('public/sw.js'));
 await writeFile(path.join(dir,'index.html'),'<!doctype html>');
 await writeFile(path.join(dir,'assets/app.js'),'console.log(1)');
 const first=await stampServiceWorker(dir);
 assert.deepEqual(first.files,['./assets/app.js','./index.html']);
 assert.deepEqual(await listOutput(dir),['assets/app.js','index.html','sw.js']);
 assert.match(first.version,/^[0-9a-f]{12}$/);
 assert.deepEqual(await stampOf(path.relative(root,path.join(dir,'sw.js'))),first);
 await writeFile(path.join(dir,'assets/app.js'),'console.log(2)');
 await writeFile(path.join(dir,'sw.js'),await read('public/sw.js'));
 assert.notEqual((await stampServiceWorker(dir)).version,first.version);
 await writeFile(path.join(dir,'sw.js'),'// 没有标记');
 await assert.rejects(()=>stampServiceWorker(dir),/__SHIYE_BUILD__/);
});
test('构建产物自成一体：sw.js 预缓存了页面用到的每个文件',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'shiye-build-'));
 await build({root,configFile:path.join(root,'vite.config.ts'),logLevel:'silent',build:{outDir:dir,emptyOutDir:true}});
 const out=(file:string)=>path.relative(root,path.join(dir,file));
 const stamp=await stampOf(out('sw.js'));
 assert.deepEqual(stamp.files,precacheFiles(await listOutput(dir)));
 const html=await read(out('index.html'));
 assert.ok(html.includes('rel="manifest"'),'index.html 缺少 manifest');
 for(const [,asset] of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) assert.ok(stamp.files.includes(`./${asset}`),`sw.js 没有缓存 ${asset}`);
 for(const icon of (await json(out('manifest.webmanifest'))).icons as {src:string}[]) assert.ok(stamp.files.includes(icon.src),`sw.js 没有缓存 ${icon.src}`);
});
/** 在模拟的 Service Worker 环境里运行 public/sw.js；托管把 index.html 重定向到目录地址，与 Cloudflare Workers 相同。 */
async function runServiceWorker(existing: Record<string, Record<string, Response>> = {}) {
 const stores = new Map(Object.entries(existing).map(([name, entries]) => [name, new Map(Object.entries(entries))]));
 const key = (request: Request | string) => typeof request === 'string' ? request : request.url;
 const open = (name: string) => { if (!stores.has(name)) stores.set(name, new Map()); const store = stores.get(name)!; return { put: async (request: Request, response: Response) => { store.set(key(request), response); }, match: async (request: Request | string) => store.get(key(request)) }; };
 const caches = { open: async (name: string) => open(name), keys: async () => [...stores.keys()], delete: async (name: string) => stores.delete(name), match: async (request: Request | string, options: { cacheName?: string } = {}) => { for (const [name, store] of stores) if (!options.cacheName || options.cacheName === name) { const hit = store.get(key(request)); if (hit) return hit; } } };
 const fetch = async (request: Request) => { const response = new Response(`body of ${new URL(request.url).pathname}`, { headers: { 'Content-Type': 'text/html' } }); if (request.url.endsWith('/index.html')) Object.defineProperty(response, 'redirected', { value: true }); return response; };
 const handlers: Record<string, (event: object) => void> = {};
 let skipped = 0;
 const self = { location: new URL('https://example.com/repo/sw.js'), addEventListener: (type: string, handler: (event: object) => void) => { handlers[type] = handler; }, skipWaiting: () => { skipped++; }, clients: { claim: async () => {} } };
 vm.runInNewContext(await read('public/sw.js'), { self, caches, fetch, Request, Response, URL, Promise });
 let installing: Promise<void> | undefined;
 handlers.install({ waitUntil: (promise: Promise<void>) => { installing = promise; } });
 await installing;
 const navigate = async () => { let responding: Promise<Response> | undefined; handlers.fetch({ request: { method: 'GET', url: 'https://example.com/repo/?open=import', mode: 'navigate' }, respondWith: (promise: Promise<Response>) => { responding = promise; } }); return responding!; };
 return { stores, navigate, skipped: () => skipped };
}
test('托管把 index.html 重定向到 / 时，缓存的首页去掉重定向标记，页面导航仍能打开',async()=>{
 const sw=await runServiceWorker();
 const [cache]=[...sw.stores.values()];
 const shell=cache.get('https://example.com/repo/index.html');
 assert.ok(shell,'首页没有进缓存');assert.equal(shell.redirected,false,'带重定向标记的首页会让 Chrome 报 ERR_FAILED');
 const page=await sw.navigate();
 assert.equal(page.redirected,false);assert.equal(await page.text(),'body of /repo/index.html');
 assert.equal(sw.skipped(),0,'正常升级应等用户确认');
});
test('旧版本缓存了带重定向标记的首页时，新版本不等待，直接接管',async()=>{
 const broken=new Response('old shell');Object.defineProperty(broken,'redirected',{value:true});
 const sw=await runServiceWorker({'shiye-reader-old':{'https://example.com/repo/index.html':broken}});
 assert.equal(sw.skipped(),1);
 assert.equal((await sw.navigate()).redirected,false);
});
