package com.lukeymorris.glassine.ui

import android.Manifest
import android.view.HapticFeedbackConstants
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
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
        lib.camera(roll.cameraId)?.name ?: "Roll", back.takeUnless { LocalPane.current },
        actions = {
            BarAction("Finish roll") { finishing = true }
            Box {
                IconButton({ menu = true }) { Icon(Icons.More, "More") }
                DropdownMenu(menu, { menu = false }) {
                    DropdownMenuItem({ Text("Long exposure") }, { menu = false; nav.open(Screen.LongExposure(rollId)) })
                    DropdownMenuItem({ Text("Export shot log (CSV)") }, { menu = false; export(roll) })
                    if (lib.canManageStock) DropdownMenuItem({ Text("Take out of the camera") }, { menu = false; nav.open(Screen.TakeOut(rollId)) })
                }
            }
        },
        bottom = { Controls(rollId, roll, lib) },
    ) { inside ->
        Body(inside) {
            item {
                Column(Modifier.padding(horizontal = 4.dp), Arrangement.spacedBy(4.dp)) {
                    Text(roll.film, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    Faint(listOf("ISO ${roll.shotIso ?: roll.boxIso}", roll.code, "${roll.nextNumber - 1}${roll.exposures?.let { " of $it" } ?: ""} shot").dotted())
                    if (store.settings.saveLocation && !allowed) Faint("Precise location is off, so shots won't be on your map. You can allow it in Settings.")
                }
            }
            store.saveError?.let { item { Notice(it, danger = true) } }
            if (roll.shots.isEmpty()) item { Empty(Icons.Lens, "No frames yet", "Tap Log shot each time you press the shutter.") }
            else item { Group("Frames") { roll.shots.reversed().forEachIndexed { i, f -> if (i > 0) Line(); FrameRow(f, lib, f.clientId == chosen) { nav.open(Screen.EditFrame(rollId, f.clientId)) } } } }
        }
    }
    if (finishing) Confirm("Finish this roll?", "${counted(roll.shots.size, "frame")} logged. The roll moves to the Lab tab, ready to develop.", "Finish", danger = false, { finishing = false }) { back(); store.finish(roll) }
}

@Composable
private fun Controls(rollId: Int, roll: Roll, lib: Library) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val view = LocalView.current
    // Chosen for the next shot, not carried over.
    var next by rememberSaveable(stateSaver = kept<Map<String, JsonPrimitive>>()) { mutableStateOf(emptyMap()) }
    var undo by rememberSaveable { mutableStateOf<String?>(null) }
    val photo = rememberPhotoTaker()
    LaunchedEffect(nav.handed) { nav.handed?.let { next = it.next; if (it.logged != null) undo = it.logged; nav.handed = null } }
    val c = Notebook.carried(roll, lib)
    val lens = lib.lens(if ("lens_id" in next) next["lens_id"]?.asInt else c.lensId)
    val aperture = next["aperture"]?.asDouble ?: c.aperture
    val shutter = next["shutter"]?.asText ?: c.shutter
    val last = roll.shots.lastOrNull()

    // Along the bottom edge of a phone, and a card of its own beside other things.
    val pane = LocalPane.current
    Surface(if (pane) Modifier.navigationBarsPadding().padding(start = 16.dp, end = 16.dp, bottom = 12.dp) else Modifier, if (pane) RoundedCornerShape(20.dp) else RectangleShape, MaterialTheme.colorScheme.surfaceContainer) {
        Column((if (pane) Modifier else Modifier.navigationBarsPadding()).padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp), Arrangement.spacedBy(12.dp)) {
            // Only for a time chosen for this shot. One carried over may be corrected already.
            Reciprocity.seconds(next["shutter"]?.asText)?.takeIf { it >= 1 }?.let { t ->
                Surface({ nav.open(Screen.LongExposure(rollId, next)) }, Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
                    Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
                        Text(longOffer(roll.film, t), Modifier.weight(1f))
                        Icon(Icons.Timer, null, Modifier.size(20.dp))
                        Text("Timer", fontWeight = FontWeight.SemiBold)
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Chip("Lens", lens?.name, "lens_id" in next, lens?.id, lib.lensesInUse().map { it.id to lib.title(it) }) { next = next + ("lens_id" to value(it)) }
                Chip("Aperture", apertureText(aperture), "aperture" in next, aperture, Scales.apertures(lens, aperture).map { it to apertureText(it)!! }) { next = next + ("aperture" to value(it)) }
                Chip("Shutter", shutter?.let(::shutterText), "shutter" in next, shutter, Scales.shutters.map { it to Scales.shown(it) }) { next = next + ("shutter" to value(it)) }
                // The meter's layout is the phone's, for now.
                if (!LocalContext.current.isTablet) Surface({ nav.open(Screen.Meter(rollId, next)) }, Modifier.size(48.dp), shape = CircleShape, color = MaterialTheme.colorScheme.primary) {
                    Box(contentAlignment = Alignment.Center) { Icon(Icons.Meter, "Light meter") }
                }
            }
            Button(
                {
                    undo = store.quickShot(rollId, next)?.clientId
                    nav.top?.let { if (it is Screen.EditFrame) nav.close(it) } // beside this, the new frame takes its place
                    next = emptyMap()
                    if (store.settings.vibrate) view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                },
                Modifier.fillMaxWidth().heightIn(min = 76.dp), shape = RoundedCornerShape(20.dp), colors = ButtonDefaults.buttonColors(Amber, OnAmber),
            ) { Text("Log shot ${roll.nextNumber}", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold) }
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                val mine = roll.shots.firstOrNull { it.clientId == undo }
                Small("Undo", Icons.Undo, enabled = mine != null) { store.delete(mine!!, roll); undo = null }
                if (lib.canLogDetails && last != null) Small("Double ${last.number}", Icons.Double, "Another exposure on frame ${last.number}") { nav.open(Screen.EditExposure(rollId, last.clientId)) }
                if (photo != null && last != null) Small("Photo ${last.number}", Icons.Camera, "Reference photo for frame ${last.number}") { photo(last.clientId) }
            }
        }
    }
}

@Composable
private fun Small(text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, label: String? = null, enabled: Boolean = true, onClick: () -> Unit) =
    TextButton(onClick, Modifier.heightIn(min = 48.dp).then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier), enabled) {
        Icon(icon, null, Modifier.size(20.dp)); Spacer(Modifier.width(6.dp)); Text(text)
    }

@Composable
private fun <T> RowScope.Chip(name: String, shown: String?, chosen: Boolean, value: T?, options: List<Pair<T, String>>, onChange: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(Modifier.weight(if (name == "Lens") 1.6f else 1f)) { // names are longer than numbers
        Surface(
            { open = true }, Modifier.fillMaxWidth().heightIn(min = 48.dp).semantics { contentDescription = if (shown == null) name else "$name, $shown"; role = Role.DropdownList }, shape = CircleShape,
            color = if (chosen) Amber else MaterialTheme.colorScheme.surfaceContainerHighest, contentColor = if (chosen) OnAmber else MaterialTheme.colorScheme.onSurface,
        ) {
            Box(Modifier.padding(horizontal = 8.dp), Alignment.Center) { Text(shown ?: name, autoSize = TextAutoSize.StepBased(13.sp, 16.sp, 1.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (chosen) FontWeight.SemiBold else null) }
        }
        ChoiceMenu(open, value, options.map { it }, { open = false }) { if (it != null) onChange(it) }
    }
}

@Composable
fun FrameRow(f: Frame, lib: Library, chosen: Boolean = false, onClick: () -> Unit) {
    val store = LocalStore.current
    val photo = store.photo(f)
    Row(Modifier.fillMaxWidth().clickable(onClickLabel = "Edit frame ${f.number}", onClick = onClick).chosen(chosen).heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Text("${f.number}", Modifier.widthIn(min = 28.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
            Text(settings(f, lib.lens(f.lensId)?.name))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                momentOf(f.takenAt)?.let { Faint(it) }
                if (f.lat != null) Icon(Icons.Pin, "Has a location", Modifier.size(16.dp), MaterialTheme.colorScheme.onSurfaceVariant)
                f.exposures?.let { Faint("${it.size + 1} exposures") }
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
        if (i > 0) append(" · ")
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
            item {
                Group(note = if (unused) "It goes back into stock." else "It keeps its ${counted(roll.shots.size, "frame")} and waits on the Stock tab until you load it again.") {
                    Fact("Film", roll.film)
                    if (roll.shots.isEmpty()) Choice("This roll is", unused, listOf(true to "Unused", false to "Part-shot")) { unused = it }
                    PlaceChoice(place) { place = it }
                }
            }
        }
    }
}
