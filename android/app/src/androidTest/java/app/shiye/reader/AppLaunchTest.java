package app.shiye.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.UiAutomation;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * 在模拟器上真正打开拾页：确认 app 能装上、能启动，网页能载入并显示书架，
 * 并且书架要用的 IndexedDB 在这台设备的 WebView 里可用。
 * 系统 WebView 太旧时（低于 MainActivity.MIN_WEBVIEW_MAJOR），改为确认 app 会提示去更新。
 */
@RunWith(AndroidJUnit4.class)
public class AppLaunchTest {

    private static final String TAG = "ShiyeLaunchTest";

    @Test
    public void opensShelf() throws Exception {
        PackageInfo webView = WebView.getCurrentWebViewPackage();
        Log.i(TAG, "Android API " + Build.VERSION.SDK_INT + ", WebView " + (webView == null ? "unknown" : webView.versionName));

        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            int major = MainActivity.webViewMajorVersion();
            if (major >= 0 && major < MainActivity.MIN_WEBVIEW_MAJOR) {
                // 例如安卓 11 模拟器自带的 WebView 83：界面跑不起来，app 应该提示去 Play 商店更新。
                InstrumentationRegistry.getInstrumentation().waitForIdleSync();
                assertTrue("WebView " + major + " 太旧，但 app 没有提示更新", MainActivity.webViewUpdatePrompted);
                Log.i(TAG, "WebView " + major + " 太旧，已确认 app 提示去更新；跳过书架检查");
                return;
            }
            String state = "";
            long deadline = SystemClock.uptimeMillis() + 60_000;
            while (SystemClock.uptimeMillis() < deadline) {
                state = evaluate(
                    scenario,
                    "(function(){var r=document.getElementById('root');" +
                        "return [document.readyState, document.title, !!(r&&r.children.length), typeof indexedDB, " +
                        "!!document.querySelector('.app-topbar')].join('|');})()"
                );
                if (state.contains("|true|object|true")) break;
                SystemClock.sleep(500);
            }
            Log.i(TAG, "page state: " + state);
            assertTrue("网页没有显示书架，页面状态：" + state, state.contains("|true|object|true"));
            assertTrue("标题不对：" + state, state.contains("拾页"));

            // 确认网页认得自己在安卓 app 里（返回键、备份分享等都靠这个判断）。
            String nativePlatform = evaluate(scenario, "String(!!(window.Capacitor && window.Capacitor.isNativePlatform()))");
            assertEquals("\"true\"", nativePlatform);

            // 按手机尺寸截图：书架、打开侧边栏后。截图由 emulator-test.sh 取出打印到日志里。
            SystemClock.sleep(1500);
            scenario.onActivity(activity -> {
                android.view.View decor = activity.getWindow().getDecorView();
                android.view.WindowInsets insets = decor.getRootWindowInsets();
                Log.i(TAG, "decor padding top=" + decor.getPaddingTop() + " bottom=" + decor.getPaddingBottom() +
                    ", density=" + activity.getResources().getDisplayMetrics().density +
                    ", insets=" + (insets == null ? "null" : insets.getSystemWindowInsetTop() + "/" + insets.getSystemWindowInsetBottom()));
            });
            Log.i(TAG, "layout shelf: " + evaluate(scenario, LAYOUT_PROBE));
            screenshot("shelf");
            evaluate(scenario, "(function(){var t=document.querySelector('[data-sidebar=trigger]');if(t)t.click();return !!t;})()");
            SystemClock.sleep(1200);
            Log.i(TAG, "layout drawer: " + evaluate(scenario, LAYOUT_PROBE));
            screenshot("drawer");
            // 侧边栏右上角的关闭按钮要能把它关上。
            evaluate(scenario, "(function(){var b=document.querySelector('.sidebar-close');if(b)b.click();return !!b;})()");
            SystemClock.sleep(1200);
            String closed = evaluate(scenario, LAYOUT_PROBE);
            Log.i(TAG, "layout drawer closed: " + closed);
            assertTrue("侧边栏关不上：" + closed, closed.contains("\\\"sheet\\\":\\\"none\\\""));
            evaluate(scenario, "(function(){var b=[].find.call(document.querySelectorAll('button'),function(x){return x.textContent.indexOf('备份与恢复')>=0;});if(b)b.click();return !!b;})()");
            SystemClock.sleep(1200);
            screenshot("backup");
        }
    }

    /** 量一下安全区和顶部栏的位置，确认没有压到状态栏下面。 */
    private static final String LAYOUT_PROBE =
        "(function(){var p=document.createElement('div');" +
            "p.style.cssText='position:fixed;top:0;left:0;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';" +
            "document.body.appendChild(p);var cs=getComputedStyle(p);var env=cs.paddingTop+'/'+cs.paddingBottom;p.remove();" +
            "var root=getComputedStyle(document.documentElement);" +
            "function rect(s){var e=document.querySelector(s);if(!e)return 'none';var r=e.getBoundingClientRect();return Math.round(r.top)+','+Math.round(r.height)+','+Math.round(r.width);}" +
            "return JSON.stringify({w:innerWidth,h:innerHeight,dpr:devicePixelRatio,env:env," +
            "cssVar:root.getPropertyValue('--safe-area-inset-top')+'/'+root.getPropertyValue('--safe-area-inset-bottom')," +
            "topbar:rect('.app-topbar'),sheet:rect('[data-mobile=true]'),ua:navigator.userAgent.match(/Chrome\\/[0-9]+/)+''});})()";

    private static void screenshot(String name) {
        UiAutomation automation = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        Bitmap bitmap = automation.takeScreenshot();
        if (bitmap == null) {
            Log.w(TAG, "screenshot " + name + " failed");
            return;
        }
        // 缩小一半存成 JPEG，分段打印到日志里（测试结束后 app 会被卸载，存在手机上的文件取不出来）。
        Bitmap small = Bitmap.createScaledBitmap(bitmap, bitmap.getWidth() / 2, bitmap.getHeight() / 2, true);
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        small.compress(Bitmap.CompressFormat.JPEG, 82, out);
        String data = android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
        Log.i(TAG, "SHOT-BEGIN " + name + " " + small.getWidth() + "x" + small.getHeight());
        for (int i = 0; i < data.length(); i += 3000) {
            Log.i(TAG, "SHOT-DATA " + name + " " + data.substring(i, Math.min(data.length(), i + 3000)));
        }
        Log.i(TAG, "SHOT-END " + name);
    }

    private static String evaluate(ActivityScenario<MainActivity> scenario, String script) throws InterruptedException {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>("");
        scenario.onActivity(activity -> {
            WebView view = activity.getBridge() == null ? null : activity.getBridge().getWebView();
            if (view == null) {
                done.countDown();
                return;
            }
            view.evaluateJavascript(script, value -> {
                result.set(value == null ? "" : value);
                done.countDown();
            });
        });
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
        done.await(10, TimeUnit.SECONDS);
        return result.get();
    }
}
