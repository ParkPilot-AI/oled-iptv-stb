package tv.onyx.app

import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import org.json.JSONObject

/**
 * Channel ± and number keys during live TV, handled here instead of going through
 * the overlay page first: the zap reaches the player (main page) at once, and the
 * overlay is only told what to show. Only while the overlay says it's in plain live
 * playback (no menu, guide or screensaver open: OsdApp → OnyxNative.fastZap(true)).
 *
 * Rapid presses are coalesced: the first press zaps immediately, presses that follow
 * within [COALESCE_MS] add up and go as one zap, so holding Channel + doesn't start
 * (and abandon) a stream per channel.
 */
@androidx.media3.common.util.UnstableApi
class FastZap(private val activity: MainActivity) {
    private val ui = Handler(Looper.getMainLooper())
    @Volatile var enabled = false

    private var pending = 0
    private var lastSent = 0L
    private val flush = Runnable { sendPending() }

    private var digits = ""
    private val tune = Runnable { commitDigits() }

    /** True if the key was handled here. */
    fun onKey(event: KeyEvent): Boolean {
        if (!enabled) return false
        val delta = when (event.keyCode) {
            KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_PAGE_UP -> 1
            KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_PAGE_DOWN -> -1
            else -> 0
        }
        val digit = digitOf(event.keyCode)
        if (delta == 0 && digit == null) return false
        if (event.action != KeyEvent.ACTION_DOWN) return true
        if (delta != 0) zap(delta) else typeDigit(digit!!)
        return true
    }

    private fun zap(delta: Int) {
        // A zap cancels a half-typed number.
        if (digits.isNotEmpty()) {
            ui.removeCallbacks(tune)
            digits = ""
            activity.emitTo(activity.osd, "osd:digits", JSONObject.quote(""))
        }
        pending += delta
        val now = System.currentTimeMillis()
        ui.removeCallbacks(flush)
        if (now - lastSent >= COALESCE_MS) sendPending() else ui.postDelayed(flush, COALESCE_MS - (now - lastSent))
    }

    private fun sendPending() {
        val d = pending
        pending = 0
        if (d == 0) return
        lastSent = System.currentTimeMillis()
        activity.js(activity.main, "window.__onyxZap&&window.__onyxZap($d)")
        activity.emitTo(activity.osd, "osd:fastzap", JSONObject().put("delta", d).toString())
    }

    private fun typeDigit(d: Int) {
        digits = (digits + d).takeLast(4)
        activity.emitTo(activity.osd, "osd:digits", JSONObject.quote(digits))
        ui.removeCallbacks(tune)
        ui.postDelayed(tune, DIGIT_TUNE_MS)
    }

    private fun commitDigits() {
        val num = digits.toIntOrNull()
        digits = ""
        activity.emitTo(activity.osd, "osd:digits", JSONObject.quote(""))
        if (num != null) activity.js(activity.main, "window.__onyxTune&&window.__onyxTune($num)")
    }

    fun reset() = ui.post {
        ui.removeCallbacks(flush)
        ui.removeCallbacks(tune)
        pending = 0
        if (digits.isNotEmpty()) activity.emitTo(activity.osd, "osd:digits", JSONObject.quote(""))
        digits = ""
    }

    companion object {
        const val COALESCE_MS = 300L
        const val DIGIT_TUNE_MS = 1200L // like the overlay's own (src/osd/OsdApp.jsx DIGIT_TUNE_MS)

        fun digitOf(code: Int): Int? = when (code) {
            in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> code - KeyEvent.KEYCODE_0
            in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 -> code - KeyEvent.KEYCODE_NUMPAD_0
            else -> null
        }
    }
}
