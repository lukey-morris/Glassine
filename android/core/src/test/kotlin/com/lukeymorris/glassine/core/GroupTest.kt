package com.lukeymorris.glassine.core

import kotlinx.serialization.encodeToString
import java.time.Instant
import java.time.LocalDateTime
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import kotlin.test.*

/** Nothing here really waits. */
private fun play(block: suspend () -> Unit) {
    var r: Result<Unit>? = null
    block.startCoroutine(Continuation(EmptyCoroutineContext) { r = it })
    r!!.getOrThrow()
}

/** The website, which isn't asked too often. */
class TestWebsite : Mailbox {
    val boxes = mutableMapOf<String, MutableMap<String, ByteArray>>()
    private var asked = 0
    private var limit = 1_000_000
    fun allow(n: Int) { limit = n; asked = 0 }
    private fun ask() { if (++asked > limit) throw GroupError("busy") }
    override suspend fun get(file: String, token: String, seen: String): Mailbox.Got? {
        ask()
        val d = boxes[token]?.get(file) ?: return null
        val tag = "${d.contentHashCode()}"
        return if (tag == seen) null else Mailbox.Got(d, tag)
    }
    override suspend fun put(data: ByteArray, file: String, token: String) { ask(); boxes.getOrPut(token) { mutableMapOf() }[file] = data }
    override suspend fun delete(files: List<String>, token: String) { ask(); for (f in files) boxes[token]?.remove(f) }
    override suspend fun empty(token: String) { ask(); boxes.remove(token) }
    override val room get() = limit - asked
    val photos get() = boxes.values.sumOf { b -> b.keys.count { it.startsWith("photo-") } }
}

class TestPhone(override val deviceName: String, private val site: TestWebsite, private val clock: () -> Long = System::currentTimeMillis) : GroupHost {
    var notebook = Notebook().apply { start() }
    var saved: GroupState? = null
    val files = mutableMapOf<String, String>()
    var backups = 0
    var group = Group(null, this, clock)
    override val notes get() = notebook
    override fun <T> write(body: Notebook.() -> T) = notebook.body()
    override fun keep(state: GroupState) { saved = state }
    override fun mailbox(web: GroupState.Web) = site
    override fun hasPhoto(file: String) = file in files
    override suspend fun photo(file: String) = files[file]?.toByteArray()
    override suspend fun savePhoto(data: ByteArray, file: String) { files[file] = String(data) }
    override fun discard(files: List<String>) { this.files -= files.toSet() }
    override fun backUp() { backups++ }
    /** Closed and opened again. */
    fun reopen(state: GroupState? = Wire.json.decodeFromString(Wire.json.encodeToString(saved!!))) { group = Group(state, this, clock) }
    /** The computer sets the website up. Here the first device already has it. */
    fun first(web: GroupState.Web) = apply { notebook.startSharing(); reopen(GroupState(web = web)) }

    fun fill(film: String) = apply {
        val at = LocalDateTime.now()
        val cam = notebook.addCamera("Leica M4", "35mm", null, "", false)
        val stock = notebook.film(Film.all.first { it.title == film })
        notebook.purchase(null, stock, "35mm", 36, 1, 1, null, null, null, true, at)
        notebook.load(notebook.library.inStock[0], notebook.library.camera(cam)!!, 400, at)
        shoot()
    }
    fun shoot() { notebook.quickShot(notebook.library.loaded[0].id, emptyMap(), LocalDateTime.now(), null, null) }
    fun snap() {
        val name = "${Ids.make()}.jpg"
        files[name] = name
        notebook.setPhoto(name, notebook.library.loaded[0].shots.last().clientId)?.let { files -= it }
    }
    val rolls get() = notebook.library.shot.size
    val shots get() = notebook.library.shot.flatMap { r -> r.shots.map { it.clientId } }.toSet()
}

class GroupTest {
    private val web = GroupState.Web("https://example.com/glassine-relay.php", "a".repeat(48), "b".repeat(64))
    private suspend fun settle(vararg all: TestPhone) { repeat(4) { for (p in all) p.group.round() } }
    private suspend fun fails(with: String = "", what: suspend () -> Unit) { val e = try { what(); null } catch (e: GroupError) { e }; assertTrue(with in assertNotNull(e).message!!, e.message) }

    @Test fun byWebsite() = play {
        val site = TestWebsite()
        val a = TestPhone("Android", site).first(web).fill("Ilford HP5 Plus"); a.snap()
        val b = TestPhone("Pixel", site).fill("Kodak Portra 400")
        val link = a.group.invite()
        assertEquals(link, JoinLink.parse(link.text))
        for (bad in listOf("glassine://pair?v=1", link.text.replace("https", "http"), link.text.replace("v=1", "v=2"), "x")) assertNull(JoinLink.parse(bad), bad)
        fails { b.group.turnOn(link.copy(secret = "c".repeat(64))) }
        assertFalse(b.notebook.sharing)
        val look = b.group.look(link)
        assertEquals(listOf(1, 1, 1), listOf(look.rolls, look.shots, b.rolls))
        assertEquals(listOf("Android"), look.devices)
        b.group.turnOn(link)
        assertEquals(listOf(2, 1), listOf(b.rolls, b.backups))
        settle(a, b)
        assertEquals(a.shots, b.shots)
        assertEquals(a.files, b.files)
        assertEquals(1, a.files.size)
        assertEquals(0, site.photos, "off the website once it has arrived")
        assertEquals(listOf<String?>("Android", "Pixel"), a.group.peers.map { it.name })
        assertNotNull(a.group.peers[1].seen)

        // The third joins from the second, and the first is closed and opened again.
        val c = TestPhone("Tablet", site)
        c.group.turnOn(b.group.invite())
        a.reopen()
        settle(a, b, c)
        assertEquals(a.shots, c.shots)
        assertEquals(a.files, c.files)

        // A new photo replaces the old one everywhere.
        a.snap(); settle(a, b, c); a.snap(); settle(a, b, c)
        assertEquals(a.notebook.photos, b.notebook.photos)
        assertEquals(a.files, b.files)

        // The website turns requests away for a while.
        site.allow(1)
        repeat(5) { a.shoot(); a.snap() }
        fails("busy") { a.group.round() }
        repeat(12) { for (p in listOf(a, b, c)) { site.allow(8); runCatching { p.group.round() } } }
        site.allow(1_000_000)
        settle(a, b, c)
        for (p in listOf(b, c)) { assertEquals(a.shots, p.shots); assertEquals(a.files, p.files) }
        assertEquals(0, site.photos)

        // Off and on again: nothing twice, and nothing lost that was done in between.
        val n = a.shots.size
        b.group.turnOff()
        assertFalse(b.notebook.sharing)
        b.shoot(); a.shoot()
        a.group.round()
        assertEquals(2, a.group.peers.size)
        b.group.turnOn(a.group.invite())
        settle(a, b, c)
        assertEquals(listOf(2, 2, n + 2), listOf(a.rolls, b.rolls, a.shots.size))
        assertEquals(a.shots, b.shots)

        // Moved to a new phone from its own backup, which leaves out what makes it this device.
        a.shoot(); a.group.round()
        b.reopen(null)
        b.group.turnOn(a.group.invite())
        settle(a, b, c)
        assertEquals(listOf(2, 2, n + 3, n + 3), listOf(a.rolls, b.rolls, a.shots.size, b.shots.size))

        c.group.let { a.group.remove(it.state.device) }
        a.group.round(); c.group.round()
        assertFalse(c.group.state.isOn)
        assertEquals(n + 3, c.shots.size)
    }

    /** The desktop app shares its log, and the phone follows it there. */
    @Test fun aPairedPhone() = play {
        val site = TestWebsite()
        val mac = TestPhone("Mac", site).first(web).fill("Ilford HP5 Plus")
        val a = TestPhone("Pixel", site)
        a.notebook = Notebook().apply { paired("fingerprint") }
        val lib = mac.notebook.library // under the computer's own ids
        a.notebook.refresh(lib.copy(cameras = lib.cameras.map { it.copy(id = 1) }, stocks = lib.stocks.map { it.copy(id = 1) }, loaded = lib.loaded.map { it.copy(id = 1, stockId = 1, cameraId = 1) }), Instant.now())
        val link = mac.group.invite()
        fails("on your computer first") { a.group.turnOn(link) }
        assertEquals(1, a.rolls)
        assertFalse(a.group.state.isOn)
        // What the desktop app adds about itself.
        val box = site.boxes.getValue(Group.token(web.secret, link.from))
        val f = SharedLog.File.read(Group.unpack(box.getValue("computer")))
        val d = f.devices.getValue(f.device)
        box["computer"] = Group.pack(SharedLog.File(f.v, f.device, f.name, f.at, f.devices + (f.device to d.copy(pair = "fingerprint", added = d.added!! + 1)), f.items, f.photos, f.up).json())
        val synced = a.notebook.copy()
        a.notebook.quickShot(1, emptyMap(), LocalDateTime.now(), null, null)
        fails("everything from this device") { a.group.turnOn(link) }
        a.notebook = synced
        a.group.turnOn(link)
        assertEquals(listOf(1, 1, 1), listOf(a.rolls, a.notebook.library.cameras.size, a.shots.size))
        settle(mac, a)
        assertEquals(listOf(1, 1), listOf(mac.rolls, mac.shots.size))
    }

    @Test fun asksTheWebsiteSparingly() = play {
        var t = System.currentTimeMillis()
        val a = TestPhone("Pixel", TestWebsite()) { t }.first(web)
        a.group.round()
        assertFalse(a.group.due(t + 30_000))
        assertTrue(a.group.due(t + 130_000))
        t += 1000
        a.fill("Ilford HP5 Plus")
        a.group.note()
        assertTrue(a.group.due(t + 30_000), "a change here goes sooner")
        assertFalse(a.group.due(t + 10_000))
    }
}
