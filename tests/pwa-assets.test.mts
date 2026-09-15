import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listOutput, precacheFiles, stampServiceWorker } from '../scripts/pwa-build.ts';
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
test('已发布的 docs/ 自成一体：sw.js 预缓存了页面用到的每个文件',async()=>{
 const stamp=await stampOf('docs/sw.js');
 assert.deepEqual(stamp.files,precacheFiles(await listOutput(path.join(root,'docs'))));
 const html=await read('docs/index.html');
 assert.ok(html.includes('rel="manifest"'),'docs/index.html 缺少 manifest');
 for(const [,asset] of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) assert.ok(stamp.files.includes(`./${asset}`),`docs/sw.js 没有缓存 ${asset}`);
 for(const icon of (await json('docs/manifest.webmanifest')).icons as {src:string}[]) assert.ok(stamp.files.includes(icon.src),`docs/sw.js 没有缓存 ${icon.src}`);
});
