package tv.onyx.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import org.json.JSONObject

/**
 * ONYX on Android TV. Three layers, like the box (mpv below KWin's windows):
 *   • video  — Media3 ExoPlayer on a SurfaceView (HDR / Dolby Vision passthrough);
 *   • main   — the menus (WebView, see-through where the video shows);
 *   • osd    — the player overlay (a second WebView), on top while a video is full screen.
 * Both pages load the same UI from the app's assets (https://onyx.local/); the
 * back end runs in the main page (src/android/backend.js).
 */
@androidx.media3.common.util.UnstableApi
class MainActivity : Activity() {
    lateinit var main: WebView
        private set
    lateinit var osd: WebView
        private set
    lateinit var player: PlayerHost
        private set
    lateinit var modes: DisplayModes
        private set
    val fastZap = FastZap(this)
    private var osdActive = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            if (Build.VERSION.SDK_INT >= 26) defaultFocusHighlightEnabled = false
        }
        val video = VideoLayer(this)
        root.addView(video, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        main = newWebView(osdPage = false)
        osd = newWebView(osdPage = true)
        root.addView(main, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        root.addView(osd, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        osd.visibility = View.INVISIBLE
        setContentView(root)

        modes = DisplayModes(this)
        player = PlayerHost(this, video)
        main.loadUrl("${WebHost.ORIGIN}/index.html")
        osd.loadUrl("${WebHost.ORIGIN}/index.html#osd")
        main.requestFocus()
        Thread { Images.prune(this) }.start()
        takeOpenIntent(intent)
    }

    // ---------- opened from another app (Lumen's Continue watching and picks) ----------
    /** The last request from another app, until the menus page collects it (Bridge.takeOpen). */
    @Volatile var pendingOpen: String? = null

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        takeOpenIntent(intent)
    }

    private fun takeOpenIntent(intent: Intent?) {
        if (intent?.action != ACTION_OPEN) return
        pendingOpen = openRequest(intent.getStringExtra("item"), intent.getStringExtra("query")) ?: return
        // A running page collects it now; on a cold start the page asks once it's ready.
        emitTo(main, "ui:open", "{}")
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun newWebView(osdPage: Boolean): WebView = WebView(this).apply {
        setBackgroundColor(Color.TRANSPARENT)
        isFocusable = true
        isFocusableInTouchMode = true
        // Android TV draws a highlight around a focused view that has no focus style of
        // its own: around the whole page here. The pages show focus themselves.
        if (Build.VERSION.SDK_INT >= 26) defaultFocusHighlightEnabled = false
        // Input latency: the overlay is kept drawn while hidden, so showing it (and the
        // first key after) needn't wait for a fresh raster; both pages' renderers stay
        // high priority, so the hidden one isn't throttled and slow to wake.
        if (Build.VERSION.SDK_INT >= 26) setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        settings.apply {
            if (osdPage) offscreenPreRaster = true
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
        }
        webViewClient = WebHost(this@MainActivity)
        webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                val tag = if (osdPage) "ONYX-osd" else "ONYX"
                val text = "${m.message()} (${m.sourceId()}:${m.lineNumber()})"
                when (m.messageLevel()) {
                    ConsoleMessage.MessageLevel.ERROR -> Log.e(tag, text)
                    ConsoleMessage.MessageLevel.WARNING -> Log.w(tag, text)
                    else -> Log.i(tag, text)
                }
                return true
            }
        }
        addJavascriptInterface(Bridge(this@MainActivity, osdPage), "OnyxNative")
    }

    // ---------- the overlay and the menus ----------
    /** Full-screen video: the overlay page on top with the focus; else the menus. */
    fun setOsd(on: Boolean) = runOnUiThread {
        osdActive = on
        if (!on) {
            fastZap.enabled = false
            fastZap.reset()
        }
        if (on) {
            osd.visibility = View.VISIBLE
            osd.requestFocus()
            main.visibility = View.INVISIBLE
        } else {
            main.visibility = View.VISIBLE
            main.requestFocus()
            osd.visibility = View.INVISIBLE
        }
    }

    fun keepScreenOn(on: Boolean) = runOnUiThread {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    /** Run JS in a page (UI thread). */
    fun js(view: WebView, code: String) = runOnUiThread { view.evaluateJavascript(code, null) }
    fun emitTo(view: WebView, channel: String, json: String) =
        js(view, "window.__onyxEmit&&window.__onyxEmit(${JSONObject.quote(channel)},$json)")

    // ---------- remote and controller buttons ----------
    /**
     * Keys the pages don't get by themselves (Back, Menu, channel ±, controller
     * buttons) go in as key events with the names the UI knows (src/nav/keys.js).
     * Arrows, OK and media keys reach the focused page directly. Volume and Home
     * stay with the system (the Shield controls the TV's volume over HDMI-CEC).
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (osdActive && fastZap.onKey(event)) return true
        val name = KEY_NAMES[event.keyCode] ?: return super.dispatchKeyEvent(event)
        val type = when (event.action) {
            KeyEvent.ACTION_DOWN -> "keydown"
            KeyEvent.ACTION_UP -> "keyup"
            else -> return true
        }
        val page = if (osdActive) osd else main
        page.evaluateJavascript(
            "window.__onyxKey&&window.__onyxKey('$type',${JSONObject.quote(name)},${event.repeatCount > 0})", null,
        )
        return true
    }

    /**
     * The remote's mic / search button. On Android TV (Shield, Google TV) the system
     * often doesn't send it as a key: it asks the app in front for in-app search
     * first, and opens Google Assistant only if the app says no. Saying yes here
     * makes the mic button start Ask ONYX (the same as the OnyxAsk key).
     */
    override fun onSearchRequested(): Boolean {
        val page = if (osdActive) osd else main
        page.evaluateJavascript("window.__onyxKey&&(window.__onyxKey('keydown','OnyxAsk',false),window.__onyxKey('keyup','OnyxAsk',false))", null)
        return true
    }

    override fun onSearchRequested(searchEvent: android.view.SearchEvent?): Boolean = onSearchRequested()

    override fun onPause() {
        super.onPause()
        // Leaving ONYX (Home button): films pause, live TV stops.
        main.evaluateJavascript("window.__onyxPause&&window.__onyxPause()", null)
    }

    override fun onDestroy() {
        player.release()
        modes.restore()
        main.destroy()
        osd.destroy()
        super.onDestroy()
    }

    // ---------- voice (Ask ONYX) ----------
    // The system's speech recogniser (Google on Shield / Google TV), which listens
    // through the remote's microphone and asks for permission itself. Fire TV has
    // none for apps (its mic belongs to Alexa): the page offers the phone instead.
    private var voiceTarget: WebView? = null
    private val voiceIntent
        get() = android.content.Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "Ask ONYX")
            putExtra(android.speech.RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }

    fun voiceAvailable(): Boolean = voiceIntent.resolveActivity(packageManager) != null

    /** Listen once; the words go to [target] as "voice:result" { text } (or { cancelled }). */
    fun listen(target: WebView): Boolean {
        if (!voiceAvailable()) return false
        voiceTarget = target
        return try {
            @Suppress("DEPRECATION")
            startActivityForResult(voiceIntent, REQ_VOICE)
            true
        } catch (e: Exception) {
            false
        }
    }

    @Deprecated("Activity result API needs ComponentActivity; this is a plain Activity")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_VOICE) return
        val text = if (resultCode == RESULT_OK) data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() else null
        val payload = org.json.JSONObject().put("text", text ?: "").put("cancelled", text.isNullOrBlank())
        emitTo(voiceTarget ?: main, "voice:result", payload.toString())
        voiceTarget = null
    }

    companion object {
        const val ACTION_OPEN = "tv.onyx.app.action.OPEN"
        private val OPEN_KINDS = setOf("movie", "episode", "series")
        private val ITEM_FIELDS = listOf(
            "kind", "id", "name", "icon", "ext", "season", "episode", "plot", "duration",
            "seriesId", "seriesName", "seriesIcon", "seriesTmdb", "tmdbId",
        )

        /**
         * What another app asked for, as {item?, query?} JSON, or null. Any app on the TV can send
         * this, so only a film, episode or series from the viewer's own playlist is accepted, with
         * known fields only (never a file path or a stream address), or a short search.
         */
        fun openRequest(itemJson: String?, query: String?): String? {
            val out = JSONObject()
            if (!itemJson.isNullOrBlank()) {
                val src = runCatching { JSONObject(itemJson) }.getOrNull() ?: return null
                if (src.optString("kind") !in OPEN_KINDS || src.opt("id") == null) return null
                val item = JSONObject()
                for (k in ITEM_FIELDS) {
                    val v = src.opt(k) ?: continue
                    if (v is String || v is Number || v is Boolean) item.put(k, if (v is String) v.take(2000) else v)
                }
                out.put("item", item)
            }
            val q = query?.trim()?.take(100)
            if (!q.isNullOrEmpty()) out.put("query", q)
            return if (out.length() == 0) null else out.toString()
        }

        const val REQ_VOICE = 4711
        val KEY_NAMES = mapOf(
            KeyEvent.KEYCODE_BACK to "BrowserBack",
            KeyEvent.KEYCODE_ESCAPE to "BrowserBack",
            KeyEvent.KEYCODE_BUTTON_B to "BrowserBack",
            KeyEvent.KEYCODE_BUTTON_A to "Enter",
            KeyEvent.KEYCODE_DPAD_CENTER to "Enter",
            KeyEvent.KEYCODE_NUMPAD_ENTER to "Enter",
            KeyEvent.KEYCODE_MENU to "ContextMenu",
            KeyEvent.KEYCODE_BUTTON_X to "ContextMenu",
            KeyEvent.KEYCODE_BUTTON_Y to "Info",
            KeyEvent.KEYCODE_INFO to "Info",
            KeyEvent.KEYCODE_GUIDE to "Guide",
            KeyEvent.KEYCODE_TV_INPUT to "Guide",
            KeyEvent.KEYCODE_CAPTIONS to "Subtitle",
            KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK to "AudioTrack",
            KeyEvent.KEYCODE_CHANNEL_UP to "ChannelUp",
            KeyEvent.KEYCODE_CHANNEL_DOWN to "ChannelDown",
            KeyEvent.KEYCODE_PAGE_UP to "ChannelUp",
            KeyEvent.KEYCODE_PAGE_DOWN to "ChannelDown",
            KeyEvent.KEYCODE_BUTTON_L1 to "MediaRewind",
            KeyEvent.KEYCODE_BUTTON_R1 to "MediaFastForward",
            KeyEvent.KEYCODE_BUTTON_START to "MediaPlayPause",
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE to "MediaPlayPause",
            KeyEvent.KEYCODE_MEDIA_PLAY to "MediaPlay",
            KeyEvent.KEYCODE_MEDIA_PAUSE to "MediaPause",
            KeyEvent.KEYCODE_MEDIA_STOP to "MediaStop",
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD to "MediaFastForward",
            KeyEvent.KEYCODE_MEDIA_REWIND to "MediaRewind",
            KeyEvent.KEYCODE_MEDIA_NEXT to "MediaTrackNext",
            KeyEvent.KEYCODE_MEDIA_PREVIOUS to "MediaTrackPrevious",
            // Search / voice keys: Ask ONYX (the page starts listening).
            KeyEvent.KEYCODE_SEARCH to "OnyxAsk",
            KeyEvent.KEYCODE_VOICE_ASSIST to "OnyxAsk",
            KeyEvent.KEYCODE_BOOKMARK to "BrowserFavorites",
        )
    }
}
