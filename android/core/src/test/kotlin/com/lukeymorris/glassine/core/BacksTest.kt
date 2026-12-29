package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.Change.Kind
import java.time.LocalDateTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** More than one roll in a camera with film backs, and values that aren't on the dials. */
class BacksTest {
    /** A Hasselblad with four rolls of 120 in stock, and two lenses. */
    private class Kit(backs: Boolean = true) {
        val n = Notebook().apply { start() }
        val lens = n.addLens("Planar 80mm", 2.8, "L-1")
        val wide = n.addLens("Distagon 50mm", 4.0, null)
        val cam = n.addCamera("Hasselblad 500C/M", "120", lens, "B-1", backs)
        val camera get() = n.library.camera(cam)!!
        val letters get() = n.library.rollsIn(camera).map { it.back }
        init { n.purchase(null, n.film(Film.all.first { it.title == "Ilford HP5 Plus" }), "120", 12, 4, 1, null, null, null, own = true, at = now) }
        fun load(at: LocalDateTime): Int = n.library.inStock[0].let { n.load(it, camera, 400, at); it.id }
        fun roll(id: Int) = n.library.roll(id)!!
    }

    @Test fun `each roll gets a letter`() = with(Kit()) {
        val a = load(now)
        val b = load(now.plusMinutes(1))
        assertEquals(listOf(cam), n.library.emptyCameras(n.library.inStock[0]).map { it.id }, "there's always room for another back")
        load(now.plusMinutes(2))
        assertEquals(listOf<String?>("A", "B", "C"), letters)
        n.finish(roll(b), now)
        assertEquals("B", roll(b).back, "a finished roll keeps the letter it had")
        assertEquals("B", n.library.freeBack(camera))
        n.unload(roll(a), false, null)
        assertNull(roll(a).back)
        n.reload(roll(a), camera, now)
        assertEquals(listOf<String?>("A", "C"), letters)
    }

    @Test fun `the lens carries across backs and the rest does not`() = with(Kit()) {
        val a = load(now)
        val b = load(now.plusMinutes(1))
        n.quickShot(a, mapOf("aperture" to value(8.0), "shutter" to value("1/250")), now.plusMinutes(2))
        n.quickShot(b, mapOf("lens_id" to value(wide), "aperture" to value(4.0), "shutter" to value("1/50")), now.plusMinutes(3))
        assertEquals(Exposure(wide, 8.0, "1/250"), Notebook.carried(roll(a), n.library))
        assertEquals(b, n.library.rollIn(camera)?.id, "the back used last")
        assertEquals(listOf<String?>("B", "A"), n.library.glance.map { it.back })
        assertEquals("Hasselblad 500C/M, back B", n.library.glance[0].place)
        n.quickShot(a, at = now.plusMinutes(4))
        assertEquals(listOf<String?>("A", "B"), n.library.glance.map { it.back })
        assertEquals(wide, roll(a).shots.last().lensId)
        assertEquals(Exposure(wide), Notebook.carried(roll(load(now.plusMinutes(5))), n.library), "a new roll starts with the lens on the camera")
    }

    @Test fun `it can be turned on and off`() = with(Kit(backs = false)) {
        val a = load(now)
        assertNull(roll(a).back)
        assertEquals(emptyList(), n.library.emptyCameras(n.library.inStock[0]))
        n.change(Gear.CAMERAS, cam, mapOf("backs" to value(1)))
        assertEquals("A", roll(a).back)
        n.change(Gear.CAMERAS, cam, mapOf("backs" to value(0)))
        assertNull(roll(a).back)
    }

    @Test fun `a computer gets them`() = with(Kit()) {
        load(now)
        load(now.plusMinutes(1))
        assertTrue(n.library.canUseBacks)
        assertFalse(Library(adds = 1).canUseBacks, "an older computer")
        val lib = Library(adds = 1, backs = 1)
        assertTrue(lib.canUseBacks)
        n.refresh(lib, java.time.Instant.EPOCH)
        assertEquals(1, n.changes.first { it.fields.text("kind") == "cameras" }.fields.int("backs"))
        assertEquals(listOf<String?>("A", "B"), n.changes.filter { it.kind == Kind.ROLL && it.fields.text("status") == "loaded" }.map { it.fields.text("back") })
        assertEquals(2, n.library.loaded.size, "and they stay on screen meanwhile")
    }

    @Test fun `an older copy still opens`() {
        assertFalse(Wire.json.decodeFromString<Camera>("""{"id":1,"name":"M4","format":"35mm","log_mode":"frames"}""").takesBacks)
    }

    @Test fun `a typed speed or aperture is read`() {
        assertEquals(listOf<String?>("1/50", "1/60", "3", "3", "3", "0.5", "2", "1", "B", "B", "1/3.5", "50"),
            listOf("1/50", " 1/060 ", "3", "3 s", "3\"", "0,5", "2 sec", "1/1", "b", "Bulb", "1/3.5", "50").map(Scales::readShutter))
        assertEquals(emptyList(), listOf("", "abc", "0", "1/0", "2/3", "1/", "-1", "1/2/3", ".").mapNotNull(Scales::readShutter))
        assertEquals(listOf<Double?>(3.5, 3.5, 3.5, 3.5, 128.0, 0.95), listOf("3.5", "f/3.5", "F 3,5", "f3.5", "128", "0.95").map(Scales::readAperture))
        assertEquals(emptyList(), listOf("", "f/", "0", "1/50", "abc", "5000").mapNotNull(Scales::readAperture))
    }

    @Test fun `a time without one starts somewhere likely`() = with(Kit()) {
        val a = load(now)
        n.quickShot(a, at = now.plusMinutes(9))
        val r = roll(a)
        fun likely(takenAt: String?, of: Roll = r) = of.likelyTime(Frame(number = 2, takenAt = takenAt), now.plusDays(9))
        assertEquals(LocalTime.parse("2026-12-19 12:00"), likely("2026-12-19"))
        assertEquals(LocalTime.parse(r.shots[0].takenAt), likely(null))
        assertEquals(LocalTime.parse(r.loadedOn), likely(null, r.copy(frames = null)))
        assertEquals(now.plusDays(9), likely(null, r.copy(frames = null, loadedOn = null)))
    }

    @Test fun `serial numbers end the shot log`() = with(Kit()) {
        n.quickShot(load(now), at = now)
        load(now.plusMinutes(1))
        val lines = ShotLog.csv(ShotLog.rolls(n.library), n.library).split("\r\n")
        assertTrue(lines[0].endsWith("Scanned,Camera serial,Lens serial"))
        assertTrue(lines[1].endsWith(",B-1,L-1"), lines[1])
        assertTrue(lines[2].endsWith(",B-1,"), lines[2])
    }
}
