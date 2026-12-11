package app.shiye.reader;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.appcompat.app.AlertDialog;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** 拾页的界面（Tailwind CSS 4、ES2022）需要 Chromium 111 以上的系统 WebView。 */
    static final int MIN_WEBVIEW_MAJOR = 111;

    /** 这次启动是否提示了更新 WebView（模拟器测试用来确认提示出现）。 */
    static volatile boolean webViewUpdatePrompted = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        promptIfWebViewTooOld();
    }

    /** 当前系统 WebView 的主版本号；拿不到时返回 -1。 */
    static int webViewMajorVersion() {
        PackageInfo info = WebView.getCurrentWebViewPackage();
        if (info == null || info.versionName == null) return -1;
        String name = info.versionName;
        int dot = name.indexOf('.');
        try {
            return Integer.parseInt(dot > 0 ? name.substring(0, dot) : name);
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    /**
     * 安卓 11 等较老的手机如果没从 Play 商店更新过「Android System WebView」，
     * 拾页会打开成一片空白。这时直接说明原因，并给一个去更新的按钮。
     */
    private void promptIfWebViewTooOld() {
        int major = webViewMajorVersion();
        if (major < 0 || major >= MIN_WEBVIEW_MAJOR) return;
        webViewUpdatePrompted = true;
        PackageInfo info = WebView.getCurrentWebViewPackage();
        String provider = info != null ? info.packageName : "com.google.android.webview";
        new AlertDialog.Builder(this)
            .setTitle("需要更新系统 WebView")
            .setMessage(
                "拾页要靠手机里的「Android System WebView」显示界面。这台手机上的是 " +
                major +
                " 版，至少需要 " +
                MIN_WEBVIEW_MAJOR +
                " 版。请到 Play 商店更新它，再重新打开拾页。"
            )
            .setPositiveButton("去更新", (dialog, which) -> openStore(provider))
            .setNegativeButton("稍后", null)
            .show();
    }

    private void openStore(String packageName) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + packageName)));
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + packageName)));
        }
    }
}
