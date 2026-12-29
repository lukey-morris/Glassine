package com.lukeymorris.glassine.ui

import android.view.HapticFeedbackConstants
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.*
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.Scales
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

/** A viewfinder's corners, around whatever is in a camera. */
fun Modifier.corners(color: Color) = drawBehind {
    val long = 26.dp.toPx()
    val w = 1.5.dp.toPx()
    for (x in listOf(w / 2, size.width - w / 2)) for (y in listOf(w / 2, size.height - w / 2)) {
        drawLine(color, Offset(x, y), Offset(if (x < size.width / 2) long else size.width - long, y), w, StrokeCap.Square)
        drawLine(color, Offset(x, y), Offset(x, if (y < size.height / 2) long else size.height - long), w, StrokeCap.Square)
    }
}

/** What reaches the sides fades out instead of being cut off. */
fun Modifier.fadedEdges() = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    drawRect(Brush.horizontalGradient(0.02f to Color.Transparent, 0.22f to Color.Black, 0.78f to Color.Black, 0.98f to Color.Transparent), blendMode = BlendMode.DstIn)
}

/** Ticks with a few labels under them, and a yellow line [at] a part of the way along. Said in words beside it, so TalkBack passes over it. */
@Composable
fun Ruler(ticks: Int, large: Int, labels: List<Pair<Float, String>>, at: Float?, modifier: Modifier = Modifier) {
    val measurer = rememberTextMeasurer()
    val colours = MaterialTheme.colorScheme
    val style = MaterialTheme.typography.labelSmall.copy(color = colours.onSurfaceVariant)
    val below = with(LocalDensity.current) { 17.sp.toDp() }
    Canvas(modifier.fillMaxWidth().height(24.dp + below).clearAndSetSemantics {}) {
        val base = 22.dp.toPx()
        val w = 1.dp.toPx()
        for (i in 0..ticks) {
            val x = w / 2 + (size.width - w) * i / ticks
            val big = i % large == 0
            drawLine(if (big) colours.onSurface else colours.outline, Offset(x, base - (if (big) 13 else 7).dp.toPx()), Offset(x, base), w)
        }
        for ((part, text) in labels) {
            val laid = measurer.measure(text, style, softWrap = false, maxLines = 1)
            drawText(laid, topLeft = Offset((size.width * part - laid.size.width / 2f).coerceIn(0f, maxOf(0f, size.width - laid.size.width)), size.height - laid.size.height))
        }
        if (at != null) (1.5.dp.toPx() + (size.width - 3.dp.toPx()) * at.coerceIn(0f, 1f)).let { x -> drawLine(colours.tertiary, Offset(x, 1.5.dp.toPx()), Offset(x, base + 1.dp.toPx()), 3.dp.toPx(), StrokeCap.Round) }
    }
}

/** How far through a roll you are. */
@Composable
fun FilmScale(shot: Int, of: Int, modifier: Modifier = Modifier) {
    if (of < 4) return
    val every = listOf(1, 2, 3, 4, 6, 12, 24, 60).firstOrNull { of / it <= 7 } ?: of
    Ruler(of, every, (0..of step every).map { it.toFloat() / of to "$it" }, shot.toFloat() / of, modifier)
}

/** The film in a camera, how much of it is shot, and what camera it's in. */
@Composable
fun FilmHead(roll: Roll, detail: String, modifier: Modifier = Modifier, large: Boolean = true) = Column(modifier, Arrangement.spacedBy(10.dp)) {
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Canister(roll, 92.dp)
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(roll.film, style = if (large) MaterialTheme.typography.titleLarge else MaterialTheme.typography.titleMedium.copy(fontSize = 20.sp), modifier = if (large) Modifier.semantics { heading() } else Modifier)
            Faint(detail)
        }
        Shot(roll)
    }
    if (roll.logMode != "roll_only") roll.exposures?.let { FilmScale(roll.nextNumber - 1, it) }
}

/** How many frames are shot, unless they aren't being counted. */
@Composable
fun Shot(roll: Roll, size: TextUnit = 76.sp) {
    if (roll.logMode == "roll_only") return
    val n = roll.nextNumber - 1
    Text("$n", Modifier.semantics { contentDescription = "${counted(n, "frame")} shot${roll.exposures?.let { " of $it" } ?: ""}" }, style = Thin, fontSize = size, lineHeight = size, maxLines = 1, softWrap = false)
}

private val APART = 78.dp

/**
 * A setting to slide under a yellow line, or tap. It's bold once it's been [chosen] for this shot, and plain while it's only
 * the same as the last one. With no [value] nothing is recorded, so it shows its [name] until it's touched, then starts from [start].
 */
@Composable
fun <T : Any> ScaleDial(name: String, options: List<T>, value: T?, chosen: Boolean, start: T, tick: Boolean, modifier: Modifier = Modifier, text: (T) -> String, onChange: (T) -> Unit) {
    val scope = rememberCoroutineScope()
    val view = LocalView.current
    val density = LocalDensity.current
    val apart = with(density) { APART.toPx() }
    val index = options.indexOf(value ?: start).coerceAtLeast(0)
    val at = remember(options) { Animatable(index.toFloat()) }
    var held by remember { mutableStateOf(false) }
    val change by rememberUpdatedState(onChange)
    val now by rememberUpdatedState(value)
    LaunchedEffect(at, index) { if (!held && at.targetValue.roundToInt() != index) at.animateTo(index.toFloat(), glide()) }

    fun set(i: Int, even: Boolean = false) {
        val v = options[i.coerceIn(options.indices)]
        if (v == now && !even) return
        if (tick && v != now) view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        change(v)
    }
    fun rest(i: Int) {
        val to = i.coerceIn(options.indices)
        set(to, even = true) // before it has finished moving, as the shot may be logged straight away
        scope.launch { at.animateTo(to.toFloat(), glide()) }
    }
    val drag = rememberDraggableState { by ->
        val to = (at.value - by / apart).coerceIn(0f, options.lastIndex.toFloat())
        scope.launch { at.snapTo(to) }
        set(to.roundToInt())
    }

    val measurer = rememberTextMeasurer(64)
    val colours = MaterialTheme.colorScheme
    val plain = MaterialTheme.typography.bodyLarge.copy(fontSize = 18.sp, color = colours.onSurfaceVariant)
    val middle = plain.copy(fontSize = 21.sp, color = colours.onSurface, fontWeight = if (chosen) FontWeight.SemiBold else FontWeight.Normal)
    val shown = remember(options, plain) { options.map { measurer.measure(text(it), plain, softWrap = false, maxLines = 1) } }
    val picked = remember(options, middle) { options.map { measurer.measure(text(it), middle, softWrap = false, maxLines = 1) } }
    val unset = remember(name, plain) { measurer.measure(name, plain, softWrap = false, maxLines = 1) }
    Canvas(
        modifier.fillMaxWidth().height(24.dp + with(density) { 30.sp.toDp() }).fadedEdges()
            .draggable(drag, Orientation.Horizontal, onDragStarted = { held = true }, onDragStopped = { v -> held = false; rest((at.value - v / apart * 0.12f).roundToInt()) })
            .pointerInput(options) { detectTapGestures { p -> rest((at.value + (p.x - size.width / 2) / apart).roundToInt()) } }
            .clearAndSetSemantics {
                contentDescription = name
                stateDescription = if (value == null) "Not set" else if (chosen) text(value) else "${text(value)}, same as the last shot"
                progressBarRangeInfo = ProgressBarRangeInfo(index.toFloat(), 0f..options.lastIndex.coerceAtLeast(1).toFloat(), (options.size - 2).coerceAtLeast(0))
                setProgress { to -> val i = to.roundToInt(); if (i !in options.indices) false else { rest(i); true } }
            },
    ) {
        val across = (size.width / 2 / apart).toInt() + 1
        val here = at.value.roundToInt()
        for (i in here - across..here + across) {
            val x = center.x + (i - at.value) * apart
            if (i !in options.indices) continue
            drawLine(colours.onSurface, Offset(x, 2.dp.toPx()), Offset(x, 17.dp.toPx()), 1.5.dp.toPx())
            if (i < options.lastIndex) for (third in 1..2) (x + apart * third / 3).let { drawLine(colours.outline, Offset(it, 2.dp.toPx()), Offset(it, 10.dp.toPx()), 1.dp.toPx()) }
            if (value == null) continue
            val laid = if (i == index && abs(i - at.value) < 0.5f) picked[i] else shown[i]
            drawText(laid, topLeft = Offset(x - laid.size.width / 2f, 22.dp.toPx() + (size.height - 22.dp.toPx() - laid.size.height) / 2))
        }
        if (value == null) drawText(unset, topLeft = Offset(center.x - unset.size.width / 2f, 22.dp.toPx() + (size.height - 22.dp.toPx() - unset.size.height) / 2))
        drawLine(if (value == null) colours.outline else colours.tertiary, Offset(center.x, 2.dp.toPx()), Offset(center.x, 21.dp.toPx()), 3.5.dp.toPx(), StrokeCap.Round)
    }
}

/** Asks for a shutter speed or aperture that isn't on the dial, as on an older camera: 1/25, or f/3.5. */
@Composable
fun OtherShutter(onClose: () -> Unit, onUse: (String) -> Unit) = Other("Other shutter speed", "Like 1/50", "Type a speed such as 1/50, or seconds such as 3.", KeyboardType.Text, Scales::readShutter, onClose, onUse)
@Composable
fun OtherAperture(onClose: () -> Unit, onUse: (Double) -> Unit) = Other("Other aperture", "Like 3.5", "Type a number, such as 3.5.", KeyboardType.Decimal, Scales::readAperture, onClose, onUse)

@Composable
private fun <T : Any> Other(title: String, hint: String, wrong: String, keyboard: KeyboardType, read: (String) -> T?, onClose: () -> Unit, onUse: (T) -> Unit) {
    var text by rememberSaveable { mutableStateOf("") }
    var refused by rememberSaveable { mutableStateOf(false) }
    val typing = remember { FocusRequester() }
    LaunchedEffect(Unit) { typing.requestFocus() }
    AlertDialog(
        onDismissRequest = onClose, title = { Text(title) },
        text = {
            Column(Modifier.focusRequester(typing)) {
                Field(null, text, hint, keyboard, error = if (refused) wrong else null) { text = it; refused = false }
                if (!refused) Faint("It stays on the dial for this roll.", Modifier.padding(top = 8.dp))
            }
        },
        confirmButton = { TextButton({ val v = read(text); if (v == null) refused = true else { onClose(); onUse(v) } }, enabled = text.isNotBlank()) { Text("Use") } },
        dismissButton = { TextButton(onClose) { Text("Cancel") } },
        modifier = Modifier.widthIn(max = 400.dp).padding(horizontal = 24.dp), properties = DialogProperties(usePlatformDefaultWidth = false),
    )
}
