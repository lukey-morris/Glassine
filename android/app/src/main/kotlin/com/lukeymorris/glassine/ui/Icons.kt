package com.lukeymorris.glassine.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** The desktop app's line icons (web/src/icons.jsx): 24 grid, 1.6 stroke, round ends. */
object Icons {
    private fun circle(x: Double, y: Double, r: Double) = "M${x - r} ${y}a$r $r 0 1 0 ${2 * r} 0a$r $r 0 1 0 ${-2 * r} 0z"
    private fun icon(path: String, full: Boolean = false) = lazy {
        ImageVector.Builder(defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
            .addPath(addPathNodes(path), fill = if (full) SolidColor(Color.Black) else null, stroke = SolidColor(Color.Black), strokeLineWidth = 1.6f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round).build()
    }

    val Camera by icon("M4 8h4l1.5-2.5h5L16 8h4v11H4z" + circle(12.0, 13.0, 3.5))
    val Photos by icon("M4 5h16v14H4zM4 16l4.5-4.5 3.5 3.5 3-3 5 5" + circle(15.5, 8.8, 1.3))
    val Film by icon("M7.5 6h9a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5h-9a1.5 1.5 0 0 1-1.5-1.5v-10a1.5 1.5 0 0 1 1.5-1.5zM10 6V3.5h4V6M6 15h12")
    val Box by icon("M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9")
    val Flask by icon("M9 4h6M10 4v6l-4.5 8.5h13L14 10V4")
    val Chart by icon("M4 20h16M7 20v-6M12 20V6M17 20v-9")
    val Search by icon(circle(11.0, 11.0, 6.5) + "M16 16l4.5 4.5")
    val Lens by icon(circle(12.0, 12.0, 8.5) + circle(12.0, 12.0, 4.0) + "M12 3.5v4.5M12 16v4.5")
    val Settings by icon(circle(12.0, 12.0, 3.0) + "M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1")
    val Adjust by icon("M4 7h9M17 7h3M4 17h3M11 17h9" + circle(15.0, 7.0, 2.0) + circle(9.0, 17.0, 2.0))
    val Plus by icon("M12 5v14M5 12h14")
    val Minus by icon("M5 12h14")
    val Sync by icon("M19 8a8 8 0 0 0-14.5 1.5M5 16a8 8 0 0 0 14.5-1.5M19 4v4h-4M5 20v-4h4")
    val Synced by icon("M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18zM9.5 13.2l2 2 3.5-3.5")
    val More by icon(circle(12.0, 6.0, .8) + circle(12.0, 12.0, .8) + circle(12.0, 18.0, .8))
    val Down by icon("M7 10l5 5 5-5")
    val Right by icon("M10 7l5 5-5 5")
    val Left by icon("M14 7l-5 5 5 5")
    val Close by icon("M6 6l12 12M18 6L6 18")
    val Check by icon("M5 12.5l4.5 4.5L19 7.5")
    val Undo by icon("M9 14L4.5 9.5 9 5M5 9.5h9a5 5 0 0 1 0 10h-3")
    val Redo by icon("M15 14l4.5-4.5L15 5M19 9.5h-9a5 5 0 0 0 0 10h3")
    val Sheet by icon("M4 5h16v14H4zM4 12h16M9.3 5v14M14.7 5v14")
    val List by icon("M4 5h16v14H4zM10 5v14M6.5 9h1M6.5 12h1")
    val Share by icon("M12 15V4M8 7.5L12 3.5l4 4M7 11H5v9h14v-9h-2")
    val Crop by icon("M7 3v14h14M3 7h14v14")
    val Loupe by icon(circle(12.0, 12.0, 8.0) + circle(12.0, 12.0, 4.5))
    val Eraser by icon("M9 19l-5-5 9.5-9.5 6 6L11 19zM8.5 9.5l6 6M9 19h11")
    val Trash by icon("M5 7h14M9.5 7V4.5h5V7M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5")
    val Eye by icon("M3 12c2.5-4 5.5-6 9-6s6.5 2 9 6c-2.5 4-5.5 6-9 6s-6.5-2-9-6z" + circle(12.0, 12.0, 2.5))
    val EyeOff by icon("M3 12c2.5-4 5.5-6 9-6s6.5 2 9 6c-2.5 4-5.5 6-9 6s-6.5-2-9-6zM4.5 19.5l15-15")
    val Finger by icon("M9 12.5V5a1.7 1.7 0 0 1 3.4 0v5.5l5 1.2a2 2 0 0 1 1.5 2.3l-.9 4.5a2.5 2.5 0 0 1-2.5 2h-3a3 3 0 0 1-2.3-1.1L5.8 14.8a1.5 1.5 0 0 1 2.2-2z")
    val Flag by icon("M6 21V4h12l-3 4.5 3 4.5H6")
    private const val STAR = "M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"
    val Star by icon(STAR)
    val StarFull by icon(STAR, full = true)
    val Alert by icon("M12 4l9 16H3zM12 10v4.5M12 17v.2")
    val Map by icon("M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14")
    val Pin by icon("M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" + circle(12.0, 10.0, 2.5))
    val Meter by icon(circle(12.0, 12.0, 8.5) + "M12 14l3-5")
    val Lock by icon("M6 11h12v9h-12zM8.5 11V8a3.5 3.5 0 0 1 7 0v3")
    val Timer by icon(circle(12.0, 13.5, 7.5) + "M12 9.5v4M9.5 3h5")
    val Double by icon("M8 8h12v12h-12zM16 8V4H4v12h4")
}
