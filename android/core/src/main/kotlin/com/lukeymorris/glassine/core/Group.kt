package com.lukeymorris.glassine.core

import kotlinx.serialization.Serializable
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.zip.Deflater
import java.util.zip.DeflaterOutputStream
import java.util.zip.Inflater
import java.util.zip.InflaterInputStream
import kotlin.math.max
import kotlin.math.min

// Sync: every device keeps the whole log, and they keep in step through the user's own website (docs/sync.md).
// The same is in server/src/sync/group.js and, with iCloud too, in the iPhone app's Group.swift. Here is what's asked
// for and when; the app brings the website and the storage.

/** What a device that already syncs shows as a code. It opens the user's log, so it isn't kept anywhere. */
@Serializable
data class JoinLink(val url: String, val key: String, val secret: String, /** The device that showed it. */ val from: String, /** The box where the first file of the one that uses it goes. */ val door: String) {
    val text get() = "glassine://share?" + listOf("v" to "1", "u" to url, "k" to key, "s" to secret, "f" to from, "d" to door).joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, "UTF-8")}" }
    internal val web get() = GroupState.Web(url, key, secret)

    companion object {
        fun parse(text: String): JoinLink? {
            val u = runCatching { URI(text.trim()) }.getOrNull() ?: return null
            if (u.scheme != "glassine" || u.host != "share") return null
            val q = (u.rawQuery ?: "").split("&").mapNotNull { p -> p.split("=", limit = 2).takeIf { it.size == 2 }?.let { it[0] to runCatching { URLDecoder.decode(it[1], "UTF-8") }.getOrDefault("") } }.toMap()
            fun hex(k: String, n: IntRange) = q[k]?.takeIf { v -> v.length in n && v.all { it in "0123456789abcdef" } }
            if (q["v"] != "1") return null
            return JoinLink(q["u"]?.takeIf { it.startsWith("https://") } ?: return null, hex("k", 32..64) ?: return null, hex("s", 64..64) ?: return null, hex("f", 32..32) ?: return null, hex("d", 32..32) ?: return null)
        }
    }
}

/** What a device keeps about Sync, apart from the notebook and the records. */
@Serializable
data class GroupState(
    val device: String = Ids.make(),
    val web: Web? = null,
    val invites: List<Invite> = emptyList(),
    /** Photos this device left on the website. */
    val left: List<String> = emptyList(),
    /** The first file still has to go behind this door. */
    val door: String? = null,
    /** This device's file, as text. */
    val log: String? = null,
) {
    @Serializable data class Web(val url: String, val key: String, val secret: String) { val host: String get() = runCatching { URI(url).host }.getOrNull() ?: url }
    @Serializable data class Invite(val door: String, val at: Long)
    val isOn get() = web != null
}

/** The user's website. Boxes are named and sealed with a token. */
interface Mailbox {
    class Got(val data: ByteArray, val tag: String)
    /** Null when it isn't there, or is still the one with the tag [seen]. */
    suspend fun get(file: String, token: String, seen: String = ""): Got?
    suspend fun put(data: ByteArray, file: String, token: String)
    suspend fun delete(files: List<String>, token: String)
    suspend fun empty(token: String)
    /** How many more requests it can take now. */
    val room: Int
}

/** The app, which keeps the notebook, the state and the photos. */
interface GroupHost {
    val deviceName: String
    /** The notebook itself, to read. */
    val notes: Notebook
    /** Changes the notebook and saves it. */
    fun <T> write(body: Notebook.() -> T): T
    fun keep(state: GroupState)
    fun mailbox(web: GroupState.Web): Mailbox
    fun hasPhoto(file: String): Boolean
    suspend fun photo(file: String): ByteArray?
    suspend fun savePhoto(data: ByteArray, file: String)
    fun discard(files: List<String>)
    /** Before two logs are joined. */
    fun backUp()
}

class GroupError(message: String) : Exception(message)

/** Used on one thread only. */
class Group(state: GroupState?, private val host: GroupHost, private val now: () -> Long = System::currentTimeMillis) {
    /** What's there already, to show before joining. */
    data class Look(val devices: List<String>, val rolls: Int, val shots: Int, val link: JoinLink)
    data class Peer(val id: String, val name: String?, val isThis: Boolean, val seen: Long?)
    private class Other(val tag: String?, val at: Long?, val photos: Set<String>, val up: Set<String>)

    var state = state?.copy(log = null) ?: GroupState()
        private set
    private var log = SharedLog(this.state.device, host.deviceName).also { l -> state?.log?.let { runCatching { l.join(SharedLog.File.read(it)) } } }
    private var others = mapOf<String, Other>()
    private var sent: String? = null
    private var busy = false
    private var last = 0L
    private var quiet = 0
    private var dirty = true
    // What was written down last, and kept last, so a round without news costs nothing.
    private var noted: Notebook? = null
    private var kept: GroupState? = null
    var checked: Long? = null
        private set

    private fun save() { kept = state; host.keep(state.copy(log = log.file(now()).json())) }
    val peers get() = log.devices.filter { !it.value.isGone }.map { (id, d) -> Peer(id, d.name, id == log.device, others[id]?.at) }.sortedWith(compareBy({ !it.isThis }, { it.name ?: "" }, { it.id }))

    // Turning it on and off

    suspend fun look(link: JoinLink): Look {
        val l = SharedLog("look", "")
        for (f in readWeb(link)) l.join(f)
        val items = l.view().items.values
        return Look(l.devices.values.filter { !it.isGone }.map { it.name ?: "A device" }.sorted(), items.count { it.t == "roll" }, items.count { it.t == "frame" }, link)
    }

    /** Joins the others. A phone that's paired with a computer takes the computer's log over from them, so that computer has to be there. */
    suspend fun turnOn(link: JoinLink) {
        if (state.web != null && state.web?.secret != link.secret) throw GroupError("This device already syncs through a website. Turn that off first.")
        val files = readWeb(link) // first, so nothing has changed if that doesn't work
        if (files.isEmpty()) throw GroupError("The other device hasn't left its log there yet. Open Glassine on it and try again.")
        val joined = log.copy()
        for (f in files) joined.join(f)
        if (!state.isOn) {
            host.backUp()
            val n = host.notes
            if (n.home != null && n.syncedAt != null) {
                val known = joined.file().items.keys
                if (joined.devices.values.none { it.pair == n.home && !it.isGone } || n.synced.shot.any { r -> r.shots.any { it.clientId !in known } }) {
                    throw GroupError("Turn on Sync on your computer first, in Settings, and wait a minute. This device gets its log from there.")
                }
                if (!host.write { leaveForSharing() }) throw GroupError("Your computer doesn't have everything from this device yet. Sync with it once on the same Wi-Fi, then try again.")
            }
        }
        state = state.copy(web = link.web, door = link.door)
        host.write { startSharing() }
        present()
        if (log.isEmpty && host.notes.uids?.isNotEmpty() == true) {
            // A notebook that was in the log before, on a phone that has lost its records. The records know better.
            for (f in files) log.join(f)
            host.write { note(log, now(), onlyNew = true) }
        } else {
            note()
            for (f in files) log.join(f)
        }
        write()
        dirty = true
        save()
        round()
    }

    /** The log stays on every device. */
    suspend fun turnOff() {
        note()
        val d = log.devices[log.device] ?: Device()
        log.devices += log.device to d.copy(name = host.deviceName, left = max(now(), (d.added ?: 0) + 1))
        dirty = true
        runCatching { leave() } // so the others know
        state.web?.let { w -> if (state.left.isNotEmpty()) runCatching { host.mailbox(w).delete(state.left.map { "photo-$it" }, token(w.secret, log.device)) } }
        stopped()
    }
    private fun stopped() {
        state = GroupState(state.device)
        host.write { stopSharing() }
        others = emptyMap()
        sent = null
        dirty = true
        save()
    }

    /** A code for another device. It works once, for a day. */
    suspend fun invite(): JoinLink {
        val web = state.web ?: throw GroupError("Turn on Sync first.")
        round() // what the code leads to has to be there
        val door = Ids.make()
        state = state.copy(invites = (state.invites + GroupState.Invite(door, now())).takeLast(5))
        save()
        return JoinLink(web.url, web.key, web.secret, log.device, door)
    }
    /** For a device that's lost or not used any more. */
    fun remove(id: String) {
        val d = log.devices[id] ?: return
        if (id == log.device) return
        log.devices += id to d.copy(left = max(now(), (d.added ?: 0) + 1))
        dirty = true
        save()
    }
    private fun present() {
        val old = log.devices[log.device]
        if (old != null && !old.isGone && old.name == host.deviceName && old.web == 1) return
        log.devices += log.device to Device(host.deviceName, max(now(), max(old?.added ?: 0, old?.left ?: 0) + 1), web = 1)
        dirty = true
        kept = null
    }

    // Running

    /** Writes down what was changed here. Call it soon after a change, so it gets the time it was made. */
    fun note() {
        if (!host.notes.sharing || host.notes == noted) return
        if (host.write { note(log, now()) }) { dirty = true; save() }
        noted = host.notes.copy()
    }
    private fun write() { host.discard(host.write { write(log) }); noted = null; note() } // and what was settled

    /** Whether it's time to ask the website again. Web hosts can block an address that asks about ten times in three minutes. */
    fun due(at: Long = now()): Boolean {
        val since = at - last
        return since >= min(60_000L shl min(quiet, 3), 300_000) || (since >= 20_000 && dirty)
    }

    /** Collects what others left, and leaves what's here. Skipped while one is running. */
    suspend fun round() {
        if (busy || !state.isOn) return
        busy = true
        try { once() } finally { busy = false }
    }
    private suspend fun once() {
        var wrong: Exception? = null
        suspend fun attempt(what: suspend () -> Unit) { try { what() } catch (e: kotlin.coroutines.cancellation.CancellationException) { throw e } catch (e: Exception) { wrong = wrong ?: e } }
        note()
        present()
        last = now()
        quiet++
        attempt { collect() }
        if (log.devices[log.device]?.isGone == true) { stopped(); return } // removed on another device
        attempt { leave() }
        attempt { photos() }
        if (state != kept) save()
        wrong?.let { throw it }
        checked = now()
    }

    private fun take(f: SharedLog.File, tag: String? = null) {
        note()
        val news = try { log.join(f) } catch (_: NewerVersion) { throw GroupError("Another device has a newer Glassine. Update this one to keep syncing.") }
        if (news) { write(); dirty = true; quiet = 0; save() }
        others = others + (f.device to Other(tag ?: others[f.device]?.tag, f.at, f.photos.toSet(), f.up.toSet()))
    }

    // This device's file

    private class Picture(val cid: String, val file: String, val here: Boolean)
    private val pictures get() = host.notes.photos.map { (cid, p) -> Picture(cid, p.file, host.hasPhoto(p.file)) }.sortedBy { it.file }

    private suspend fun leave() {
        val web = state.web ?: return
        if (!dirty && sent != null && state.door == null) return
        val f = log.file(now()).with(pictures.filter { it.here }.map { it.file }, state.left.sorted())
        val print = f.with(f.photos, f.up, at = null).json()
        val data = pack(f.json())
        state.door?.let { host.mailbox(web).put(data, "computer", token(web.secret, it)); state = state.copy(door = null) }
        if (sent != print) { host.mailbox(web).put(data, "computer", token(web.secret, log.device)); sent = print }
        dirty = false
    }

    // The website

    /** The others on the website. */
    private fun peers(log: SharedLog) = log.devices.filter { (id, d) -> id != log.device && d.web == 1 && !d.isGone }.keys.sorted()

    private suspend fun collect() {
        val web = state.web ?: return
        val box = host.mailbox(web)
        for (id in peers(log)) box.get("computer", token(web.secret, id), others[id]?.tag ?: "")?.let { take(open(it.data), it.tag) }
        for (i in state.invites) {
            if (i.at < now() - 86_400_000) { state = state.copy(invites = state.invites - i); continue }
            val got = box.get("computer", token(web.secret, i.door)) ?: continue
            take(open(got.data))
            state = state.copy(invites = state.invites - i)
            box.empty(token(web.secret, i.door))
        }
    }
    /** Everyone's files, starting from the device that showed the code. */
    private suspend fun readWeb(link: JoinLink): List<SharedLog.File> {
        val box = host.mailbox(link.web)
        val l = SharedLog("look", "")
        val files = mutableListOf<SharedLog.File>()
        val asked = mutableSetOf<String>()
        var next = listOf(link.from)
        while (next.isNotEmpty()) {
            for (id in next) {
                asked += id
                val f = open((box.get("computer", token(link.secret, id)) ?: continue).data)
                files += f
                try { l.join(f) } catch (_: NewerVersion) { throw GroupError("Another device has a newer Glassine. Update this one first.") }
            }
            next = peers(l) - asked
        }
        return files
    }
    /** Photos aren't kept on the website: whoever took one leaves it until the others have it. */
    private suspend fun photos() {
        val web = state.web ?: return
        val box = host.mailbox(web)
        val ids = peers(log)
        val all = pictures
        val me = token(web.secret, log.device)
        var n = 3
        for (p in all) {
            if (p.here) continue
            val from = ids.firstOrNull { p.file in (others[it]?.up ?: emptySet()) } ?: continue
            if (n-- <= 0 || box.room <= 1) break
            box.get("photo-${p.file}", token(web.secret, from))?.let { host.savePhoto(it.data, p.file); dirty = true }
        }
        n = 3
        fun lacking(file: String) = ids.any { id -> others[id]?.let { file !in it.photos } ?: false }
        val by = log.file().items
        for (p in all) {
            if (!p.here || p.file in state.left || !lacking(p.file)) continue
            // The device that took it sends it, or the first that has it when that one is gone.
            fun has(id: String) = id == log.device || (id in ids && p.file in (others[id]?.photos ?: emptySet()))
            val took = by[p.cid]?.s?.firstOrNull { "photo" in it.fields }?.by ?: ""
            if ((if (has(took)) took else (ids.filter(::has) + log.device).min()) != log.device) continue
            if (n-- <= 0 || box.room <= 1) { dirty = true; break }
            box.put(host.photo(p.file) ?: continue, "photo-${p.file}", me)
            state = state.copy(left = state.left + p.file)
            dirty = true
        }
        val named = all.map { it.file }.toSet()
        val done = state.left.filter { it !in named || !lacking(it) }.take(40)
        if (done.isNotEmpty()) {
            box.delete(done.map { "photo-$it" }, me)
            state = state.copy(left = state.left - done.toSet())
            dirty = true
        }
    }

    companion object {
        internal fun token(secret: String, device: String) = "$secret:$device"
        private fun open(data: ByteArray) = try { SharedLog.File.read(unpack(data)) } catch (_: Exception) { throw GroupError("What another device left can't be read. Update Glassine on every device.") }
        internal fun pack(text: String): ByteArray = ByteArrayOutputStream().also { out -> DeflaterOutputStream(out, Deflater(Deflater.DEFAULT_COMPRESSION, true)).use { it.write(text.toByteArray()) } }.toByteArray()
        internal fun unpack(data: ByteArray): String = String(InflaterInputStream(data.inputStream(), Inflater(true)).readBytes())
    }
}
