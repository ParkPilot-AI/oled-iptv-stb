package tv.onyx.app

import android.app.ActivityManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.media3.common.util.UnstableApi
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * window.OnyxNative in each page (src/android): files, secrets, the player, the
 * link between the two pages. Called on WebView's own thread, not the UI thread.
 */
@UnstableApi
class Bridge(private val activity: MainActivity, private val osdPage: Boolean) {
    // Canonical: /data/user/0 is a link to /data/data, and file() compares canonical paths.
    private val root: File = File(activity.filesDir, "onyx").apply { mkdirs() }.canonicalFile

    // ---------- app ----------
    @JavascriptInterface fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface fun dataDir(): String = root.path

    @JavascriptInterface fun hardware(): String {
        val mem = ActivityManager.MemoryInfo().also { (activity.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).getMemoryInfo(it) }
        val soc = if (Build.VERSION.SDK_INT >= 31) "${Build.SOC_MANUFACTURER} ${Build.SOC_MODEL}".trim() else Build.HARDWARE
        return JSONObject()
            .put("model", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
            .put("cpu", soc)
            .put("threads", Runtime.getRuntime().availableProcessors())
            .put("memGb", Math.round(mem.totalMem / 1e9))
            .put("android", Build.VERSION.RELEASE)
            .put("lowPower", false)
            .toString()
    }

    @JavascriptInterface fun exit() = activity.runOnUiThread { activity.finishAndRemoveTask() }

    /** A request from another app (MainActivity.openRequest), once; null when there's none. */
    @JavascriptInterface fun takeOpen(): String? {
        if (osdPage) return null
        val v = activity.pendingOpen
        activity.pendingOpen = null
        return v
    }

    /** Ask ONYX: is there a speech recogniser (Shield / Google TV yes, Fire TV no)? */
    @JavascriptInterface fun voiceAvailable(): Boolean = activity.voiceAvailable()

    /** Listen once; the words come back to this page as "voice:result". */
    @JavascriptInterface fun listen(): Boolean {
        if (!activity.voiceAvailable()) return false
        activity.runOnUiThread { activity.listen(if (osdPage) activity.osd else activity.main) }
        return true
    }

    /** The overlay: plain live playback (true) — channel ± and numbers go native (FastZap). */
    @JavascriptInterface fun fastZap(on: Boolean) {
        if (!osdPage) return
        activity.fastZap.enabled = on
        if (!on) activity.fastZap.reset()
    }

    // ---------- files (the app's private storage only) ----------
    private fun file(p: String): File? {
        val f = File(p).let { if (it.isAbsolute) it else File(root, p) }.canonicalFile
        return if (f.path == root.path || f.path.startsWith(root.path + File.separator)) f else null
    }

    @JavascriptInterface fun readText(p: String): String? = file(p)?.takeIf { it.isFile }?.readText()

    @JavascriptInterface fun writeText(p: String, text: String): Boolean {
        val f = file(p) ?: return false
        f.parentFile?.mkdirs()
        f.writeText(text)
        return true
    }

    @JavascriptInterface fun mkdir(p: String): Boolean = file(p)?.let { it.isDirectory || it.mkdirs() } ?: false

    @JavascriptInterface fun rename(a: String, b: String): Boolean {
        val from = file(a) ?: return false
        val to = file(b) ?: return false
        if (!from.exists()) return false
        to.parentFile?.mkdirs()
        if (to.exists() && !to.isDirectory) to.delete()
        return from.renameTo(to)
    }

    @JavascriptInterface fun rm(p: String, recursive: Boolean): Boolean {
        val f = file(p) ?: return false
        if (!f.exists()) return false
        return if (recursive) f.deleteRecursively() else f.delete()
    }

    @JavascriptInterface fun exists(p: String): Boolean = file(p)?.exists() ?: false

    @JavascriptInterface fun readdir(p: String): String = JSONArray(file(p)?.list()?.toList() ?: emptyList<String>()).toString()

    @JavascriptInterface fun stat(p: String): String? {
        val f = file(p)?.takeIf { it.exists() } ?: return null
        return JSONObject().put("size", f.length()).put("mtimeMs", f.lastModified()).put("dir", f.isDirectory).toString()
    }

    // ---------- secrets ----------
    @JavascriptInterface fun encrypt(plain: String): String = SecretBox.encrypt(plain)

    @JavascriptInterface fun decrypt(b64: String): String = SecretBox.decrypt(b64)

    // ---------- network (non-GET requests; GETs go through /proxy) ----------
    @JavascriptInterface fun request(id: String, url: String, method: String, headersJson: String, body: String) =
        Net.request(activity, id, url, method, headersJson, body)

    @JavascriptInterface fun clearImageCache(): Boolean {
        Images.clear(activity)
        return true
    }

    // ---------- updates (Updater.kt) ----------
    @JavascriptInterface fun installUpdate(url: String) = Updater.install(activity, url)

    // ---------- typing on a phone (PhoneServer.kt) ----------
    @JavascriptInterface fun phoneStart(): String = PhoneServer.start(activity)

    @JavascriptInterface fun phoneStop() = PhoneServer.stop()

    @JavascriptInterface fun phoneReply(id: String, code: Int, html: String) = PhoneServer.reply(id, code, html)

    // ---------- the two pages ----------
    /** Main page → overlay page: an event (player state, volume …). */
    @JavascriptInterface fun toOsd(channel: String, json: String) {
        if (!osdPage) activity.emitTo(activity.osd, channel, json)
    }

    /** Overlay page → main page (where the back end runs). */
    @JavascriptInterface fun invoke(id: String, channel: String, argJson: String) {
        if (osdPage) activity.js(activity.main, "window.__onyxServe(${JSONObject.quote(id)},${JSONObject.quote(channel)},$argJson)")
    }

    /** Main page → overlay page: the answer to invoke(). */
    @JavascriptInterface fun reply(id: String, ok: Boolean, json: String) {
        if (!osdPage) activity.js(activity.osd, "window.__onyxReply(${JSONObject.quote(id)},$ok,$json)")
    }

    @JavascriptInterface fun showOsd(on: Boolean) = activity.setOsd(on)

    // ---------- player and TV ----------
    @JavascriptInterface fun mpv(json: String): String = activity.player.handle(json)

    @JavascriptInterface fun matchRate(fps: Double, hdr: Boolean): String = activity.modes.match(fps, hdr)

    @JavascriptInterface fun restoreRate(): Boolean {
        activity.modes.restore()
        return true
    }

    /** The Shield's volume (the TV's, over HDMI-CEC, when it's set up that way). */
    @JavascriptInterface fun volume(action: String): String {
        val am = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val dir = when (action) {
            "up" -> AudioManager.ADJUST_RAISE
            "down" -> AudioManager.ADJUST_LOWER
            "mute" -> AudioManager.ADJUST_TOGGLE_MUTE
            else -> AudioManager.ADJUST_SAME
        }
        am.adjustStreamVolume(AudioManager.STREAM_MUSIC, dir, AudioManager.FLAG_SHOW_UI)
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        return JSONObject()
            .put("volume", am.getStreamVolume(AudioManager.STREAM_MUSIC) * 100 / max)
            .put("muted", am.isStreamMute(AudioManager.STREAM_MUSIC))
            .toString()
    }
}
