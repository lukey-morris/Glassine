package com.lukeymorris.glassine.core

import kotlin.math.abs
import kotlin.math.log2
import kotlin.math.roundToInt
import kotlin.math.round

/**
 * Which exposure suits the light. Every pair of aperture and shutter with the same sum of stops lets in as much light, so
 * the whole meter is a sum: Av + Tv = EV + the film's speed - what the user adds. The iPhone app has the same (Core/LightMeter.swift).
 */
data class LightMeter(
    /** The light, as an exposure value at ISO 100. */
    val light: Double = 0.0,
    val iso: Double,
    /** Widest first. */
    val apertures: List<Double>,
    val fastest: String = "1/1000",
    /** Stops of extra light for the film: for this shot, and to match another meter. */
    val compensation: Double = 0.0,
    val match: Double = 0.0,
    val tone: Tone = Tone.MIDTONE,
    val keep: Keep = Keep.APERTURE,
    /** Where the kept setting is, in stops. Between two settings while it's dragged. */
    val kept: Double = 6.0,
) {
    /** What stays put when the light changes. */
    enum class Keep { APERTURE, SHUTTER }
    /** What the spot is. Left alone, a meter makes anything a mid-tone. */
    enum class Tone(val stops: Double) { SHADOW(-2.0), MIDTONE(0.0), HIGHLIGHT(2.0) }
    sealed interface Problem {
        /** Stops too bright for the fastest shutter, or for the smallest aperture. */
        data class TooBrightForShutter(val stops: Int) : Problem
        data class TooBrightForAperture(val stops: Int) : Problem
        /** Stops too dark for the widest aperture. */
        data class TooDark(val stops: Int) : Problem
        /** Needs a longer exposure than there's a setting for. */
        data object TooLong : Problem
    }

    private val sum get() = light + log2(iso / 100) - compensation - match - tone.stops
    /** Where the dial is, in stops of aperture. The two rows move together. */
    val apertureStops get() = if (keep == Keep.APERTURE) kept else sum - kept
    val shutterStops get() = sum - apertureStops

    val aperture get() = nearest(apertureStops, apertures)
    val shutter get() = shutters.minBy { abs(stops(it)!! - shutterStops) }

    /** How far each setting is from the middle of the dial, in stops. An aperture is above the shutter it goes with. */
    fun offset(aperture: Double) = stops(aperture) - apertureStops
    fun offset(shutter: String) = shutterStops - stops(shutter)!!
    fun canUse(shutter: String) = stops(shutter)!! <= stops(fastest)!!

    val problem: Problem?
        get() {
            val over = shutterStops - stops(fastest)!!
            val wide = stops(apertures.first()) - apertureStops
            val small = apertureStops - stops(apertures.last())
            fun whole(n: Double) = maxOf(1, n.roundToInt())
            return when {
                over >= 0.5 -> Problem.TooBrightForShutter(whole(over))
                shutterStops <= stops(shutters.last())!! - 0.5 -> Problem.TooLong
                wide >= 0.5 -> Problem.TooDark(whole(wide))
                small >= 0.5 -> Problem.TooBrightForAperture(whole(small))
                else -> null
            }
        }

    /** Whether the camera can be set to this. In the dark or with the lens stopped right down, it's still the closest there is. */
    val canShoot get() = problem !is Problem.TooBrightForShutter && problem != Problem.TooLong

    // Changing it

    /** Slides the dial towards smaller apertures, by stops. */
    fun slide(to: Double) = copy(kept = (if (keep == Keep.APERTURE) to else sum - to).coerceIn(limits))
    /** The kept setting goes to the nearest one there is. */
    fun settle() = copy(kept = if (keep == Keep.APERTURE) stops(nearest(kept, apertures)) else round(kept).coerceIn(limits))
    /** The settings stay as they are. */
    fun keep(k: Keep) = if (k == keep) this else copy(keep = k, kept = if (k == Keep.APERTURE) stops(aperture) else stops(shutter)!!).settle()
    /** One setting along, for TalkBack and keyboards. */
    fun step(smaller: Boolean) = if (keep == Keep.APERTURE) apertures.getOrNull(apertures.indexOf(aperture) + if (smaller) 1 else -1)?.let { copy(kept = stops(it)) } ?: this
    else copy(kept = kept + if (smaller) -1 else 1).settle()
    private val limits get() = if (keep == Keep.APERTURE) stops(apertures.first())..stops(apertures.last()) else stops(shutters.last())!!..stops(fastest)!!

    /** What a shot logged from the meter keeps. */
    val settings: Fields get() = mapOf("aperture" to value(aperture), "shutter" to value(shutter)) + if (compensation != 0.0) mapOf("exposure_comp" to value(compensation)) else emptyMap()
    /** Seconds, when it's a time that film may need more than. */
    val long: Double? get() = Reciprocity.seconds(shutter)?.takeIf { it >= 1 }

    companion object {
        /** Fastest first. The long ones are for B. */
        val shutters = listOf("1/8000", "1/4000", "1/2000", "1/1000", "1/500", "1/250", "1/125", "1/60", "1/30", "1/15", "1/8", "1/4", "1/2", "1", "2", "4", "8", "15", "30", "60", "120", "240")
        /** A camera's own fastest shutter. */
        val fastestShutters = shutters.take(7)

        /** f/5.6 is really 5.66, so the names go to the nearest sixth of a stop. */
        fun stops(aperture: Double) = round(log2(aperture * aperture) * 6) / 6
        fun stops(shutter: String?) = Reciprocity.seconds(shutter)?.let { round(-log2(it)) + 0.0 }
        private fun nearest(stops: Double, all: List<Double>) = all.minBy { abs(stops(it) - stops) }

        fun start(iso: Double, apertures: List<Double>, fastest: String = "1/1000", keep: Keep = Keep.APERTURE, aperture: Double? = null, shutter: String? = null): LightMeter {
            val all = apertures.ifEmpty { Scales.apertures(widest = null) }.sorted()
            val t = if (keep == Keep.SHUTTER) stops(shutter) else null
            return LightMeter(iso = iso, apertures = all, fastest = fastest, keep = if (t == null) Keep.APERTURE else Keep.SHUTTER, kept = t ?: stops(aperture ?: 8.0)).settle()
        }

        /** What the phone's own camera chose for the same light. [off] is how many stops brighter the scene is than that exposure. */
        fun light(aperture: Double, seconds: Double, iso: Double, off: Double = 0.0): Double? =
            if (aperture <= 0 || seconds <= 0 || iso <= 0) null else (log2(aperture * aperture / seconds) - log2(iso / 100) + off).takeIf { it.isFinite() }
        /** Follows the light without flickering between two settings. A real change shows at once. */
        fun smooth(before: Double?, now: Double) = if (before == null || abs(now - before) > 0.7) now else before + (now - before) * 0.2
    }
}

/** Waits for a camera to finish adjusting, for a meter that reads the light once. */
class Settling(private val since: Long) {
    private val last = ArrayDeque<Double>()

    /** The light at [now], in milliseconds, or null while it's still changing. */
    fun add(ev: Double, now: Long): Double? {
        if (now - since < 400) return null // it still has the last exposure
        last.addLast(ev)
        if (last.size > 4) last.removeFirst()
        val steady = last.size == 4 && last.max() - last.min() <= 0.15
        return if (steady || now - since >= 1500) last.average() else null
    }
}
