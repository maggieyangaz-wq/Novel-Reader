// 算出安卓发版用的版本号。Run: node scripts/android-version.mjs [已有的标签...]
// 规则：主版本和次版本取 package.json；修订号取同一主次版本里最新的标签 +1，
// 还没发过就用 package.json 里的修订号。想升到 1.1.0，只要把 package.json 改成 1.1.0。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** versionCode 必须一直变大，安卓才会把新版当成升级。 */
export function versionCode(name) {
  const [major, minor, patch] = name.split(".").map(Number);
  if (minor > 999 || patch > 999) throw new Error(`版本号 ${name} 的次版本或修订号超过 999，请在 package.json 升主版本。`);
  return major * 1_000_000 + minor * 1_000 + patch;
}

/** @param {string} base package.json 的 version  @param {string[]} tags 仓库里已有的标签 */
export function nextVersion(base, tags) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(base);
  if (!match) throw new Error(`package.json 的 version「${base}」不是 x.y.z 格式`);
  const [major, minor, basePatch] = match.slice(1).map(Number);
  const released = tags
    .map(tag => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim()))
    .filter(m => m && Number(m[1]) === major && Number(m[2]) === minor)
    .map(m => Number(m[3]));
  const patch = released.length ? Math.max(basePatch, Math.max(...released) + 1) : basePatch;
  const name = `${major}.${minor}.${patch}`;
  return { name, code: versionCode(name), tag: `v${name}` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const next = nextVersion(pkg.version, process.argv.slice(2));
  console.log(`name=${next.name}\ncode=${next.code}\ntag=${next.tag}`);
}
