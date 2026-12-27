package com.lukeymorris.glassine.core

import kotlinx.serialization.json.JsonNull
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class SpotTest {
    private fun frame(id: String, number: Int, lat: Double? = null, lng: Double? = null, near: Int? = null) = Frame(clientId = id, number = number, lat = lat, lng = lng, placePoint = near)

    @Test fun `reads and measures`() {
        val a = Spot(-37.8162, 144.9612)
        assertEquals("37.81620° S, 144.96120° E", a.text)
        assertEquals("51.50000° N, 0.12000° W", Spot(51.5, -0.12).text)
        assertEquals(1423.0, a.metresTo(Spot(-37.8060, 144.9710)), 5.0)
        assertEquals(Spot(1.0, 2.0), Spot(1.00000049, 2.0))
    }

    @Test fun `moves and removes a location on a finished roll`() {
        val n = Notebook()
        val shots = listOf(frame("a", 1, -37.8072, 144.9708), frame("b", 2), frame("c", 3, -37.8, 144.98, near = 1), frame("d", 4, -37.8059, 144.9722))
        val done = Roll(id = 5, stockId = 12, film = "Ilford HP5 Plus", boxIso = 400, format = "35mm", status = "at_lab", frames = shots)
        n.refresh(Library(developing = listOf(done)), instant)
        fun roll() = n.library.developing!![0]
        assertEquals(1, roll().neighbour(shots[1])?.number)
        assertEquals(1, roll().neighbour(shots[3])?.number, "not the middle of a suburb")
        assertEquals(4, roll().neighbour(shots[0])?.number)

        n.edit(shots[2], roll(), mapOf("lat" to value(-37.81), "lng" to value(144.96)))
        assertEquals(Spot(-37.81, 144.96), roll().shots[2].exactSpot, "it's the spot itself now")
        n.edit(shots[3], roll(), mapOf("lat" to JsonNull, "lng" to JsonNull))
        assertNull(roll().shots[3].spot)
        assertEquals(JsonNull, n.changes.last().fields["lat"], "the computer is told")
    }
}
