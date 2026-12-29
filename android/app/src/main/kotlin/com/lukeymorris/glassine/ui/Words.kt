package com.lukeymorris.glassine.ui

import android.content.Context
import android.graphics.Point
import android.hardware.display.DisplayManager
import android.view.Display
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import com.lukeymorris.glassine.core.LocalTime
import com.lukeymorris.glassine.core.Reciprocity
import com.lukeymorris.glassine.core.Scales
import java.math.BigDecimal
import java.math.RoundingMode
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

fun plain(n: Double): String = BigDecimal(n).setScale(2, RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
fun apertureText(a: Double?): String? = a?.let { "f/${plain(it)}" }
fun compensationText(n: Double) = if (n > 0) "+${plain(n)}" else plain(n).replace("-", "\u2212")
fun counted(n: Int, one: String) = "$n $one${if (n == 1) "" else "s"}"
fun money(cents: Int): String = runCatching { NumberFormat.getCurrencyInstance() }.getOrElse { NumberFormat.getNumberInstance() }.format(cents / 100.0)
fun sentence(s: String) = s.replaceFirstChar { it.uppercase() }

val formatNames = linkedMapOf("35mm" to "35mm", "120" to "120", "sheet" to "Sheet", "half_frame" to "Half frame")
fun formatName(f: String) = formatNames[f] ?: f
val modeNames = linkedMapOf("manual" to "Manual", "program" to "Program", "aperture" to "Aperture priority", "shutter" to "Shutter priority")

/** Days are kept as yyyy-MM-dd, sometimes with a time. */
fun day(s: String?): LocalDate? = s?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() }
private fun shown(s: String?, pattern: String) = s?.let { day(it)?.format(DateTimeFormatter.ofPattern(pattern)) ?: it }
fun shortDay(s: String?) = shown(s, "d MMM")
fun longDay(s: String?) = shown(s, "d MMM yyyy")
fun monthOf(s: String?) = shown(s, "MMM yyyy")
fun longMoment(t: LocalDateTime): String = t.format(DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm"))
fun momentOf(s: String?): String? = LocalTime.parse(s)?.format(DateTimeFormatter.ofPattern("d MMM, HH:mm"))

/** Slowest first, with any that aren't the usual ones in their places. */
fun shutterStops(own: List<String?>): List<String> = (Scales.shutters + own.filterNotNull()).distinct().let { all ->
    all.filter { Reciprocity.seconds(it) == null } + all.filter { Reciprocity.seconds(it) != null }.sortedByDescending { Reciprocity.seconds(it) }
}

fun ago(millis: Long): String {
    val then = LocalDateTime.ofInstant(Instant.ofEpochMilli(millis), ZoneId.systemDefault())
    val minutes = (System.currentTimeMillis() - millis) / 60_000
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "${counted(minutes.toInt(), "minute")} ago"
        then.toLocalDate() == LocalDate.now() -> "today at ${then.format(DateTimeFormatter.ofPattern("HH:mm"))}"
        else -> then.format(DateTimeFormatter.ofPattern("d MMM, HH:mm"))
    }
}
fun List<String?>.dotted() = filterNotNull().joinToString(", ")

/** What to call what this runs on. */
val Context.device get() = if (isTablet) "tablet" else "phone"
val device @Composable get() = LocalContext.current.device
/** By the whole screen, not the window: a tablet stays one beside another app. A foldable changes as it opens. */
@Suppress("DEPRECATION")
val Context.isTablet: Boolean
    get() {
        val screen = Point()
        getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).getRealSize(screen)
        return minOf(screen.x, screen.y) >= 600 * resources.displayMetrics.density
    }
