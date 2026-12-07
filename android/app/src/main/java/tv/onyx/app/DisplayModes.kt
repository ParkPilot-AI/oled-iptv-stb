package tv.onyx.app

import android.os.Build
import android.view.Display
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Match frame rate: while a film plays, the TV's refresh rate (same resolution)
 * goes to one the film's frame rate divides into evenly — 23.976 fps → 23.98 Hz —
 * the same rule as the box (electron/kscreen.js rateMismatch). Put back afterwards.
 * HDR needs nothing here: the Shield switches the TV to HDR / Dolby Vision for the
 * video itself ("Match content dynamic range" in its settings).
 */
class DisplayModes(private val activity: MainActivity) {
    var switched = false
        private set

    fun refreshRate(): Float = displayOrNull()?.refreshRate ?: 60f

    private fun displayOrNull(): Display? = if (Build.VERSION.SDK_INT >= 30) activity.display else @Suppress("DEPRECATION") activity.windowManager.defaultDisplay

    /** Switch for a film; returns JSON for Stream info: {"hdr": "on"|"tv"|null, "rate": Hz}. */
    fun match(fps: Double, hdr: Boolean): String {
        val d = displayOrNull() ?: return "null"
        var rate: Float? = null
        if (fps > 0) {
            val cur = d.mode
            val best = d.supportedModes
                .filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }
                .map { it to mismatch(it.refreshRate.toDouble(), fps) }
                .filter { it.second.isFinite() }
                .minByOrNull { it.second }
                ?.first
            if (best != null && best.modeId != cur.modeId) {
                activity.runOnUiThread {
                    val lp = activity.window.attributes
                    lp.preferredDisplayModeId = best.modeId
                    activity.window.attributes = lp
                }
                switched = true
            }
            rate = (best ?: cur).refreshRate
        }
        val hdrState = if (!hdr) null else if (tvHdr(d)) "on" else "tv"
        return org.json.JSONObject().put("hdr", hdrState ?: org.json.JSONObject.NULL).put("rate", rate?.toDouble() ?: org.json.JSONObject.NULL).toString()
    }

    fun restore() {
        if (!switched) return
        switched = false
        activity.runOnUiThread {
            val lp = activity.window.attributes
            lp.preferredDisplayModeId = 0
            activity.window.attributes = lp
        }
    }

    /** Whether the TV takes HDR10 / HLG / Dolby Vision on this HDMI input. */
    private fun tvHdr(d: Display): Boolean {
        val types = d.hdrCapabilities?.supportedHdrTypes ?: return false
        return types.isNotEmpty()
    }

    companion object {
        /** 0 = perfect, larger = worse, infinity = unusable (as electron/kscreen.js). */
        fun mismatch(rate: Double, fps: Double): Double {
            if (rate <= 0 || fps <= 0) return Double.POSITIVE_INFINITY
            val k = (rate / fps).roundToInt()
            if (k < 1 || k > 3) return Double.POSITIVE_INFINITY
            val err = abs(rate - k * fps)
            return if (err > 0.06) Double.POSITIVE_INFINITY else err + (k - 1) * 0.001
        }
    }
}
