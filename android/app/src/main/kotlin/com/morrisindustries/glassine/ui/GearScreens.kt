package com.morrisindustries.glassine.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import com.morrisindustries.glassine.core.Gear
import com.morrisindustries.glassine.core.Library
import com.morrisindustries.glassine.core.value
import kotlinx.serialization.Serializable

private class Piece(val kind: Gear, val id: Int, val name: String, val serial: String?, val archived: Boolean)

/** Cameras and lenses: adding and correcting them, and putting away what's no longer used. */
@Composable
fun GearScreen(back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val cameras = lib.cameras.map { Piece(Gear.CAMERAS, it.id, it.name, it.serial, it.isArchived) }
    val lenses = lib.lenses.map { Piece(Gear.LENSES, it.id, it.name, it.serial, it.isArchived) }
    var menu by remember { mutableStateOf(false) }
    Page("Gear", back, actions = {
        if (store.canAdd) Box {
            IconButton({ menu = true }) { Icon(Icons.Plus, "Add gear") }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text("Add a camera") }, { menu = false; nav.open(Screen.NewGear(Gear.CAMERAS)) }, leadingIcon = { Icon(Icons.Camera, null) })
                DropdownMenuItem({ Text("Add a lens") }, { menu = false; nav.open(Screen.NewGear(Gear.LENSES)) }, leadingIcon = { Icon(Icons.Lens, null) })
            }
        }
    }) { inside ->
        Body(inside) {
            if (cameras.isEmpty() && lenses.isEmpty()) item { Empty(Icons.Lens, "No gear yet", if (store.canAdd) "Tap the plus to add your cameras and lenses." else "Add your cameras and lenses in Glassine on your computer.") }
            for ((title, list) in listOf("Cameras" to cameras.filter { !it.archived }, "Lenses" to lenses.filter { !it.archived }, "Archived" to (cameras + lenses).filter { it.archived })) if (list.isNotEmpty()) item {
                Group(title) { list.forEachIndexed { i, g -> if (i > 0) Line(); Item(g.name, g.serial, onClick = { nav.open(Screen.EditGear(g.kind, g.id)) }) { Icon(Icons.Right, null) } } }
            }
        }
    }
}

/** What can be typed about a camera or lens. */
@Serializable
private data class Draft(val name: String = "", val serial: String = "", val format: String = "35mm", val lensId: Int? = null, val widest: String = "") {
    val maxAperture get() = widest.replace(',', '.').toDoubleOrNull()?.takeIf { it in 0.5..64.0 }
    val isValid get() = name.isNotBlank() && (widest.isEmpty() || maxAperture != null)
    fun isTaken(kind: Gear, lib: Library, except: Int? = null) = lib.isTaken(kind, name.trim(), format, serial.trim(), except)
}

@Composable
private fun GearFields(kind: Gear, d: Draft, inUse: Boolean, taken: Boolean, onChange: (Draft) -> Unit) {
    val store = LocalStore.current
    val lib = store.library
    Group(
        note = if (taken) "You already have a ${d.name.trim()}. Add a serial number to tell them apart." else if (kind == Gear.CAMERAS) "New rolls in this camera start with its usual lens." else null, noteIsError = taken,
    ) {
        Field("Name", d.name, if (kind == Gear.CAMERAS) "Like Nikon FM2" else "Like Nikkor 50mm f/1.8", capitals = KeyboardCapitalization.Words) { onChange(d.copy(name = it)) }
        if (kind == Gear.CAMERAS) {
            val lens = d.lensId?.let(store.notebook::current)
            Choice("Film format", d.format, formatChoices(), enabled = !inUse) { onChange(d.copy(format = it)) }
            Choice("Usual lens", lens, listOf<Pair<Int?, String>>(null to "None") + lib.lensesInUse(lens).map { it.id to lib.title(it) }) { onChange(d.copy(lensId = it)) }
        } else Field("Widest aperture", d.widest, "Like 1.8", KeyboardType.Decimal, error = if (d.widest.isEmpty() || d.maxAperture != null) null else "Enter a number, like 1.8") { onChange(d.copy(widest = it)) }
        SerialField(d.serial) { onChange(d.copy(serial = it)) }
    }
}

@Composable
private fun SerialField(serial: String, onChange: (String) -> Unit) = Field("Serial number", serial, "None", capitals = KeyboardCapitalization.Characters, onChange = onChange)

@Composable
fun NewGearScreen(kind: Gear, back: () -> Unit) {
    val store = LocalStore.current
    var d by rememberSaveable(stateSaver = kept<Draft>()) { mutableStateOf(Draft()) }
    val taken = d.isTaken(kind, store.library)
    Page(if (kind == Gear.CAMERAS) "Add a camera" else "Add a lens", back, close = true, actions = {
        BarAction("Add", d.isValid && !taken) {
            if (kind == Gear.CAMERAS) store.addCamera(d.name.trim(), d.format, d.lensId, d.serial.trim()) else store.addLens(d.name.trim(), d.maxAperture, d.serial.trim())
            back()
        }
    }) { inside -> Body(inside) { item { GearFields(kind, d, false, taken) { d = it } } } }
}

@Composable
fun EditGearScreen(kind: Gear, gearId: Int, back: () -> Unit) {
    val store = LocalStore.current
    val lib = store.library
    val id = store.notebook.current(gearId)
    val camera = if (kind == Gear.CAMERAS) lib.camera(id) else null
    val lens = if (kind == Gear.LENSES) lib.lens(id) else null
    if (camera == null && lens == null) { LaunchedEffect(Unit) { back() }; return }
    val name = camera?.name ?: lens!!.name
    val archived = camera?.isArchived ?: lens!!.isArchived
    val inUse = camera?.let(lib::rollIn) != null
    val before by rememberSaveable(stateSaver = kept<Draft>()) {
        mutableStateOf(Draft(name, camera?.serial ?: lens?.serial ?: "", camera?.format ?: "35mm", camera?.defaultLensId, lens?.maxAperture?.let(::plain) ?: ""))
    }
    var d by rememberSaveable(stateSaver = kept<Draft>()) { mutableStateOf(before) }
    val full = store.canAdd // paired, only the serial number can be changed here
    val taken = full && d != before && d.isTaken(kind, lib, id)
    Page(name, back, close = true, actions = {
        BarAction("Save", d != before && d.isValid && !taken) {
            if (d.serial.trim() != before.serial) store.setSerial(d.serial.trim(), kind, id)
            store.changeGear(kind, id, buildMap {
                if (d.name.trim() != before.name) put("name", value(d.name.trim()))
                if (d.format != before.format) put("format", value(d.format))
                if (d.lensId != before.lensId) put("default_lens_id", value(d.lensId?.let(store.notebook::current)))
                if (d.widest != before.widest) put("max_aperture", value(d.maxAperture))
            })
            back()
        }
    }) { inside ->
        Body(inside) {
            item { if (full) GearFields(kind, d, inUse, taken) { d = it } else Group { SerialField(d.serial) { d = d.copy(serial = it) } } }
            item {
                Group(
                    note = if (inUse) "There's film in this camera. Finish the roll or take it out before you archive it."
                    else if (archived) "It goes back in your lists." else "It leaves your lists but stays on the rolls you shot with it. You can bring it back at any time.",
                ) { RowButton(if (archived) "Unarchive" else "Archive", enabled = !inUse) { store.setArchived(!archived, kind, id); back() } }
            }
        }
    }
}
