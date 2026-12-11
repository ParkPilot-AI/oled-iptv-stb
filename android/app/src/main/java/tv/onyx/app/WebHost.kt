package tv.onyx.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Log
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import javax.net.ssl.SSLException

/**
 * Serves the pages at https://onyx.local/ (from the app's assets), plus:
 *   /proxy?u=…&h=…  — a GET to another server (IPTV panels send no CORS headers);
 *   /proxy/r?id=…   — the answer to a POST the page asked for (Bridge.request);
 *   /img?w=…&u=…    — artwork and channel logos, downscaled and cached on disk.
 */
class WebHost(private val activity: MainActivity) : WebViewClient() {

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        val url = request.url
        if (url.host != HOST) return null
        return try {
            when (url.path) {
                "/proxy" -> Net.get(url.getQueryParameter("u") ?: "", url.getQueryParameter("h"))
                "/proxy/r" -> Net.takeStored(url.getQueryParameter("id") ?: "")
                "/img" -> Images.get(activity, url.getQueryParameter("u") ?: "", url.getQueryParameter("w")?.toIntOrNull() ?: 480)
                else -> asset(url)
            }
        } catch (e: Exception) {
            Log.w(TAG, "request failed: $url", e)
            text(502, Net.friendly(e, url.getQueryParameter("u")))
        }
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = request.url.host != HOST

    /** The page's renderer crashed (e.g. out of memory): start the app again cleanly. */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        Log.e(TAG, "renderer gone (crash=${detail.didCrash()})")
        activity.recreate()
        return true
    }

    private fun asset(url: Uri): WebResourceResponse {
        val path = url.path.orEmpty().trimStart('/').ifEmpty { "index.html" }
        if (path.contains("..")) return text(404, "Not found")
        val stream = try {
            activity.assets.open("web/$path")
        } catch (e: IOException) {
            return text(404, "Not found")
        }
        return WebResourceResponse(mime(path), if (mime(path).startsWith("text/") || path.endsWith(".js")) "utf-8" else null, stream)
    }

    companion object {
        const val HOST = "onyx.local"
        const val ORIGIN = "https://$HOST"
        private const val TAG = "ONYX-web"

        fun mime(path: String): String = when (path.substringAfterLast('.', "").lowercase()) {
            "html" -> "text/html"
            "js", "mjs" -> "text/javascript"
            "css" -> "text/css"
            "json" -> "application/json"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "svg" -> "image/svg+xml"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            else -> "application/octet-stream"
        }

        fun text(status: Int, msg: String): WebResourceResponse = WebResourceResponse(
            "text/plain", "utf-8", status, reason(msg), mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(msg.toByteArray()),
        )

        /** Reason phrases must be non-empty ASCII. */
        fun reason(s: String) = s.replace(Regex("[^\\x20-\\x7E]"), "'").take(200).ifBlank { "Error" }
    }
}

/** Network for the page: GETs streamed through, other methods sent and stored. */
object Net {
    private val pool = Executors.newFixedThreadPool(4)
    private val stored = ConcurrentHashMap<String, Pair<HttpURLConnection, InputStream>>()

    fun open(
        url: String,
        method: String = "GET",
        headers: Map<String, String> = emptyMap(),
        body: ByteArray? = null,
        connectTimeoutMs: Int = 15_000,
        readTimeoutMs: Int = 120_000,
    ): HttpURLConnection {
        var target = url
        repeat(6) {
            val c = URL(target).openConnection() as HttpURLConnection
            c.instanceFollowRedirects = false
            c.connectTimeout = connectTimeoutMs
            c.readTimeout = readTimeoutMs
            c.requestMethod = method
            c.setRequestProperty("User-Agent", PlayerHost.USER_AGENT)
            for ((k, v) in headers) if (!k.equals("host", true)) c.setRequestProperty(k, v)
            if (body != null && method != "GET") {
                c.doOutput = true
                c.outputStream.use { it.write(body) }
            }
            val code = c.responseCode
            // Follow redirects ourselves (also http ↔ https, which HttpURLConnection won't).
            if (code in 300..399 && c.getHeaderField("Location") != null && method == "GET") {
                target = URL(URL(target), c.getHeaderField("Location")).toString()
                c.disconnect()
                return@repeat
            }
            return c
        }
        throw IOException("Too many redirects")
    }

    fun get(url: String, headersJson: String?): WebResourceResponse {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return WebHost.text(400, "Bad URL")
        val c = open(url, headers = parseHeaders(headersJson))
        return response(c)
    }

    fun response(c: HttpURLConnection): WebResourceResponse {
        // WebResourceResponse refuses 3xx codes: a redirect we couldn't follow is a failure.
        val code = c.responseCode.let { if (it in 300..399 || it < 200) 502 else it }
        val stream: InputStream = (if (code >= 400) c.errorStream else c.inputStream) ?: ByteArrayInputStream(ByteArray(0))
        val type = c.contentType?.substringBefore(';')?.trim()?.ifEmpty { null } ?: "application/octet-stream"
        val headers = mutableMapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-store")
        return WebResourceResponse(
            type, null, code, WebHost.reason(c.responseMessage ?: "OK"), headers,
            object : FilterInputStream(stream) {
                override fun close() {
                    try {
                        super.close()
                    } finally {
                        c.disconnect()
                    }
                }
            },
        )
    }

    /** A POST (or other) for the page; the answer is fetched from /proxy/r?id=. */
    fun request(activity: MainActivity, id: String, url: String, method: String, headersJson: String, body: String) {
        pool.execute {
            val ok = try {
                val c = open(url, method, parseHeaders(headersJson), body.toByteArray())
                stored[id] = c to ((if (c.responseCode >= 400) c.errorStream else c.inputStream) ?: ByteArrayInputStream(ByteArray(0)))
                null
            } catch (e: Exception) {
                friendly(e, url)
            }
            activity.js(activity.main, "window.__onyxNetDone&&window.__onyxNetDone(${JSONObject.quote(id)},${ok == null},${JSONObject.quote(ok ?: "")})")
        }
    }

    fun takeStored(id: String): WebResourceResponse {
        val (c, _) = stored.remove(id) ?: return WebHost.text(404, "Gone")
        return response(c)
    }

    private fun parseHeaders(json: String?): Map<String, String> {
        if (json.isNullOrEmpty()) return emptyMap()
        val o = JSONObject(json)
        return o.keys().asSequence().associateWith { o.getString(it) }
    }

    /** What went wrong, in words a person can act on (like electron/xtream.js networkError). */
    fun friendly(e: Exception, url: String?): String {
        val u = runCatching { Uri.parse(url) }.getOrNull()
        val host = u?.host ?: "the server"
        val port = u?.port?.takeIf { it > 0 } ?: if (u?.scheme == "https") 443 else 80
        return when (e) {
            is UnknownHostException -> "Can't find the server \"$host\". Check the server address, or the box may be offline."
            is ConnectException -> "$host refused the connection on port $port. Check the port in the server URL."
            is SocketTimeoutException -> "$host didn't answer on port $port. Check the server URL, or your internet connection."
            is SSLException -> "Secure connection to $host failed. Try http:// instead of https://."
            else -> "Couldn't connect to $host (${e.message ?: e.javaClass.simpleName})."
        }
    }
}

/**
 * Artwork and logos: fetched once, downscaled to the size the UI asks for, kept on disk.
 *   • GitHub raw files (the tv-logos channel logos) fall back to jsDelivr's CDN copy
 *     when GitHub fails or rate-limits (429) — electron/imagemirror.js has the same rule;
 *   • a copy older than [STALE_AFTER_MS] is served at once and refreshed in the background;
 *   • an image that failed isn't asked for again for [FAILED_RETRY_MS];
 *   • at most [MAX_FETCHES] downloads at a time, with short timeouts, so a grid of
 *     logos can't tie up every connection.
 */
object Images {
    private const val MAX_CACHE = 400L * 1024 * 1024
    private const val STALE_AFTER_MS = 30L * 24 * 3600 * 1000
    private const val FAILED_RETRY_MS = 6L * 3600 * 1000
    private const val MAX_FETCHES = 6
    private val fetches = java.util.concurrent.Semaphore(MAX_FETCHES)
    private val failed = ConcurrentHashMap<String, Long>()
    private val refreshing = ConcurrentHashMap.newKeySet<String>()
    private val background = Executors.newFixedThreadPool(2)
    private val RAW = Regex("^https://raw\\.githubusercontent\\.com/([^/]+)/([^/]+)/([^/]+)/(.+)$")

    /** The original, then the CDN copy of a GitHub raw file. */
    fun sources(url: String): List<String> {
        val m = RAW.matchEntire(url) ?: return listOf(url)
        val (owner, repo, ref, file) = m.destructured
        return listOf(url, "https://cdn.jsdelivr.net/gh/$owner/$repo@$ref/$file")
    }

    private fun dir(activity: MainActivity) = File(activity.cacheDir, "img").apply { mkdirs() }

    fun get(activity: MainActivity, src: String, width: Int): WebResourceResponse {
        if (!src.startsWith("http://") && !src.startsWith("https://")) return WebHost.text(400, "Bad URL")
        val w = width.coerceIn(32, 1920)
        val key = sha1("$w|$src")
        val file = File(dir(activity), key)
        if (!file.exists()) {
            failed[src]?.let { if (System.currentTimeMillis() - it < FAILED_RETRY_MS) return WebHost.text(404, "Image unavailable") }
            if (!fetchTo(src, w, file)) {
                failed[src] = System.currentTimeMillis()
                return WebHost.text(404, "Image unavailable")
            }
        } else {
            // Stale: serve this copy, fetch a fresh one for next time.
            if (System.currentTimeMillis() - file.lastModified() > STALE_AFTER_MS && refreshing.add(file.path)) {
                background.execute {
                    try {
                        if (!fetchTo(src, w, file)) file.setLastModified(System.currentTimeMillis())
                    } finally {
                        refreshing.remove(file.path)
                    }
                }
            }
        }
        val type = sniff(file)
        return WebResourceResponse(type, null, 200, "OK", mapOf("Cache-Control" to "max-age=604800"), file.inputStream())
    }

    /** Download (original, then mirror), downscale, write atomically. False if every source failed. */
    private fun fetchTo(src: String, width: Int, file: File): Boolean {
        fetches.acquire()
        try {
            for (url in sources(src)) {
                val bytes = try {
                    val c = Net.open(url, connectTimeoutMs = 8_000, readTimeoutMs = 20_000)
                    try {
                        if (c.responseCode !in 200..299) null else c.inputStream.use { it.readBytes() }
                    } finally {
                        c.disconnect()
                    }
                } catch (e: Exception) {
                    null
                } ?: continue
                val out = downscale(bytes, width) ?: bytes
                val tmp = File(file.path + ".tmp")
                tmp.writeBytes(out)
                tmp.renameTo(file)
                return true
            }
            return false
        } finally {
            fetches.release()
        }
    }

    private fun downscale(bytes: ByteArray, width: Int): ByteArray? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0) return null
        if (bounds.outWidth <= width) return bytes
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= width) sample *= 2
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val h = (decoded.height * width.toFloat() / decoded.width).toInt().coerceAtLeast(1)
        val scaled = if (decoded.width > width) Bitmap.createScaledBitmap(decoded, width, h, true) else decoded
        val out = java.io.ByteArrayOutputStream()
        // Logos keep their transparency (PNG); photos as JPEG.
        if (scaled.hasAlpha()) scaled.compress(Bitmap.CompressFormat.PNG, 100, out) else scaled.compress(Bitmap.CompressFormat.JPEG, 85, out)
        if (scaled !== decoded) scaled.recycle()
        decoded.recycle()
        return out.toByteArray()
    }

    private fun sniff(f: File): String {
        val head = ByteArray(12)
        f.inputStream().use { it.read(head) }
        return when {
            head[0] == 0x89.toByte() && head[1] == 'P'.code.toByte() -> "image/png"
            head[0] == 0xFF.toByte() && head[1] == 0xD8.toByte() -> "image/jpeg"
            head[0] == 'G'.code.toByte() && head[1] == 'I'.code.toByte() -> "image/gif"
            head[8] == 'W'.code.toByte() && head[9] == 'E'.code.toByte() -> "image/webp"
            head[0] == '<'.code.toByte() -> "image/svg+xml"
            else -> "application/octet-stream"
        }
    }

    fun clear(activity: MainActivity) {
        dir(activity).listFiles()?.forEach { it.delete() }
    }

    /** Keep the cache under its limit (oldest-used files go first). */
    fun prune(activity: MainActivity) {
        val files = dir(activity).listFiles()?.sortedBy { it.lastModified() } ?: return
        var total = files.sumOf { it.length() }
        for (f in files) {
            if (total <= MAX_CACHE) break
            total -= f.length()
            f.delete()
        }
    }

    private fun sha1(s: String): String = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
}
