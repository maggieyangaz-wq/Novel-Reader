package app.shiye.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.pm.PackageInfo;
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
 */
@RunWith(AndroidJUnit4.class)
public class AppLaunchTest {

    private static final String TAG = "ShiyeLaunchTest";

    @Test
    public void opensShelf() throws Exception {
        PackageInfo webView = WebView.getCurrentWebViewPackage();
        Log.i(TAG, "Android API " + Build.VERSION.SDK_INT + ", WebView " + (webView == null ? "unknown" : webView.versionName));

        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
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
        }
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
