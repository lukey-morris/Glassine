package com.lukeymorris.glassine.ui

import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.core.Reciprocity
import com.lukeymorris.glassine.core.Reciprocity.Answer
import com.lukeymorris.glassine.core.asText
import com.lukeymorris.glassine.core.value
import kotlinx.coroutines.delay
import kotlin.math.ceil
import kotlin.math.log2
import kotlin.math.round
import kotlin.math.roundToInt

/** "15 s" or "2 min 30 s". */
fun exposureText(s: Double): String {
    if (s < 60) return "${Reciprocity.shutter(s)} s"
    val n = s.roundToInt()
    return if (n % 60 == 0) "${n / 60} min" else "${n / 60} min ${n % 60} s"
}

/** What a roll offers once a second or more is chosen. */
fun longOffer(film: String, metered: Double): String {
    val a = Reciprocity.answer(film, metered)
    return when {
        a is Answer.Time && a.seconds > metered -> "${exposureText(metered)} needs about ${exposureText(a.seconds)} on this film"
        a is Answer.Open -> "This film needs a correction at ${exposureText(metered)}"
        else -> "Long exposure"
    }
}

/** The time a film needs when the meter says a second or more, with a timer. */
@Composable
fun LongExposureScreen(screen: Screen.LongExposure, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val roll = store.roll(screen.rollId)
    if (roll == null || roll.status != "loaded") { LaunchedEffect(Unit) { back() }; return }
    var metered by rememberSaveable { mutableStateOf(maxOf(1.0, Reciprocity.seconds(screen.next["shutter"]?.asText) ?: 8.0)) }
    var timing by rememberSaveable { mutableStateOf(false) }
    val answer = Reciprocity.answer(roll.film, metered)
    val seconds = (answer as? Answer.Time)?.seconds ?: metered
    if (timing) {
        ExposureTimer(roll.film, seconds, roll.nextNumber, { timing = false }) { open ->
            val f = store.quickShot(roll.id, screen.next + ("shutter" to value(Reciprocity.shutter(open))))
            nav.hand(emptyMap(), f?.clientId)
            back()
        }
        return
    }
    Page("Long exposure", back, close = true, bottom = {
        Box(Modifier.navigationBarsPadding().padding(16.dp)) { InkButton("Start ${exposureText(seconds)} timer") { timing = true } }
    }) { inside ->
        Body(inside) {
            item {
                Group {
                    Fact("Film", roll.film)
                    Choice("Your meter says", metered, (Reciprocity.metered + metered).distinct().sorted().map { it to exposureText(it) }) { metered = it }
                }
            }
            item {
                Group(note = Reciprocity.films[roll.film]?.let { "From ${it.maker}'s own figures (${it.sheet}). For a shot that matters, take a longer one too." } ?: "Try a few longer exposures too, and note which one worked.") {
                    Column(Modifier.fillMaxWidth().padding(24.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
                        Faint("Expose for")
                        Text(exposureText(seconds), fontSize = if (seconds < 60) 64.sp else 44.sp, lineHeight = 72.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                        Text(correction(answer, metered), textAlign = TextAlign.Center)
                    }
                }
            }
        }
    }
}

private fun correction(a: Answer, metered: Double): String = when (a) {
    Answer.AsMetered -> "No correction needed."
    is Answer.Time -> log2(a.seconds / metered).let { if (it < 0.05) "No correction needed." else "${String.format(java.util.Locale.ROOT, "%.1f", it)} stops more than the meter says." }
    is Answer.Open -> {
        val open = if (a.stops > 0) "Open the lens by ${if (a.stops == 1.0) "1 stop" else if (a.stops == 0.5) "½ stop" else if (a.stops < 0.5) "⅓ stop" else "⅔ stop"}" else null
        if (open != null && a.filter != null) "$open and use a ${a.filter} filter." else if (open != null) "$open." else "Use a ${a.filter} filter."
    }
    Answer.TooLong -> "This is longer than the film's data sheet covers, so the time isn't corrected."
    is Answer.Unknown -> if (a.testing) "The maker gives no figures past 1 s and says to test, so the time isn't corrected." else "Glassine has no figures for this film, so the time isn't corrected."
}

/** Counts down to opening the shutter, then to closing it. [log] gets how long it was open. */
@Composable
private fun ExposureTimer(film: String, seconds: Double, number: Int, cancel: () -> Unit, log: (Double) -> Unit) {
    val vibrator = LocalContext.current.getSystemService(Vibrator::class.java)
    fun buzz(vararg pattern: Long) = vibrator?.vibrate(VibrationEffect.createWaveform(pattern, -1))
    val opens by rememberSaveable { mutableLongStateOf(SystemClock.elapsedRealtime() + 3000) }
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    /** How long the shutter was open, once it's closed. */
    var open by rememberSaveable { mutableStateOf<Double?>(null) }
    val view = LocalView.current
    DisposableEffect(Unit) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }
    LaunchedEffect(Unit) {
        var opened = SystemClock.elapsedRealtime() >= opens
        while (open == null) {
            now = SystemClock.elapsedRealtime()
            if (!opened && now >= opens) { opened = true; buzz(0, 250) }
            if (now - opens >= seconds * 1000) { open = seconds; buzz(0, 200, 200, 200, 200, 200) }
            delay(50)
        }
    }
    BackHandler { cancel() }
    val elapsed = open ?: ((now - opens) / 1000.0)
    CompositionLocalProvider(LocalContentColor provides Color.White) {
        Column(Modifier.fillMaxSize().background(Color.Black).safeDrawingPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(film, style = MaterialTheme.typography.titleMedium)
            Box(Modifier.weight(1f), Alignment.Center) {
                Column(
                    Modifier.sizeIn(maxWidth = 300.dp, maxHeight = 300.dp).fillMaxSize().aspectRatio(1f, matchHeightConstraintsFirst = true).semantics(mergeDescendants = true) {}.drawBehind {
                        val w = 10.dp.toPx()
                        val box = Size(size.width - w, size.height - w)
                        drawArc(Color(0xFF28282B), 0f, 360f, false, Offset(w / 2, w / 2), box, style = Stroke(w))
                        drawArc(Amber, -90f, 360f * (elapsed / seconds).coerceIn(0.0, 1.0).toFloat(), false, Offset(w / 2, w / 2), box, style = Stroke(w, cap = StrokeCap.Round))
                    }.padding(24.dp), Arrangement.Center, Alignment.CenterHorizontally,
                ) {
                    val left = ceil(if (elapsed < 0) -elapsed else maxOf(0.0, seconds - elapsed)).toInt()
                    val shown = open?.let(::exposureText) ?: if (left >= 60 && elapsed >= 0) "${left / 60}:${"${left % 60}".padStart(2, '0')}" else "$left"
                    Text(shown, fontSize = if (shown.length > 5) 40.sp else 64.sp, lineHeight = 72.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                    Text(if (open != null) (if (open == seconds) "Close the shutter" else "Shutter closed") else if (elapsed < 0) "Get ready to open" else "left of ${exposureText(seconds)}", textAlign = TextAlign.Center)
                }
            }
            Column(Modifier.height(116.dp), Arrangement.Bottom, Alignment.CenterHorizontally) { // the ring stays put when the buttons change
                val white = ButtonDefaults.textButtonColors(contentColor = Color.White)
                val done = open
                if (done != null) {
                    Button({ log(done) }, Modifier.fillMaxWidth().heightIn(min = 52.dp), colors = ButtonDefaults.buttonColors(Color.White, Color.Black)) { Text("Log shot $number at ${exposureText(done)}", style = MaterialTheme.typography.titleMedium) }
                    TextButton(cancel, Modifier.heightIn(min = 48.dp), colors = white) { Text("Don't log it") }
                } else if (elapsed < 0) TextButton(cancel, Modifier.heightIn(min = 48.dp), colors = white) { Text("Cancel") }
                else TextButton({ open = maxOf(1.0, if (elapsed < 3) round(elapsed * 10) / 10 else round(elapsed)) }, Modifier.heightIn(min = 48.dp), colors = white) { Text("Shutter closed early") }
            }
        }
    }
}
