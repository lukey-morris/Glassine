package com.lukeymorris.glassine.ui

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.lukeymorris.glassine.SheetPaper
import com.lukeymorris.glassine.SyncState
import com.lukeymorris.glassine.core.Mark
import com.lukeymorris.glassine.core.SheetFrame
import com.lukeymorris.glassine.core.SheetRoll
import kotlinx.coroutines.launch

/** Scanned rolls from the computer, to open as contact sheets. Tablets only. */
@Composable
fun SheetsTab(inside: PaddingValues, chosen: Screen.Sheet?) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val rolls = store.sheets.book.rolls.orEmpty()
    var find by rememberSaveable { mutableStateOf("") }
    val words = find.split(" ").filter { it.isNotEmpty() }
    val shown = rolls.filter { r -> words.all { w -> listOfNotNull(r.film, r.code, r.camera).any { it.contains(w, ignoreCase = true) } } }
    val pane = LocalPane.current
    Body(inside) {
        store.sheets.saveProblem?.let { item { Notice(it, danger = true) } }
        if (store.computer == null) {
            if (pane) item { Faint("Your scanned rolls will be listed here.") }
            else {
                item { Text(whyPair(), color = MaterialTheme.colorScheme.onSurfaceVariant) }
                item { BigButton("Pair with your computer") { nav.open(Screen.Sync) } }
            }
        } else if (rolls.isEmpty()) item {
            val (title, text) = when {
                store.sheets.book.rolls != null -> "No scanned rolls" to "Add scans to a roll on your computer and it appears here."
                store.notebook.syncedAt != null && store.library.sheets == null -> "Update Glassine on your computer" to "The version there can't send contact sheets yet. Update it to 1.1.0 or later, then pull down to sync."
                else -> "Not synced yet" to "Open Glassine on your computer on the same Wi-Fi, then pull down to sync."
            }
            Empty(Icons.Sheet, title, text)
        } else {
            if (rolls.size > 8) item {
                OutlinedTextField(find, { find = it }, Modifier.fillMaxWidth(), placeholder = { Text("Find a roll") }, leadingIcon = { Icon(Icons.Search, null) }, singleLine = true, shape = CircleShape)
            }
            if (shown.isEmpty()) item { Faint("Nothing matches \"$find\"", Modifier.padding(horizontal = 16.dp)) }
            else item {
                Group {
                    shown.forEachIndexed { i, r ->
                        Item(r.film, sheetDetails(r), Modifier.chosen(chosen?.rollId == r.id), { nav.choose(Screen.Sheet(r.id)) }, { Canister(r.film, r.boxIso, r.format, 54.dp) }, below = {
                            Faint(listOf(counted(r.frames, "frame"), r.marked.takeIf { it > 0 }?.let { "$it marked" }).dotted())
                        }) { if (!pane) Icon(Icons.Right, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }
                    }
                }
            }
        }
    }
}

/** Without Sync, pairing does more than bring contact sheets, so it says that too. */
@Composable
private fun whyPair() =
    if (LocalStore.current.sharing) "Sync carries your log, but your photos stay on your computer. Pair this $device with it once to see your scanned rolls here and draw on them."
    else "Your photos stay on your computer. Pair this $device with it to see your scanned rolls here and draw on them. Everything on this $device goes across to your computer, and you add cameras and lenses there from then on."

/** In place of a contact sheet while there's no computer to send one. */
@Composable
fun PairForSheets() = Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.Center, Alignment.CenterHorizontally) {
    Column(Modifier.widthIn(max = 460.dp), Arrangement.spacedBy(8.dp)) {
        Text("Bring in your contact sheets", Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
        Text(whyPair(), Modifier.padding(bottom = 16.dp), MaterialTheme.colorScheme.onSurfaceVariant)
        PairSteps()
    }
}

fun sheetDetails(r: SheetRoll) = listOf(r.code, r.camera, longDay(r.scannedOn)).dotted()

/** A roll's contact sheet, to draw on. [back] is null beside the list, which [onList] then hides or shows. */
@Composable
fun SheetScreen(rollId: Int, back: (() -> Unit)?, onList: (() -> Unit)? = null) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val sheets = store.sheets
    val sheet = sheets.book.sheets[rollId]
    val title = sheet?.roll?.film ?: sheets.book.rolls?.firstOrNull { it.id == rollId }?.film ?: "Contact sheet"
    var place by rememberSaveable { mutableFloatStateOf(0f) }
    var clearing by rememberSaveable { mutableStateOf(false) }
    var sharing by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(rollId, store.notebook.syncedAt) { sheets.open(rollId) }
    if (back != null) BackHandler(onBack = back)
    Page(title, back, actions = {
        if (onList != null) IconButton(onList) { Icon(Icons.List, "Show or hide the list") }
        IconButton({ sharing = true }, enabled = sheet != null) { Icon(Icons.Share, "Share") }
    }) { inside ->
        Box(Modifier.fillMaxSize().padding(top = inside.calculateTopPadding()).consumeWindowInsets(PaddingValues(top = inside.calculateTopPadding()))) {
            if (sheet == null) {
                if (sheets.loading) Row(Modifier.align(Alignment.Center), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp); Text("Getting the contact sheet") }
                else Empty(Icons.Sheet, "This sheet isn't on your $device yet", sheets.problem ?: "Open it once on the same Wi-Fi as your computer. After that it's here wherever you are.", "Try again") { sheets.open(rollId) }
                return@Box
            }
            val short = LocalWidth.current < TOOLS
            val under = inside.calculateBottomPadding() + if (short) 136.dp else 88.dp
            Canvas(Modifier.fillMaxSize(), sheet.roll, sheet.frames, rollId, under, place, { place = it }) { nav.open(Screen.SheetFrame(rollId, it.id)) }
            Column(Modifier.align(Alignment.TopCenter).padding(8.dp).widthIn(max = 420.dp), Arrangement.spacedBy(8.dp)) {
                sheets.arriving?.let { (done, all) ->
                    Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainer, shadowElevation = 4.dp) {
                        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), Arrangement.spacedBy(8.dp)) {
                            Text("Getting pictures, $done of $all", style = MaterialTheme.typography.bodyMedium)
                            LinearProgressIndicator({ done.toFloat() / all }, Modifier.width(240.dp))
                        }
                    }
                }
                sheets.saveProblem?.let { Notice(it, danger = true) }
            }
            Tools(rollId, sheet.frames.any { it.marks.isNotEmpty() }, short, Modifier.align(Alignment.BottomCenter).padding(bottom = inside.calculateBottomPadding() + 16.dp)) { clearing = true }
        }
    }
    if (clearing) Confirm("Clear every mark on this contact sheet?", "You can undo this while the sheet is open.", "Clear marks", onClose = { clearing = false }) { sheets.clear(rollId) }
    if (sharing && sheet != null) ShareDialog(rollId) { sharing = false }
}

/** Room for the tools in one row. */
private val TOOLS = 630.dp

@Composable
private fun Canvas(modifier: Modifier, roll: SheetRoll?, frames: List<SheetFrame>, rollId: Int, under: Dp, place: Float, onPlace: (Float) -> Unit, large: Bitmap? = null, open: ((SheetFrame) -> Unit)?) {
    val store = LocalStore.current
    val sheets = store.sheets
    val bed = if (MaterialTheme.colorScheme.isDark) Lamp.DARK else Lamp.LIGHT
    val bottom = with(LocalDensity.current) { under.toPx() }
    val pictures = frames.associate { it.id to (large ?: sheets.picture(it)) } // read here, as the canvas only asks once it has a size
    AndroidView({ MarkCanvas(it, place) }, modifier) { v ->
        v.changed = { sheets.mark(rollId, it) }
        v.open = open
        v.reveal = { sheets.showMarks = true }
        v.rested = onPlace
        v.show(roll, frames, { pictures[it.id] }, sheets.tool.on(roll != null), store.settings.drawWithFinger, sheets.showMarks, bed, bottom)
    }
}

/** The loupe is for the whole sheet. One frame is large already, so there it's a pencil. */
private fun MarkTool.on(sheet: Boolean) = if (this == MarkTool.Loupe && !sheet) MarkTool.Pen(Mark.Colour.RED) else this

/** The yellow line under what's chosen. */
@Composable
private fun Modifier.underlined(on: Boolean, inset: Dp = 10.dp): Modifier {
    val yellow = MaterialTheme.colorScheme.tertiary
    return if (!on) this else drawBehind { drawRect(yellow, Offset(inset.toPx(), size.height - 5.dp.toPx()), Size(size.width - inset.toPx() * 2, 2.5.dp.toPx())) }
}

/** The floating row of pencils and buttons. The whole sheet's has a loupe, and [clear]. */
@Composable
private fun Tools(rollId: Int, hasMarks: Boolean, short: Boolean, modifier: Modifier, clear: (() -> Unit)? = null) {
    val store = LocalStore.current
    val sheets = store.sheets
    val tool = sheets.tool.on(clear != null)
    // A crop is drawn in the last pencil's colour.
    val colour = when (tool) { is MarkTool.Pen -> tool.colour; is MarkTool.Crop -> tool.colour; MarkTool.Eraser, MarkTool.Loupe -> Mark.Colour.RED }
    @Composable fun Choose(t: MarkTool, name: String, icon: @Composable () -> Unit) {
        val on = if (t is MarkTool.Crop) tool is MarkTool.Crop else t == tool
        Box(
            Modifier.size(48.dp).clip(RoundedCornerShape(8.dp)).underlined(on)
                .selectable(on, role = Role.RadioButton) { sheets.tool = t; sheets.showMarks = true }.semantics { contentDescription = name },
            Alignment.Center,
        ) { icon() }
    }
    val pencils = @Composable {
        for (c in Mark.Colour.entries) Choose(MarkTool.Pen(c), "${sentence(c.name.lowercase())} pencil") { Box(Modifier.size(22.dp).background(Color(c.ink), CircleShape).border(1.dp, MaterialTheme.colorScheme.outline, CircleShape)) }
        Choose(MarkTool.Crop(colour), "Crop") { Icon(Icons.Crop, null) }
        Choose(MarkTool.Eraser, "Eraser") { Icon(Icons.Eraser, null) }
        if (clear != null) Choose(MarkTool.Loupe, "Loupe") { Icon(Icons.Loupe, null) }
    }
    val editing = @Composable {
        IconButton({ sheets.undo(rollId) }, enabled = sheets.history.past.isNotEmpty()) { Icon(Icons.Undo, "Undo") }
        IconButton({ sheets.redo(rollId) }, enabled = sheets.history.future.isNotEmpty()) { Icon(Icons.Redo, "Redo") }
        if (clear != null) IconButton(clear, enabled = hasMarks) { Icon(Icons.Trash, "Clear marks") }
        IconButton({ sheets.showMarks = !sheets.showMarks }) { Icon(if (sheets.showMarks) Icons.Eye else Icons.EyeOff, if (sheets.showMarks) "Hide marks" else "Show marks") }
        val finger = store.settings.drawWithFinger
        Row(
            Modifier.height(48.dp).clip(RoundedCornerShape(8.dp)).underlined(finger, 12.dp)
                .toggleable(finger, role = Role.Switch) { store.settings.drawWithFinger = it }.semantics { contentDescription = "Draw with a finger" }.padding(horizontal = 12.dp),
            Arrangement.spacedBy(6.dp), Alignment.CenterVertically,
        ) { Icon(Icons.Finger, null); if (!short) Text("Finger", style = MaterialTheme.typography.labelLarge) }
    }
    Surface(modifier, RoundedCornerShape(14.dp), MaterialTheme.colorScheme.surfaceContainer, shadowElevation = 6.dp) {
        // Taps between the buttons mustn't reach the sheet.
        val own = Modifier.clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null, enabled = false) {}.padding(6.dp)
        if (short) Column(own, horizontalAlignment = Alignment.CenterHorizontally) { Row { pencils() }; Row { editing() } }
        else Row(own, verticalAlignment = Alignment.CenterVertically) { pencils(); VerticalDivider(Modifier.height(28.dp).padding(horizontal = 6.dp)); editing() }
    }
}

/** One frame, large, with the same marks. Picks, rejects and stars are saved to the library on the computer. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SheetFrameScreen(s: Screen.SheetFrame, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val sheets = store.sheets
    // It can be opened again before the sheet, after Android put the app away.
    LaunchedEffect(s.rollId) { if (sheets.book.sheets[s.rollId] == null) sheets.open(s.rollId) }
    val frames = sheets.book.sheets[s.rollId]?.frames
    val i = frames?.indexOfFirst { it.id == s.frameId } ?: -1
    if (frames == null || i < 0) { Page("Frame", back) { if (frames != null || !sheets.loading) Box(Modifier.padding(it)) { Empty(Icons.Sheet, "This frame isn't here", "Go back to the contact sheet.") } }; return }
    val f = frames[i]
    val large by produceState<Bitmap?>(null, f.scanId, f.version) { value = null; value = sheets.large(s.rollId, f) }
    fun go(to: Int) = nav.replace(s, Screen.SheetFrame(s.rollId, frames[to].id))
    Page("Frame ${f.number}", back, actions = {
        IconButton({ go(i - 1) }, enabled = i > 0) { Icon(Icons.Left, "Previous frame") }
        IconButton({ go(i + 1) }, enabled = i < frames.lastIndex) { Icon(Icons.Right, "Next frame") }
    }) { inside ->
        Column(Modifier.fillMaxSize().padding(inside).padding(bottom = 12.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally) {
            key(f.id) { Canvas(Modifier.weight(1f).fillMaxWidth(), null, listOf(f), s.rollId, 0.dp, 0f, {}, large, null) }
            val settings = listOf(apertureText(f.aperture), f.shutter?.let(com.lukeymorris.glassine.core.Scales::shown), f.lens).dotted()
            if (settings.isNotEmpty()) Text(settings, Modifier.padding(horizontal = 16.dp), textAlign = TextAlign.Center)
            f.notes?.let { Text(it, Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium) }
            FlowRow(Modifier.padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Arrangement.spacedBy(4.dp)) {
                Flag("Pick", Icons.Flag, f.flag == 1) { sheets.flag(s.rollId, f.id, if (it) 1 else 0) }
                Flag("Reject", Icons.Close, f.flag == -1) { sheets.flag(s.rollId, f.id, if (it) -1 else 0) }
                Row {
                    for (n in 1..5) {
                        val on = n <= (f.rating ?: 0)
                        IconButton({ sheets.rate(s.rollId, f.id, if (f.rating == n) 0 else n) }, Modifier.size(44.dp)) { Icon(if (on) Icons.StarFull else Icons.Star, counted(n, "star")) }
                    }
                }
            }
            Tools(s.rollId, f.marks.isNotEmpty(), LocalWidth.current < TOOLS, Modifier)
        }
    }
}

@Composable
private fun Flag(name: String, icon: ImageVector, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.height(48.dp).clip(RoundedCornerShape(8.dp)).underlined(on, 12.dp).toggleable(on, role = Role.Checkbox, onValueChange = onChange).padding(horizontal = 12.dp),
        Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
    ) { Icon(icon, null, Modifier.size(20.dp)); Text(name, style = MaterialTheme.typography.labelLarge) }
}

/** Send the contact sheet to someone as a PDF or a picture. */
@Composable
private fun ShareDialog(rollId: Int, onClose: () -> Unit) {
    val store = LocalStore.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var making by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    fun share(asPdf: Boolean) {
        val sheet = store.sheets.book.sheets[rollId] ?: return
        making = true
        problem = null
        scope.launch {
            try {
                SheetPaper(sheet, store.sheets.files(sheet), store.settings.shareMarks).share(context, asPdf)
                onClose()
            } catch (e: java.io.IOException) { problem = "The copy couldn't be made. Free up some storage. (${e.message})" } finally { making = false }
        }
    }
    AlertDialog(
        onClose, { TextButton(onClose) { Text("Cancel") } }, title = { Text("Share contact sheet") },
        text = {
            Column {
                Toggle("Include marks", store.settings.shareMarks) { store.settings.shareMarks = it }
                RowButton("Share as PDF", Icons.Share, enabled = !making) { share(true) }
                RowButton("Share as a picture", Icons.Share, enabled = !making) { share(false) }
                Faint(problem ?: if (making) "Making the copy…" else "Your scans aren't changed. This makes a small copy. For a sharper one with a QR code, export it on your computer.", Modifier.padding(16.dp))
            }
        },
    )
}
