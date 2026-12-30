package com.lukeymorris.glassine.core

import kotlinx.serialization.encodeToString
import java.time.LocalDateTime
import kotlin.test.*

/** Devices that keep one log between them. */
class SharedNotebookTest {
    private val now = 1_797_000_000_000
    private val day: LocalDateTime = LocalDateTime.of(2026, 12, 11, 12, 0)

    class Phone(id: String) {
        var n = Notebook()
        val log = SharedLog(id, id)
        init { n.start() }
        fun note(at: Long) = n.note(log, at)
        fun take(others: List<Phone>, at: Long): List<String> {
            note(at)
            for (o in others) log.join(SharedLog.File.read(o.log.file(at).json()))
            return n.write(log).also { note(at) } // what was settled
        }
    }
    private fun share(a: Phone, b: Phone, at: Long) {
        a.note(at); b.note(at)
        for (i in 1..2) { a.take(listOf(b), at + i * 1000); b.take(listOf(a), at + i * 1000) }
        assertFalse(a.note(at + 5000)); assertFalse(b.note(at + 5000))
        assertEquals(a.log.file(at).items, b.log.file(at).items)
        assertEquals(look(a), look(b))
    }
    /** A library without the ids, which are each device's own. */
    private fun look(p: Phone): List<String> {
        val l = p.n.library
        fun shot(f: Frame) = "${f.number}/${f.clientId}/${l.lens(f.lensId)?.name}/${f.aperture}/${f.notes}/${f.filter}/${p.n.photos[f.clientId]?.file}/${f.exposures.orEmpty().map { "${it.clientId} ${it.shutter}" }}"
        fun roll(r: Roll) = "${r.film} ${r.status} ${l.camera(r.cameraId)?.name} ${r.back} ${r.storage} ${r.lab} ${r.check} ${r.segments.orEmpty().map { "${l.camera(it.cameraId)?.name}:${it.start}" }} ${r.shots.map(::shot)}"
        return l.cameras.map { "${it.name} ${l.lens(it.defaultLensId)?.name}" } + l.lenses.map { it.name } + l.stocks.map { it.name } + (l.shot + l.inStock).map(::roll) + p.n.extras.map { it.text } + l.labs.orEmpty()
    }
    private fun fill(p: Phone, film: String): Int {
        val lens = p.n.addLens("Summicron 50", 2.0, "")
        val cam = p.n.addCamera("Leica M4", "35mm", lens, "", false)
        val stock = p.n.film(Film.all.first { it.title == film })
        p.n.purchase(Barcode("4006381333931", stock, "35mm", 36, 2), stock, "35mm", 36, 1, 2, null, "Fridge", null, true, day)
        p.n.load(p.n.library.inStock[0], p.n.library.camera(cam)!!, 400, day)
        p.n.quickShot(p.n.library.loaded[0].id, mapOf("aperture" to value(8.0)), day, null, null)
        return cam
    }

    @Test fun twoPhonesBecomeOneLog() {
        val a = Phone("a"); val b = Phone("b")
        a.n.startSharing(); b.n.startSharing()
        fill(a, "Ilford HP5 Plus")
        val cam = fill(b, "Kodak Portra 400")
        share(a, b, now + 10_000)
        val l = a.n.library
        assertEquals(listOf(1, 1, 2, 2, 1, 1), listOf(l.cameras.size, l.lenses.size, l.stocks.size, l.inStock.size, l.loaded.size, l.parked!!.size))
        assertNotNull(b.n.library.camera(b.n.current(cam)), "a camera that's on screen is still found")
        assertEquals(a.n, Wire.json.decodeFromString<Notebook>(Wire.json.encodeToString(a.n)))

        // Both log on the same roll without seeing each other.
        a.n.quickShot(a.n.library.loaded[0].id, mapOf("filter" to value("Yellow")), day.plusSeconds(100), null, null)
        b.n.quickShot(b.n.library.loaded[0].id, emptyMap(), day.plusSeconds(200), null, null)
        val f = b.n.library.loaded[0].shots[1]
        assertNull(b.n.setPhoto("p.jpg", f.clientId))
        b.n.save(ExtraExposure(Ids.make(), shutter = "1/60"), f, b.n.library.loaded[0], null)
        share(a, b, now + 300_000)
        val shots = a.n.library.loaded[0].shots
        assertEquals(listOf(1, 2, 3), shots.map { it.number })
        assertEquals("Yellow", shots[1].filter)
        assertEquals("1/60", shots[2].exposures?.first()?.shutter)
        assertEquals("p.jpg", a.n.photos[f.clientId]?.file)
        assertEquals(listOf<String?>("2,3"), a.n.library.renumbered.map { it.check })
        a.n.checked(a.n.library.renumbered[0])
        a.n.add(Extra("85B"))
        a.n.remove(Extra("Red"))
        share(a, b, now + 400_000)
        assertEquals(emptyList(), b.n.library.renumbered)
        assertEquals("85B", b.n.extras.last().name)
        assertTrue(b.n.extras.none { it.name == "Red" })

        // Deleted there, its photo goes here.
        val roll = a.n.library.loaded[0]
        assertEquals("p.jpg", a.n.delete(roll.shots[2], roll))
        a.note(now + 500_000)
        assertEquals(listOf("p.jpg"), b.take(listOf(a), now + 501_000))
        share(a, b, now + 510_000)
        b.n.finish(b.n.library.loaded[0], day.plusSeconds(600))
        b.n.sendToLab(b.n.library.developing!![0], "Hillvale", "2026-12-30")
        share(a, b, now + 700_000)
        assertEquals(listOf("Hillvale"), a.n.library.labs)
        assertEquals(emptyList(), a.n.library.loaded)
    }

    @Test fun aPhoneThatBelongedToAComputer() {
        val a = Phone("a"); val b = Phone("b")
        a.n.startSharing()
        fill(a, "Ilford HP5 Plus")
        b.n.paired("f")
        b.n.addLens("Mine", null, "")
        assertFalse(b.n.leaveForSharing(), "it hasn't been sent")
        b.n = Notebook()
        assertTrue(b.n.leaveForSharing())
        share(a, b, now + 10_000)
        assertEquals(1, b.n.library.loaded.size)
        b.n.stopSharing()
        assertEquals(1, b.n.library.loaded.size)
    }
}
