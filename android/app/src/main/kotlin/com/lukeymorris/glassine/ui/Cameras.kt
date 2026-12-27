package com.lukeymorris.glassine.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.core.Camera
import com.lukeymorris.glassine.core.Gear
import com.lukeymorris.glassine.core.Roll

/** Home: what's in each camera. */
@Composable
fun CamerasTab(inside: PaddingValues, chosen: Screen.RollLog? = null) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val cameras = lib.camerasInUse
    Body(inside) {
        store.saveError?.let { item { Notice(it, danger = true) } }
        if (cameras.isEmpty()) item {
            Empty(
                Icons.Camera, "No cameras yet",
                if (store.canAdd) "Add the camera you're shooting with to start logging." else if (store.notebook.syncedAt == null) "They appear after the first sync." else "Add your cameras in Glassine on your computer, then pull down to sync.",
                if (store.canAdd) "Add a camera" else null,
            ) { nav.open(Screen.NewGear(Gear.CAMERAS)) }
        } else for (cam in cameras) item(cam.id) { InCamera(cam, chosen) }
    }
}

/** A camera as a viewfinder, with its film inside. */
@Composable
private fun InCamera(cam: Camera, chosen: Screen.RollLog?) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val roll = lib.rollIn(cam)
    val colours = MaterialTheme.colorScheme
    if (roll == null) Row(Modifier.fillMaxWidth().corners(colours.outline).padding(horizontal = 18.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { Text("Empty", style = MaterialTheme.typography.titleMedium.copy(fontSize = 20.sp)); Faint(lib.title(cam)) }
        Pill("Load film", "Load film in ${lib.title(cam)}", main = true) { nav.choose(Screen.LoadCamera(cam.id)) }
    } else {
        val on = chosen != null && store.notebook.current(chosen.rollId) == roll.id
        FilmHead(
            roll, "${lib.title(cam)}, ISO ${roll.shotIso ?: roll.boxIso}",
            Modifier.fillMaxWidth().corners(if (on) colours.tertiary else colours.onSurface).semantics { selected = on }.clickable(onClickLabel = "Open the roll") { nav.choose(Screen.RollLog(roll.id)) }.padding(horizontal = 18.dp, vertical = 16.dp),
            large = false,
        )
    }
}

@Composable
private fun Progress(roll: Roll) = Shot(roll, 40.sp)

/** The cameras side by side, above the open roll, where there's no room for a list of them. */
@Composable
fun CameraStrip(chosen: Int?, width: Dp) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val cameras = lib.camerasInUse
    val each = maxOf(168.dp, (width - GUTTER * 2) / cameras.size)
    Box(Modifier.padding(horizontal = GUTTER).fillMaxWidth().ruled()) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 4.dp).height(IntrinsicSize.Min)) {
            cameras.forEachIndexed { i, cam ->
                val roll = lib.rollIn(cam)
                if (i > 0) VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Row(
                    Modifier.width(each).fillMaxHeight().clickable(onClickLabel = if (roll == null) "Load film in ${lib.title(cam)}" else "Open the roll") { nav.choose(if (roll == null) Screen.LoadCamera(cam.id) else Screen.RollLog(roll.id)) }
                        .chosen(roll != null && chosen != null && store.notebook.current(chosen) == roll.id).heightIn(min = 60.dp).padding(horizontal = 16.dp, vertical = 10.dp),
                    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
                        Text(lib.title(cam), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(roll?.film ?: "Load film", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (roll != null) Progress(roll)
                }
            }
        }
    }
}

fun partShot(r: Roll) = listOf(r.code, if (r.shots.isEmpty()) "no frames logged" else "${r.nextNumber - 1}${r.exposures?.let { " of $it" } ?: ""} shot", r.storage).dotted()

@Composable
fun LoadCameraScreen(screen: Screen.LoadCamera, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val camera = lib.camera(store.notebook.current(screen.cameraId))
    if (camera == null || lib.rollIn(camera) != null) {
        Page("Load film", back, close = true) { Body(it) { item { Empty(Icons.Film, "There's film in this camera", "Finish the roll or take it out first.") } } }
        return
    }
    val rolls = lib.inStock.filter { it.format == camera.format }
    val kinds = rolls.groupBy { Triple(it.stockId, it.expiresOn, it.exposures) }.values // one line per film and expiry, not one per roll
    val parked = lib.parked?.filter { it.format == camera.format } ?: emptyList()
    var chosen by rememberSaveable { mutableStateOf<Int?>(null) }
    var iso by rememberSaveable { mutableStateOf("") }
    val roll = rolls.firstOrNull { it.id == chosen?.let(store.notebook::current) }
    val n = iso.toIntOrNull() ?: 0
    fun opened(id: Int) = nav.replace(screen, Screen.RollLog(id))

    Page("Load ${camera.name}", back, close = true, actions = { BarAction("Load", roll != null && n > 0) { store.load(roll!!, camera, n); opened(roll.id) } }) { inside ->
        Body(inside) {
            if (roll != null) item { Group { Field("Shoot at ISO", iso, keyboard = KeyboardType.Number) { iso = it } } }
            if (parked.isNotEmpty()) item {
                Group("Part-shot") { parked.forEachIndexed { i, r -> Item(r.film, partShot(r), onClick = { store.reload(r, camera); opened(r.id) }, start = { Canister(r, 54.dp) }) { Icon(Icons.Right, null) } } }
            }
            if (kinds.isNotEmpty()) item {
                Group("Film in stock") {
                    kinds.forEachIndexed { i, same ->
                        val r = same[0]
                        val on = roll in same
                        Item(r.film, listOf(counted(same.size, "roll"), r.exposures?.let { "$it exposures" }, r.expiresOn?.let { "expires ${monthOf(it)}" }).dotted(), Modifier.semantics { selected = on }, { chosen = r.id; iso = "${r.boxIso}" }, start = { Canister(r, 54.dp) }) {
                            RadioButton(on, null)
                        }
                    }
                }
            }
            if (kinds.isEmpty() && parked.isEmpty()) item {
                Empty(Icons.Film, "No ${formatName(camera.format)} film in stock", if (store.canAdd) "Add the film you have, then load it." else "Add it on the Stock tab, then sync.", if (store.canAdd) "Add film" else null) {
                    nav.open(Screen.AddFilm(format = camera.format, once = true))
                }
            }
        }
    }
}
