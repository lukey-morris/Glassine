package com.lukeymorris.glassine.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Starts fast and stops softly, as on the desktop. */
private val easeOut = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)

/** How anything of ours moves to its place: a dial, a needle, or a roll that's let go. */
fun <T> glide() = tween<T>(300, easing = easeOut)

/**
 * A button gets slightly smaller while it's pressed. It's for real buttons, not rows, photos or what can be dragged.
 * A quick tap is let go before it has shrunk, so it shrinks all the way first. It stays still when animations are turned off.
 */
@Composable
fun Modifier.shrinks(source: InteractionSource): Modifier {
    val size = remember { Animatable(1f) }
    LaunchedEffect(source) {
        var down: Job? = null
        var up: Job? = null
        source.interactions.collect {
            when (it) {
                is PressInteraction.Press -> if (ValueAnimator.areAnimatorsEnabled()) {
                    up?.cancel()
                    down = launch { size.animateTo(0.96f, tween(100, easing = easeOut)) }
                }
                is PressInteraction.Release, is PressInteraction.Cancel -> {
                    val shrinking = down
                    up = launch { shrinking?.join(); size.animateTo(1f, tween(200, easing = easeOut)) }
                }
            }
        }
    }
    return graphicsLayer { scaleX = size.value; scaleY = size.value }
}
