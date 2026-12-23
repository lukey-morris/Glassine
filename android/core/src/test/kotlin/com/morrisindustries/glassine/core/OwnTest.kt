package com.morrisindustries.glassine.core

import com.morrisindustries.glassine.core.Change.Kind
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Using the phone without a computer, and bringing everything across later. */
class OwnTest {
    private val hp5 = Film.all.first { it.title == "Ilford HP5 Plus" }

    /** A lens, two cameras and four rolls: one shot, one part-shot, one loaded and one in stock. */
    private fun alone() = Notebook().apply {
        start()
        val lens = addLens("50mm f/2", 2.0, null)
        val m4 = addCamera("Leica M4", "35mm", lens, null)
        addCamera("XA", "35mm", null, "A1")
        val film = film(hp5)
        assertEquals(film, film(hp5), "not added twice")
        purchase(Barcode("4006381333931", film, "35mm", 36, 4), film, "35mm", 36, 1, 4, null, "fridge", 1000, own = true, at = now)

        load(library.inStock[0], library.camera(m4)!!, 800, now)
        quickShot(library.loaded[0].id, mapOf("aperture" to value(4.0)), now)
        quickShot(library.loaded[0].id, at = now)
        finish(library.loaded[0], now)
        developed(library.developing!![0], "Hillvale", 800, "2026-12-29")

        load(library.inStock[0], library.camera(m4)!!, 400, now.plusMinutes(1))
        quickShot(library.loaded[0].id, at = now)
        unload(library.loaded[0], false, "shelf")
        load(library.inStock[0], library.camera(m4)!!, 400, now.plusMinutes(2))
    }

    @Test fun `nothing piles up without a computer`() {
        val n = alone()
        assertTrue(n.changes.isEmpty())
        val lib = n.library
        assertTrue(lib.canManageStock && lib.canLogDetails)
        assertEquals(listOf<Int?>(1, 1, 1, 1), listOf(lib.loaded.size, lib.parked?.size, lib.developing?.size, lib.inStock.size))
        val done = lib.developing!![0]
        assertEquals(listOf<Double?>(4.0, 4.0), done.shots.map { it.aperture }, "a finished roll keeps its frames")
        assertEquals(lib.lenses[0].id, done.shots[0].lensId)
        assertEquals(listOf("Hillvale"), lib.labs)
        assertEquals(listOf(4), lib.barcodes.map { it.pack })
        n.edit(done.shots[0], done, mapOf("notes" to value("later")))
        assertEquals("later", n.library.developing!![0].shots[0].notes)
        assertEquals(n, copyOf(n))
        n.setPhoto("a.jpg", done.shots[0].clientId)
        assertEquals(listOf("a.jpg"), n.delete(done))
        assertEquals(emptyList(), n.library.developing)
    }

    @Test fun `stats and low stock are worked out here`() {
        val lib = alone().library
        val s = lib.stats!!.last()
        assertNull(s.year)
        assertEquals(Stats.Totals(3, 3, 3800, 900), s.totals, "the cost per frame is for finished rolls")
        assertEquals(listOf<String?>("Leica M4"), s.cameras.map { it.name })
        assertEquals(listOf(3), s.lenses.map { it.count })
        assertEquals(3, lib.stats.first().months!!.last().rolls)
        assertEquals(listOf(1), lib.low?.map { it.left })
        assertEquals(listOf(1), LowStock.all(lib, LocalDate.of(2030, 1, 1)).map { it.left })
    }

    @Test fun `gear can be corrected`() {
        val n = alone()
        val xa = n.library.cameras.first { it.name == "XA" }
        assertTrue(n.library.isTaken(Gear.CAMERAS, "xa", "35mm", "a1"))
        assertFalse(n.library.isTaken(Gear.CAMERAS, "XA", "35mm", null))
        assertFalse(n.library.isTaken(Gear.CAMERAS, "XA", "35mm", "A1", xa.id))
        n.change(Gear.CAMERAS, xa.id, mapOf("name" to value("Olympus XA"), "default_lens_id" to value(n.library.lenses[0].id)))
        n.setArchived(true, Gear.CAMERAS, xa.id)
        assertEquals("Olympus XA", n.library.camera(xa.id)?.name)
        assertEquals(1, n.library.camerasInUse.size)
        assertTrue(n.changes.isEmpty())
    }

    /** A computer that has a camera already, and answers like server/src/sync/ops.js. */
    private fun computer(adds: Boolean = true) = Wire.library(
        """{"cameras":[{"id":1,"name":"Leica M4","format":"35mm","log_mode":"frames"}],"lenses":[],"stocks":[{"id":12,"name":"Ilford HP5 Plus","box_iso":400}],"barcodes":[],"loaded":[],"in_stock":[]
            ${if (adds) ""","adds":1,"developing":[],"parked":[],"formats":[]""" else ""}}""",
    )
    private fun answer(out: List<Change>): List<PushResult> {
        var next = 50
        return out.map { c ->
            when {
                c.kind != Kind.ADD && c.kind != Kind.ROLL -> PushResult(c.id, true, clientId = c.fields["client_id"]?.asText)
                c.fields["name"]?.asText == "Leica M4" -> PushResult(c.id, true, made = 1)
                c.fields["name"]?.asText == "HP5 Plus" -> PushResult(c.id, true, made = 12)
                else -> PushResult(c.id, true, made = ++next)
            }
        }
    }

    @Test fun `everything comes across when paired`() {
        val n = alone()
        val before = n.library
        val onScreen = before.loaded[0]
        val shot = before.developing!![0].shots[0]
        n.setPhoto("a.jpg", shot.clientId)
        assertEquals(emptyList(), n.waitingPhotos, "its frame has to go first")
        n.paired("one")
        assertTrue(n.outgoing().isEmpty())
        n.refresh(computer(), instant)
        assertEquals(before.loaded.map { it.film }, n.library.loaded.map { it.film }, "nothing disappears meanwhile")
        assertEquals(before.developing[0].shots, n.library.developing!![0].shots)
        assertEquals(listOf(shot.clientId), n.waitingPhotos)

        val out = n.outgoing()
        assertEquals(listOf(Kind.ADD, Kind.ADD, Kind.ADD, Kind.ADD, Kind.BARCODE), out.take(5).map { it.kind })
        assertEquals(listOf<String?>("developed", "loaded", "loaded", "in_stock"), out.filter { it.kind == Kind.ROLL }.map { it.fields["status"]?.asText }, "oldest first")
        val names = out.map { it.id }.toSet()
        for (c in out) for (k in listOf("camera_id", "lens_id", "stock_id", "roll_id", "default_lens_id")) {
            val v = c.fields[k]
            if (v != null && v != value(null as Int?)) assertTrue(v.asText in names, "${c.kind} $k names the change that adds it")
        }
        assertTrue(out.first { it.kind == Kind.ROLL && it.fields["storage"]?.asText == "shelf" }.fields["cameras"]!!.asText!!.endsWith(":1"))

        // Shots logged while that's on its way, on a roll whose id is about to change.
        n.quickShot(onScreen.id, at = now)
        n.received(answer(out))
        assertEquals(listOf(Kind.FRAME), n.changes.map { it.kind })
        assertTrue(n.changes[0].fields["roll_id"]!!.asInt!! > 0)
        n.quickShot(onScreen.id, at = now)
        assertEquals(2, n.changes.size, "the old id still finds the roll")
        n.edit(n.library.roll(n.current(onScreen.id))!!.shots[0], onScreen, mapOf("notes" to value("x")))
        assertEquals(listOf("x", null), n.library.loaded[0].shots.map { it.notes })
        assertEquals(listOf(1, 52), n.library.cameras.map { it.id }.sorted(), "the computer's own Leica is used")
        assertEquals(listOf(12), n.library.stocks.map { it.id })
        assertEquals(1, n.library.loaded[0].cameraId)
        assertFalse(n.hasOwn)
        assertEquals(n, copyOf(n))
    }

    @Test fun `a scanned roll stays here without a computer`() {
        val n = alone()
        n.scanned(n.library.developing!![0], "2027-01-03")
        val r = n.library.developing!!.first()
        assertEquals(listOf<String?>("scanned", "2027-01-03", "2026-12-29", "Hillvale"), listOf(r.status, r.scannedOn, r.returnedOn, r.lab))
        assertEquals(2, r.shots.size)
        assertEquals(3, n.library.stats?.last()?.totals?.rolls)
        n.refresh(computer(), instant)
        val sent = n.outgoing().first { it.kind == Kind.ROLL }
        assertEquals(listOf<String?>("scanned", "2027-01-03"), listOf(sent.fields["status"]?.asText, sent.fields["scanned_on"]?.asText))
    }

    @Test fun `finished rolls keep their frames here`() {
        val n = alone()
        val shots = n.library.developing!![0].shots
        n.setPhoto("a.jpg", shots[0].clientId)
        n.refresh(computer(), instant)
        n.received(answer(n.outgoing()))
        n.uploaded(shots[0].clientId, "a.jpg")
        val fresh = computer().copy(developing = listOf(n.library.developing!![0].copy(frames = null))) // sent without frames
        assertEquals(emptyList(), n.refresh(fresh, instant), "and the photo stays")
        assertEquals(shots.map { it.clientId }, n.library.developing!![0].shots.map { it.clientId })
        n.edit(shots[1], n.library.developing!![0], mapOf("notes" to value("late")))
        assertEquals("late", n.library.developing!![0].shots[1].notes)
        assertEquals(listOf(Kind.FRAME), n.changes.map { it.kind })
        n.unpaired("one")
        assertEquals(2, n.library.developing!![0].shots.size)
        assertEquals(listOf("a.jpg"), n.refresh(fresh.copy(developing = emptyList()), instant), "until it's scanned")
    }

    @Test fun `an older computer doesn't hide what was added`() {
        val n = alone()
        assertFalse(n.canTake(computer(adds = false)))
        assertTrue(n.canTake(computer()))
        assertTrue(Notebook().canTake(computer(adds = false)))
        assertEquals(emptyList(), n.read(Answer(1.0, state = computer(adds = false))))
        assertEquals(1, n.library.loaded.size)
    }

    @Test fun `a failed add is kept`() {
        val n = Notebook()
        n.paired("one")
        n.refresh(computer(), instant)
        n.addCamera("XA", "35mm", null, null)
        assertEquals(1, n.changes.size, "sent straight away when there's a computer")
        n.received(listOf(PushResult(n.changes[0].id, false, "No")))
        assertEquals(listOf<String?>("No"), n.refused.map { it.error })
        n.refresh(computer(), instant)
        assertEquals(listOf("Leica M4", "XA"), n.library.cameras.map { it.name })
        assertFalse(n.canTake(computer(adds = false)))
    }

    @Test fun `film added while paired can be loaded at once`() {
        val n = Notebook()
        n.refresh(computer(), instant)
        n.purchase(null, 12, "35mm", 36, 2, 1, null, own = true, at = now)
        assertEquals(2, n.library.inStock.size)
        n.load(n.library.inStock[0], n.library.cameras[0], 400, now)
        assertEquals(listOf(Kind.ROLL, Kind.ROLL, Kind.LOAD), n.changes.map { it.kind })
        assertEquals(n.changes[0].id, n.outgoing()[2].fields["roll_id"]?.asText)
        assertEquals(1, n.outgoing()[2].fields["camera_id"]?.asInt)
    }

    @Test fun `another computer doesn't mix up its ids`() {
        val n = Notebook()
        n.paired("one")
        n.refresh(computer(), instant)
        n.unpaired("one")
        // On its own again: new film in the old computer's camera.
        n.purchase(null, 12, "35mm", 36, 1, 1, null, own = true, at = now)
        n.load(n.library.inStock[0], n.library.cameras[0], 400, now)
        n.quickShot(n.library.loaded[0].id, at = now)
        n.setSerial("9", Gear.CAMERAS, 1)
        assertEquals(listOf(Kind.GEAR), n.changes.map { it.kind })

        assertEquals(n, n.copy().apply { paired("one") })

        n.paired("two")
        assertTrue(n.changes.isEmpty())
        assertEquals(listOf("Leica M4"), n.library.cameras.map { it.name })
        assertTrue(n.library.cameras[0].id < 0)
        assertEquals(n.library.cameras[0].id, n.library.loaded[0].cameraId)
        assertEquals("Ilford HP5 Plus", n.library.loaded[0].film)
        assertEquals("Ilford", n.library.stocks[0].manufacturer)
        n.refresh(computer(), instant)
        assertEquals(listOf(Kind.ADD, Kind.ADD, Kind.ROLL, Kind.FRAME), n.outgoing().map { it.kind })
    }

    @Test fun `the film list is complete`() {
        assertTrue(Film.all.size > 250)
        assertEquals(Film.all.size, Film.all.map { it.title }.toSet().size)
        assertEquals("BW", hp5.process)
    }
}
