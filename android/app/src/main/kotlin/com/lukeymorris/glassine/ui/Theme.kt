package com.lukeymorris.glassine.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.Appearance

/** Too pale to read as text on white, so it's only for marks and switches. Buttons are the paler primaryContainer. */
val Amber = Color(0xFFFAB617)
val OnAmber = Color(0xFF1A1408)

// The desktop app's colours, from web/src/styles.css.
private val light = lightColorScheme(
    primary = Color(0xFF17181A), onPrimary = Color.White, primaryContainer = Color(0xFFFAEBCD), onPrimaryContainer = Color(0xFF17181A),
    secondary = Color(0xFF17181A), onSecondary = Color.White, secondaryContainer = Color(0xFFFAEBCD), onSecondaryContainer = Color(0xFF17181A),
    background = Color(0xFFEEEFF1), onBackground = Color(0xFF17181A), surface = Color(0xFFEEEFF1), onSurface = Color(0xFF17181A),
    surfaceVariant = Color(0xFFF4F5F6), onSurfaceVariant = Color(0xFF5F6168), surfaceTint = Color.Transparent,
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color.White, surfaceContainer = Color.White, surfaceContainerHigh = Color.White, surfaceContainerHighest = Color(0xFFF4F5F6),
    outline = Color(0xFF85888F), outlineVariant = Color(0xFFE0E1E4), error = Color(0xFFB3261E), onError = Color.White,
)
private val dark = darkColorScheme(
    primary = Color(0xFFF3F3F4), onPrimary = Color(0xFF17181A), primaryContainer = Color(0xFF4D3F26), onPrimaryContainer = Color(0xFFF3F3F4),
    secondary = Color(0xFFF3F3F4), onSecondary = Color(0xFF17181A), secondaryContainer = Color(0xFF4D3F26), onSecondaryContainer = Color(0xFFF3F3F4),
    background = Color(0xFF121213), onBackground = Color(0xFFF3F3F4), surface = Color(0xFF121213), onSurface = Color(0xFFF3F3F4),
    surfaceVariant = Color(0xFF28282B), onSurfaceVariant = Color(0xFFA1A1A8), surfaceTint = Color.Transparent,
    surfaceContainerLowest = Color(0xFF1C1C1E), surfaceContainerLow = Color(0xFF1C1C1E), surfaceContainer = Color(0xFF1C1C1E), surfaceContainerHigh = Color(0xFF1C1C1E), surfaceContainerHighest = Color(0xFF28282B),
    outline = Color(0xFF7C7C84), outlineVariant = Color(0xFF323236), error = Color(0xFFFF8A7D), onError = Color(0xFF17181A),
)

@Composable
fun Appearance.isDark() = when (this) { Appearance.SYSTEM -> isSystemInDarkTheme(); Appearance.LIGHT -> false; Appearance.DARK -> true }

@Composable
fun GlassineTheme(isDark: Boolean, content: @Composable () -> Unit) =
    MaterialTheme(if (isDark) dark else light, shapes = Shapes(extraSmall = RoundedCornerShape(12.dp), large = RoundedCornerShape(20.dp)), content = content)
