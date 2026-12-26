package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.LightMeter.Keep
import com.lukeymorris.glassine.core.LightMeter.Problem
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/** The same as ios/Core's LightMeterTests.swift. */
class LightMeterTest {
    private fun meter(light: Double, iso: Double = 400.0, keep: Keep = Keep.APERTURE, widest: Double? = 2.0, shutter: String? = null) =
        LightMeter.start(iso, Scales.apertures(widest = widest), keep = keep, shutter = shutter).copy(light = light)
    private val LightMeter.shown get() = "f/${plainNumber(aperture)} $shutter"

    @Test fun `sunny sixteen`() {
        val m = meter(15.0, 100.0).slide(LightMeter.stops(16.0))
        assertEquals("f/16 1/125", m.shown)
        assertNull(m.problem)
    }

    @Test fun `names are whole stops`() {
        assertEquals((0..10).map { it.toDouble() }, listOf(1.0, 1.4, 2.0, 2.8, 4.0, 5.6, 8.0, 11.0, 16.0, 22.0, 32.0).map { LightMeter.stops(it) })
        assertEquals((13 downTo -8).map { it.toDouble() }, LightMeter.shutters.map { LightMeter.stops(it)!! })
        assertEquals(5.0 / 3, LightMeter.stops(1.8), 0.001)
        assertNull(LightMeter.stops("B"))
    }

    @Test fun `reads the phone's camera`() {
        assertEquals(7.6, assertNotNull(LightMeter.light(1.8, 1 / 60.0, 100.0)), 0.05)
        assertEquals(4.6, assertNotNull(LightMeter.light(1.8, 1 / 60.0, 400.0, -1.0)), 0.05)
        assertNull(LightMeter.light(1.8, 0.0, 100.0))
        assertNull(LightMeter.light(1.8, 1.0, 100.0, Double.NaN))
    }

    @Test fun `follows the light without flickering`() {
        assertEquals(10.0, LightMeter.smooth(null, 10.0))
        assertEquals(10.1, LightMeter.smooth(10.0, 10.5), 0.001)
        assertEquals(12.0, LightMeter.smooth(10.0, 12.0))
    }

    @Test fun `what's kept stays when the light changes`() {
        var m = meter(13.0)
        assertEquals("f/8 1/500", m.shown)
        m = m.copy(light = 10.0)
        assertEquals("f/8 1/60", m.shown)
        m = m.keep(Keep.SHUTTER)
        assertEquals("f/8 1/60", m.shown, "keeping the other one changes nothing")
        assertEquals("f/16 1/60", m.copy(light = 12.0).shown)
        assertEquals("f/2.8 1/60", m.copy(light = 7.0).shown)
    }

    @Test fun `more light means slower or wider`() {
        val m = meter(13.0)
        assertEquals("1/250", m.copy(compensation = 1.0).shutter)
        assertEquals("1/125", m.copy(compensation = 1.0, match = 1.0).shutter)
        // A shadow should be dark, so it gets less than the meter says, and a highlight more.
        assertEquals("1/2000", m.copy(tone = LightMeter.Tone.SHADOW).shutter)
        assertEquals("1/125", m.copy(tone = LightMeter.Tone.HIGHLIGHT).shutter)
    }

    @Test fun warnings() {
        val m = meter(13.0).slide(LightMeter.stops(4.0))
        assertEquals("1/2000", m.shutter)
        assertEquals(Problem.TooBrightForShutter(1), m.problem)
        assertNull(m.copy(fastest = "1/4000").problem)
        assertEquals(Problem.TooDark(4), meter(2.0, keep = Keep.SHUTTER, shutter = "1/60").problem)
        assertEquals(Problem.TooBrightForAperture(2), meter(16.0, keep = Keep.SHUTTER, shutter = "1/60").problem, "f/32 is the smallest")
        assertEquals(Problem.TooLong, meter(-6.0).problem)
        assertEquals(8.0, meter(1.0).long)
        assertNull(meter(5.0).long)
        assertFalse(m.canShoot)
        assertEquals(true, meter(2.0, keep = Keep.SHUTTER, shutter = "1/60").canShoot, "the closest there is")
    }

    @Test fun `sliding and settling`() {
        var m = meter(13.0).slide(4.6)
        assertEquals(4.6, m.apertureStops)
        assertEquals(5.6, m.settle().aperture)
        m = m.slide(-50.0)
        assertEquals(2.0, m.aperture, "stops at the lens's widest")
        assertEquals(2.0, m.step(smaller = false).aperture)
        assertEquals(2.8, m.step(smaller = true).aperture)
        m = meter(13.0, keep = Keep.SHUTTER, shutter = "1/250").step(smaller = true)
        assertEquals("1/125", m.shutter)
        m = m.slide(-50.0)
        assertEquals("1/1000", m.shutter, "stops at the camera's fastest")
        assertEquals(1.0, m.offset("1/500"), "one stop to the right")
        assertFalse(m.canUse("1/2000"))
    }

    @Test fun `a lens with its own stops`() {
        val m = LightMeter.start(400.0, listOf(2.0, 2.9, 4.5), aperture = 8.0).copy(light = 13.0)
        assertEquals(4.5, m.aperture)
        assertEquals(2.9, m.step(smaller = false).aperture)
        assertEquals(11, LightMeter.start(100.0, emptyList()).apertures.size)
    }

    @Test fun `what a shot keeps`() {
        val m = meter(13.0)
        assertEquals(mapOf("aperture" to value(8.0), "shutter" to value("1/500")), m.settings)
        assertEquals(value(-1.0), m.copy(compensation = -1.0).settings["exposure_comp"])
    }

    @Test fun `reads once the camera has settled`() {
        val s = Settling(1000)
        assertEquals(null, s.add(5.0, 1100), "the last exposure")
        for ((i, ev) in listOf(8.0, 9.0, 9.9, 10.0, 10.0).withIndex()) assertEquals(null, s.add(ev, 1400L + i * 100))
        assertEquals(10.0, s.add(10.02, 1900)!!, 0.05)
        val flicker = Settling(0)
        for (i in 4..14) assertEquals(null, flicker.add(if (i % 2 == 0) 9.0 else 10.0, i * 100L))
        assertEquals(9.5, flicker.add(10.0, 1500)!!, 0.01, "doesn't wait for ever")
    }
}
