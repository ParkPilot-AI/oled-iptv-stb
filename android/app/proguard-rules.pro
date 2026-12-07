# The page calls these by name (window.OnyxNative).
-keepclassmembers class tv.onyx.app.Bridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
