package com.lukeymorris.glassine.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.core.Film
import com.lukeymorris.glassine.core.Roll
import kotlin.math.ceil

/*
 * Plain canisters in each film's real colours, without logos or copied artwork. The desktop and iPhone apps draw the same
 * ones, so a colour changed here has to change there too.
 */

private enum class Label { PLAIN, PRO, PIN, LINES, FADE, HOLES, VELVIA, PROVIA, FOMA }

/** What's printed on a canister: its [short] name and speed, and the colours of its parts. */
private class Print(val short: String, val iso: Int, val label: Label, val bg: Color, val ink: Color, val name: Color = ink, val number: Color = ink, val spine: Color? = null, val right: Color? = null, val wide: Boolean = false, val two: Color? = null, val fade: Color? = null)

private val Yellow = Color(0xFFF2B430)
private val Black = Color(0xFF1C1C1E)
private val White = Color(0xFFF4F4F1)
private val Silver = Color(0xFFCDD0D6)

private val prints: Map<String, Print> = buildMap {
    fun pro(name: String, iso: Int) = put("Kodak $name $iso", Print(name, iso, Label.PRO, Black, Color.White))
    for (iso in listOf(160, 400, 800)) pro("Portra", iso)
    pro("Ektar", 100)
    put("Kodak Gold 200", Print("Gold", 200, Label.PLAIN, Yellow, Black, spine = Black))
    put("Kodak UltraMax 400", Print("UltraMax", 400, Label.PLAIN, Yellow, Black, spine = Black))
    put("Kodak ColorPlus 200", Print("ColorPlus", 200, Label.PIN, Yellow, Black, spine = Black))
    put("Kodak Ektachrome E100", Print("Ektachrome", 100, Label.PLAIN, Color(0xFF2F6BDC), Color.White, right = Yellow))
    put("Kodak Tri-X 400", Print("Tri-X", 400, Label.PLAIN, Silver, Black, spine = Yellow, right = Black, wide = true))
    put("Kodak T-Max 100", Print("T-Max", 100, Label.PLAIN, Silver, Color(0xFF46288C), spine = Yellow, wide = true))
    put("Kodak T-Max 400", Print("T-Max", 400, Label.PLAIN, Silver, Color(0xFF0C7A68), spine = Yellow, wide = true))

    fun ilford(film: String, short: String, iso: Int, name: Long, spine: Long, label: Label = Label.PLAIN) = put("Ilford $film", Print(short, iso, label, White, Black, Color(name), spine = Color(spine)))
    ilford("HP5 Plus", "HP5", 400, 0xFF2F8F2C, 0xFF45B53C)
    ilford("FP4 Plus", "FP4", 125, 0xFF1C74BB, 0xFF2F90D8)
    ilford("Delta 100", "Delta", 100, 0xFF1C74BB, 0xFF2F90D8, Label.LINES)
    ilford("Delta 400", "Delta", 400, 0xFF22803D, 0xFF34A853, Label.LINES)
    ilford("Delta 3200", "Delta", 3200, 0xFF5B2EA6, 0xFF5B2EA6, Label.LINES)
    ilford("Pan F Plus", "Pan F", 50, 0xFFA86400, 0xFFF3A529)
    ilford("XP2 Super", "XP2", 400, 0xFFD2331F, 0xFFE8452F)

    // Fades from the first colour to the second, which is kept as its spine.
    put("Kentmere Pan 100", Print("Kentmere", 100, Label.FADE, Color(0xFF2355A8), Color.White, spine = Color(0xFF1C8175)))
    put("Kentmere Pan 400", Print("Kentmere", 400, Label.FADE, Color(0xFF30298F), Color.White, spine = Color(0xFF84409C)))
    put("Fujifilm 400", Print("Fujifilm", 400, Label.PLAIN, White, Black, Color(0xFF2B7D22), spine = Color(0xFF46A536), right = Color(0xFF46A536)))
    put("Fujifilm Velvia 50", Print("Velvia", 50, Label.VELVIA, White, Color(0xFF0F2A0C), Black))
    put("Fujifilm Provia 100F", Print("Provia", 100, Label.PROVIA, Color(0xFF3F9F38), Color.White))
    for ((name, iso, colour) in listOf(Triple("800T", 800, 0xFFCB2229), Triple("400D", 400, 0xFF5B2FC4), Triple("50D", 50, 0xFF1F6DDB))) put("CineStill $name", Print(name, iso, Label.HOLES, Color(colour), Color.White))
    for ((iso, colour) in listOf(100 to 0xFFF7D922, 200 to 0xFFFF8A42, 400 to 0xFF8FE04A)) put("Foma Fomapan $iso", Print("Fomapan", iso, Label.FOMA, Color(0xFF26378F), Color.White, number = Color(colour)))
    for (iso in listOf(400, 800)) put("Lomography Color Negative $iso", Print("Lomo", iso, Label.PLAIN, Black, Color.White))
    put("Harman Phoenix 200", Print("Phoenix", 200, Label.PLAIN, Color(0xFFDE442F), Color.White))
}.mapKeys { it.key.lowercase() }

/** Whether a film has its real colours here. */
internal fun hasPrint(film: String) = film.lowercase().let { it in prints || it in more }

/** The rest, from the same list as the desktop and iPhone apps: "Maker Name|bg=…|two=…". `two` colours the label below the name, `fade` is what `bg` fades into. */
private val more: Map<String, Map<String, Color>> by lazy {
    Brand::class.java.getResourceAsStream("/canisters.txt")!!.bufferedReader().useLines { lines ->
        lines.filter { it.isNotBlank() }.associate { line ->
            val parts = line.trim().split("|")
            parts[0].lowercase() to parts.drop(1).associate { p -> p.substringBefore("=") to Color(0xFF000000 or p.substringAfter("=").toLong(16)) }
        }
    }
}

/** What a brand's other films look like. Where it has clearly different ranges, a word in the name picks one. */
private class Brand(val name: String, val usual: Style, vararg val ranges: Pair<String, Style>)
private typealias Style = (short: String, iso: Int) -> Print

private fun plain(bg: Long, right: Color? = null): Style = { short, iso -> Print(short, iso, Label.PLAIN, Color(bg), Color.White, right = right) }
private val plainBlack: Style = { short, iso -> Print(short, iso, Label.PLAIN, Black, Color.White) }
private val grey: Style = { short, iso -> Print(short, iso, Label.PLAIN, Silver, Black) }

private val brands = listOf(
    Brand(
        "Kodak", { short, iso -> Print(short, iso, Label.PLAIN, Yellow, Black, spine = Black) },
        "portra|ektar|ektacolor" to { short, iso -> Print(short, iso, Label.PRO, Black, Color.White) },
        "vision3|double-x" to { short, iso -> Print(short, iso, Label.PLAIN, Black, Color.White, right = Yellow) },
        "tri-x|t-max|plus-x|panatomic|technical|infrared|verichrome|bw400" to { short, iso -> Print(short, iso, Label.PLAIN, Silver, Black, spine = Yellow, wide = true) },
        "chrome" to plain(0xFF2F6BDC, right = Yellow),
    ),
    Brand(
        "Fujifilm", { short, iso -> Print(short, iso, Label.PLAIN, White, Black, Color(0xFF2B7D22), spine = Color(0xFF46A536)) },
        "neopan" to plain(0xFF1F7A3A),
        "velvia" to { short, iso -> Print(short, iso, Label.VELVIA, White, Color(0xFF0F2A0C), Black) },
        "provia|astia|sensia|t64" to { short, iso -> Print(short, iso, Label.PROVIA, Color(0xFF3F9F38), Color.White) },
    ),
    Brand("Ilford", { short, iso -> Print(short, iso, Label.PLAIN, White, Black, spine = Color(0xFF8B8D93)) }),
    Brand("Kentmere", plain(0xFF30298F)),
    Brand("Harman", plain(0xFFDE442F), "azure" to plain(0xFF1F7FC4)),
    Brand("Foma", plain(0xFF26378F, right = White)),
    Brand("CineStill", plainBlack, "redrum" to plain(0xFFB0121B)),
    Brand("Lomography", plainBlack, "purple" to plain(0xFF6D3AA3), "turquoise" to plain(0xFF12908F), "redscale" to plain(0xFFB83222), "grey|kino|orca" to plain(0xFF4A4D53)),
    Brand("AgfaPhoto", plain(0xFFC8202B)),
    Brand("Agfa", plain(0xFFD8451F)),
)

/** A film that hasn't been matched wears its brand's usual colours. From any other brand it's plain grey, rather than a guess. */
private fun print(film: String, iso: Int): Print {
    prints[film.lowercase()]?.let { return it }
    more[film.lowercase()]?.let { c ->
        val ink = c["ink"] ?: Color.White
        return Print(shortName(film, iso), iso, Label.PLAIN, c["bg"] ?: Black, ink, c["name"] ?: ink, c["num"] ?: ink, c["spine"], c["right"], two = c["two"], fade = c["fade"])
    }
    val brand = brands.firstOrNull { film.startsWith("${it.name} ", ignoreCase = true) }
    val name = film.drop((brand?.name?.length ?: 0)).lowercase()
    val style = brand?.ranges?.firstOrNull { (words) -> words.split("|").any { it in name } }?.second ?: brand?.usual ?: grey
    return style(shortName(film, iso), iso)
}

private val makers by lazy { Film.all.associate { it.title to it.manufacturer } }

/** As many words as fit on a label, without the maker, or the speed under them: "Kodak Plus-X 125" is "Plus-X", and "Fujifilm 200" is "Fujifilm". */
internal fun shortName(film: String, iso: Int): String {
    val words = film.split(" ").filter { it.isNotEmpty() }
    val own = words.drop(makers[film]?.split(" ")?.size ?: 1).filter { it != "$iso" }
    var short = own.firstOrNull() ?: words.firstOrNull() ?: ""
    for (w in own.drop(1)) if (short.length + 1 + w.length <= 10) short += " $w" else break
    return short.take(12)
}

@Composable
fun Canister(roll: Roll, height: Dp, modifier: Modifier = Modifier) = Canister(roll.film, roll.boxIso, roll.format, height, modifier)

/** A film as it looks in the hand: a 35mm canister, a paper-wrapped roll of 120 or a box of sheets. Its name is always beside it, so TalkBack passes over it. */
@Composable
fun Canister(film: String, iso: Int, format: String, height: Dp, modifier: Modifier = Modifier) {
    val measurer = rememberTextMeasurer(4)
    val cap = if (MaterialTheme.colorScheme.isDark) Color(0xFF5B5E65) else Color(0xFF26272A)
    val shape = when (format) { "120" -> Shape.ROLL; "sheet" -> Shape.SHEET; else -> Shape.CAN }
    Spacer(modifier.size(height * (92f / 138), height).drawWithCache {
        val print = print(film, iso)
        val texts = texts(print, shape, measurer, size.height / 138, this)
        // Drawn once and kept as a picture: a screen full of these gradients is slow to redraw, and closes Android's own emulator.
        val picture = ImageBitmap(ceil(size.width).toInt().coerceAtLeast(1), ceil(size.height).toInt().coerceAtLeast(1))
        CanvasDrawScope().draw(this, layoutDirection, Canvas(picture), size) {
            withTransform({ scale(size.height / 138, size.height / 138, Offset.Zero) }) { film(print, shape, cap) }
            for (t in texts) t(this)
        }
        onDrawBehind { drawImage(picture) }
    })
}

/** Drawn 92 by 138. The [label] is where a canister's print goes, which is planned for x 9 to 83 and y 25 to 115. */
private enum class Shape(val label: Rect) { CAN(Rect(9f, 25f, 83f, 115f)), ROLL(Rect(13.4f, 22f, 78.6f, 118f)), SHEET(Rect(9f, 25f, 83f, 115f)) }
private val planned = Shape.CAN.label
private fun Shape.x(x: Float) = label.left + (x - planned.left) * label.width / planned.width
private fun Shape.y(y: Float) = label.top + (y - planned.top) * label.height / planned.height

private fun DrawScope.film(p: Print, shape: Shape, cap: Color) {
    fun box(x: Float, y: Float, w: Float, h: Float, c: Color, r: Float = 0f) = drawRoundRect(c, Offset(x, y), Size(w, h), CornerRadius(r))
    fun round(brush: Brush, x: Float, y: Float, w: Float, h: Float, r: Float = 0f) = drawRoundRect(brush, Offset(x, y), Size(w, h), CornerRadius(r))
    val l = shape.label
    val shine = Brush.horizontalGradient(
        0f to Color.Black.copy(alpha = .3f), .14f to Color.Black.copy(alpha = .04f), .27f to Color.White.copy(alpha = .3f), .44f to Color.White.copy(alpha = 0f), .78f to Color.Black.copy(alpha = .03f), 1f to Color.Black.copy(alpha = .36f),
        startX = l.left - 3, endX = l.right + 3,
    )
    when (shape) {
        Shape.CAN -> { box(33f, 3f, 26f, 16f, cap, 3f); box(38f, 126f, 16f, 8f, cap, 2f); box(6f, 15f, 80f, 11f, cap, 4f); box(6f, 114f, 80f, 12f, cap, 4f) }
        Shape.ROLL -> { box(40f, 7f, 12f, 6f, cap); box(40f, 127f, 12f, 6f, cap); box(8f, 13f, 76f, 9f, cap); box(8f, 118f, 76f, 9f, cap) }
        Shape.SHEET -> box(5f, 21f, 82f, 98f, cap)
    }
    withTransform({ translate(l.left, l.top); scale(l.width / planned.width, l.height / planned.height, Offset.Zero); translate(-planned.left, -planned.top) }) { print(p) }
    when (shape) {
        Shape.CAN -> { round(shine, 6f, 15f, 80f, 11f, 4f); round(shine, 9f, 26f, 74f, 88f); round(shine, 6f, 114f, 80f, 12f, 4f) }
        Shape.ROLL -> { round(shine, 8f, 13f, 76f, 9f); round(shine, l.left, l.top, l.width, l.height); round(shine, 8f, 118f, 76f, 9f) }
        Shape.SHEET -> {}
    }
}

/** The colours of a label, without its words. */
private fun DrawScope.print(p: Print) {
    fun box(x: Float, y: Float, w: Float, h: Float, c: Color) = drawRect(c, Offset(x, y), Size(w, h))
    val (left, right) = p.sides
    when (p.label) {
        Label.PRO -> { box(9f, 25f, 74f, 90f, p.bg); box(9f, 25f, 21f, 90f, Yellow) }
        Label.FADE -> drawRect(Brush.verticalGradient(listOf(p.bg, p.spine!!), 25f, 115f), Offset(9f, 25f), Size(74f, 90f))
        Label.VELVIA -> { box(9f, 25f, 74f, 62f, Color(0xFF43AB38)); box(9f, 87f, 74f, 28f, White); box(9f, 25f, 13f, 31f, White); box(9f, 56f, 13f, 31f, Color(0xFF2B5FC4)) }
        Label.PROVIA -> { box(9f, 25f, 74f, 90f, p.bg); box(9f, 43f, 74f, 52f, Color(0xFF2622A6)); box(9f, 25f, 13f, 90f, White) }
        Label.FOMA -> { box(9f, 25f, 74f, 90f, p.bg); box(70f, 25f, 8f, 90f, White) }
        else -> {
            if (p.fade == null) box(9f, 25f, 74f, 90f, p.bg) else drawRect(Brush.verticalGradient(listOf(p.bg, p.fade), 25f, 115f), Offset(9f, 25f), Size(74f, 90f))
            p.two?.let { box(9f, 62f, 74f, 53f, it) }
            p.spine?.let { box(9f, 25f, left - 9, 90f, it) }
            p.right?.let { box(right, 25f, 83 - right, 90f, it) }
        }
    }
    when (p.label) {
        Label.HOLES -> for (y in listOf(30f, 104f)) for (i in 0..5) drawRoundRect(Black, Offset(12 + i * 11.4f, y), Size(6f, 6f), CornerRadius(1f))
        Label.PIN -> for (i in 0..2) box(left, 96 + i * 2.6f, right - left, 1.1f, Black)
        Label.LINES -> for (i in 0..3) { val w = 16f + i * 11; box((left + right) / 2 - w / 2, 97f + i * 4, w, 1.7f, p.spine!!) }
        else -> {}
    }
}

/** Between what runs down the sides of a label. */
private val Print.sides: Pair<Float, Float> get() = when (label) {
    Label.PRO -> 30f to 83f
    Label.VELVIA, Label.PROVIA -> 22f to 83f
    Label.FOMA -> 9f to 70f
    Label.FADE, Label.HOLES -> 9f to 83f
    else -> (if (spine == null) 9f else if (wide) 30f else 22f) to (if (right == null) 83f else if (wide) 76f else 72f)
}

private fun texts(p: Print, shape: Shape, measurer: TextMeasurer, k: Float, density: Density): List<DrawScope.() -> Unit> {
    val still = Density(density.density, 1f) // part of the picture, so it doesn't grow with the phone's text size
    val (left, right) = p.sides
    val middle = (shape.x(left) + shape.x(right)) / 2
    val width = shape.x(right) - shape.x(left) - 5
    fun fit(text: String, most: Float) = minOf(most, width / (text.length * .6f))
    fun word(text: String, y: Float, size: Float, colour: Color, weight: FontWeight, edge: Color? = null): DrawScope.() -> Unit {
        val laid = measurer.measure(text, TextStyle(fontFamily = Barlow, fontSize = with(still) { (size * k).toSp() }, fontWeight = weight, color = colour), softWrap = false, maxLines = 1, density = still)
        val at = Offset(middle * k - laid.size.width / 2f, shape.y(y) * k - laid.firstBaseline)
        return {
            if (edge != null) drawText(laid, edge, at, drawStyle = Stroke(5 * k, join = StrokeJoin.Round))
            drawText(laid, topLeft = at, drawStyle = Fill)
        }
    }
    if (p.label == Label.HOLES) return listOf(word(p.short, 80f, fit(p.short, 30f), p.ink, FontWeight.SemiBold))
    val (ny, sy) = when (p.label) { Label.VELVIA -> 106f to 68f; Label.PROVIA -> 60f to 87f; else -> (if (p.two == null) 58f else 53f) to 91f }
    return listOf(word(p.short, ny, fit(p.short, 17f), p.name, FontWeight.Medium), word("${p.iso}", sy, fit("${p.iso}", 36f), p.number, FontWeight.SemiBold, Yellow.takeIf { p.label == Label.PIN }))
}
