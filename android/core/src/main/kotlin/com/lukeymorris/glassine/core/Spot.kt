package com.lukeymorris.glassine.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt

/** Where a shot was taken, to about 10 cm. Mirrors ios/Core's Spot.swift. */
class Spot(lat: Double, lng: Double) {
    val lat = (lat * 1e6).roundToLong() / 1e6
    val lng = (lng * 1e6).roundToLong() / 1e6

    /** For reading: 37.81620° S, 144.96120° E */
    val text: String
        get() {
            fun part(v: Double, plus: String, minus: String) = "%.5f° ".format(java.util.Locale.ROOT, abs(v)) + if (v < 0) minus else plus
            return "${part(lat, "N", "S")}, ${part(lng, "E", "W")}"
        }

    fun metresTo(s: Spot): Double {
        val r = PI / 180
        val a = sin((s.lat - lat) * r / 2).pow(2) + cos(lat * r) * cos(s.lat * r) * sin((s.lng - lng) * r / 2).pow(2)
        return 2 * 6_371_000 * asin(min(1.0, sqrt(a)))
    }

    override fun equals(other: Any?) = other is Spot && other.lat == lat && other.lng == lng
    override fun hashCode() = 31 * lat.hashCode() + lng.hashCode()
    override fun toString() = "$lat,$lng"
}

val Frame.spot get() = if (lat != null && lng != null) Spot(lat, lng) else null
fun Frame.at(spot: Spot?) = copy(lat = spot?.lat, lng = spot?.lng, placePoint = null)
/** The spot, unless it's only the middle of a named place. */
val Frame.exactSpot get() = if (placePoint == 1) null else spot

/** The frame to copy a location from: the last one before [frame] that has one, or else the first after it. */
fun Roll.neighbour(frame: Frame): Frame? {
    val placed = shots.filter { it.clientId != frame.clientId && it.exactSpot != null }
    return placed.lastOrNull { it.number < frame.number } ?: placed.firstOrNull { it.number > frame.number }
}
