package com.lukeymorris.glassine.ui

import android.Manifest
import android.view.HapticFeedbackConstants
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.lukeymorris.glassine.core.Extras
import com.lukeymorris.glassine.core.Fields
import com.lukeymorris.glassine.core.Frame
import com.lukeymorris.glassine.core.Library
import com.lukeymorris.glassine.core.Notebook
import com.lukeymorris.glassine.core.Reciprocity
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.Scales
import com.lukeymorris.glassine.core.asDouble
import com.lukeymorris.glassine.core.asInt
import com.lukeymorris.glassine.core.asText
import com.lukeymorris.glassine.core.value
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.abs

/** The loaded roll: one big button to log a frame, and the frames so far. [chosen] is the frame open beside it. */
@Composable
fun RollScreen(rollId: Int, chosen: String? = null, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val roll = store.roll(rollId)
    if (roll == null || roll.status != "loaded" || roll.cameraId == null) {
        Page("Roll", back.takeUnless { LocalPane.current }) { Body(it) { item { Empty(Icons.Film, "This roll is no longer loaded", "Go back to see what's in your cameras.") } } }
        return
    }
    val export = rememberExport()
    var menu by remember { mutableStateOf(false) }
    var finishing by rememberSaveable { mutableStateOf(false) }

    val view = LocalView.current
    DisposableEffect(store.settings.keepAwake) { view.keepScreenOn = store.settings.keepAwake; onDispose { view.keepScreenOn = false } }
    var allowed by remember { mutableStateOf(store.location.allowed) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { allowed = store.location.allowed; if (allowed) store.location.start() }
    LifecycleResumeEffect(store.settings.saveLocation) {
        allowed = store.location.allowed
        if (store.settings.saveLocation) {
            if (allowed) store.location.start()
            else if (!store.settings.askedLocation) {
                store.settings.askedLocation = true
                ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            }
        }
        onPauseOrDispose { store.location.stop() }
    }

    Page(
        "", back.takeUnless { LocalPane.current },
        actions = {
            BarAction("Finish roll", main = false) { finishing = true }
            Box {
                IconButton({ menu = true }) { Icon(Icons.More, "More") }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text("Long exposure") }, { menu = false; nav.open(Screen.LongExposure(rollId)) })
                    DropdownMenuItem({ Text("Export shot log (CSV)") }, { menu = false; export(roll) })
                    lib.camera(roll.cameraId)?.takeIf { it.takesBacks }?.let { cam -> DropdownMenuItem({ Text("Load a back") }, { menu = false; nav.open(Screen.LoadCamera(cam.id)) }) }
                    if (lib.canManageStock) DropdownMenuItem({ Text("Take out of the camera") }, { menu = false; nav.open(Screen.TakeOut(rollId)) })
                }
            }
        },
        bottom = { Controls(rollId, roll, lib) },
    ) { inside ->
        Body(inside) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    lib.camera(roll.cameraId)?.takeIf { it.takesBacks }?.let { Backs(lib.rollsIn(it), roll) }
                    FilmHead(roll, listOfNotNull(lib.camera(roll.cameraId)?.name, "ISO ${roll.shotIso ?: roll.boxIso}", roll.code).joinToString(", "))
                    if (store.settings.saveLocation && !allowed) Faint("Precise location is off, so shots won't be on your map. You can allow it in Settings.")
                }
            }
            store.saveError?.let { item { Notice(it, danger = true) } }
            if (roll.shots.isEmpty()) item { Empty(Icons.Lens, "No frames yet", "Tap Log shot each time you press the shutter.") }
            else item { Group { roll.shots.reversed().forEachIndexed { i, f -> FrameRow(f, lib, f.clientId == chosen) { nav.open(Screen.EditFrame(rollId, f.clientId)) } } } }
        }
    }
    if (finishing) FinishDialog(roll, { finishing = false }) { back(); store.finish(roll) }
}

/** The camera's film backs, to swap between. */
@Composable
private fun Backs(rolls: List<Roll>, on: Roll) {
    if (rolls.size < 2) return
    val nav = LocalNav.current
    val colours = MaterialTheme.colorScheme
    val across = if (LocalDensity.current.fontScale > 1.3f) 2 else 3 // so the letter still shows in large text
    Column(Modifier.padding(bottom = 8.dp), Arrangement.spacedBy(8.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = across) {
            for (r in rolls) {
                val here = r.id == on.id
                Row(
                    Modifier.weight(1f).drawBehind {
                        val w = (if (here) 2.5.dp else 1.dp).toPx()
                        drawLine(if (here) colours.tertiary else colours.outlineVariant, Offset(0f, size.height - w / 2), Offset(size.width, size.height - w / 2), w)
                    }.clickable(role = Role.Tab) { if (!here) nav.choose(Screen.RollLog(r.id)) }
                        .clearAndSetSemantics { contentDescription = "Back ${r.back}, ${r.film}, ${r.nextNumber - 1} shot"; selected = here; role = Role.Tab; onClick { if (!here) nav.choose(Screen.RollLog(r.id)); true } }
                        .heightIn(min = 52.dp),
                    Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
                ) {
                    Canister(r, 36.dp)
                    Column {
                        Text("Back ${r.back}", style = MaterialTheme.typography.bodyMedium, fontWeight = if (here) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1, softWrap = false)
                        Text("${r.nextNumber - 1}${r.exposures?.let { "/$it" } ?: ""}", style = MaterialTheme.typography.bodySmall, color = colours.onSurfaceVariant, maxLines = 1)
                    }
                }
            }
            repeat((across - rolls.size % across) % across) { if (rolls.size > across) Spacer(Modifier.weight(1f)) }
        }
        Faint("Back ${on.back} is on the camera.")
    }
}

@Composable
fun FinishDialog(roll: Roll, onClose: () -> Unit, onFinish: () -> Unit) =
    Confirm("Finish this roll?", "${counted(roll.shots.size, "frame")} logged. The roll moves to the Lab tab, ready to develop.", "Finish", danger = false, onClose, onFinish)

@Composable
private fun Controls(rollId: Int, roll: Roll, lib: Library) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val view = LocalView.current
    // Chosen for the next shot, not carried over.
    var next by rememberSaveable(stateSaver = kept<Map<String, JsonPrimitive>>()) { mutableStateOf(emptyMap()) }
    var undo by rememberSaveable { mutableStateOf<String?>(null) }
    // Typed ones that haven't been used on a shot yet. The rest come from the roll.
    var typedApertures by rememberSaveable { mutableStateOf(emptyList<Double>()) }
    var typedShutters by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var choosing by rememberSaveable { mutableStateOf(false) }
    var off by rememberSaveable { mutableStateOf(emptyList<String>()) } // came off after the last shot
    val on = store.extrasOn(roll, next)
    val photo = rememberPhotoTaker()
    LaunchedEffect(nav.handed) { nav.handed?.let { next = it.next; if (it.logged != null) undo = it.logged; nav.handed = null } }
    val c = Notebook.carried(roll, lib)
    val lens = lib.lens(if ("lens_id" in next) next["lens_id"]?.asInt else c.lensId)
    val aperture = next["aperture"]?.asDouble ?: c.aperture
    val shutter = next["shutter"]?.asText ?: c.shutter
    val last = roll.shots.lastOrNull()

    val setting = @Composable {
        // Only for a time chosen for this shot. One carried over may be corrected already.
        Reciprocity.seconds(next["shutter"]?.asText)?.takeIf { it >= 1 }?.let { t ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                Text(longOffer(roll.film, t), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Act("Timer") { nav.open(Screen.LongExposure(rollId, next)) }
            }
        }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            var open by remember { mutableStateOf(false) }
            Box(Modifier.weight(1f, fill = false)) {
                Act(lens?.name ?: "Lens", label = if (lens == null) "Lens" else "Lens, ${lens.name}") { open = true }
                ChoiceMenu(open, lens?.id, lib.lensesInUse().map { it.id to lib.title(it) }, { open = false }) { if (it != null) next = next + ("lens_id" to value(it)) }
            }
            Spacer(Modifier.width(16.dp))
            // The meter's layout is the phone's, for now.
            if (!LocalContext.current.isTablet) Act("Light meter") { nav.open(Screen.Meter(rollId, next)) }
        }
        val once = Extras.once(on, store.notebook.extras)
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button) { choosing = true }.clearAndSetSemantics { contentDescription = "Filters and accessories"; stateDescription = on ?: "None"; role = Role.Button; onClick { choosing = true; true } }.heightIn(min = 48.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
        ) {
            Text("Filters and accessories", style = MaterialTheme.typography.bodyMedium)
            val faint = SpanStyle(MaterialTheme.colorScheme.onSurfaceVariant)
            Text(
                buildAnnotatedString {
                    if (on == null) withStyle(faint) { append("None") }
                    Extras.entries(on).forEachIndexed { i, e -> append(if (i > 0) ", $e" else e); if (e in once) withStyle(faint) { append(" (one shot)") } }
                },
                Modifier.weight(1f), textAlign = TextAlign.End, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium,
            )
            Icon(Icons.Right, null, Modifier.size(20.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (off.isNotEmpty()) Faint("${off.joinToString(" and ")} ${if (off.size == 1) "is" else "are"} off again.", Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        val tick = store.settings.vibrate
        val apertures = remember(lens, aperture, typedApertures, roll.shots) { (Scales.apertures(lens, aperture) + Scales.oddApertures(roll) + typedApertures).distinct().sorted() }
        Row(verticalAlignment = Alignment.CenterVertically) {
            ScaleDial("Aperture", apertures, aperture, "aperture" in next, apertures.minByOrNull { abs(it - 8) } ?: 8.0, tick, Modifier.weight(1f), text = { apertureText(it)!! }) { next = next + ("aperture" to value(it)) }
            Act("Other", label = "Other aperture", style = MaterialTheme.typography.bodyMedium) { asking = "aperture" }
        }
        val shutters = remember(shutter, typedShutters, roll.shots) { (Scales.shutters + listOfNotNull(shutter) + Scales.oddShutters(roll) + typedShutters).distinct().sortedBy { Reciprocity.seconds(it) ?: Double.MAX_VALUE } } // bulb last
        Row(verticalAlignment = Alignment.CenterVertically) {
            ScaleDial("Shutter", shutters, shutter, "shutter" in next, "1/125", tick, Modifier.weight(1f), text = ::shutterText) { next = next + ("shutter" to value(it)) }
            Act("Other", label = "Other shutter speed", style = MaterialTheme.typography.bodyMedium) { asking = "shutter" }
        }
    }
    if (choosing) ExtrasList(on, true, { choosing = false }) { next = next + ("filter" to value(it)); off = emptyList() }
    when (asking) {
        "aperture" -> OtherAperture({ asking = null }) { typedApertures = typedApertures + it; next = next + ("aperture" to value(it)) }
        "shutter" -> OtherShutter({ asking = null }) { typedShutters = typedShutters + it; next = next + ("shutter" to value(it)) }
    }
    val high = LocalWindowInfo.current.containerDpSize.height
    val logging = @Composable {
        Solid(
            {
                val f = store.quickShot(rollId, next)
                undo = f?.clientId
                off = Extras.once(f?.filter, store.notebook.extras)
                nav.top?.let { if (it is Screen.EditFrame) nav.close(it) } // beside this, the new frame takes its place
                next = emptyMap()
                if (store.settings.vibrate) view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            },
            Modifier.fillMaxWidth().heightIn(min = if (high < 640.dp) 56.dp else 68.dp), shape = RoundedCornerShape(18.dp),
        ) { Text("Log shot ${roll.nextNumber}${roll.back?.let { " on back $it" } ?: ""}", textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge.copy(fontSize = 24.sp, fontWeight = FontWeight.SemiBold)) }
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
            val mine = roll.shots.firstOrNull { it.clientId == undo }
            Act("Undo", enabled = mine != null) { next = store.undo(mine!!, roll) + next; undo = null; off = emptyList() }
            if (lib.canLogDetails && last != null) Act("Double ${last.number}", label = "Another exposure on frame ${last.number}") { nav.open(Screen.EditExposure(rollId, last.clientId)) }
            if (photo != null && last != null) Act("Photo for ${last.number}", label = "Reference photo for frame ${last.number}") { photo(last.clientId) }
        }
    }
    val low = high < 480.dp // a phone on its side
    Surface(color = MaterialTheme.colorScheme.background) {
        Column {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Column(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal)).padding(start = GUTTER, end = GUTTER, top = 4.dp, bottom = 4.dp), Arrangement.spacedBy(4.dp)) {
                if (low) Row(horizontalArrangement = Arrangement.spacedBy(32.dp)) { Column(Modifier.weight(1f)) { setting() }; Column(Modifier.weight(1f).padding(top = 8.dp)) { logging() } }
                else { setting(); logging() }
            }
        }
    }
}

@Composable
fun FrameRow(f: Frame, lib: Library, chosen: Boolean = false, onClick: () -> Unit) {
    val store = LocalStore.current
    val photo = store.photo(f)
    Row(Modifier.fillMaxWidth().ruled().clickable(onClickLabel = "Edit frame ${f.number}", onClick = onClick).chosen(chosen).heightIn(min = 60.dp).padding(vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Text("${f.number}", Modifier.widthIn(min = 28.dp), style = MaterialTheme.typography.titleMedium.copy(fontSize = 19.sp))
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(settings(f, lib.lens(f.lensId)?.name))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                momentOf(f.takenAt)?.let { Faint(it) }
                if (f.lat != null) Icon(Icons.Pin, "Has a location", Modifier.size(16.dp), MaterialTheme.colorScheme.onSurfaceVariant)
                f.exposures?.let { Faint("${it.size + 1} exposures") }
                f.filter?.let { Text(it, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                f.notes?.let { Text(it, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
        if (photo != null) Picture(photo, 44.dp) else if (f.hasPhoto == 1) Icon(Icons.Camera, "Reference photo on your computer", tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** Assumed values are grey and in italics, so a guess never looks like a record. */
@Composable
private fun settings(f: Frame, lens: String?) = buildAnnotatedString {
    val faint = SpanStyle(MaterialTheme.colorScheme.onSurfaceVariant)
    val parts = listOf("aperture" to apertureText(f.aperture), "shutter" to f.shutter?.let(::shutterText), "lens_id" to lens).filter { it.second != null }
    if (parts.isEmpty()) withStyle(faint) { append("No settings") }
    parts.forEachIndexed { i, (field, text) ->
        if (i > 0) append(", ")
        if (f.isAssumed(field)) withStyle(faint.copy(fontStyle = FontStyle.Italic)) { append(text) } else append(text)
    }
}

/** Back into storage: unused film returns to stock, a part-shot roll waits with its frames. */
@Composable
fun TakeOutScreen(rollId: Int, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val roll = store.roll(rollId)
    if (roll?.cameraId == null) { LaunchedEffect(Unit) { back() }; return }
    var unused by rememberSaveable { mutableStateOf(roll.shots.isEmpty()) }
    var place by rememberSaveable { mutableStateOf(roll.storage) }
    Page("Take out film", back, close = true, actions = { BarAction("Take out") { store.unload(roll, unused, place); nav.home() } }) { inside ->
        Body(inside) {
            item { FilmHead(roll, listOfNotNull(store.library.camera(roll.cameraId)?.name, roll.code).joinToString(", ")) }
            item {
                Group(note = if (unused) "It goes back into stock." else "It keeps its ${counted(roll.shots.size, "frame")} and waits on the Stock tab until you load it again.") {
                    if (roll.shots.isEmpty()) Choice("This roll is", unused, listOf(true to "Unused", false to "Part-shot")) { unused = it }
                    PlaceChoice(place) { place = it }
                }
            }
        }
    }
}
