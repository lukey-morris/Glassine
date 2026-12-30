package com.lukeymorris.glassine.core

import kotlinx.serialization.json.JsonNull
import java.time.LocalDateTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Filters and accessories chosen while logging. */
class ExtrasTest {
    private val now = LocalDateTime.of(2026, 12, 30, 10, 0)

    private inner class Kit(backs: Boolean = false, rolls: Int = 1) {
        val n = Notebook().apply { start() }
        val cam = n.addCamera("Hasselblad 500C/M", "120", null, null, backs)
        init { n.purchase(null, n.film(Film.all.first { it.title == "Ilford HP5 Plus" }), "120", 12, rolls + 1, 1, null, null, null, own = true, at = now) }
        val ids = List(rolls) { i -> n.library.inStock[0].let { n.load(it, n.library.camera(cam)!!, 400, now.plusSeconds(i.toLong())); it.id } }
        fun on(id: Int = ids[0]) = n.extrasOn(n.library.roll(id)!!)
        fun shoot(filter: String?, id: Int = ids[0], minute: Long = 1) = n.quickShot(id, mapOf("filter" to (filter?.let(::value) ?: JsonNull)), now.plusMinutes(minute))!!
    }

    @Test fun `a filter stays on and a flash comes off`() = with(Kit()) {
        assertNull(on())
        val f = shoot("Yellow, Flash 1/4")
        assertEquals("Yellow, Flash 1/4", f.filter)
        assertFalse(f.isAssumed("filter"))
        assertEquals("Yellow", on())
        assertEquals("Yellow", n.quickShot(ids[0], at = now.plusMinutes(2))?.filter, "a widget's shot has it too")
        assertNull(shoot(null).filter)
        assertNull(on(), "taken off, it stays off")
    }

    @Test fun `each one remembers how long it stays`() = with(Kit()) {
        shoot("Red, Extension tube")
        assertEquals("Red", on())
        n.change(n.extras.first { it.name == "Extension tube" }.copy(once = false))
        n.change(n.extras.first { it.name == "Red" }.copy(once = true))
        assertEquals("Extension tube", on())
    }

    @Test fun `the filter follows the camera across backs`() = with(Kit(true, 2)) {
        shoot("Yellow", ids[0], 1)
        assertEquals("Yellow", on(ids[1]))
        shoot(null, ids[1], 2)
        assertNull(on(ids[0]))
    }

    @Test fun `keeps the list`() {
        val n = Notebook()
        assertTrue(n.add(Extra(" 85B,  warm ")))
        assertEquals("85B warm", n.extras.last().name)
        for (taken in listOf("85b warm", "yellow", " , ")) assertFalse(n.add(Extra(taken)))
        n.remove(n.extras[0])
        val read = Wire.json.decodeFromString<Notebook>(Wire.json.encodeToString(n))
        assertEquals(n.extras, read.extras)
        assertEquals(Extras.starter.size, read.extras.size)
        assertFalse(read.extras.any { it.name == "Yellow" })
        assertEquals(Extras.starter, Wire.json.decodeFromString<Notebook>("{}").extras, "a copy saved by an earlier version still opens")
    }

    @Test fun `writes it on a frame`() {
        val list = Extras.starter
        val yellow = list[0]
        val flash = list.first { it.hasPower }.copy(power = "1/4")
        val t = Extras.adding(flash, Extras.adding(yellow, null))
        assertEquals("Yellow, Flash 1/4", t)
        assertTrue(Extras.isOn(flash, t))
        assertEquals("1/4", Extras.power(t, flash))
        assertEquals("", Extras.power("Flash", flash))
        assertEquals("Flash 1/8 bounced, Yellow", Extras.setting(flash.copy(power = " 1/8, bounced"), "Flash 1/4, Yellow"))
        assertEquals(listOf("Flash 1/4"), Extras.once(t, list))
        assertEquals("Yellow", Extras.removing(flash, t))
        assertNull(Extras.removing(yellow, "yellow"))
        assertFalse(Extras.isOn(list.first { it.name == "ND" }, "ND grad"), "ND isn't ND grad")
        assertEquals(listOf("Wratten 25"), Extras.others("Wratten 25, Yellow", list), "one typed before there was a list is kept")
    }
}
