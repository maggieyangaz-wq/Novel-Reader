import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import viteConfig from '../vite.config.ts';
const root = new URL('..', import.meta.url).pathname;
const read = (file: string) => readFile(path.join(root, file), 'utf8');

test('wrangler.jsonc 指向控制台里的 novel-reader，上传的正是 Vite 的构建目录', async () => {
 const config = JSON.parse((await read('wrangler.jsonc')).replace(/^\s*\/\/.*$/gm, ''));
 // 名称与控制台不一致时 Workers Builds 会直接失败。
 assert.equal(config.name, 'novel-reader');
 assert.equal(config.main, undefined, '拾页是纯静态网页，不需要 Worker 脚本');
 assert.equal(path.normalize(config.assets.directory), path.normalize(viteConfig.build!.outDir!));
});
test('构建产物不进仓库，由 Cloudflare 部署时生成', async () => {
 assert.match(await read('.gitignore'), /^dist\/$/m);
 const pkg = JSON.parse(await read('package.json'));
 assert.match(pkg.devDependencies.wrangler, /^\d+\.\d+\.\d+$/, 'wrangler 版本应固定，Workers Builds 会用这里的版本');
 assert.match(pkg.scripts.deploy, /npm run build && wrangler deploy/);
});
