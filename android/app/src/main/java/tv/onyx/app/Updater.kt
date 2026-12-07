package tv.onyx.app

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * Settings → Updates on Android: download the newest ONYX APK and hand it to
 * Android's package installer (which asks the person to confirm). Same signing
 * key, so it installs over this one and keeps everything.
 */
object Updater {
    private val pool = Executors.newSingleThreadExecutor()

    fun install(activity: MainActivity, url: String) {
        pool.execute {
            val done = { ok: Boolean, msg: String ->
                activity.js(activity.main, "window.__onyxUpdateDone&&window.__onyxUpdateDone($ok,${JSONObject.quote(msg)})")
            }
            try {
                val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val apk = File(dir, "ONYX.apk")
                val c = Net.open(url)
                try {
                    if (c.responseCode !in 200..299) return@execute done(false, "Download failed (HTTP ${c.responseCode})")
                    c.inputStream.use { input -> apk.outputStream().use { input.copyTo(it) } }
                } finally {
                    c.disconnect()
                }
                activity.runOnUiThread {
                    // Android 8+: ONYX needs "Install unknown apps" once.
                    if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
                        activity.startActivity(
                            Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}"))
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                        )
                        done(false, "Allow ONYX to install apps (the setting that just opened), then choose Install again.")
                        return@runOnUiThread
                    }
                    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", apk)
                    activity.startActivity(
                        Intent(Intent.ACTION_VIEW)
                            .setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
                    )
                    done(true, "")
                }
            } catch (e: Exception) {
                done(false, Net.friendly(e, url))
            }
        }
    }
}
