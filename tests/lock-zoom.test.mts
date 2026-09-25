import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { lockPinchZoom } from '../lib/lock-zoom.ts';
const root = new URL('..', import.meta.url).pathname;
const read = (file: string) => readFile(path.join(root, file), 'utf8');
const viewportOf = (html: string) => html.match(/<meta name="viewport" content="([^"]+)"/)?.[1] ?? '';

test('页面不允许缩放，并保留刘海屏适配', async () => {
 const viewport = viewportOf(await read('index.html'));
 for (const needle of ['width=device-width', 'maximum-scale=1.0', 'user-scalable=no', 'viewport-fit=cover']) assert.ok(viewport.includes(needle), `index.html 的 viewport 缺少 ${needle}`);
 assert.match(await read('app/globals.css'), /^html \{ touch-action: pan-x pan-y; \}$/m, '缺少禁止双指缩放和双击放大的 touch-action');
});
test('手机上长按不会选中文字，电脑上仍可选择', async () => {
 assert.match(await read('app/globals.css'), /^@media \(pointer: coarse\) \{ html \{ -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; \} \}$/m);
});
test('拦下 iOS 的双指缩放手势，取消后恢复', () => {
 const target = new EventTarget();
 const fire = (type: string) => { const event = new Event(type, { cancelable: true }); target.dispatchEvent(event); return event.defaultPrevented; };
 const unlock = lockPinchZoom(target);
 for (const type of ['gesturestart', 'gesturechange', 'gestureend']) assert.equal(fire(type), true, `${type} 没有被拦下`);
 assert.equal(fire('touchmove'), false, '不能拦普通滑动，否则正文滚不动');
 unlock();
 assert.equal(fire('gesturestart'), false);
});
