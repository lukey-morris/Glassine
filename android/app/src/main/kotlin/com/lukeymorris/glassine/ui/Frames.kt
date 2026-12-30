package com.lukeymorris.glassine.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import com.lukeymorris.glassine.core.ExtraExposure
import com.lukeymorris.glassine.core.Extras
import com.lukeymorris.glassine.core.Fields
import com.lukeymorris.glassine.core.Focus
import com.lukeymorris.glassine.core.Frame
import com.lukeymorris.glassine.core.Ids
import com.lukeymorris.glassine.core.Lens
import com.lukeymorris.glassine.core.Library
import com.lukeymorris.glassine.core.LocalTime
import com.lukeymorris.glassine.core.Scales
import com.lukeymorris.glassine.core.Spot
import com.lukeymorris.glassine.core.at
import com.lukeymorris.glassine.core.spot
import com.lukeymorris.glassine.core.value
import kotlinx.serialization.json.JsonNull
import java.time.LocalDateTime

private fun lensChoices(lib: Library, including: Int?) = listOf<Pair<Int?, String>>(null to "None") + lib.lensesInUse(including).map { it.id to lib.title(it) }
private const val OTHER = "Other\u2026"

/** The aperture and shutter rows of a form, each with "Other\u2026" at the end of its list. What was there [before] stays in the lists. */
@Composable
private fun ApertureAndShutter(
    lens: Lens?, aperture: Double?, shutter: String?, before: Pair<Double?, String?>, apertureName: String = "Aperture", shutterName: String = "Shutter", onAperture: (Double?) -> Unit, onShutter: (String?) -> Unit,
) {
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    var typedApertures by rememberSaveable { mutableStateOf(emptyList<Double>()) }
    var typedShutters by rememberSaveable { mutableStateOf(emptyList<String>()) }
    // Neither is a real value, so choosing it only asks.
    val apertures = (Scales.apertures(lens, before.first, true) + typedApertures + listOfNotNull(aperture)).distinct().sorted()
    Choice(apertureName, aperture, listOf<Pair<Double?, String>>(null to "Not recorded") + apertures.map { it to apertureText(it)!! } + (-1.0 to OTHER)) { if (it == -1.0) asking = "aperture" else onAperture(it) }
    Choice(shutterName, shutter, listOf<Pair<String?, String>>(null to "Not recorded") + shutterStops(typedShutters + before.second + shutter).map { it to Scales.shown(it) } + ("other" to OTHER)) { if (it == "other") asking = "shutter" else onShutter(it) }
    when (asking) {
        "aperture" -> OtherAperture({ asking = null }) { typedApertures = typedApertures + it; onAperture(it) }
        "shutter" -> OtherShutter({ asking = null }) { typedShutters = typedShutters + it; onShutter(it) }
    }
}
private val modeChoices = listOf<Pair<String?, String>>(null to "Not recorded") + modeNames.toList()

/** Focus distance and exposure mode, for a frame or one of its extra exposures. */
@Composable
private fun FocusAndMode(focus: String, onFocus: (String) -> Unit, mode: String?, onMode: (String?) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { Field("Focus distance", focus, "Metres, like 1.5", KeyboardType.Decimal, error = if (Focus.isValid(focus)) null else "Enter metres, like 1.5") { onFocus(it) } }
        Box(Modifier.padding(start = 16.dp)) { Pill("∞", "Focus at infinity") { onFocus("∞") } }
    }
    Choice("Exposure mode", mode, modeChoices, onChange = onMode)
}

/** [beside] its roll there's nothing to close, so Save and Cancel only appear once something's changed. */
@Composable
fun FrameScreen(rollId: Int, clientId: String, beside: Boolean = false, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val roll = store.roll(rollId)
    val now = roll?.shots?.firstOrNull { it.clientId == clientId }
    if (roll == null || now == null) { LaunchedEffect(Unit) { back() }; return }
    // Only what's changed from this is saved, so an edit made on the computer meanwhile isn't undone.
    var before by rememberSaveable(stateSaver = kept<Frame>()) { mutableStateOf(now) }
    var draft by rememberSaveable(stateSaver = kept<Frame>()) { mutableStateOf(now) }
    var focus by rememberSaveable { mutableStateOf(Focus.shown(now.focus)) }
    var deleting by rememberSaveable { mutableStateOf(false) }
    var moving by rememberSaveable { mutableStateOf(false) }
    val photo = rememberPhotoTaker()
    val choosePhoto = rememberPhotoChooser()

    fun changes(): Fields = buildMap {
        // An id can change while this is open, when the computer takes a lens added here.
        val lens = draft.lensId?.let(store.notebook::current)
        if (lens != before.lensId?.let(store.notebook::current)) put("lens_id", value(lens))
        if (draft.aperture != before.aperture) put("aperture", value(draft.aperture))
        if (draft.shutter != before.shutter) put("shutter", value(draft.shutter))
        if (draft.exposureComp != before.exposureComp) put("exposure_comp", value(draft.exposureComp))
        if (draft.spot != before.spot) { put("lat", value(draft.lat)); put("lng", value(draft.lng)) }
        if (retimed(before.takenAt, draft.takenAt)) put("taken_at", value(draft.takenAt))
        if (draft.filter != before.filter) put("filter", value(draft.filter))
        if (draft.notes != before.notes) put("notes", value(draft.notes))
        if (focus != Focus.shown(before.focus)) put("focus", value(Focus.stored(focus)))
        if (draft.exposureMode != before.exposureMode) put("exposure_mode", value(draft.exposureMode))
    }
    var settled by remember { mutableStateOf(false) } // saved, or cancelled
    fun startAgain(from: Frame) { before = from; draft = from; focus = Focus.shown(from.focus) }
    fun done() { if (beside) store.roll(rollId)?.shots?.firstOrNull { it.clientId == clientId }?.let(::startAgain) else { settled = true; back() } }
    fun save(more: Fields = emptyMap()) { store.edit(now, roll, changes() + more); done() }
    val changed = changes().isNotEmpty()
    // Beside a list, choosing something else closes this one. That saves it, so nothing typed is lost.
    if (LocalPane.current) {
        val keep by rememberUpdatedState {
            val r = store.roll(rollId)
            val f = r?.shots?.firstOrNull { it.clientId == clientId }
            if (!settled && f != null && Focus.isValid(focus) && changes().isNotEmpty()) store.edit(f, r, changes())
        }
        DisposableEffect(Unit) { onDispose { keep() } }
        // Kept while another screen was over this one.
        LaunchedEffect(Unit) { if (changes().all { (k, v) -> fields(now)[k] == v }) startAgain(now) }
        // Beside the roll it stays open, so it follows what changes elsewhere.
        LaunchedEffect(now) { if (!changed) startAgain(now) }
    }
    fun label(name: String, field: String) = if (now.isAssumed(field)) "$name?" else name
    val steps = (listOf(-3.0, -2.0, -1.5, -1.0, -0.5, 0.5, 1.0, 1.5, 2.0, 3.0) + listOfNotNull(before.exposureComp)).distinct().sorted()

    Page("Frame ${now.number}", { done() }.takeIf { !beside || changed }, close = true, actions = { if (!beside || changed) BarAction("Save", Focus.isValid(focus)) { save() } }) { inside ->
        Body(inside) {
            if (now.assumed != null) item {
                Group(note = "Settings marked with a question mark were carried over from the frame before.") {
                    RowButton("Yes, they're right", Icons.Check, enabled = Focus.isValid(focus)) { save(mapOf("assumed" to JsonNull)) }
                }
            }
            item {
                Group {
                    val lens = draft.lensId?.let(store.notebook::current)
                    Choice(label("Lens", "lens_id"), lens, lensChoices(lib, lens)) { draft = draft.copy(lensId = it) }
                    ApertureAndShutter(lib.lens(lens), draft.aperture, draft.shutter, before.aperture to before.shutter, label("Aperture", "aperture"), label("Shutter", "shutter"), { draft = draft.copy(aperture = it) }) { draft = draft.copy(shutter = it) }
                    Choice("Exposure compensation", draft.exposureComp, listOf<Pair<Double?, String>>(null to "None") + steps.map { it to compensationText(it) }) { draft = draft.copy(exposureComp = it) }
                    if (lib.canLogDetails) FocusAndMode(focus, { focus = it }, draft.exposureMode) { draft = draft.copy(exposureMode = it) }
                    ExtrasField(draft.filter) { draft = draft.copy(filter = it) }
                    Field("Notes", draft.notes ?: "", capitals = KeyboardCapitalization.Sentences, lines = 3) { draft = draft.copy(notes = it.ifEmpty { null }) }
                }
            }
            item { Taken(draft.takenAt, before.takenAt, { roll.likelyTime(now, LocalDateTime.now()) }) { draft = draft.copy(takenAt = LocalTime.text(it)) } }
            item { Location(draft, before.spot) { moving = true } }
            if (lib.canLogDetails) item {
                Group("Double exposure") {
                    now.exposures?.forEachIndexed { i, e ->
                        Item("Exposure ${i + 2}", listOf(apertureText(e.aperture), e.shutter?.let(Scales::shown)).dotted(), onClick = { nav.open(Screen.EditExposure(rollId, clientId, e.clientId)) }) { Icon(Icons.Right, null) }
                    }
                    RowButton("Add another exposure", Icons.Plus) { nav.open(Screen.EditExposure(rollId, clientId)) }
                }
            }
            item {
                val file = store.photo(now)
                Group("Reference photo", if (file == null && now.hasPhoto == 1) (if (store.sharing) "It hasn't arrived from your other device yet." else "It's on your computer.") else null) {
                    if (file != null) Box(Modifier.fillMaxWidth().padding(12.dp), Alignment.Center) { Picture(file, 260.dp, crop = false) }
                    if (photo != null) RowButton("Take a photo", Icons.Camera) { photo(clientId) }
                    RowButton("Choose from your photos", Icons.Photos) { choosePhoto(clientId) }
                }
            }
            if (roll.status == "loaded") item { Group { RowButton("Delete frame ${now.number}", danger = true) { deleting = true } } }
        }
    }
    if (moving) SpotPicker(now, roll, draft.spot, { moving = false }) { moving = false; if (it != draft.spot) draft = draft.at(it) }
    if (deleting) Confirm("Delete frame ${now.number}?", "Its settings, notes and reference photo are deleted.", "Delete", onClose = { deleting = false }) { back(); store.delete(now, roll) }
}

private fun fields(f: Frame): Fields = mapOf(
    "lens_id" to value(f.lensId), "aperture" to value(f.aperture), "shutter" to value(f.shutter), "exposure_comp" to value(f.exposureComp),
    "taken_at" to value(f.takenAt), "lat" to value(f.lat), "lng" to value(f.lng), "filter" to value(f.filter), "notes" to value(f.notes), "focus" to value(f.focus), "exposure_mode" to value(f.exposureMode),
)

/** Whether a time was changed. They're chosen to the minute, so the seconds don't count. */
private fun retimed(from: String?, to: String?) = to != from && LocalTime.parse(from).let { it == null || it.withSecond(0) != LocalTime.parse(to)?.withSecond(0) }

/** When a frame was taken. [likely] is where one without a time starts. */
@Composable
private fun Taken(at: String?, before: String?, likely: () -> LocalDateTime, onChange: (LocalDateTime) -> Unit) {
    val t = LocalTime.parse(at)
    val note = if (!retimed(before, at)) null else LocalTime.parse(before)?.let { "Was ${longMoment(it)}. Save to keep the change." } ?: "Save to keep it."
    Group(note = note) {
        if (t == null) RowButton("Add a date and time", Icons.Plus) { onChange(likely()) }
        else {
            DayPicker("Date taken", t.toLocalDate()) { onChange(t.with(it)) }
            HourPicker("Time taken", t.toLocalTime()) { onChange(t.with(it)) }
        }
    }
}

/** [f] is as it's being edited, and [saved] where it was before that. */
@Composable
private fun Location(f: Frame, saved: Spot?, change: () -> Unit) {
    val context = LocalContext.current
    var none by remember { mutableStateOf(false) }
    val spot = f.spot
    val near = f.placePoint == 1 && !f.location.isNullOrEmpty()
    val note = when {
        spot != saved -> (if (spot == null) "Location removed." else if (saved == null) "Location added." else "Moved ${distance(saved.metresTo(spot))}.") + " Save to keep it${if (spot == null) " that way" else ""}."
        none -> "There's no maps app on this $device."
        near -> "Somewhere in ${f.location}. The point is the middle of it."
        else -> null
    }
    Group("Location", note) {
        if (spot != null) {
            SpotPicture(spot, near, "Map of where this frame was taken")
            Fact(if (f.location.isNullOrEmpty()) "Point" else f.location!!, spot.text)
        } else Fact("No location saved", "")
        RowButton(if (spot == null) "Add a location" else "Change location", Icons.Pin, onClick = change)
        if (spot != null) RowButton("Open in Maps", Icons.Map) {
            try { context.startActivity(Intent(Intent.ACTION_VIEW, "geo:$spot?q=$spot(Frame ${f.number})".toUri())) } catch (_: ActivityNotFoundException) { none = true }
        }
    }
}

/** A second or later exposure on the same frame. */
@Composable
fun ExposureScreen(rollId: Int, frameId: String, exposureId: String?, back: () -> Unit) {
    val store = LocalStore.current
    val lib = store.library
    val roll = store.roll(rollId)
    val frame = roll?.shots?.firstOrNull { it.clientId == frameId }
    val old = frame?.exposures?.firstOrNull { it.clientId == exposureId }
    if (roll == null || frame == null || (exposureId != null && old == null)) { LaunchedEffect(Unit) { back() }; return }
    val before by rememberSaveable(stateSaver = kept<ExtraExposure>()) { mutableStateOf(old ?: ExtraExposure(Ids.make(), frame.lensId, frame.aperture, frame.shutter, filter = Extras.staying(frame.filter, store.notebook.extras))) }
    var draft by rememberSaveable(stateSaver = kept<ExtraExposure>()) { mutableStateOf(before) }
    var focus by rememberSaveable { mutableStateOf(Focus.shown(before.focus)) }
    val lens = draft.lensId?.let(store.notebook::current)

    Page(
        if (old == null) "Another exposure" else "Edit exposure", back, close = true,
        actions = {
            BarAction(if (old == null) "Add" else "Save", Focus.isValid(focus)) {
                store.save(draft.copy(lensId = lens, focus = if (focus == Focus.shown(before.focus)) before.focus else Focus.stored(focus)), frame, roll)
                back()
            }
        },
    ) { inside ->
        Body(inside) {
            item {
                Group("On frame ${frame.number}") {
                    Choice("Lens", lens, lensChoices(lib, lens)) { draft = draft.copy(lensId = it) }
                    ApertureAndShutter(lib.lens(lens), draft.aperture, draft.shutter, before.aperture to before.shutter, onAperture = { draft = draft.copy(aperture = it) }) { draft = draft.copy(shutter = it) }
                    FocusAndMode(focus, { focus = it }, draft.exposureMode) { draft = draft.copy(exposureMode = it) }
                    ExtrasField(draft.filter) { draft = draft.copy(filter = it) }
                    Field("Notes", draft.notes ?: "", capitals = KeyboardCapitalization.Sentences, lines = 3) { draft = draft.copy(notes = it.ifEmpty { null }) }
                }
            }
            if (old != null) item { Group { RowButton("Delete this exposure", danger = true) { store.delete(old, frame, roll); back() } } }
        }
    }
}
