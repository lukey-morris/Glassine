package com.lukeymorris.glassine.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.core.Stats
import java.time.Month
import java.time.format.TextStyle
import java.util.Locale

/** The computer's stats as of the last sync, or this phone's own without a computer. */
@Composable
fun StatsTab(inside: PaddingValues) {
    val store = LocalStore.current
    val all = store.library.stats ?: emptyList()
    var chosen by rememberSaveable { mutableStateOf<String?>(null) }
    val s = all.firstOrNull { it.id == chosen } ?: all.firstOrNull()
    val wide = LocalWidth.current >= 680.dp && s != null
    Body(inside, full = wide) {
        if (!store.library.canManageStock && store.notebook.syncedAt != null) item { UpdateNote("see your stats here") }
        else if (s == null) item { Empty(Icons.Chart, "No stats yet", if (store.canAdd) "They appear once you've loaded a roll." else "They appear once you've loaded a roll and synced.") }
        if (s == null) return@Body
        if (all.count { it.year != null } > 1) item { Group { Choice("Year", s.id, all.map { it.id to (it.year ?: "All years") }) { chosen = it } } }
        val frames = s.totals.frames > 0 // someone who never logs frames still gets a chart
        val n = if (frames) s.totals.frames else s.totals.rolls
        val unit = if (frames) "frame" else "roll"
        val synced = store.notebook.syncedAt
        val totals = @Composable {
            Row(Modifier.padding(bottom = 12.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(18.dp)) {
                Text("$n", Modifier.alignByBaseline(), style = Thin, fontSize = 104.sp, lineHeight = 104.sp, maxLines = 1)
                Text("${counted(n, unit).substringAfter(" ")} shot${s.year?.let { " in $it" } ?: ""}", Modifier.alignByBaseline(), MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Group(note = if (synced == null || store.sharing) null else if (store.computer == null) "From the computer you used before. Rolls since then are counted once you pair again." else "As of the last sync, ${ago(synced)}.") {
                Stems(points(s, all, frames), unit)
                if (frames) Fact("Rolls", "${s.totals.rolls}")
                if (s.totals.costCents > 0) Fact("Film and development", money(s.totals.costCents))
                s.totals.costPerFrameCents?.let { Fact("Cost per frame", money(it)) }
            }
        }
        val counts = listOf(Triple("Film", "roll", s.films), Triple("Cameras", "roll", s.cameras), Triple("Lenses", "frame", s.lenses)).filter { it.third.isNotEmpty() }
        if (wide) item {
            Row(horizontalArrangement = Arrangement.spacedBy(48.dp)) {
                Column(Modifier.weight(1f)) { totals() }
                Column(Modifier.weight(1f), Arrangement.spacedBy(24.dp)) { for ((title, u, rows) in counts) Meters(title, u, rows) }
            }
        } else {
            item { Column { totals() } }
            for ((title, u, rows) in counts) item { Meters(title, u, rows) }
        }
    }
}

private class Point(val label: String, val full: String, val value: Int)

private fun points(s: Stats, all: List<Stats>, frames: Boolean): List<Point> {
    fun of(f: Int, r: Int) = if (frames) f else r
    s.months?.let { months ->
        return months.filter { it.month in 1..12 }.map { m ->
            val month = Month.of(m.month)
            Point(month.getDisplayName(TextStyle.NARROW_STANDALONE, Locale.getDefault()), month.getDisplayName(TextStyle.FULL_STANDALONE, Locale.getDefault()), of(m.frames, m.rolls))
        }
    }
    return all.filter { it.year != null }.take(12).reversed().map { Point("\u2019${it.year!!.takeLast(2)}", it.year!!, of(it.totals.frames, it.totals.rolls)) }
}

/** A thin line for each month or year, and a yellow one for the most. */
@Composable
private fun Stems(points: List<Point>, unit: String) {
    val most = maxOf(1, points.maxOfOrNull { it.value } ?: 1)
    val colours = MaterialTheme.colorScheme
    val high = 130.dp
    Row(Modifier.fillMaxWidth().ruled().padding(vertical = 10.dp)) {
        for (p in points) Column(Modifier.weight(1f).clearAndSetSemantics { contentDescription = "${p.full}, ${counted(p.value, unit)}" }, horizontalAlignment = Alignment.CenterHorizontally) {
            val top = p.value == most
            Column(Modifier.fillMaxWidth().height(high + with(LocalDensity.current) { 18.sp.toDp() }).ruled(), Arrangement.Bottom, Alignment.CenterHorizontally) {
                if (p.value > 0) {
                    Text("${p.value}", style = MaterialTheme.typography.labelSmall, maxLines = 1, softWrap = false)
                    Box(Modifier.width(if (top) 3.dp else 1.5.dp).height(high * (p.value.toFloat() / most)).background(if (top) colours.tertiary else colours.onSurface))
                }
            }
            Spacer(Modifier.height(4.dp))
            Text(p.label, style = MaterialTheme.typography.labelSmall, color = colours.onSurfaceVariant, maxLines = 1, softWrap = false)
        }
    }
}

@Composable
private fun Meters(title: String, unit: String, rows: List<Stats.Count>) = Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
    val lib = LocalStore.current.library
    val most = maxOf(1, rows.maxOf { it.count })
    val colours = MaterialTheme.colorScheme
    Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    for (r in rows) Row(Modifier.clearAndSetSemantics { contentDescription = "${r.name ?: "Unknown"}, ${counted(r.count, unit)}" }, Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        if (title == "Film") r.name?.let { film -> Canister(film, lib.stocks.firstOrNull { it.name == film }?.boxIso ?: 0, "35mm", 42.dp) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(6.dp)) {
            Row { Text(r.name ?: "Unknown", Modifier.weight(1f)); Text("${r.count}") }
            Box(Modifier.fillMaxWidth().height(2.dp)) {
                Box(Modifier.fillMaxWidth().height(1.dp).align(Alignment.BottomStart).background(colours.outlineVariant))
                Box(Modifier.fillMaxWidth(r.count.toFloat() / most).height(2.dp).background(colours.onSurface))
            }
        }
    }
}
