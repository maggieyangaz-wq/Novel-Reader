#!/usr/bin/env bash
# 在已经开好的模拟器上跑启动检查；失败时把测试结果和 app 日志打印出来，方便直接在 Actions 日志里看原因。
set -u
cd android
adb logcat -c || true
if ./gradlew --no-daemon connectedDebugAndroidTest; then status=0; else status=1; fi
echo "::group::测试结果"
find app/build/outputs/androidTest-results -name '*.xml' -exec cat {} \; 2>/dev/null | grep -vE '^\s*$' | head -200
echo "::endgroup::"
echo "::group::app 日志"
adb logcat -d -v brief 2>/dev/null | grep -E 'ShiyeLaunchTest|Capacitor|chromium|AndroidRuntime|TestRunner' | tail -200
echo "::endgroup::"
echo "::group::手机尺寸截图（base64）"
dir=/sdcard/Android/data/app.shiye.reader/files/shots
for f in $(adb shell ls "$dir" 2>/dev/null | tr -d '\r'); do
  adb pull "$dir/$f" "/tmp/$f" >/dev/null 2>&1 || continue
  echo "SHOT-BEGIN $f"
  base64 -w 0 "/tmp/$f"; echo
  echo "SHOT-END $f"
done
echo "::endgroup::"
exit $status
