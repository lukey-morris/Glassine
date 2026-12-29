package com.lukeymorris.glassine.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/** The whole of it, in milliseconds. `LoadingView.swift` on the iPhone has the same times. */
const val LOADING = 1600
private const val FRAMES = 36

/**
 * Drawn over the app when it's started: the name, and a needle that goes through a roll's 36 frames. Then the app fades in.
 * A tap anywhere skips the rest. The app is already running behind it.
 */
@Composable
fun Loading(done: () -> Unit) {
    val time = remember { Animatable(0f) }
    val skip = remember { Animatable(1f) }
    val scope = rememberCoroutineScope()
    val end by rememberUpdatedState(done)
    LaunchedEffect(Unit) { time.animateTo(LOADING.toFloat(), tween(LOADING, easing = LinearEasing)); end() }
    fun between(from: Int, to: Int) = ((time.value - from) / (to - from)).coerceIn(0f, 1f)

    val colours = MaterialTheme.colorScheme
    // A picture more than text, so it doesn't grow with the text size.
    CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, 1f)) {
        val measurer = rememberTextMeasurer()
        val numbers = remember(measurer, colours) { (0..FRAMES step 6).map { measurer.measure("$it", TextStyle(colours.onSurfaceVariant, 12.sp, fontFamily = Barlow)) } }
        Box(
            Modifier.fillMaxSize().graphicsLayer { alpha = skip.value * (1 - between(1400, LOADING)) }.background(colours.background)
                .pointerInput(Unit) { detectTapGestures { scope.launch { skip.animateTo(0f, tween(150)); end() } } }
                .clearAndSetSemantics { testTag = "loading" },
            Alignment.Center,
        ) {
            Column(Modifier.graphicsLayer { alpha = between(0, 200) * (1 - between(1250, 1400)) }, Arrangement.spacedBy(24.dp), Alignment.CenterHorizontally) {
                Text("GLASSINE", Modifier.padding(start = 5.dp), color = colours.onBackground, fontFamily = Barlow, fontWeight = FontWeight.Medium, fontSize = 22.sp, letterSpacing = 0.24.em)
                Canvas(Modifier.size(230.dp, 42.dp)) {
                    val shot = (between(150, 1200) * FRAMES).toInt()
                    val base = 24.dp.toPx()
                    for (i in 0..FRAMES) {
                        val x = size.width * i / FRAMES
                        val whole = i % 6 == 0
                        drawLine(if (i <= shot) colours.tertiary else if (whole) colours.onBackground else colours.outline, Offset(x, base), Offset(x, base - (if (whole) 15 else 8).dp.toPx()), 1.dp.toPx())
                        if (whole) numbers[i / 6].let { drawText(it, topLeft = Offset(x - it.size.width / 2, base + 4.dp.toPx())) }
                    }
                    drawRoundRect(colours.tertiary, Offset(size.width * shot / FRAMES - 1.5.dp.toPx(), 0f), Size(3.dp.toPx(), base), CornerRadius(2.dp.toPx()))
                }
            }
        }
    }
}
