package com.lukeymorris.glassine

import com.lukeymorris.glassine.core.Answer
import com.lukeymorris.glassine.core.CloudBox
import com.lukeymorris.glassine.core.Letter
import com.lukeymorris.glassine.core.Mailbox
import com.lukeymorris.glassine.core.Relay
import com.lukeymorris.glassine.core.Wire
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.math.max
import kotlin.math.min

/**
 * Leaves and collects messages on the user's own website (relay/glassine-relay.php), for when the computer
 * can't be reached. The website only ever sees encrypted data: the key comes from the pairing token.
 */
class CloudClient(val relay: Relay, token: String, private val site: Website = Website(relay)) {
    private val box = CloudBox(token)
    private var seen = ""            // the computer's message that was read last
    private var left: Letter? = null // what's waiting there from this phone
    private val files = mutableSetOf<String>()

    /** The computer's message, if there's one that hasn't been read. */
    suspend fun collect(): Answer? {
        val r = send("get", "computer", mapOf("seen" to seen))
        if (r.status == 404) {
            if (seen.isNotEmpty()) { seen = ""; left = null; files.clear() } // the website lost its files, so leave ours again
            return null
        }
        if (r.status != 200) return null
        val a = runCatching { Wire.answer(String(box.open(r.body, "computer"))) }.getOrNull()
            ?: throw SyncError.Failed("The message from your computer can't be read. Sync once on the same Wi-Fi, and update both apps.")
        seen = r.header("X-Glassine-Tag") ?: ""
        return a
    }

    /**
     * Leaves everything the computer hasn't answered. The message only lists photos that are already there, so it goes
     * first without the new ones, and again once they've followed.
     */
    suspend fun leave(letter: Letter, photo: suspend (String) -> ByteArray?) {
        if (letter == left || (letter.isEmpty && left == null)) return
        val new = letter.photos.filter { it.file !in files }
        if (new.isNotEmpty()) {
            val first = letter.copy(photos = letter.photos - new.toSet())
            if (first != left && !first.isEmpty) put(first)
        }
        for ((i, p) in new.withIndex()) {
            val data = photo(p.file) ?: continue
            if (i > 0) delay(1000)
            send("put", "photo-${p.file}", body = box.seal(data, "photo-${p.file}"))
            files += p.file
        }
        put(letter)
    }
    private suspend fun put(letter: Letter) {
        send("put", "phone", body = box.seal(letter.encoded().toByteArray(), "phone"))
        left = letter
    }

    private suspend fun send(what: String, file: String, extra: Map<String, String> = emptyMap(), body: ByteArray? = null) = site.send(what, box.id, file, extra, body)
}

/** Requests to the file on the user's website, not too many at a time. */
class Website(private val relay: Relay, private val limit: Int = 8, private val now: () -> Long = System::currentTimeMillis, private val open: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection }) {
    private var resumeAt = 0L        // web hosts turn away anyone who asks too often
    private var strikes = 0
    private var asked = listOf<Long>()

    /** How many more requests fit. Logging a roll would otherwise ask once per frame, and some hosts block after about ten in three minutes. */
    val room: Int get() {
        asked = asked.filter { it >= now() - 180_000 }
        return if (now() >= resumeAt) limit - asked.size else 0
    }

    suspend fun send(what: String, box: String, file: String, extra: Map<String, String> = emptyMap(), body: ByteArray? = null): Reply {
        if (room <= 0) throw SyncError.Busy()
        asked = asked + now()
        if (!relay.url.startsWith("https://")) throw SyncError.Failed("The address of your website isn't secure. Set it up again on your computer.")
        val query = (mapOf("do" to what, "box" to box, "file" to file) + extra).entries.joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, "UTF-8")}" }
        val r = withContext(Dispatchers.IO) {
            try {
                val c = open(URL(relay.url + (if ("?" in relay.url) "&" else "?") + query))
                c.connectTimeout = 30_000
                c.readTimeout = 30_000
                c.exchange(if (body == null) "GET" else "POST", body, "application/octet-stream", mapOf("X-Glassine-Key" to relay.key, "User-Agent" to "Glassine"))
            } catch (_: IOException) { throw SyncError.Unreachable() }
        }
        // The web host's own limit, so it comes without our header. Wait longer each time, up to 15 minutes.
        if (r.status == 429 || r.status == 503) {
            val wanted = r.header("Retry-After")?.toLongOrNull() ?: 0
            resumeAt = now() + min(max(wanted, 300L shl strikes), 900) * 1000
            strikes = min(strikes + 1, 2)
            throw SyncError.Busy()
        }
        if (r.header("X-Glassine") != "relay") throw SyncError.Failed("The Glassine file is missing from ${relay.host}. Check it in Glassine on your computer.")
        if (r.status >= 400 && r.status != 404) throw SyncError.Failed(Wire.error(r.text) ?: "${relay.host} answered with an error (${r.status}).")
        strikes = 0
        return r
    }
}

/** Boxes on the user's website, for devices that share one log. Everything in them is sealed first. */
class WebMailbox(private val site: Website) : Mailbox {
    override suspend fun get(file: String, token: String, seen: String): Mailbox.Got? {
        val box = CloudBox(token)
        val r = site.send("get", box.id, file, mapOf("seen" to seen))
        if (r.status != 200) return null
        val plain = runCatching { box.open(r.body, file) }.getOrNull() ?: throw SyncError.Failed("What another device left on your website can't be read. Update Glassine on every device.")
        return Mailbox.Got(plain, r.header("X-Glassine-Tag") ?: "")
    }
    override suspend fun put(data: ByteArray, file: String, token: String) { val box = CloudBox(token); site.send("put", box.id, file, body = box.seal(data, file)) }
    override suspend fun delete(files: List<String>, token: String) { site.send("delete", CloudBox(token).id, files.joinToString(","), body = ByteArray(0)) }
    override suspend fun empty(token: String) { site.send("empty", CloudBox(token).id, "", body = ByteArray(0)) }
    override val room get() = site.room
}
