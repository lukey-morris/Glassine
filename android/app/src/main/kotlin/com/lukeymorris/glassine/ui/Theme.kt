package com.lukeymorris.glassine.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.Appearance
import com.lukeymorris.glassine.R

/** Too pale to read as text on white, so it's only for lines, marks and switches. */
val Amber = Color(0xFFFAB617)
val OnAmber = Color(0xFF1A1408)

/** Along both sides of every screen. */
val GUTTER = 20.dp

// The same colours as the desktop and iPhone apps. Outline is the ticks on a scale, tertiary the yellow line.
private val light = lightColorScheme(
    primary = Color(0xFF17181A), onPrimary = Color.White, primaryContainer = Color(0xFFFAEBCD), onPrimaryContainer = Color(0xFF17181A),
    secondary = Color(0xFF17181A), onSecondary = Color.White, secondaryContainer = Color(0xFFFAEBCD), onSecondaryContainer = Color(0xFF17181A),
    tertiary = Color(0xFFE9A400), onTertiary = OnAmber,
    background = Color(0xFFFCFCFA), onBackground = Color(0xFF17181A), surface = Color(0xFFFCFCFA), onSurface = Color(0xFF17181A),
    surfaceVariant = Color(0xFFF3F3EF), onSurfaceVariant = Color(0xFF5C5E65), surfaceTint = Color.Transparent,
    surfaceContainerLowest = Color.White, surfaceContainerLow = Color.White, surfaceContainer = Color.White, surfaceContainerHigh = Color.White, surfaceContainerHighest = Color(0xFFF3F3EF),
    outline = Color(0xFF8B8D93), outlineVariant = Color(0xFFDCDDDD), error = Color(0xFFA13A16), onError = Color.White,
)
private val dark = darkColorScheme(
    primary = Color(0xFFF0F0EC), onPrimary = Color(0xFF17181A), primaryContainer = Color(0xFF4D3F26), onPrimaryContainer = Color(0xFFF0F0EC),
    secondary = Color(0xFFF0F0EC), onSecondary = Color(0xFF17181A), secondaryContainer = Color(0xFF4D3F26), onSecondaryContainer = Color(0xFFF0F0EC),
    tertiary = Amber, onTertiary = OnAmber,
    background = Color(0xFF161719), onBackground = Color(0xFFF0F0EC), surface = Color(0xFF161719), onSurface = Color(0xFFF0F0EC),
    surfaceVariant = Color(0xFF212326), onSurfaceVariant = Color(0xFFA9ABB1), surfaceTint = Color.Transparent,
    surfaceContainerLowest = Color(0xFF1F2023), surfaceContainerLow = Color(0xFF1F2023), surfaceContainer = Color(0xFF1F2023), surfaceContainerHigh = Color(0xFF1F2023), surfaceContainerHighest = Color(0xFF212326),
    outline = Color(0xFF75787F), outlineVariant = Color(0xFF34363A), error = Color(0xFFFF9D76), onError = Color(0xFF17181A),
)
/** On the light table, which stays lit in the dark. */
internal val onBed = light.copy(onSurfaceVariant = Color(0xFF526067), outlineVariant = Color(0xFFC3CED3))

val ColorScheme.isDark get() = background.luminance() < 0.5f

/** Barlow, from fonts.google.com. Its licence is in assets/barlow-licence.txt. */
val Barlow = FontFamily(Font(R.font.barlow_regular), Font(R.font.barlow_medium, FontWeight.Medium), Font(R.font.barlow_semibold, FontWeight.SemiBold))
/** The large thin numbers: frames shot, and the meter's reading. */
val Thin = TextStyle(fontFamily = FontFamily(Font(R.font.barlow_condensed_light, FontWeight.Light)), fontWeight = FontWeight.Light, letterSpacing = (-0.02).em)

private val lettering = Typography().run {
    fun TextStyle.of(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) = copy(fontFamily = Barlow, fontSize = size.sp, lineHeight = line.sp, fontWeight = weight, letterSpacing = 0.sp)
    copy(
        displayLarge = displayLarge.of(57, 64), displayMedium = displayMedium.of(45, 52), displaySmall = displaySmall.of(36, 42).copy(letterSpacing = (-0.018).em),
        headlineLarge = headlineLarge.of(36, 40).copy(letterSpacing = (-0.018).em), headlineMedium = headlineMedium.of(28, 34), headlineSmall = headlineSmall.of(23, 28),
        titleLarge = titleLarge.of(22, 28), titleMedium = titleMedium.of(18, 24, FontWeight.Medium), titleSmall = titleSmall.of(16, 22, FontWeight.Medium),
        bodyLarge = bodyLarge.of(17, 24), bodyMedium = bodyMedium.of(15, 21), bodySmall = bodySmall.of(14, 20),
        labelLarge = labelLarge.of(17, 22, FontWeight.Medium), labelMedium = labelMedium.of(13, 17), labelSmall = labelSmall.of(13, 17),
    )
}

@Composable
fun Appearance.isDark() = when (this) { Appearance.SYSTEM -> isSystemInDarkTheme(); Appearance.LIGHT -> false; Appearance.DARK -> true }

@Composable
fun GlassineTheme(isDark: Boolean, content: @Composable () -> Unit) =
    MaterialTheme(if (isDark) dark else light, shapes = Shapes(extraSmall = RoundedCornerShape(12.dp), extraLarge = RoundedCornerShape(14.dp)), typography = lettering, content = content)
