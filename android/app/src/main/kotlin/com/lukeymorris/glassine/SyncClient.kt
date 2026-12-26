package com.lukeymorris.glassine

import android.annotation.SuppressLint
import com.lukeymorris.glassine.core.Change
import com.lukeymorris.glassine.core.Computer
import com.lukeymorris.glassine.core.Library
import com.lukeymorris.glassine.core.Paired
import com.lukeymorris.glassine.core.PushResult
import com.lukeymorris.glassine.core.Sheet
import com.lukeymorris.glassine.core.SheetBook
import com.lukeymorris.glassine.core.SheetChange
import com.lukeymorris.glassine.core.SheetRoll
import com.lukeymorris.glassine.core.Wire
import com.lukeymorris.glassine.core.fingerprint
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

sealed class SyncError(message: String) : Exception(message) {
    class Refused(message: String) : SyncError(message)
    class Failed(message: String) : SyncError(message)
    class Unreachable : SyncError("Your computer didn't answer. Check that Glassine is open there and both are on the same Wi-Fi.")
    class Busy : SyncError("Your website only takes so many requests at a time. Glassine will try again in a few minutes.")
}

fun explain(e: Exception) = if (e is SyncError) e.message!! else "Something went wrong. (${e.message ?: e.javaClass.simpleName})"

class Reply(val status: Int, val body: ByteArray, private val headers: (String) -> String?) {
    val text get() = String(body)
    fun header(name: String) = headers(name)
}

/** One request, start to finish. Throws IOException when nobody answers. */
fun HttpURLConnection.exchange(method: String, body: ByteArray?, type: String, headers: Map<String, String>): Reply = try {
    requestMethod = method
    useCaches = false
    instanceFollowRedirects = false // the secrets in the headers are for this address only
    for ((k, v) in headers) setRequestProperty(k, v)
    if (body != null) {
        doOutput = true
        setRequestProperty("Content-Type", type)
        setFixedLengthStreamingMode(body.size)
        outputStream.use { it.write(body) }
    }
    val status = responseCode
    val stream = if (status >= 400) errorStream else inputStream
    Reply(status, stream?.use { it.readBytes() } ?: ByteArray(0), ::getHeaderField)
} finally { disconnect() }

/** Talks to the desktop app over HTTPS, and only to the computer whose certificate was in the pairing code. */
class SyncClient(private val computer: Computer, private val token: String?, private val open: (URL) -> HttpURLConnection) {
    private val pin = Pin(computer.fingerprint)
    private val sockets = SSLContext.getInstance("TLS").apply { init(null, arrayOf(pin), null) }.socketFactory
    private var host: String? = null

    suspend fun pair(code: String, name: String): Paired {
        val body = JsonObject(mapOf("code" to JsonPrimitive(code), "name" to JsonPrimitive(name)))
        return Wire.json.decodeFromString(send("POST", "/sync/pair", body.toString().toByteArray()).text)
    }
    /** Finds the computer without waiting long, for when there's another way to sync. */
    suspend fun find() { send("GET", "/sync/state", wait = 3000) }
    suspend fun state(): Library = Wire.library(send("GET", "/sync/state").text)
    suspend fun push(changes: List<Change>): List<PushResult> = Wire.results(send("POST", "/sync/push", Wire.push(changes).toByteArray()).text)
    suspend fun upload(jpeg: ByteArray, clientId: String) { send("PUT", "/sync/photos/$clientId", jpeg, "image/jpeg") }

    suspend fun sheets(): List<SheetRoll> = Wire.sheets(send("GET", "/sync/sheets").text)
    suspend fun sheet(id: Int): Sheet = Wire.json.decodeFromString(send("GET", "/sync/sheets/$id").text)
    suspend fun pushSheets(changes: List<SheetChange>): List<PushResult> = Wire.results(send("POST", "/sync/push", SheetBook.message(changes).toByteArray()).text)
    /** A smaller copy of a scan. The computer may have to make it first, which takes a while for a large file. */
    suspend fun scan(id: Int, large: Boolean): ByteArray = send("GET", "/sync/scans/$id${if (large) "?size=large" else ""}", answer = 60_000).body

    /** Tries each of the computer's addresses until one answers, then stays with it. */
    private suspend fun send(method: String, path: String, body: ByteArray? = null, type: String = "application/json", wait: Int = 8000, answer: Int = wait): Reply = withContext(Dispatchers.IO) {
        for (h in host?.let(::listOf) ?: computer.hosts) {
            val reply = try {
                val c = open(URL(computer.url(h, path))) as HttpsURLConnection
                c.sslSocketFactory = sockets
                c.hostnameVerifier = pin
                c.connectTimeout = wait
                c.readTimeout = answer
                c.exchange(method, body, type, token?.let { mapOf("Authorization" to "Bearer $it") } ?: emptyMap())
            } catch (_: IOException) { continue } // including another computer at this address, with its own certificate
            host = h
            if (reply.status in 200..299) return@withContext reply
            val why = Wire.error(reply.text) ?: "Your computer answered with an error (${reply.status})."
            throw when {
                reply.status == 401 -> SyncError.Failed("This device isn't paired with Glassine any more. Forget the computer here, then pair again.")
                reply.status < 500 -> SyncError.Refused(why)
                else -> SyncError.Failed(why)
            }
        }
        throw SyncError.Unreachable()
    }
}

/** The certificate is the computer's own, so what matters is its fingerprint, not who signed it or its name. */
@SuppressLint("CustomX509TrustManager")
private class Pin(private val fingerprint: String) : X509TrustManager, HostnameVerifier {
    override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String?) {
        if (chain.isEmpty() || fingerprint(chain[0].encoded) != fingerprint) throw CertificateException("Another computer answered")
    }
    override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String?) = throw CertificateException("Not a server")
    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    override fun verify(hostname: String?, session: javax.net.ssl.SSLSession) = runCatching { fingerprint(session.peerCertificates[0].encoded) == fingerprint }.getOrDefault(false)
}
