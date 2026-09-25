// 构建后把预缓存清单和版本号写进 dist/sw.js。
// 版本号来自全部产物的内容哈希：任何文件变了，sw.js 的字节就变，
// 浏览器据此发现新版本并重新预缓存。
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const CACHEABLE = new Set([".css", ".html", ".js", ".json", ".png", ".svg", ".webmanifest", ".woff2"]);
const EXCLUDED = new Set(["sw.js"]);
const MARKER = /^const BUILD = .*\/\* __SHIYE_BUILD__ \*\/$/m;

export type BuildStamp = { version: string; files: string[] };

/** 产物目录下的全部文件，路径以 `/` 分隔且相对于目录本身。 */
export async function listOutput(dir: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isDirectory()) files.push(...await listOutput(path.join(dir, entry.name), `${prefix}${entry.name}/`));
    else files.push(prefix + entry.name);
  }
  return files.sort();
}

/** 挑出值得预缓存的文件，写成相对 sw.js 的地址，同时适用于自定义域名和 /仓库名/ 子路径。 */
export function precacheFiles(files: string[]): string[] {
  return files
    .filter(file => !EXCLUDED.has(file) && CACHEABLE.has(path.extname(file).toLowerCase()))
    .map(file => `./${file}`)
    .sort();
}

export async function stampVersion(dir: string, files: string[]): Promise<string> {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update(await readFile(path.join(dir, file.replace(/^\.\//, ""))));
  }
  return hash.digest("hex").slice(0, 12);
}

export async function stampServiceWorker(dir: string): Promise<BuildStamp> {
  const target = path.join(dir, "sw.js");
  const source = await readFile(target, "utf8");
  if (!MARKER.test(source)) throw new Error(`${target} 缺少 __SHIYE_BUILD__ 标记，无法写入预缓存清单。`);
  const files = precacheFiles(await listOutput(dir));
  const version = await stampVersion(dir, files);
  const stamp: BuildStamp = { version, files };
  await writeFile(target, source.replace(MARKER, () => `const BUILD = ${JSON.stringify(stamp, null, 2)}; /* __SHIYE_BUILD__ */`));
  return stamp;
}
