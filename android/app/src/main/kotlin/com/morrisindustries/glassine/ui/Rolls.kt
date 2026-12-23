package com.morrisindustries.glassine.ui

import android.Manifest
import android.view.HapticFeedbackConstants
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.morrisindustries.glassine.core.Fields
import com.morrisindustries.glassine.core.Frame
import com.morrisindustries.glassine.core.Library
import com.morrisindustries.glassine.core.Notebook
import com.morrisindustries.glassine.core.Roll
import com.morrisindustries.glassine.core.Scales
import com.morrisindustries.glassine.core.asDouble
import com.morrisindustries.glassine.core.asInt
import com.morrisindustries.glassine.core.asText
import com.morrisindustries.glassine.core.value
import kotlinx.serialization.json.JsonPrimitive

/** The loaded roll: one big button to log a frame, and the frames so far. */
@Composable
fun RollScreen(rollId: Int, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val roll = store.roll(rollId)
    if (roll == null || roll.status != "loaded" || roll.cameraId == null) {
        Page("Roll", back) { Body(it) { item { Empty(Icons.Film, "This roll is no longer loaded", "Go back to see what's in your cameras.") } } }
        return
    }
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
        lib.camera(roll.cameraId)?.name ?: "Roll", back,
        actions = {
            BarAction("Finish roll") { finishing = true }
            if (lib.canManageStock) Box {
                IconButton({ menu = true }) { Icon(Icons.More, "More") }
                DropdownMenu(menu, { menu = false }) { DropdownMenuItem({ Text("Take out of the camera") }, { menu = false; nav.open(Screen.TakeOut(rollId)) }) }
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
            else item { Group("Frames") { roll.shots.reversed().forEachIndexed { i, f -> if (i > 0) Line(); FrameRow(f, lib) { nav.open(Screen.EditFrame(rollId, f.clientId)) } } } }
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
    val c = Notebook.carried(roll, lib)
    val lens = lib.lens(if ("lens_id" in next) next["lens_id"]?.asInt else c.lensId)
    val aperture = next["aperture"]?.asDouble ?: c.aperture
    val shutter = next["shutter"]?.asText ?: c.shutter
    val last = roll.shots.lastOrNull()

    Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.navigationBarsPadding().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp), Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Chip("Lens", lens?.name, "lens_id" in next, lens?.id, lib.lensesInUse().map { it.id to lib.title(it) }) { next = next + ("lens_id" to value(it)) }
                Chip("Aperture", apertureText(aperture), "aperture" in next, aperture, Scales.apertures(lens, aperture).map { it to apertureText(it)!! }) { next = next + ("aperture" to value(it)) }
                Chip("Shutter", shutter, "shutter" in next, shutter, Scales.shutters.map { it to it }) { next = next + ("shutter" to value(it)) }
            }
            Button(
                {
                    undo = store.quickShot(rollId, next)?.clientId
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
            Box(Modifier.padding(horizontal = 12.dp), Alignment.Center) { Text(shown ?: name, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = if (chosen) FontWeight.SemiBold else null) }
        }
        ChoiceMenu(open, value, options.map { it }, { open = false }) { if (it != null) onChange(it) }
    }
}

@Composable
fun FrameRow(f: Frame, lib: Library, onClick: () -> Unit) {
    val store = LocalStore.current
    val photo = store.photo(f)
    Row(Modifier.fillMaxWidth().clickable(onClickLabel = "Edit frame ${f.number}", onClick = onClick).heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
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
    val parts = listOf("aperture" to apertureText(f.aperture), "shutter" to f.shutter, "lens_id" to lens).filter { it.second != null }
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
