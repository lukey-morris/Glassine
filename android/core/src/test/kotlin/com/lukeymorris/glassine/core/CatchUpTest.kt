package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.Reciprocity.Answer
import java.time.LocalDateTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/** Widgets, the shot log export and long exposures. The same as ios/Core's OnePointOhTests.swift. */
class CatchUpTest {
    private val now = LocalDateTime.of(2026, 12, 24, 10, 0)

    /** Two cameras with a roll each. The second was used last. */
    private fun shooting() = Notebook().apply {
        start()
        val lens = addLens("50mm f/2, \"rigid\"", 2.0, null)
        val cameras = listOf(addCamera("Leica M4", "35mm", lens, null), addCamera("XA", "35mm", null, null))
        val film = film(Film.all.first { it.title == "Ilford HP5 Plus" })
        purchase(null, film, "35mm", 36, 2, 1, null, own = true, at = now)
        cameras.forEachIndexed { i, c -> load(library.inStock[0], library.camera(c)!!, 800, now.plusMinutes(i.toLong())) }
    }
    private fun Notebook.on(camera: String) = library.loaded.first { library.camera(it.cameraId)!!.name == camera }

    @Test fun `the roll used last comes first`() {
        val n = shooting()
        assertEquals(listOf("XA", "Leica M4"), n.library.glance.map { it.camera })
        n.quickShot(n.on("Leica M4").id, mapOf("aperture" to value(8.0)), now.plusMinutes(5))
        val g = n.library.glance.first()
        assertEquals(listOf<Any?>("Leica M4", 1, 36, 8.0, "50mm f/2, \"rigid\""), listOf(g.camera, g.shots, g.exposures, g.aperture, g.lens))
        val lib = n.library.copy(loaded = n.library.loaded.map { if (it.id == g.id) it.copy(logMode = "roll_only") else it })
        assertEquals(listOf("XA"), lib.glance.map { it.camera }, "a camera that only keeps the roll has no frames to log")
    }

    @Test fun `shot log`() {
        val n = shooting()
        n.quickShot(n.on("Leica M4").id, mapOf("aperture" to value(5.6), "shutter" to value("1/8"), "notes" to value("-1 stop, \"dusk\"\nwindy")), now, -37.8, 144.9)
        val roll = n.on("Leica M4")
        n.save(ExtraExposure("second", aperture = 8.0, shutter = "2", focus = "inf"), roll.shots[0], roll)
        val text = ShotLog.csv(ShotLog.rolls(n.library), n.library)
        assertTrue(text.startsWith("\uFEFFRoll,Film,Film type,"))
        assertTrue("Ilford HP5 Plus,Black and white,BW,400,800,35mm,Leica M4,\"50mm f/2, \"\"rigid\"\"\",1,1,2026-12-24 10:00,5.6,1/8 s,,,,,,-37.8,144.9,\"'-1 stop, \"\"dusk\"\"\nwindy\",lens,2026-12-24,,,,,,,\r\n" in text, text)
        assertTrue(",1,2,2026-12-24 10:00,8,2 s,,,∞,,,-37.8,144.9,,,2026-12-24,,,,,,,\r\n" in text, text)
        // Every line has every column, a roll without frames too.
        val plain = text.replace(Regex("\"[^,]*,[^,]*\""), "x")
        assertEquals(setOf(ShotLog.columns.size), plain.split("\r\n").dropLast(1).map { it.split(",").size }.toSet(), plain)
        assertEquals(5, text.split("\r\n").size)
    }

    @Test fun `long exposures`() {
        fun check(film: String, metered: Double, answer: Answer) = assertEquals(answer, Reciprocity.answer(film, metered), "$film at $metered")
        check("Ilford HP5 Plus", 0.5, Answer.AsMetered)
        check("Ilford HP5 Plus", 1.0, Answer.AsMetered)
        check("Ilford HP5 Plus", 8.0, Answer.Time(15.0))
        check("Kodak Tri-X 400", 10.0, Answer.Time(50.0))
        check("Kodak Tri-X 400", 100.0, Answer.Time(1200.0))
        check("Kodak Tri-X 400", 120.0, Answer.TooLong)
        assertTrue(assertIs<Answer.Time>(Reciprocity.answer("Kodak Tri-X 400", 4.0)).seconds in 10.0..20.0, "between the 2 and 50 seconds on the sheet")
        check("Fujifilm Velvia 50", 6.0, Answer.Open(0.5, "7.5M"))
        check("Fujifilm Velvia 50", 64.0, Answer.TooLong)
        check("Fujifilm Neopan Acros 100 II", 90.0, Answer.AsMetered)
        check("Fujifilm Neopan Acros 100 II", 120.0, Answer.Open(0.5, null))
        check("Kodak Ektachrome E100", 60.0, Answer.Open(0.0, "CC10R"))
        check("Kodak Portra 400", 4.0, Answer.Unknown(true))
        check("My own film", 4.0, Answer.Unknown(false))
        assertEquals(emptySet(), Reciprocity.films.keys - Film.all.map { it.title }.toSet(), "every name is one in the film list")
        // More metered time never needs less.
        for (name in Reciprocity.films.keys) {
            var last = 0.0
            for (m in Reciprocity.metered) (Reciprocity.answer(name, m) as? Answer.Time)?.let { assertTrue(it.seconds >= maxOf(last, m), "$name at $m"); last = it.seconds }
        }
        assertEquals(listOf(8.0, 0.25, 2.0, null, null, null), listOf("8", "1/4", "2s", "B", "", null).map(Reciprocity::seconds))
        assertEquals(listOf("15", "1.5"), listOf(15.0, 1.5).map(Reciprocity::shutter))
    }
}
