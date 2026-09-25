// 让拾页像应用一样固定页面比例：双指缩放和双击放大都不再触发，字号在「阅读设置」里调。
// viewport 的 user-scalable=no 与 CSS 的 touch-action 已经管住 Android 和大多数浏览器；
// iOS Safari 为了无障碍会忽略 user-scalable=no，只能拦下它自己的 gesture 事件。

/** 拦截 iOS / iPadOS Safari 的双指缩放手势，返回取消拦截的函数。 */
export function lockPinchZoom(target: Pick<Document, "addEventListener" | "removeEventListener"> = document) {
  const block = (event: Event) => event.preventDefault();
  const events = ["gesturestart", "gesturechange", "gestureend"];
  for (const name of events) target.addEventListener(name, block, { passive: false });
  return () => { for (const name of events) target.removeEventListener(name, block); };
}
