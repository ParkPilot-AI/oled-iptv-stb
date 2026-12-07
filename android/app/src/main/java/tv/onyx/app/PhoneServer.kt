package tv.onyx.app

import android.util.Log
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * "Type it on your phone": a tiny web server on the home network while the
 * playlist form or Settings → API keys from your phone is open. The page decides
 * every answer (src/android/backend.js, electron/phonelogin.js); this only moves
 * the bytes. One-use random paths, small bodies, no files served.
 */
object PhoneServer {
    private const val TAG = "ONYX-phone"
    private const val MAX_BODY = 16 * 1024
    private val pool = Executors.newCachedThreadPool()
    private val seq = AtomicInteger()
    private val waiting = ConcurrentHashMap<String, Pair<CountDownLatch, Array<Any?>>>()
    @Volatile private var server: ServerSocket? = null

    /** → {"ip","port"} or {"error"}. */
    @Synchronized
    fun start(activity: MainActivity): String {
        val ip = lanAddress() ?: return JSONObject().put("error", "Not connected to a network").toString()
        val s = server ?: ServerSocket(0).also { ss ->
            server = ss
            pool.execute {
                while (!ss.isClosed) {
                    val sock = try {
                        ss.accept()
                    } catch (e: Exception) {
                        break
                    }
                    pool.execute { serve(activity, sock) }
                }
            }
        }
        return JSONObject().put("ip", ip).put("port", s.localPort).toString()
    }

    @Synchronized
    fun stop() {
        try {
            server?.close()
        } catch (_: Exception) {
        }
        server = null
    }

    /** The page's answer to one request. */
    fun reply(id: String, code: Int, html: String) {
        val (latch, slot) = waiting[id] ?: return
        slot[0] = code
        slot[1] = html
        latch.countDown()
    }

    private fun serve(activity: MainActivity, sock: Socket) = sock.use {
        try {
            sock.soTimeout = 10_000
            val input = BufferedInputStream(sock.getInputStream())
            val head = readHead(input) ?: return@use
            val lines = head.split("\r\n")
            val parts = lines.first().split(" ")
            if (parts.size < 2) return@use
            val method = parts[0]
            val path = parts[1].substringBefore('?')
            val length = lines.drop(1).firstOrNull { it.startsWith("content-length:", true) }
                ?.substringAfter(':')?.trim()?.toIntOrNull() ?: 0
            val body = if (length in 1..MAX_BODY) String(readN(input, length)) else ""

            val id = "p${seq.incrementAndGet()}"
            val latch = CountDownLatch(1)
            val slot = arrayOfNulls<Any?>(2)
            waiting[id] = latch to slot
            activity.js(
                activity.main,
                "window.__onyxPhone&&window.__onyxPhone(${JSONObject.quote(id)},${JSONObject.quote(method)},${JSONObject.quote(path)},${JSONObject.quote(body)})",
            )
            val answered = latch.await(8, TimeUnit.SECONDS)
            waiting.remove(id)
            val code = if (answered) slot[0] as Int else 503
            val html = if (answered) slot[1] as String else "<p>The TV didn't answer. Try again.</p>"
            val bytes = html.toByteArray()
            val reason = when (code) { 200 -> "OK"; 400 -> "Bad Request"; 404 -> "Not Found"; 405 -> "Method Not Allowed"; else -> "Error" }
            val out = sock.getOutputStream()
            out.write(
                ("HTTP/1.1 $code $reason\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: ${bytes.size}\r\n" +
                    "Cache-Control: no-store\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n").toByteArray(),
            )
            out.write(bytes)
            out.flush()
        } catch (e: Exception) {
            Log.w(TAG, "request failed", e)
        }
    }

    private fun readHead(input: BufferedInputStream): String? {
        val buf = ByteArrayOutputStream()
        var last4 = 0
        while (buf.size() < 16 * 1024) {
            val b = input.read()
            if (b < 0) return null
            buf.write(b)
            last4 = (last4 shl 8) or b
            if (last4 == 0x0D0A0D0A) return buf.toString("ISO-8859-1").trimEnd()
        }
        return null
    }

    private fun readN(input: BufferedInputStream, n: Int): ByteArray {
        val out = ByteArray(n)
        var off = 0
        while (off < n) {
            val r = input.read(out, off, n - off)
            if (r < 0) break
            off += r
        }
        return if (off == n) out else out.copyOf(off)
    }

    /** The TV's address on the home network (private IPv4 first). */
    private fun lanAddress(): String? {
        val all = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList() }
            .filterIsInstance<Inet4Address>()
        return (all.firstOrNull { it.isSiteLocalAddress } ?: all.firstOrNull())?.hostAddress
    }
}
