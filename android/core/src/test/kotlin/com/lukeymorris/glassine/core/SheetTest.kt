package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.Mark.Colour
import com.lukeymorris.glassine.core.Mark.Point
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The same tests as ios/Core, so a mark means the same on both. */
class SheetTest {
    // As the computer sends it.
    private val json = """{"roll":{"id":7,"stock_id":3,"code":"2026-001","format":"35mm","status":"scanned","loaded_on":null,"scanned_on":"2026-12-24","film":"Ilford HP5 Plus","box_iso":400,"shot_iso":800,"camera":"Leica M4","frames":2,"marked":1,"width_mm":null,"height_mm":null},"frames":[{"id":11,"number":1,"aperture":4,"shutter":"1/125","assumed":null,"notes":null,"rating":null,"flag":null,"marks_at":5,"lens":"50mm f/2","scan_id":21,"marks":[{"c":"red","t":"pen","w":0.02,"p":[[0.1,0.2,0.5],[0.4,0.3,1]]}],"version":"abc"},{"id":12,"number":2,"aperture":null,"shutter":null,"assumed":null,"notes":"x","rating":3,"flag":-1,"marks_at":null,"lens":null,"scan_id":22,"marks":[],"version":null}]}"""
    private val sheet = Wire.json.decodeFromString<Sheet>(json)
    private val book = SheetBook().take(listOf(sheet.roll)).take(sheet)
    private val line = Mark.line(Colour.WHITE, 0.01, listOf(Point(0.0, 0.0), Point(0.5, 0.5)))

    @Test fun `reads the computer's sheet`() {
        val f = book.sheets.getValue(7).frames
        assertEquals(listOf(Mark.line(Colour.RED, 0.02, listOf(Point(0.1, 0.2, 0.5), Point(0.4, 0.3)))), f[0].marks)
        assertEquals(listOf<Int?>(-1, 3, 22), listOf(f[1].flag, f[1].rating, f[1].scanId))
        assertNull(f[1].version)
    }

    @Test fun `only the last marks are sent, in the computer's format`() {
        var b = book.mark(7, 11, listOf(line), 1000)
        val first = b.outgoing()
        b = b.mark(7, 11, emptyList(), 2000).received(listOf(PushResult(first[0].id, true)))
        assertEquals(1, b.waiting.size, "the answer was for the earlier marks")
        b = b.mark(7, 11, listOf(line), 3000)
        val sent = ((Wire.json.parseToJsonElement(SheetBook.message(b.outgoing())) as JsonObject)["ops"] as JsonArray).single() as JsonObject
        fun of(o: JsonObject, vararg keys: String) = keys.map { (o[it] as JsonPrimitive).content }
        assertEquals(listOf("marks", "7", "3", "11", "3000", "2026-001"), of(sent, "type", "roll_id", "stock_id", "frame_id", "at", "roll_code"))
        val m = (sent["marks"] as JsonArray).single() as JsonObject
        assertEquals(listOf("white", "pen", "0.01"), of(m, "c", "t", "w"))
        assertEquals("[[0.0,0.0,1.0],[0.5,0.5,1.0]]", m["p"].toString())
        assertFalse("rating" in sent)
        assertTrue(b.received(listOf(PushResult(b.outgoing()[0].id, true))).changes.isEmpty())
    }

    @Test fun `stars and picks travel together and survive a refresh`() {
        val b = book.rate(7, 12, 5).flag(7, 12, 1).mark(7, 12, listOf(line), 1)
        assertEquals(2, b.changes.size)
        val f = assertNotNull(b.take(sheet).frame(7, 12))
        assertEquals(listOf<Int?>(5, 1, 1), listOf(f.rating, f.flag, f.marks.size))
        // Saved and opened again, before syncing.
        var again = Wire.json.decodeFromString<SheetBook>(Wire.json.encodeToString(b))
        assertEquals(b.changes, again.changes)
        again = again.received(again.changes.map { PushResult(it.id, false, "no") })
        assertEquals(0 to 2, again.waiting.size to again.refused.size)
        assertEquals(2, again.retry().waiting.size)
    }

    @Test fun `marks are sent in parts that fit`() {
        val long = Mark.line(Colour.RED, 0.01, List(20000) { Point((it % 2).toDouble(), 0.0) })
        val b = book.mark(7, 11, listOf(long), 1).mark(7, 12, listOf(long), 1)
        assertEquals(listOf(11), b.outgoing().map { it.frameId })
        assertTrue(SheetBook.message(b.outgoing()).length < 1_000_000)
    }

    @Test fun `a roll with changes waiting is kept`() {
        val b = book.mark(7, 11, listOf(line), 1)
        assertEquals(emptyList(), b.gone(emptyList()))
        assertNotNull(b.take(emptyList<SheetRoll>()).sheets[7])
        assertEquals(listOf(7), book.gone(emptyList()))
        assertNull(book.take(emptyList<SheetRoll>()).sheets[7])
    }

    @Test fun `the eraser touches lines and a crop's sides`() {
        assertTrue(line.isTouched(0.25, 0.26, 0.01))
        assertFalse(line.isTouched(0.25, 0.4, 0.01))
        val crop = Mark.crop(Colour.RED, 0.01, Point(0.1, 0.1), Point(0.9, 0.6))
        assertTrue(crop.isTouched(0.9, 0.3, 0.01))
        assertFalse(crop.isTouched(0.5, 0.3, 0.01), "inside a crop, not on it")
        assertTrue(Mark.line(Colour.RED, 0.02, listOf(Point(0.5, 0.5))).isTouched(0.505, 0.5, 0.0))
        val kept = Mark.line(Colour.RED, 0.02, List(101) { Point(it / 10000.0, 0.0) }).points
        assertEquals(0.01, kept.last().x)
        assertTrue(kept.size < 10)
    }

    @Test fun `a point stays on the picture at any size`() {
        // An upright picture in a wide cell, and the same picture opened large.
        val small = Fitted.inside(2 / 3.0, 10.0, 20.0, 150.0, 100.0)
        val large = Fitted.inside(2 / 3.0, 0.0, 0.0, 800.0, 900.0)
        assertEquals(10 + (150 - 200 / 3.0) / 2, small.x, 1e-9)
        val (x, y) = large.place(small.point(small.x + small.width / 2, small.y + small.height))
        assertEquals(400.0, x, 0.1)
        assertEquals(900.0, y, 0.1)
    }

    @Test fun `steps can be undone and done again`() {
        var marks = mapOf(1 to emptyList<Mark>(), 2 to listOf(line))
        val now = { f: Int -> marks.getValue(f) }
        var h = MarkHistory().add(marks) // cleared both
        marks = mapOf(1 to listOf(line, line), 2 to emptyList())
        val (step, after) = assertNotNull(h.undo(now))
        assertEquals(listOf(line), step[2])
        marks = step
        val (again, end) = assertNotNull(after.redo(now))
        assertEquals(2, again.getValue(1).size)
        h = end
        assertNull(h.redo(now))
        assertTrue(after.add(marks).future.isEmpty(), "a new step ends what could be done again")
    }
}
