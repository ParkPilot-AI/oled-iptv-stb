package tv.onyx.app

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import org.json.JSONArray
import org.json.JSONObject

/**
 * The video player behind src/android/mpv.js: ExoPlayer, driven with mpv-style
 * commands and reporting mpv-style properties and events, so the shared player
 * logic (electron/player.js: playlists, resume, retries, zapping, track choice)
 * runs unchanged. Everything here runs on the main thread.
 */
@UnstableApi
class PlayerHost(private val activity: MainActivity, private val video: VideoLayer) {
    private val ui = Handler(Looper.getMainLooper())
    private var player: ExoPlayer? = null
    private var selector: DefaultTrackSelector? = null
    private var loaded = false
    private var drops = 0
    private var lastPos = -1.0
    private var lastDur = -1.0
    private var volume = 100
    private var muted = false
    private var paused = false
    private var hwdec = "mediacodec"

    // Silent reconnect: a dropped connection is retried here, with growing pauses,
    // before the page hears about an error (it then has its own retries and the
    // title's other versions). The overlay shows "Reconnecting…" meanwhile.
    private var reconnects = 0
    private val reconnect = Runnable { retryNow() }

    // Our track ids (per type, from 1, like mpv) → ExoPlayer's group and index.
    private data class TrackRef(val group: Tracks.Group, val index: Int)
    private val audioRefs = mutableMapOf<Int, TrackRef>()
    private val subRefs = mutableMapOf<Int, TrackRef>()

    /** One command from the page: ["loadfile", url, "replace", {start}], ["set_property", name, value] … */
    fun handle(json: String): String {
        val a = try {
            JSONArray(json)
        } catch (e: Exception) {
            return err("bad command")
        }
        ui.post {
            try {
                run(a)
            } catch (e: Exception) {
                Log.w(TAG, "command $a failed", e)
            }
        }
        if (a.optString(0) == "screenshot-to-file") return err("not supported")
        return "{\"data\":null}"
    }

    private fun err(msg: String) = JSONObject().put("error", msg).toString()

    private fun run(a: JSONArray) {
        when (a.optString(0)) {
            "start" -> ensure()
            "loadfile" -> load(a.getString(1), a.optJSONObject(3)?.optDouble("start", 0.0) ?: 0.0)
            "set_property" -> set(a.getString(1), a.opt(2))
            "cycle" -> when (a.optString(1)) {
                "pause" -> set("pause", !paused)
                "mute" -> set("mute", !muted)
                "sid" -> cycleSub()
                "aid" -> cycleAudio()
            }
            "add" -> if (a.optString(1) == "volume") set("volume", volume + a.optDouble(2, 0.0).toInt())
            "seek" -> seek(a.optDouble(1, 0.0), a.optString(2, "relative"))
            "stop" -> {
                cancelReconnect()
                player?.stop()
            }
            "quit" -> release()
            else -> {} // change-list, request_log_messages … : nothing to do here
        }
    }

    // ---------- the player ----------
    private fun ensure(): ExoPlayer {
        player?.let { return it }
        val ctx = activity
        val http = DefaultHttpDataSource.Factory()
            .setUserAgent(USER_AGENT)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
        val extractors = DefaultExtractorsFactory()
            .setConstantBitrateSeekingEnabled(true)
            .setTsExtractorFlags(DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES or DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS)
        val sources = DefaultMediaSourceFactory(DefaultDataSource.Factory(ctx, http), extractors)
        // Bigger buffers than phone defaults: 4K streams over the internet.
        val load = DefaultLoadControl.Builder()
            .setBufferDurationsMs(20_000, 60_000, 2_000, 4_000)
            .setTargetBufferBytes(192 * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
        val sel = DefaultTrackSelector(ctx)
        sel.setParameters(sel.buildUponParameters().setTunnelingEnabled(false).setAllowAudioMixedChannelCountAdaptiveness(true).build())
        selector = sel
        val renderers = DefaultRenderersFactory(ctx).setEnableDecoderFallback(true)
        val p = ExoPlayer.Builder(ctx, renderers)
            .setMediaSourceFactory(sources)
            .setLoadControl(load)
            .setTrackSelector(sel)
            .setHandleAudioBecomingNoisy(true)
            .build()
        p.setVideoSurfaceView(video.surface)
        p.addListener(listener)
        p.addAnalyticsListener(analytics)
        player = p
        activity.keepScreenOn(true)
        startTicker()
        return p
    }

    private fun load(url: String, start: Double) {
        val p = ensure()
        cancelReconnect()
        loaded = false
        drops = 0
        lastPos = -1.0
        lastDur = -1.0
        audioRefs.clear()
        subRefs.clear()
        event("start-file")
        val item = MediaItem.Builder().setUri(Uri.parse(url))
        val path = Uri.parse(url).path.orEmpty().lowercase()
        if (path.endsWith(".m3u8") || path.endsWith(".m3u")) item.setMimeType(MimeTypes.APPLICATION_M3U8)
        p.setMediaItem(item.build(), if (start > 0) (start * 1000).toLong() else C.TIME_UNSET)
        p.prepare()
        p.playWhenReady = !paused
    }

    private fun seek(seconds: Double, mode: String) {
        val p = player ?: return
        val target = if (mode.startsWith("absolute")) seconds * 1000 else p.currentPosition + seconds * 1000
        val dur = p.duration
        p.seekTo(target.toLong().coerceIn(0, if (dur > 0) dur - 1000 else Long.MAX_VALUE))
    }

    private fun set(name: String, value: Any?) {
        val p = player
        when {
            name == "pause" -> {
                paused = value == true
                p?.playWhenReady = !paused
                prop("pause", paused)
            }
            name == "mute" -> {
                muted = value == true
                p?.volume = if (muted) 0f else volume / 100f
                prop("mute", muted)
            }
            name == "volume" -> {
                volume = (value as? Number)?.toInt()?.coerceIn(0, 100) ?: volume
                if (!muted) p?.volume = volume / 100f
                prop("volume", volume)
            }
            name == "aid" -> selectAudio((value as? Number)?.toInt())
            name == "sid" -> selectSub((value as? Number)?.toInt())
            name == "sub-scale" -> video.setSubStyle(scale = (value as? Number)?.toFloat())
            name == "sub-border-style" -> video.setSubStyle(box = value == "background-box")
            name.startsWith("video-margin-ratio-") -> video.setMargin(name.removePrefix("video-margin-ratio-"), (value as? Number)?.toFloat() ?: 0f)
            else -> {} // mpv-only options (audio device, subtitle style …)
        }
    }

    fun release() {
        cancelReconnect()
        stopTicker()
        player?.let {
            it.removeListener(listener)
            it.release()
        }
        player = null
        selector = null
        video.setCues(emptyList())
        activity.keepScreenOn(false)
        activity.modes.restore()
    }

    // ---------- tracks ----------
    private fun selectAudio(id: Int?) {
        val ref = id?.let { audioRefs[it] } ?: return
        val sel = selector ?: return
        sel.setParameters(
            sel.buildUponParameters()
                .setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                .setOverrideForType(TrackSelectionOverride(ref.group.mediaTrackGroup, ref.index))
                .build(),
        )
    }

    private fun selectSub(id: Int?) {
        val sel = selector ?: return
        val ref = id?.let { subRefs[it] }
        val params = if (ref == null) {
            sel.buildUponParameters().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
        } else {
            sel.buildUponParameters()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                .setOverrideForType(TrackSelectionOverride(ref.group.mediaTrackGroup, ref.index))
                .build()
        }
        sel.setParameters(params)
        if (ref == null) video.setCues(emptyList())
    }

    private fun cycleSub() {
        val ids = subRefs.keys.sorted()
        val cur = currentId(subRefs)
        val next = if (cur == null) ids.firstOrNull() else ids.getOrNull(ids.indexOf(cur) + 1)
        selectSub(next)
    }

    private fun cycleAudio() {
        val ids = audioRefs.keys.sorted()
        if (ids.isEmpty()) return
        val cur = currentId(audioRefs)
        selectAudio(ids[(ids.indexOf(cur) + 1).mod(ids.size)])
    }

    private fun currentId(refs: Map<Int, TrackRef>): Int? =
        refs.entries.firstOrNull { (_, r) -> r.group.isTrackSelected(r.index) }?.key

    /** mpv's track-list, from ExoPlayer's tracks. */
    private fun trackList(tracks: Tracks): JSONArray {
        val out = JSONArray()
        audioRefs.clear()
        subRefs.clear()
        var a = 0
        var s = 0
        var v = 0
        for (g in tracks.groups) {
            for (i in 0 until g.length) {
                if (!g.isTrackSupported(i, true)) continue
                val f = g.getTrackFormat(i)
                val t = JSONObject()
                when (g.type) {
                    C.TRACK_TYPE_AUDIO -> {
                        a++
                        audioRefs[a] = TrackRef(g, i)
                        t.put("id", a).put("type", "audio").put("demux-channel-count", f.channelCount)
                    }
                    C.TRACK_TYPE_TEXT -> {
                        s++
                        subRefs[s] = TrackRef(g, i)
                        t.put("id", s).put("type", "sub")
                    }
                    C.TRACK_TYPE_VIDEO -> {
                        v++
                        t.put("id", v).put("type", "video")
                    }
                    else -> continue
                }
                t.put("lang", f.language?.takeUnless { it == "und" } ?: "")
                t.put("title", f.label ?: "")
                t.put("codec", codecName(f))
                t.put("selected", g.isTrackSelected(i))
                if ((f.selectionFlags and C.SELECTION_FLAG_DEFAULT) != 0) t.put("default", true)
                if ((f.selectionFlags and C.SELECTION_FLAG_FORCED) != 0) t.put("forced", true)
                out.put(t)
            }
        }
        return out
    }

    // ---------- reporting to the page (mpv-style) ----------
    private fun prop(name: String, value: Any?) {
        val msg = JSONObject().put("type", "property").put("name", name).put("value", value ?: JSONObject.NULL)
        activity.js(activity.main, "window.__onyxMpv&&window.__onyxMpv($msg)")
    }

    private fun event(name: String, extra: JSONObject? = null) {
        val msg = (extra ?: JSONObject()).put("type", "event").put("event", name)
        activity.js(activity.main, "window.__onyxMpv&&window.__onyxMpv($msg)")
    }

    private fun reportFormats() {
        val p = player ?: return
        p.videoFormat?.let { f ->
            val color = f.colorInfo
            val gamma = when (color?.colorTransfer) {
                C.COLOR_TRANSFER_ST2084 -> "pq"
                C.COLOR_TRANSFER_HLG -> "hlg"
                else -> "bt.1886"
            }
            val tenBit = (color?.lumaBitdepth ?: 8) >= 10 || gamma != "bt.1886" || f.codecs.orEmpty().contains("Main10", true)
            val dv = f.sampleMimeType == MimeTypes.VIDEO_DOLBY_VISION
            prop(
                "video-params",
                JSONObject()
                    .put("w", f.width).put("h", f.height)
                    .put("pixelformat", if (tenBit) "yuv420p10" else "yuv420p")
                    .put("colormatrix", if (color?.colorSpace == C.COLOR_SPACE_BT2020) "bt.2020-ncl" else "bt.709")
                    .put("gamma", if (dv) "pq" else gamma),
            )
            prop("video-codec", if (dv) "Dolby Vision" else codecName(f))
            if (f.frameRate > 0) prop("container-fps", f.frameRate.toDouble())
            if (f.bitrate > 0) prop("video-bitrate", f.bitrate)
            video.setAspect(f.width, f.height, f.pixelWidthHeightRatio)
        }
        p.audioFormat?.let { f ->
            prop("audio-codec-name", codecName(f))
            val ch = f.channelCount
            prop("audio-params", JSONObject().put("channels", "${ch}ch").put("hr-channels", when (ch) { 1 -> "mono"; 2 -> "stereo"; 6 -> "5.1"; 8 -> "7.1"; else -> "${ch}ch" }))
            if (f.bitrate > 0) prop("audio-bitrate", f.bitrate)
        }
        prop("hwdec-current", hwdec)
        prop("display-fps", activity.modes.refreshRate().toDouble())
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(state: Int) {
            when (state) {
                Player.STATE_BUFFERING -> prop("paused-for-cache", true)
                Player.STATE_READY -> {
                    prop("paused-for-cache", false)
                    if (reconnects > 0) {
                        reconnects = 0
                        prop("onyx-reconnect", null)
                    }
                    if (!loaded) {
                        loaded = true
                        val p = player ?: return
                        if (p.duration != C.TIME_UNSET) prop("duration", p.duration / 1000.0)
                        prop("track-list", trackList(p.currentTracks))
                        reportFormats()
                        event("file-loaded")
                    }
                }
                Player.STATE_ENDED -> event("end-file", JSONObject().put("reason", "eof"))
                else -> {}
            }
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            paused = !playWhenReady
            prop("pause", paused)
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w(TAG, "playback error", error)
            if (tryReconnect(error)) return
            event("end-file", JSONObject().put("reason", "error").put("file_error", friendly(error)))
        }

        override fun onTracksChanged(tracks: Tracks) {
            if (!loaded) return
            prop("track-list", trackList(tracks))
            reportFormats()
        }

        override fun onRenderedFirstFrame() = event("playback-restart")

        override fun onVideoSizeChanged(size: VideoSize) = video.setAspect(size.width, size.height, size.pixelWidthHeightRatio)

        override fun onCues(cueGroup: CueGroup) = video.setCues(cueGroup.cues)
    }

    private val analytics = object : AnalyticsListener {
        override fun onDroppedVideoFrames(eventTime: AnalyticsListener.EventTime, droppedFrames: Int, elapsedMs: Long) {
            drops += droppedFrames
        }

        override fun onVideoDecoderInitialized(eventTime: AnalyticsListener.EventTime, decoderName: String, initializedTimestampMs: Long, initializationDurationMs: Long) {
            // c2.android.* / OMX.google.* are software decoders.
            hwdec = if (decoderName.startsWith("c2.android.") || decoderName.startsWith("OMX.google.")) "no" else "mediacodec"
            prop("hwdec-current", hwdec)
        }
    }

    // ---------- silent reconnect ----------
    /** A connection-type error: retry it here (true) or let the page handle it (false). */
    private fun tryReconnect(e: PlaybackException): Boolean {
        val p = player ?: return false
        // Live streams that fell behind the provider's window: jump back to "now" at once.
        if (e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW) {
            p.seekToDefaultPosition()
            p.prepare()
            return true
        }
        if (!retryable(e) || reconnects >= MAX_RECONNECTS) return false
        val delay = backoffMs(reconnects)
        reconnects++
        prop("onyx-reconnect", JSONObject().put("attempt", reconnects).put("of", MAX_RECONNECTS))
        prop("paused-for-cache", true)
        ui.removeCallbacks(reconnect)
        ui.postDelayed(reconnect, delay)
        return true
    }

    private fun retryNow() {
        val p = player ?: return
        // Films carry on from where they were; live TV rejoins at the live edge.
        if (p.isCurrentMediaItemLive) p.seekToDefaultPosition()
        p.prepare()
        p.playWhenReady = !paused
    }

    private fun cancelReconnect() {
        ui.removeCallbacks(reconnect)
        if (reconnects > 0) prop("onyx-reconnect", null)
        reconnects = 0
    }

    private fun retryable(e: PlaybackException): Boolean {
        if (e.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS) {
            val code = (e.cause as? HttpDataSource.InvalidResponseCodeException)?.responseCode ?: return true
            return code >= 500 || code == 429 || code == 408
        }
        return e.errorCode in RETRYABLE
    }

    private fun friendly(e: PlaybackException): String = when (e.errorCode) {
        PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> "server refused the stream"
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT -> "connection failed"
        PlaybackException.ERROR_CODE_DECODER_INIT_FAILED, PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED -> "this box can't decode the video"
        PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED, PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED -> "unsupported stream format"
        else -> e.errorCodeName.lowercase().removePrefix("error_code_").replace('_', ' ')
    }

    // ---------- position, buffer, dropped frames: twice a second ----------
    private val tick = object : Runnable {
        override fun run() {
            val p = player ?: return
            val pos = p.currentPosition / 1000.0
            if (pos != lastPos) {
                lastPos = pos
                prop("time-pos", pos)
            }
            if (p.duration != C.TIME_UNSET) {
                val dur = p.duration / 1000.0
                if (dur != lastDur) {
                    lastDur = dur
                    prop("duration", dur)
                }
            }
            prop("demuxer-cache-duration", ((p.bufferedPosition - p.currentPosition).coerceAtLeast(0)) / 1000.0)
            prop("frame-drop-count", drops)
            ui.postDelayed(this, 500)
        }
    }

    private fun startTicker() {
        ui.removeCallbacks(tick)
        ui.postDelayed(tick, 500)
    }

    private fun stopTicker() = ui.removeCallbacks(tick)

    companion object {
        private const val TAG = "ONYX-player"
        const val USER_AGENT = "OLED-IPTV/1.0 (mpv)"
        const val MAX_RECONNECTS = 5

        /** 0.5 s, 1 s, 2 s, 4 s, 8 s — plus up to 25 % jitter so many boxes don't retry in step. */
        fun backoffMs(attempt: Int): Long {
            val base = 500L shl attempt.coerceIn(0, 4)
            return base + (Math.random() * base * 0.25).toLong()
        }

        private val RETRYABLE = setOf(
            PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
            PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE,
            PlaybackException.ERROR_CODE_TIMEOUT,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
        )

        /** mpv's codec names (src/lib/… and electron/tracks.js label them). */
        fun codecName(f: Format): String = when (f.sampleMimeType) {
            MimeTypes.VIDEO_H265 -> "hevc"
            MimeTypes.VIDEO_H264 -> "h264"
            MimeTypes.VIDEO_AV1 -> "av1"
            MimeTypes.VIDEO_VP9 -> "vp9"
            MimeTypes.VIDEO_MPEG2 -> "mpeg2video"
            MimeTypes.VIDEO_DOLBY_VISION -> "dvhe"
            MimeTypes.AUDIO_AC3 -> "ac3"
            MimeTypes.AUDIO_E_AC3, MimeTypes.AUDIO_E_AC3_JOC -> "eac3"
            MimeTypes.AUDIO_AAC -> "aac"
            MimeTypes.AUDIO_DTS, MimeTypes.AUDIO_DTS_HD, MimeTypes.AUDIO_DTS_EXPRESS -> "dts"
            MimeTypes.AUDIO_TRUEHD -> "truehd"
            MimeTypes.AUDIO_MPEG -> "mp3"
            MimeTypes.AUDIO_OPUS -> "opus"
            MimeTypes.AUDIO_FLAC -> "flac"
            MimeTypes.APPLICATION_SUBRIP -> "subrip"
            MimeTypes.TEXT_SSA -> "ass"
            MimeTypes.TEXT_VTT -> "webvtt"
            MimeTypes.APPLICATION_PGS -> "hdmv_pgs_subtitle"
            MimeTypes.APPLICATION_DVBSUBS -> "dvb_subtitle"
            MimeTypes.APPLICATION_VOBSUB -> "dvd_subtitle"
            else -> f.sampleMimeType?.substringAfter('/') ?: ""
        }
    }
}
