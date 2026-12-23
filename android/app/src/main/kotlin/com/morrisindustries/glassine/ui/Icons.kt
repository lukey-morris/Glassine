package com.morrisindustries.glassine.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** The desktop app's line icons (web/src/icons.jsx): 24 grid, 1.8 stroke, round ends. */
object Icons {
    private fun circle(x: Double, y: Double, r: Double) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"
    private fun icon(path: String) = lazy {
        ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
            .addPath(addPathNodes(path), stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()
    }

    val Camera by icon("M4 8h3l2-3h6l2 3h3v11H4z" + circle(12.0, 13.0, 3.5))
    val Film by icon("M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4")
    val Box by icon("M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9")
    val Flask by icon("M9 4h6M10 4v5.5l-5 8a1.7 1.7 0 0 0 1.5 2.5h11a1.7 1.7 0 0 0 1.5-2.5l-5-8V4M7.6 15h8.8")
    val Chart by icon("M5 20v-6M12 20V8M19 20v-9" + circle(5.0, 11.5, 1.8) + circle(12.0, 5.5, 1.8) + circle(19.0, 8.5, 1.8))
    val Search by icon(circle(11.0, 11.0, 6.5) + "M16 16l4.5 4.5")
    val Lens by icon(circle(12.0, 12.0, 8.5) + circle(12.0, 12.0, 4.0) + "M12 3.5v4.5M12 16v4.5")
    val Settings by icon("M4 7h9M17 7h3M4 17h3M11 17h9" + circle(15.0, 7.0, 2.0) + circle(9.0, 17.0, 2.0))
    val Plus by icon("M12 5v14M5 12h14")
    val Minus by icon("M5 12h14")
    val Sync by icon("M19 8a8 8 0 0 0-14.5 1.5M5 16a8 8 0 0 0 14.5-1.5M19 4v4h-4M5 20v-4h4")
    val More by icon(circle(12.0, 6.0, .8) + circle(12.0, 12.0, .8) + circle(12.0, 18.0, .8))
    val Down by icon("M7 10l5 5 5-5")
    val Right by icon("M10 7l5 5-5 5")
    val Left by icon("M14 7l-5 5 5 5")
    val Close by icon("M6 6l12 12M18 6L6 18")
    val Check by icon("M5 12.5l4.5 4.5L19 7.5")
    val Undo by icon("M9 14L4.5 9.5 9 5M5 9.5h9a5 5 0 0 1 0 10h-3")
    val Alert by icon("M12 4l9 16H3zM12 10v4.5M12 17v.2")
    val Pin by icon("M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" + circle(12.0, 10.0, 2.5))
    val Double by icon("M8 8h12v12h-12zM16 8V4H4v12h4")
}
