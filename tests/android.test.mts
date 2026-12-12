import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { nextVersion, versionCode } from '../scripts/android-version.mjs';
import { chunkText, handleBack } from '../lib/native.ts';
const root = new URL('..', import.meta.url).pathname;
const read = (file: string) => readFile(path.join(root, file), 'utf8');

test('安卓 app 能装在安卓 11（API 30）上，并以安卓 17（API 37）为目标', async () => {
 const vars = await read('android/variables.gradle');
 const min = Number(/minSdkVersion = (\d+)/.exec(vars)?.[1]);
 const target = Number(/targetSdkVersion = (\d+)/.exec(vars)?.[1]);
 assert.ok(min <= 30, `minSdk ${min} 高于安卓 11`);
 assert.ok(target >= 37, `targetSdk ${target} 低于安卓 17`);
 const workflow = await read('.github/workflows/android.yml');
 assert.match(workflow, /api: "30"/, '模拟器检查要覆盖安卓 11');
 assert.match(workflow, /api: "37(\.0)?"/, '模拟器检查要覆盖安卓 17');
});
test('Capacitor 配置、安卓应用 ID 和网页构建目录一致', async () => {
 const config = JSON.parse(await read('capacitor.config.json'));
 assert.equal(config.webDir, 'dist');
 const gradle = await read('android/app/build.gradle');
 assert.ok(gradle.includes(`applicationId "${config.appId}"`), '应用 ID 不一致，会装成另一个 app');
 assert.match(gradle, /applicationIdSuffix "\.snapshot"/, '快照版要和正式版分开安装');
});
test('签名：发版和快照都用同一个加密钥匙和密码', async () => {
 const enc = 'android/signing/shiye-release.p12.enc';
 const setup = await read('.github/actions/android-setup/action.yml');
 assert.ok(setup.includes(enc), '解开钥匙的路径要对');
 const key = await readFile(path.join(root, enc));
 assert.equal(key.subarray(0, 8).toString('latin1'), 'Salted__', '签名钥匙要是加密后的文件');
 assert.ok(key.length > 2000, '签名钥匙文件不完整');
 for (const file of ['.github/workflows/android.yml', '.github/workflows/release.yml']) {
  const workflow = await read(file);
  assert.match(workflow, /signing-password: \$\{\{ secrets\.SHIYE_SIGNING_PASSWORD \}\}/, `${file} 要传签名密码`);
  assert.match(workflow, /SHIYE_KEYSTORE_PASSWORD: \$\{\{ secrets\.SHIYE_SIGNING_PASSWORD \}\}/, `${file} 构建时要用同一个密码`);
 }
});
test('Actions 不上传构建物（不占存储）', async () => {
 for (const file of ['.github/workflows/android.yml', '.github/workflows/release.yml']) {
  assert.doesNotMatch(await read(file), /upload-artifact/, `${file} 不能用 upload-artifact`);
 }
});
test('发版版本号：沿用 package.json 的主次版本，修订号接着最新标签往上加', () => {
 assert.deepEqual(nextVersion('1.0.0', []), { name: '1.0.0', code: 1000000, tag: 'v1.0.0' });
 assert.equal(nextVersion('1.0.0', ['v1.0.0', 'v1.0.3', 'v0.9.9', 'v2.0.0', 'snapshot']).name, '1.0.4');
 assert.equal(nextVersion('1.1.0', ['v1.0.7']).name, '1.1.0');
 assert.equal(nextVersion('1.0.5', ['v1.0.2']).name, '1.0.5');
 assert.ok(versionCode('1.1.0') > versionCode('1.0.999'), '新版本的 versionCode 必须更大');
 assert.throws(() => versionCode('1.1000.0'));
 assert.throws(() => nextVersion('1.0', []));
});
test('备份分段写入：拼回去和原文一致，空书架也有一段', () => {
 const text = '拾页'.repeat(5000);
 assert.equal(chunkText(text, 777).join(''), text);
 assert.ok(chunkText(text, 777).every(c => c.length <= 777));
 assert.deepEqual(chunkText(''), ['']);
});
test('返回键：先关对话框，再交给最后注册的处理函数，都不处理时退到后台', () => {
 const events: string[] = [];
 const fakeDoc = (open: boolean) => ({ querySelectorAll: () => (open ? [{}] : []), activeElement: null, body: { dispatchEvent: (e: { key: string }) => { events.push(e.key); return true; } } }) as unknown as Document;
 const calls: string[] = [];
 const handlers = [() => { calls.push('shelf'); return false; }, () => { calls.push('reader'); return true; }];
 globalThis.KeyboardEvent ??= class { key: string; constructor(_: string, init: { key: string }) { this.key = init.key; } } as unknown as typeof KeyboardEvent;
 assert.equal(handleBack(fakeDoc(true), handlers), 'closed-layer');
 assert.deepEqual(events, ['Escape']); assert.deepEqual(calls, []);
 assert.equal(handleBack(fakeDoc(false), handlers), 'handled');
 assert.deepEqual(calls, ['reader']);
 assert.equal(handleBack(fakeDoc(false), [() => false]), 'minimize');
});
