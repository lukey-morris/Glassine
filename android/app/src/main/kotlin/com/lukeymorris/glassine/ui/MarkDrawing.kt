package com.lukeymorris.glassine.ui

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import com.lukeymorris.glassine.core.Fitted
import com.lukeymorris.glassine.core.Mark
import kotlin.math.max
import kotlin.math.roundToInt

/** The same colours as on the computer (web/src/Marks.jsx). */
val Mark.Colour.ink get() = when (this) { Mark.Colour.RED -> 0xFFD6241F.toInt(); Mark.Colour.WHITE -> 0xFFFFFFFF.toInt(); Mark.Colour.YELLOW -> 0xFFFFD23E.toInt() }

/**
 * A mark, ready to draw at any size. It's drawn as web/src/Marks.jsx and ios/Glassine/MarkDrawing.swift do,
 * so it looks the same everywhere.
 */
class DrawnMark(val mark: Mark) {
    private class Line(val path: Path, val width: Float)

    /** A line that gets thicker and thinner, as a few paths that each have one thickness. */
    private val lines: List<Line> = buildList {
        fun width(pressure: Double) = (mark.width * max(1, (pressure * 8).roundToInt()) / 8 * UNIT).toFloat()
        fun Path.to(p: Mark.Point) = lineTo((p.x * UNIT).toFloat(), (p.y * UNIT).toFloat())
        fun from(p: Mark.Point) = Path().apply { moveTo((p.x * UNIT).toFloat(), (p.y * UNIT).toFloat()) }
        val p = mark.path
        if (p.isEmpty()) return@buildList
        if (mark.kind == Mark.Kind.CROP) add(Line(from(p[0]).apply { for (q in p.drop(1)) to(q); close() }, width(1.0)))
        else if (p.size == 1) add(Line(from(p[0]).apply { rLineTo(0.01f, 0f) }, width(p[0].pressure)))
        else {
            var i = 1
            while (i < p.size) {
                val w = width(p[i].pressure)
                val path = from(p[i - 1])
                while (i < p.size && width(p[i].pressure) == w) path.to(p[i++])
                add(Line(path, w))
            }
        }
    }

    /** Draws it on a picture that's shown at [at]. White and yellow get a dark edge on white paper. */
    fun draw(c: Canvas, at: Fitted, onPaper: Boolean = false) {
        val scale = (at.width / UNIT).toFloat()
        c.save()
        c.translate(at.x.toFloat(), at.y.toFloat())
        c.scale(scale, scale)
        if (onPaper && mark.colour != Mark.Colour.RED) stroke(c, 0xFF333333.toInt(), 0.004f * UNIT)
        stroke(c, mark.colour.ink, 0f)
        c.restore()
    }
    private fun stroke(c: Canvas, ink: Int, extra: Float) {
        paint.color = ink
        for (l in lines) { paint.strokeWidth = l.width + extra; c.drawPath(l.path, paint) }
    }

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND }
    private companion object { /** A picture's width in the paths, so their numbers aren't tiny. */ const val UNIT = 1000f }
}
