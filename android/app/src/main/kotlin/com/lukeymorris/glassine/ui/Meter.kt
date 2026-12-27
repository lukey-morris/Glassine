package com.lukeymorris.glassine.ui

import android.os.SystemClock
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.core.Frame
import com.lukeymorris.glassine.core.LightMeter
import com.lukeymorris.glassine.core.LightMeter.Keep
import com.lukeymorris.glassine.core.LightMeter.Problem
import com.lukeymorris.glassine.core.LightMeter.Tone
import com.lukeymorris.glassine.core.Notebook
import com.lukeymorris.glassine.core.Reciprocity
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.Scales
import com.lukeymorris.glassine.core.Settling
import com.lukeymorris.glassine.core.asDouble
import com.lukeymorris.glassine.core.asInt
import com.lukeymorris.glassine.core.asText
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.roundToInt

/** ISO speeds to choose from without a roll. */
private val speeds = listOf(6, 12, 25, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 3200, 6400)
private val STOP = 70.dp

/** Reads the light with the phone's camera, for the roll it was opened from or for no film at all. */
@Composable
fun MeterScreen(screen: Screen.Meter, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val view = LocalView.current
    val lib = store.library
    val roll = screen.rollId?.let(store::roll)?.takeIf { it.status == "loaded" && it.cameraId != null }
    val camera = roll?.let { lib.camera(it.cameraId) }
    // Chosen on the roll for the next shot, until that shot is logged.
    var next by rememberSaveable(stateSaver = kept<com.lukeymorris.glassine.core.Fields>()) { mutableStateOf(screen.next) }
    val carried = roll?.let { Notebook.carried(it, lib) }
    val lens = lib.lens(if ("lens_id" in next) next["lens_id"]?.asInt else carried?.lensId)
    val iso = (roll?.let { it.shotIso ?: it.boxIso } ?: store.settings.meterIso).coerceAtLeast(1).toDouble()
    val apertures = remember(lens) { Scales.apertures(lens) }

    var meter by remember(iso, apertures) {
        mutableStateOf(LightMeter.start(iso, apertures, store.settings.fastest(camera?.name), aperture = next["aperture"]?.asDouble ?: carried?.aperture).copy(match = store.settings.meterMatch))
    }
    var spot by remember { mutableStateOf<Offset?>(null) } // as parts of the picture
    var canSpot by remember { mutableStateOf(true) }
    val live = store.settings.meterLive
    var settling by remember { mutableStateOf<Settling?>(Settling(SystemClock.elapsedRealtime())) } // until it has read once
    var take by remember { mutableIntStateOf(0) }
    var reading by remember { mutableStateOf<Light>(Light.Waiting) }
    var light by remember { mutableStateOf<Double?>(null) }
    var adjusting by rememberSaveable { mutableStateOf(false) }
    var logged by remember { mutableStateOf<Frame?>(null) }
    LaunchedEffect(logged) { if (logged != null) { delay(6000); logged = null } }
    LaunchedEffect(light, iso, apertures) { light?.let { meter = meter.copy(light = it) } }
    DisposableEffect(Unit) { view.keepScreenOn = true; onDispose { view.keepScreenOn = false } }

    fun point(to: Offset?) {
        spot = to
        light = null
        settling = Settling(SystemClock.elapsedRealtime())
        take++
        if (to == null) meter = meter.copy(tone = Tone.MIDTONE)
    }
    fun read(r: Light) {
        val live = store.settings.meterLive // now, not when this was drawn
        if (r !is Light.Reads) { if (live || settling != null || r is Light.Cannot) { reading = r; light = null } }
        else if (live) { reading = r; light = LightMeter.smooth(light, r.ev); settling = null }
        else settling?.let { s ->
            val ev = if (store.pretendLight != null) r.ev else s.add(r.ev, SystemClock.elapsedRealtime())
            if (ev != null) { reading = r; light = ev; settling = null }
        }
    }
    val ready = light != null
    val usable = ready && meter.canShoot

    val finder: @Composable (Modifier) -> Unit = { m ->
        Finder(m, spot, live, reading, light, (reading as? Light.Reads)?.orDarker == true, iso, ready, canSpot, meter, roll, { if (canSpot) point(it) }, { store.settings.meterLive = it }, { point(spot) }, {
            nav.open(Screen.LongExposure(roll!!.id, next + meter.settings))
        }) {
            LightReader(spot, take, Modifier.fillMaxSize(), { canSpot = it }) { read(it) }
            (reading as? Light.Cannot)?.let { CannotRead(it) }
        }
    }
    val panel: @Composable ColumnScope.(Boolean) -> Unit = { low ->
        Modes(spot != null, canSpot, meter, { on -> point(if (on) Offset(0.5f, 0.5f) else null) }, { meter = meter.copy(tone = it) }) { adjusting = true }
        Dial(meter, ready, if (low) 86.dp else 112.dp) { meter = it }
        if (roll != null) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(
                { nav.hand(next + meter.settings); back() }, Modifier.heightIn(min = 64.dp), usable, RoundedCornerShape(20.dp),
                ButtonDefaults.filledTonalButtonColors(MaterialTheme.colorScheme.surfaceContainer, MaterialTheme.colorScheme.onSurface), contentPadding = PaddingValues(horizontal = 16.dp),
            ) { Text("Use settings", fontWeight = FontWeight.SemiBold) }
            Button(
                {
                    logged = store.quickShot(roll.id, next + meter.settings)
                    next = emptyMap()
                    nav.hand(emptyMap(), logged?.clientId)
                    if (store.settings.vibrate) view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
                },
                Modifier.weight(1f).heightIn(min = 64.dp), usable, RoundedCornerShape(20.dp), softButton(),
            ) { Text("Log shot ${roll.nextNumber}", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold) }
        }
    }

    Page("Light meter", back) { inside ->
        BoxWithConstraints(Modifier.fillMaxSize().padding(inside).consumeWindowInsets(inside)) {
            if (maxWidth > maxHeight) Row(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), Arrangement.spacedBy(12.dp)) {
                finder(Modifier.weight(1f).fillMaxHeight())
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(10.dp)) { panel(true) }
            } else Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), Arrangement.spacedBy(10.dp)) {
                finder(Modifier.fillMaxWidth().weight(1f))
                panel(false)
            }
            logged?.let { f ->
                Surface(Modifier.align(Alignment.TopCenter).padding(top = 60.dp).semantics { liveRegion = LiveRegionMode.Polite }, CircleShape, MaterialTheme.colorScheme.inverseSurface) {
                    Row(Modifier.padding(start = 20.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Shot ${f.number} logged")
                        TextButton({
                            roll?.let { r -> r.shots.firstOrNull { it.clientId == f.clientId }?.let { store.delete(it, r) } }
                            nav.hand(emptyMap())
                            logged = null
                        }) { Text("Undo", color = MaterialTheme.colorScheme.inverseOnSurface, fontWeight = FontWeight.Bold) }
                    }
                }
            }
        }
    }
    if (adjusting) Adjust(meter, roll, camera?.name, { meter = it }) { adjusting = false }
}

/** What the camera sees, with the reading over it. */
@Composable
private fun Finder(
    modifier: Modifier, spot: Offset?, live: Boolean, reading: Light, light: Double?, orDarker: Boolean, iso: Double, ready: Boolean, canSpot: Boolean, meter: LightMeter, roll: Roll?,
    onSpot: (Offset) -> Unit, onLive: (Boolean) -> Unit, onAgain: () -> Unit, onLong: () -> Unit, picture: @Composable BoxScope.() -> Unit,
) {
    var size by remember { mutableStateOf(IntSize.Zero) }
    val density = LocalDensity.current
    val current by rememberUpdatedState(onSpot)
    Box(modifier.heightIn(min = 120.dp).clip(RoundedCornerShape(20.dp)).background(Color.Black).onSizeChanged { size = it }.pointerInput(Unit) {
        detectTapGestures { p -> if (size.width > 0 && size.height > 0) current(Offset(p.x / size.width, p.y / size.height)) }
    }) {
        picture()
        if (reading is Light.Cannot) return@Box
        if (light != null && spot != null) Canvas(spot, size, density)
        Row(Modifier.fillMaxWidth().padding(8.dp), Arrangement.spacedBy(8.dp, Alignment.End), Alignment.CenterVertically) {
            if (light != null) Box(Modifier.weight(1f), Alignment.CenterStart) {
                Box(Modifier.heightIn(min = 48.dp).background(Shade, RoundedCornerShape(24.dp)).padding(horizontal = 12.dp), Alignment.Center) {
                    Text("EV\u00A0${tenth(light)}${if (orDarker) " or darker" else ""}  ·  ISO\u00A0${plain(iso)}", color = Color.White, style = MaterialTheme.typography.bodyMedium)
                }
            }
            Row(Modifier.background(Shade, CircleShape).selectableGroup()) { Way("Once", !live) { onLive(false) }; Way("Live", live) { onLive(true) } }
        }
        Column(Modifier.align(Alignment.BottomCenter).padding(8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
            val said = if (ready) advice(meter, roll?.film) else null
            if (said != null) Row(
                Modifier.fillMaxWidth().background(Shade, RoundedCornerShape(14.dp)).heightIn(min = 48.dp).padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
            ) {
                Text(said, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, color = if (meter.problem != null) Color(0xFFFFC2BA) else Color.White, style = MaterialTheme.typography.bodyMedium)
                if (roll != null && meter.long != null && meter.problem == null) Button(onLong, Modifier.heightIn(min = 40.dp), colors = ButtonDefaults.buttonColors(Color.White, Color.Black)) { Text("Timer") }
            }
            if (!live) Surface(onAgain, Modifier.heightIn(min = 48.dp), ready, CircleShape, Shade, Color.White) {
                Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 20.dp), Alignment.Center) { Text(if (ready) "Meter again" else "Metering…", fontWeight = FontWeight.SemiBold) }
            }
            else if (said == null && ready && spot == null && canSpot) Tag("Tap to meter a spot", Modifier.padding(4.dp))
        }
    }
}
/** One half of the switch between reading once and following the light. */
@Composable
private fun Way(name: String, on: Boolean, onClick: () -> Unit) = Box(
    Modifier.clip(CircleShape).selectable(on, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp).padding(4.dp).background(if (on) Color.White else Color.Transparent, CircleShape).heightIn(min = 40.dp).padding(horizontal = 14.dp),
    Alignment.Center,
) { Text(name, color = if (on) Color.Black else Color.White, fontWeight = if (on) FontWeight.SemiBold else null, style = MaterialTheme.typography.bodyMedium) }
private val Shade = Color(0xB8000000)

@Composable
private fun BoxScope.Canvas(spot: Offset, size: IntSize, density: androidx.compose.ui.unit.Density) = androidx.compose.foundation.Canvas(Modifier.matchParentSize()) {
    val at = Offset(spot.x * size.width, spot.y * size.height)
    val r = with(density) { 28.dp.toPx() }
    val line = with(density) { 2.dp.toPx() }
    drawCircle(Color(0x80000000), r, at, style = androidx.compose.ui.graphics.drawscope.Stroke(line * 2))
    drawCircle(Color.White, r, at, style = androidx.compose.ui.graphics.drawscope.Stroke(line))
    drawCircle(Color.White, line, at)
}

@Composable
private fun Tag(text: String, modifier: Modifier) = Text(text, modifier.background(Shade, CircleShape).padding(horizontal = 12.dp, vertical = 6.dp), Color.White, style = MaterialTheme.typography.bodyMedium)

private fun tenth(n: Double): String = String.format(java.util.Locale.ROOT, "%.1f", if (abs(n) < 0.05) 0.0 else n).replace("-", "\u2212")

/** One line about the settings that are chosen, when there's something to say. */
fun advice(m: LightMeter, film: String?): String? {
    fun stops(n: Int) = counted(n, "stop")
    when (val p = m.problem) {
        is Problem.TooBrightForShutter -> return "Too bright by ${stops(p.stops)}. Use a smaller aperture."
        is Problem.TooBrightForAperture -> return "Too bright by ${stops(p.stops)}. Use a faster shutter."
        is Problem.TooDark -> return "Too dark by ${stops(p.stops)}. Use a slower shutter."
        Problem.TooLong -> return "This needs longer than 4 minutes. Use a wider aperture."
        null -> {}
    }
    val t = Reciprocity.seconds(m.shutter) ?: return null
    if (t >= 1 && film != null) return longOffer(film, t)
    return if (t >= 1 / 30.0) "Slow to hold by hand. Try a tripod." else null
}

@Composable
private fun Modes(spot: Boolean, canSpot: Boolean, meter: LightMeter, onSpot: (Boolean) -> Unit, onTone: (Tone) -> Unit, onAdjust: () -> Unit) = Row(Modifier.height(IntrinsicSize.Min), Arrangement.spacedBy(8.dp)) {
    Surface(Modifier.weight(1f), RoundedCornerShape(12.dp), MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.padding(3.dp).selectableGroup()) {
            if (!spot) { Segment("Whole scene", true) {}; if (canSpot) Segment("Spot", false) { onSpot(true) } }
            else {
                Segment("Whole", false) { onSpot(false) }
                for ((t, name) in listOf(Tone.SHADOW to "Shadow", Tone.MIDTONE to "Mid-tone", Tone.HIGHLIGHT to "Highlight")) Segment(name, meter.tone == t) { onTone(t) }
            }
        }
    }
    Surface(onAdjust, Modifier.fillMaxHeight().semantics { contentDescription = "Adjustments" }, shape = RoundedCornerShape(12.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.padding(horizontal = 14.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
            Icon(Icons.Settings, null)
            if (meter.compensation != 0.0) Text(compensationText(meter.compensation))
        }
    }
}
@Composable
private fun RowScope.Segment(name: String, on: Boolean, onClick: () -> Unit) = Box(
    Modifier.weight(1f).clip(RoundedCornerShape(9.dp)).background(if (on) MaterialTheme.colorScheme.primaryContainer else Color.Transparent).selectable(on, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 2.dp),
    Alignment.Center,
) { Text(name, fontWeight = if (on) FontWeight.SemiBold else null, maxLines = 1, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center) }

/** The aperture and shutter, and under them every other pair that gives the same exposure. */
@Composable
private fun Dial(meter: LightMeter, ready: Boolean, height: Dp, onChange: (LightMeter) -> Unit) = Surface(Modifier.fillMaxWidth(), RoundedCornerShape(20.dp), MaterialTheme.colorScheme.surfaceContainer) {
    val now by rememberUpdatedState(meter)
    Column {
        Row {
            Big(if (ready) apertureText(meter.aperture)!! else "–", "aperture", meter.keep == Keep.APERTURE, ready) { onChange(meter.keep(Keep.APERTURE)) }
            Big(if (ready) shutterText(meter.shutter) else "–", "shutter", meter.keep == Keep.SHUTTER, ready) { onChange(meter.keep(Keep.SHUTTER)) }
        }
        // While it's dragged, both rows move by the same amount. Then the chosen two are exactly in the middle.
        var lean by remember { mutableStateOf<Double?>(null) }
        val stop = with(LocalDensity.current) { STOP.toPx() }
        val drag = rememberDraggableState { by -> onChange(now.slide(now.apertureStops - by / stop)) }
        val move = if (lean != null) snap<Float>() else spring(dampingRatio = 0.9f, stiffness = 300f)
        val a by animateFloatAsState((if (lean != null) meter.apertureStops else LightMeter.stops(meter.aperture)).toFloat(), move, label = "aperture")
        val t by animateFloatAsState((lean?.let { meter.shutterStops + it } ?: LightMeter.stops(meter.shutter)!!).toFloat(), move, label = "shutter")
        Box(
            Modifier.fillMaxWidth().height(height).fadedEdges().alpha(if (ready) 1f else 0.3f)
                .draggable(drag, Orientation.Horizontal, ready, onDragStarted = { lean = LightMeter.stops(now.shutter)!! - now.shutterStops }, onDragStopped = { lean = null; onChange(now.settle()) })
                .pointerInput(ready) { if (ready) detectTapGestures { p -> onChange(now.slide(now.apertureStops + ((p.x - size.width / 2) / stop).roundToInt()).settle()) } }
                .clearAndSetSemantics {
                    contentDescription = "Aperture and shutter pairs"
                    if (ready) {
                        stateDescription = "${apertureText(meter.aperture)} at ${shutterText(meter.shutter)}"
                        val i = meter.apertures.indexOf(meter.aperture)
                        progressBarRangeInfo = ProgressBarRangeInfo(i.toFloat(), 0f..(meter.apertures.size - 1).coerceAtLeast(1).toFloat(), (meter.apertures.size - 2).coerceAtLeast(0))
                        setProgress { to -> val n = to.roundToInt() - i; if (n == 0) false else { onChange(meter.step(n > 0)); true } }
                    }
                },
            Alignment.TopCenter,
        ) {
            val top = if (height < 100.dp) 0 else 4
            Scale(t)
            for (f in meter.apertures) Mark(plain(f), f == meter.aperture, (LightMeter.stops(f) - a).toFloat(), top, true, abs(LightMeter.stops(f) - LightMeter.stops(meter.aperture)) < 0.4)
            for (s in LightMeter.shutters) Mark(shutterText(s), s == meter.shutter, (t - LightMeter.stops(s)!!).toFloat(), height.value.toInt() - 36 - top, meter.canUse(s), false)
        }
    }
}

@Composable
private fun RowScope.Big(text: String, name: String, kept: Boolean, enabled: Boolean, onKeep: () -> Unit) = Row(
    Modifier.weight(1f).selectable(kept, enabled, Role.RadioButton, onClick = onKeep).heightIn(min = 60.dp).padding(start = 8.dp, end = 8.dp, top = 10.dp)
        .clearAndSetSemantics { contentDescription = if (kept) "$text, this $name stays when the light changes" else "$text, keep this $name"; selected = kept; if (enabled) onClick { onKeep(); true } },
    Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically,
) {
    Text(text, fontSize = 34.sp, fontWeight = FontWeight.Bold, maxLines = 1, softWrap = false)
    Icon(Icons.Lock, null, Modifier.size(18.dp).alpha(if (kept) 1f else 0.25f))
}

/** Stops and their thirds, sliding under a line that stays in the middle, as in a camera's viewfinder. */
@Composable
private fun Scale(shutter: Float) {
    val tick = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f)
    val line = if (MaterialTheme.colorScheme.background.luminance() > 0.5f) Color(0xFFE5A823) else Amber
    androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
        val stop = STOP.toPx()
        val y = center.y
        fun bar(x: Float, wide: Float, high: Float, color: Color) = drawLine(color, Offset(x, y - (high - wide) / 2), Offset(x, y + (high - wide) / 2), wide, StrokeCap.Round)
        val across = (size.width / 2 / stop * 3).toInt() + 3
        val near = (shutter * 3).roundToInt()
        for (third in near - across..near + across) bar(center.x + (shutter - third / 3f) * stop, 2.dp.toPx(), (if (third % 3 == 0) 20 else 10).dp.toPx(), tick)
        bar(center.x, 4.dp.toPx(), 30.dp.toPx(), line)
    }
}

/** What reaches the sides fades out instead of being cut off. */
private fun Modifier.fadedEdges() = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
    drawContent()
    drawRect(Brush.horizontalGradient(0.02f to Color.Transparent, 0.22f to Color.Black, 0.78f to Color.Black, 0.98f to Color.Transparent), blendMode = BlendMode.DstIn)
}

/** A setting on the dial, [off] stops from the middle. One that [crowds] the chosen one isn't shown. */
@Composable
private fun Mark(text: String, on: Boolean, off: Float, top: Int, can: Boolean, crowds: Boolean) {
    if (abs(off) > 6 || (crowds && !on)) return
    Text(
        text, Modifier.offset { IntOffset((off * STOP.toPx()).roundToInt(), top.dp.roundToPx()) }.width(STOP).alpha(if (can) 1f else 0.4f), textAlign = TextAlign.Center, maxLines = 1, softWrap = false,
        style = MaterialTheme.typography.bodyMedium.copy(lineHeight = 34.sp, fontSize = if (on) 17.sp else 15.sp), fontWeight = if (on) FontWeight.Bold else null, textDecoration = if (can) null else TextDecoration.LineThrough,
        color = if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

/** "1/250", "8 s" or "2 min". */
fun shutterText(s: String): String = Reciprocity.seconds(s)?.takeIf { it >= 60 }?.let(::exposureText) ?: Scales.shown(s)
/** A third of a stop as people write it. */
fun thirds(n: Double): String {
    val all = (n * 3).roundToInt()
    if (all == 0) return "0"
    val whole = abs(all) / 3
    return (if (all < 0) "\u2212" else "+") + (if (whole > 0 || abs(all) % 3 == 0) "$whole" else "") + listOf("", "⅓", "⅔")[abs(all) % 3]
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Adjust(meter: LightMeter, roll: Roll?, camera: String?, onChange: (LightMeter) -> Unit, onClose: () -> Unit) {
    val s = LocalStore.current.settings
    ModalBottomSheet(onClose, containerColor = MaterialTheme.colorScheme.background, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(start = 16.dp, end = 16.dp, bottom = 24.dp), Arrangement.spacedBy(16.dp)) {
            Group("Adjustments") {
                if (roll != null) Fact("ISO, from this roll", plain(meter.iso))
                else {
                    val i = speeds.indexOfFirst { it >= meter.iso.toInt() }.coerceAtLeast(0)
                    Steps("ISO", null, "${speeds[i]}", i > 0, i < speeds.lastIndex) { s.meterIso = speeds[i + it] }
                }
                Line()
                // Half stops, as a frame keeps them.
                Steps("Exposure compensation", if (roll != null) "Saved with the shot" else null, if (meter.compensation == 0.0) "0" else compensationText(meter.compensation), meter.compensation > -3, meter.compensation < 3) {
                    onChange(meter.copy(compensation = meter.compensation + it * 0.5))
                }
                Line()
                Choice(if (camera == null) "Fastest shutter" else "Fastest shutter of the $camera", meter.fastest, LightMeter.fastestShutters.map { it to it }) { s.setFastest(camera, it); onChange(meter.copy(fastest = it).settle()) }
            }
            Group(note = "If a meter you trust gives the film more light than this one, add the difference here. It applies to every reading.") {
                Steps("Match another meter", null, thirds(meter.match), meter.match > -3, meter.match < 3) {
                    val m = ((meter.match * 3).roundToInt() + it) / 3.0
                    s.meterMatch = m
                    onChange(meter.copy(match = m))
                }
            }
        }
    }
}

@Composable
private fun Steps(label: String, detail: String?, value: String, less: Boolean, more: Boolean, onStep: (Int) -> Unit) = Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
    Column(Modifier.weight(1f)) { Text(label); if (detail != null) Faint(detail) }
    IconButton({ onStep(-1) }, enabled = less) { Icon(Icons.Minus, "Less, $label") }
    Text(value, Modifier.widthIn(min = 48.dp), textAlign = TextAlign.Center, fontWeight = FontWeight.SemiBold)
    IconButton({ onStep(1) }, enabled = more) { Icon(Icons.Plus, "More, $label") }
}
