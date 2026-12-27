package com.lukeymorris.glassine.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.core.Roll
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** A light table: for film, never for forms. A little dimmer when the app is [dark]. */
fun Modifier.bed(dark: Boolean) = clip(RoundedCornerShape(14.dp)).drawBehind {
    val (middle, rim, edge) = if (dark) Triple(Color(0xFFDFE6E8), Color(0xFFCBD5D9), Color(0xFFA9B6BC)) else Triple(Color.White, Color(0xFFF2F8FA), Color(0xFFE2EBEF))
    drawRect(Brush.radialGradient(0.4f to middle, 0.76f to rim, 1f to edge, center = Offset(size.width / 2, size.height * 0.4f), radius = maxOf(size.width * 0.75f, size.height * 0.9f)))
    val w = 1.dp.toPx()
    drawRoundRect(if (dark) edge else Color(0xFFD5DEE2), Offset(w / 2, w / 2), androidx.compose.ui.geometry.Size(size.width - w, size.height - w), CornerRadius(14.dp.toPx()), Stroke(w))
}

/** Something on the light table. The light stays on in the dark, so what's on it keeps its daytime colours. */
@Composable
fun Bed(modifier: Modifier = Modifier, inner: PaddingValues = PaddingValues(horizontal = 16.dp, vertical = 12.dp), content: @Composable ColumnScope.() -> Unit) {
    val dark = MaterialTheme.colorScheme.isDark
    MaterialTheme(onBed, shapes = MaterialTheme.shapes, typography = MaterialTheme.typography) {
        CompositionLocalProvider(LocalContentColor provides onBed.onSurface) { Column(modifier.fillMaxWidth().bed(dark).padding(inner), content = content) }
    }
}

/** How many months the line covers: as few as show every film, up to ten years. */
private fun months(last: LocalDate, now: LocalDate) = ChronoUnit.MONTHS.between(now, last).let { away -> listOf(12, 24, 36, 48, 60, 84, 120).firstOrNull { away <= it } ?: 120 }

/** Whether there's enough film with a date to lay out. */
fun hasExpiryLine(rolls: List<Roll>) = rolls.filter { day(it.expiresOn) != null }.distinctBy { it.stockId to it.format }.size > 1

/** One canister of each film along the date it expires, as wide as it's given. [rolls] is everything in stock. */
@Composable
fun ExpiryLine(rolls: List<Roll>, modifier: Modifier = Modifier, height: Dp = 58.dp) = BoxWithConstraints(modifier.fillMaxWidth().clearAndSetSemantics {}) {
    val now = LocalDate.now()
    val can = height * (92f / 138)
    val room = maxOf(1, ((maxWidth + 5.dp) / (can + 5.dp)).toInt())
    val films = rolls.filter { day(it.expiresOn) != null }.sortedBy { it.expiresOn }.distinctBy { it.stockId to it.format }.take(room)
    if (films.isEmpty()) return@BoxWithConstraints
    val span = months(day(films.last().expiresOn)!!, now)
    val length = ChronoUnit.DAYS.between(now, now.plusMonths(span.toLong())).toFloat()
    fun part(r: Roll) = (ChronoUnit.DAYS.between(now, day(r.expiresOn)) / length).coerceIn(0f, 1f)
    // Each where it belongs, or as near as the ones beside it allow.
    val at = films.map { (maxWidth * part(it) - can / 2).coerceIn(0.dp, maxWidth - can) }.toMutableList()
    for (i in 1..at.lastIndex) at[i] = maxOf(at[i], at[i - 1] + can + 5.dp)
    for (i in at.indices.reversed()) at[i] = minOf(at[i], if (i == at.lastIndex) maxWidth - can else at[i + 1] - can - 5.dp)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.fillMaxWidth().height(height)) { films.forEachIndexed { i, r -> Canister(r, height, Modifier.offset(x = at[i])) } }
        val pattern = DateTimeFormatter.ofPattern("MMM yy")
        Ruler(24, 6, (0..4).map { it / 4f to if (it == 0) "Now" else now.plusMonths((span * it / 4).toLong()).format(pattern) }, part(films[0]))
    }
}
