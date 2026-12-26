package com.lukeymorris.glassine.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round

/**
 * A grease pencil mark on a frame, stored as the computer stores it (server/src/sync/marks.js).
 * Positions and thickness are fractions of the picture's width, down as well as across, so a mark
 * stays where it was drawn whatever size the picture is shown at. It can run past the picture's edges.
 */
@Serializable
data class Mark(
    @SerialName("c") val colour: Colour,
    @SerialName("t") val kind: Kind,
    @SerialName("w") val width: Double,
    /** A crop has two: opposite corners. */
    @SerialName("p") val points: List<Point>,
) {
    @Serializable enum class Colour { @SerialName("red") RED, @SerialName("white") WHITE, @SerialName("yellow") YELLOW }
    @Serializable enum class Kind { @SerialName("pen") PEN, @SerialName("crop") CROP }

    /** [pressure] is 0 to 1. The line is width * pressure thick here. */
    @Serializable(PointAsList::class)
    data class Point(val x: Double, val y: Double, val pressure: Double = 1.0)

    /** The lines to draw or touch: a crop's four sides, or the line itself. */
    val path: List<Point>
        get() {
            if (kind != Kind.CROP || points.size != 2) return points
            val (a, b) = points
            return listOf(a, Point(b.x, a.y), b, Point(a.x, b.y), a)
        }

    /** Whether an eraser of this radius touches it. */
    fun isTouched(x: Double, y: Double, radius: Double): Boolean {
        val p = path
        val reach = radius + width / 2
        if (p.size == 1) return hypot(p[0].x - x, p[0].y - y) <= reach
        for (i in 1 until p.size) {
            val a = p[i - 1]
            val dx = p[i].x - a.x
            val dy = p[i].y - a.y
            val long = dx * dx + dy * dy
            val t = if (long == 0.0) 0.0 else (((x - a.x) * dx + (y - a.y) * dy) / long).coerceIn(0.0, 1.0)
            if (hypot(a.x + t * dx - x, a.y + t * dy - y) <= reach) return true
        }
        return false
    }

    companion object {
        private fun rounded(v: Double) = round(v * 10000) / 10000
        private fun Point.rounded() = Point(rounded(x), rounded(y), rounded(pressure.coerceIn(0.0, 1.0)))

        /** A drawn line, without the points that are too close together to see. */
        fun line(colour: Colour, width: Double, line: List<Point>): Mark {
            val kept = ArrayList<Point>()
            for ((i, p) in line.withIndex()) {
                val last = kept.lastOrNull()
                if (last == null || i == line.lastIndex || hypot(last.x - p.x, last.y - p.y) >= 0.002) kept += p.rounded()
            }
            return Mark(colour, Kind.PEN, rounded(width), kept)
        }
        fun crop(colour: Colour, width: Double, a: Point, b: Point) =
            Mark(colour, Kind.CROP, rounded(width), listOf(a, b).map { it.copy(pressure = 1.0).rounded() })
    }
}

/** [x, y, pressure] */
private object PointAsList : KSerializer<Mark.Point> {
    private val list = ListSerializer(Double.serializer())
    override val descriptor = list.descriptor
    override fun serialize(encoder: Encoder, value: Mark.Point) = list.serialize(encoder, listOf(value.x, value.y, value.pressure))
    override fun deserialize(decoder: Decoder) = list.deserialize(decoder).let { Mark.Point(it[0], it[1], it.getOrElse(2) { 1.0 }) }
}

/** What was changed by each step on a contact sheet, so it can be undone and done again. A step is frame → its marks. */
data class MarkHistory(val past: List<Map<Int, List<Mark>>> = emptyList(), val future: List<Map<Int, List<Mark>>> = emptyList()) {
    /** [before] holds the frames a step is about to change, as they are now. */
    fun add(before: Map<Int, List<Mark>>) = MarkHistory(past + before)
    /** The marks to go back to, and the history after that. [now] reads a frame's marks. */
    fun undo(now: (Int) -> List<Mark>) = past.lastOrNull()?.let { step -> step to MarkHistory(past.dropLast(1), future + step.keys.associateWith(now)) }
    fun redo(now: (Int) -> List<Mark>) = future.lastOrNull()?.let { step -> step to MarkHistory(past + step.keys.associateWith(now), future.dropLast(1)) }
}

/** A picture shown whole inside a box, and where a point in the box is on it. */
data class Fitted(val x: Double, val y: Double, val width: Double, val height: Double) {
    fun point(px: Double, py: Double, pressure: Double = 1.0) = Mark.Point((px - x) / width, (py - y) / width, pressure)
    fun place(p: Mark.Point) = x + p.x * width to y + p.y * width

    companion object {
        /** [ratio] is the picture's width over its height. */
        fun inside(ratio: Double, x: Double, y: Double, width: Double, height: Double): Fitted {
            val w = min(width, height * ratio)
            val h = w / ratio
            return Fitted(x + (width - w) / 2, y + (height - h) / 2, w, h)
        }
    }
}

/** How film is cut: frames in a strip, and the frame's shape. */
data class Strips(val perStrip: Int, /** Width over height. */ val ratio: Double, val narrowest: Double, val hasHoles: Boolean) {
    fun columns(width: Double) = max(2, min(perStrip, (width / narrowest).toInt()))

    companion object {
        /** The same as the desktop app (web/src/ContactSheet.jsx). Sheet film has no strips, so it's laid out four across. */
        fun of(roll: SheetRoll): Strips = when (roll.format) {
            "35mm" -> Strips(6, 1.5, 130.0, true)
            "half_frame" -> Strips(8, 0.75, 90.0, true)
            "120" -> Strips(4, 1.0, 150.0, false)
            else -> {
                val w = roll.widthMm ?: 0.0
                val h = roll.heightMm ?: 0.0
                if (w > 0 && h > 0) Strips(if (w < 30) 8 else 5, w / h, 100.0, false) else Strips(4, 1.25, 150.0, false)
            }
        }
    }
}
