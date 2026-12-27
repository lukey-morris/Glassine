package com.lukeymorris.glassine.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.Tab
import com.lukeymorris.glassine.core.Cents
import com.lukeymorris.glassine.core.Roll
import java.time.LocalDate

private const val SCANNED = "Scanned"
private fun labName(lab: String?) = if (lab == "home") "Home" else lab?.ifEmpty { null }

/** Finished rolls on their way to being scanned, and without a computer the scanned ones too. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LabTab(inside: PaddingValues) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val rolls = lib.developing ?: emptyList()

    fun details(r: Roll) = listOf(
        r.code, lib.camera(r.cameraId)?.name, if (r.status == "exposed") null else labName(r.lab),
        when (r.status) { "exposed" -> shortDay(r.finishedOn)?.let { "finished $it" }; "at_lab" -> shortDay(r.sentOn)?.let { "sent $it" }; "scanned" -> shortDay(r.scannedOn)?.let { "scanned $it" }; else -> shortDay(r.returnedOn)?.let { "developed $it" } },
    ).dotted()
    // Scanned on the computer, which only sends them as contact sheets.
    val sheets = if (store.canAdd || !store.hasSheets) emptyList() else store.sheets.book.rolls.orEmpty().take(30)
    @Composable fun Rolls(title: String, content: @Composable ColumnScope.() -> Unit) = Bed { Faint(title, Modifier.semantics { heading() }); content() }
    @Composable fun OnTable(film: String, iso: Int, format: String, detail: String, onClick: (() -> Unit)? = null, actions: @Composable () -> Unit) =
        Row(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
            Canister(film, iso, format, 78.dp)
            Column(Modifier.weight(1f)) {
                Text(film, style = MaterialTheme.typography.titleMedium.copy(fontSize = 19.sp))
                Faint(detail)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) { actions() }
            }
            if (onClick != null) Icon(Icons.Right, null)
        }
    @Composable fun Section(title: String, list: List<Roll>, steps: List<Pair<String, String>>) = Rolls(title) {
        if (title == SCANNED && sheets.isNotEmpty()) {
            for (r in sheets) OnTable(r.film, lib.stocks.firstOrNull { it.name == r.film }?.boxIso ?: 0, "35mm", sheetDetails(r)) { Pill("Open contact sheet") { nav.home(); nav.showTab(Tab.SHEETS); nav.open(Screen.Sheet(r.id)) } }
            return@Rolls
        }
        if (list.isEmpty()) Faint("None", Modifier.padding(vertical = 12.dp))
        for (r in list) {
            val open = store.canAdd && r.frames != null // paired, finished rolls are looked at on the computer
            OnTable(r.film, r.boxIso, r.format, details(r), if (open) { { nav.open(Screen.Finished(r.id)) } } else null) {
                steps.forEachIndexed { i, (text, to) -> Pill(text, main = i == 0) { nav.open(Screen.NextStep(r.id, to)) } }
            }
        }
    }
    val sections = listOfNotNull(
        Triple("Ready to develop", rolls.filter { it.status == "exposed" }, listOf("Send to lab" to "at_lab", "Developed at home" to "developed")),
        Triple("At the lab", rolls.filter { it.status == "at_lab" }, listOf("Mark developed" to "developed")),
        Triple("Ready to scan", rolls.filter { it.status == "developed" }, if (store.canAdd) listOf("Mark scanned" to "scanned") else emptyList()),
        if (store.canAdd || sheets.isNotEmpty()) Triple(SCANNED, rolls.filter { it.status == "scanned" }.sortedByDescending { it.scannedOn }, emptyList()) else null,
    )
    val width = LocalWidth.current
    val wide = width >= 520.dp && (rolls.isNotEmpty() || sheets.isNotEmpty())
    Body(inside, full = wide) {
        if (!lib.canManageStock && store.notebook.syncedAt != null) item { UpdateNote("follow rolls to the lab and back") }
        else if (rolls.isEmpty() && sheets.isEmpty()) item { Empty(Icons.Flask, "Nothing to develop", if (store.canAdd) "Rolls appear here when you finish them, with every frame you logged." else "Rolls appear here when you finish them, and leave once they're scanned.") }
        if (wide) for (row in sections.chunked(if (width >= 880.dp) sections.size else 2)) item {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                for ((title, list, steps) in row) Box(Modifier.weight(1f)) { Section(title, list, steps) }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        } else for ((title, list, steps) in sections) if (list.isNotEmpty() || (title == SCANNED && sheets.isNotEmpty())) item { Section(title, list, steps) }
    }
}

/** A finished roll with its frames, without a computer. */
@Composable
fun FinishedScreen(rollId: Int, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val roll = store.roll(rollId)
    if (roll == null) { LaunchedEffect(Unit) { back() }; return }
    var deleting by rememberSaveable { mutableStateOf(false) }
    val cost = (roll.priceCents ?: 0) + (roll.devCostCents ?: 0)
    Page(roll.film, back) { inside ->
        Body(inside) {
            item { Head(roll) }
            item {
                Group {
                    Fact("Camera", lib.camera(roll.cameraId)?.name)
                    Fact("Shot at", "ISO ${roll.shotIso ?: roll.boxIso}")
                    Fact("Loaded", longDay(roll.loadedOn))
                    Fact("Finished", longDay(roll.finishedOn))
                    Fact("Lab", labName(roll.lab))
                    Fact("Developed", longDay(roll.returnedOn))
                    Fact("Scanned", longDay(roll.scannedOn))
                    if (cost > 0) Fact("Film and development", money(cost))
                }
            }
            if (roll.shots.isEmpty()) item { Faint("No frames logged") }
            else item { Group(counted(roll.shots.size, "frame")) { roll.shots.forEachIndexed { i, f -> FrameRow(f, lib) { nav.open(Screen.EditFrame(rollId, f.clientId)) } } } }
            if (store.canAdd && roll.id < 0) item { Group { RowButton("Delete this roll", danger = true) { deleting = true } } }
        }
    }
    if (deleting) Confirm("Delete this roll?", "Its ${counted(roll.shots.size, "frame")}${if (roll.shots.any { store.photo(it) != null }) " and reference photos" else ""} will be deleted for good.", "Delete roll", onClose = { deleting = false }) { back(); store.delete(roll) }
}

@Composable
fun StepScreen(rollId: Int, to: String, back: () -> Unit) {
    val store = LocalStore.current
    val roll = store.roll(rollId)
    if (roll == null) { LaunchedEffect(Unit) { back() }; return }
    val sending = to == "at_lab"
    val scanning = to == "scanned"
    val atHome = to == "developed" && roll.status == "exposed"
    val labs = store.library.labs ?: emptyList()
    var lab by rememberSaveable { mutableStateOf(roll.lab ?: (if (sending) labs.firstOrNull() else null) ?: "") }
    var cost by rememberSaveable { mutableStateOf("") }
    var date by rememberSaveable(stateSaver = keptDay) { mutableStateOf(LocalDate.now()) }
    val cents = Cents.parse(cost)
    Page(
        if (sending) "Send to lab" else if (scanning) "Mark scanned" else if (atHome) "Developed at home" else "Mark developed", back, close = true,
        actions = {
            BarAction("Save", cost.isEmpty() || cents != null) {
                back()
                if (sending) store.sendToLab(roll, lab.trim(), date) else if (scanning) store.scanned(roll, date) else store.developed(roll, if (atHome) "home" else lab.trim(), cents, date)
            }
        },
    ) { inside ->
        Body(inside) {
            item { Head(roll) }
            item {
                Group {
                    if (!atHome && !scanning) {
                        Field("Lab", lab, "Name", capitals = KeyboardCapitalization.Words) { lab = it }
                        for (l in labs.filter { it != lab }.take(3)) RowButton(l) { lab = l }
                    }
                    DayPicker(if (sending) "Sent" else if (scanning) "Scanned" else "Developed", date) { date = it }
                    if (!sending && !scanning) Field("Development cost", cost, "None", KeyboardType.Decimal, error = if (cost.isEmpty() || cents != null) null else "Enter a price, like 14.50") { cost = it }
                }
            }
        }
    }
}

@Composable
private fun Head(roll: Roll) = Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
    Canister(roll, 92.dp)
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { Text(roll.film, style = MaterialTheme.typography.titleLarge); Faint(listOfNotNull(roll.code, counted(roll.shots.size, "frame").takeIf { roll.shots.isNotEmpty() }).joinToString(", ").ifEmpty { formatName(roll.format) }) }
}
