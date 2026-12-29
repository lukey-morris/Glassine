package com.lukeymorris.glassine.ui

import android.animation.ValueAnimator
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.Tab
import kotlin.math.PI
import kotlin.math.sin

/** What each tab had open and how far it was scrolled, while another one is shown. */
val LocalTabStates = compositionLocalOf<SaveableStateHolder> { error("No tab states") }

/** A page that slides sideways to the next tab, above the bar that chooses it. [content] gets the tab to draw, which can be the one that's leaving. */
@Composable
fun <T> Docked(page: T, tab: (T) -> Tab, onTab: (Tab) -> Unit, modifier: Modifier = Modifier, content: @Composable (T) -> Unit) = Column(modifier.fillMaxSize()) {
    val under = WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom).exclude(WindowInsets.ime)
    CompositionLocalProvider(LocalTabStates provides rememberSaveableStateHolder()) {
        AnimatedContent(
            page, Modifier.weight(1f).consumeWindowInsets(under), contentKey = tab, label = "tab",
            transitionSpec = {
                val way = if (tab(targetState) > tab(initialState)) 1 else -1
                slideInHorizontally(glide()) { it * way } togetherWith slideOutHorizontally(glide()) { -it * way }
            },
        ) { content(it) }
    }
    Dock(tab(page), onTab, under)
}

/** The tabs along the bottom: a thin line, line icons with their names, and a yellow line over where you are. */
@Composable
private fun Dock(tab: Tab, onTab: (Tab) -> Unit, under: WindowInsets) = Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background), horizontalAlignment = Alignment.CenterHorizontally) {
    val tabs = LocalStore.current.tabs
    val yellow = MaterialTheme.colorScheme.tertiary
    val at by animateFloatAsState(tabs.indexOf(tab).toFloat(), glide(), label = "line")
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    Row(
        Modifier.windowInsetsPadding(under.union(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))).widthIn(max = 640.dp).fillMaxWidth()
            .drawBehind {
                val wide = 30.dp.toPx()
                drawRect(yellow, Offset(size.width / tabs.size * (at + 0.5f) - wide / 2, -1.dp.toPx()), Size(wide, 2.5.dp.toPx()))
            }
            .selectableGroup(),
    ) { for (t in tabs) DockItem(t, t == tab, Modifier.weight(1f)) { onTab(t) } }
}

@Composable
private fun DockItem(tab: Tab, on: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val ink = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant
    // From 0 to 1 while a chosen icon does its small move.
    val move = remember { Animatable(1f) }
    var was by remember { mutableStateOf(on) }
    LaunchedEffect(on) {
        if (on && !was && ValueAnimator.areAnimatorsEnabled()) { move.snapTo(0f); move.animateTo(1f, tween(MOVE, easing = LinearEasing)) } else move.snapTo(1f)
        was = on
    }
    Column(
        modifier.selectable(on, remember { MutableInteractionSource() }, indication = null, role = Role.Tab, onClick = onClick).heightIn(min = 58.dp).padding(top = 7.dp, bottom = 5.dp),
        Arrangement.spacedBy(3.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
    ) {
        Canvas(Modifier.size(27.dp)) {
            val k = size.width / 26
            val grown = 1 + 0.16f * rise(move.value)
            scale(grown, grown, Offset(size.width / 2, size.height)) {
                scale(k, k, Offset.Zero) { drawPath(tabIcon(tab, move.value), ink, style = Stroke(if (on) 1.95f else 1.5f, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
            }
        }
        Text(tab.label, color = ink, fontFamily = Barlow, fontSize = 12.sp, lineHeight = 15.sp, fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1, softWrap = false, overflow = TextOverflow.Ellipsis)
    }
}

private const val MOVE = 420

/** Up and back again, without a bounce. */
private fun rise(t: Float) = if (t >= 1) 0f else sin(PI.toFloat() * t).let { it * it }
/** How far along a part is that starts at [from] and takes [ms]. Fast at first, soft at the end. */
private fun part(t: Float, from: Int, ms: Int): Float { val x = 1 - ((t * MOVE - from) / ms).coerceIn(0f, 1f); return 1 - x * x * x }

/**
 * A tab's icon on a 26 grid, [t] of the way through its move: the lens closes and opens, film stacks up, the tubes fill
 * or the bars grow. `TabIcon.swift` on the iPhone draws the same.
 */
internal fun tabIcon(tab: Tab, t: Float) = Path().apply {
    fun line(x1: Float, y1: Float, x2: Float, y2: Float) { moveTo(x1, y1); lineTo(x2, y2) }
    fun box(x: Float, y: Float, w: Float, h: Float, r: Float) = addRoundRect(RoundRect(Rect(Offset(x, y), Size(w, h)), CornerRadius(r)))
    when (tab) {
        Tab.CAMERAS -> {
            moveTo(3.5f, 8.7f); quadraticTo(3.5f, 6.7f, 5.5f, 6.7f); lineTo(8.2f, 6.7f); lineTo(9.8f, 4.5f); lineTo(16.2f, 4.5f); lineTo(17.8f, 6.7f); lineTo(20.5f, 6.7f)
            quadraticTo(22.5f, 6.7f, 22.5f, 8.7f); lineTo(22.5f, 19f); quadraticTo(22.5f, 21f, 20.5f, 21f); lineTo(5.5f, 21f); quadraticTo(3.5f, 21f, 3.5f, 19f); close()
            addOval(Rect(Offset(13f, 13.6f), 4.1f * (1 - 0.7f * rise(t))))
        }
        Tab.STOCK -> {
            box(4f, 9.5f, 18f, 13f, 1.5f)
            line(8.2f, 9.5f, 8.2f, 22.5f); line(17.8f, 9.5f, 17.8f, 22.5f); line(8.2f, 16f, 17.8f, 16f)
            for (y in listOf(13.8f, 18.2f)) { line(4f, y, 8.2f, y); line(17.8f, y, 22f, y) }
            for ((y, half, from) in listOf(Triple(6.5f, 7f, 40), Triple(3.5f, 5f, 130))) { val p = part(t, from, 280); if (p > 0) line(13 - half * p, 9.5f + (y - 9.5f) * p, 13 + half * p, 9.5f + (y - 9.5f) * p) }
        }
        Tab.LAB -> for ((x, level, from) in listOf(Triple(3.5f, 11f, 0), Triple(14.5f, 14.5f, 60))) {
            line(x, 4f, x + 8, 4f)
            moveTo(x + 1.5f, 4f); lineTo(x + 1.5f, 19.5f); arcTo(Rect(x + 1.5f, 17f, x + 6.5f, 22f), 180f, -180f, false); lineTo(x + 6.5f, 4f)
            val y = level + (1 - part(t, from, 360)) * (19.5f - level)
            line(x + 1.5f, y, x + 6.5f, y)
        }
        // Three strips of five frames. The middle strip slides into place.
        Tab.SHEETS -> {
            box(3.5f, 4.5f, 19f, 17f, 1.5f)
            line(3.5f, 10.2f, 22.5f, 10.2f); line(3.5f, 15.8f, 22.5f, 15.8f)
            val shift = (1 - part(t, 0, MOVE)) * 6.3f
            for ((top, bottom, move) in listOf(Triple(4.5f, 10.2f, 0f), Triple(10.2f, 15.8f, shift), Triple(15.8f, 21.5f, 0f))) for (x in listOf(9.8f, 16.2f)) { val at = x + move; if (at < 22.5f) line(at, top, at, bottom) }
        }
        Tab.STATS -> for ((x, tall, from) in listOf(Triple(3.5f, 8f, 0), Triple(10.6f, 13f, 70), Triple(17.7f, 18f, 140))) { val h = tall * (0.25f + 0.75f * part(t, from, 280)); box(x, 22 - h, 4.8f, h, 1f) }
    }
}
