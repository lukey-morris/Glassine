package com.morrisindustries.glassine.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.input.KeyboardType
import com.morrisindustries.glassine.core.Gear
import com.morrisindustries.glassine.core.Roll

/** Home: what's in each camera. */
@Composable
fun CamerasTab(inside: PaddingValues) {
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
        } else item {
            Group {
                cameras.forEachIndexed { i, cam ->
                    if (i > 0) Line()
                    val roll = lib.rollIn(cam)
                    if (roll == null) Item(lib.title(cam), "Empty") { Pill("Load film", "Load film in ${lib.title(cam)}") { nav.open(Screen.LoadCamera(cam.id)) } }
                    else Item(lib.title(cam), "${roll.film} at ${roll.shotIso ?: roll.boxIso}", onClick = { nav.open(Screen.RollLog(roll.id)) }) {
                        if (roll.logMode != "roll_only") {
                            val n = roll.nextNumber - 1
                            Text("$n${roll.exposures?.let { "/$it" } ?: ""}", Modifier.semantics { contentDescription = "${counted(n, "frame")} shot" }, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Icon(Icons.Right, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}

fun partShot(r: Roll) = listOf(r.code, if (r.shots.isEmpty()) "no frames logged" else "${r.nextNumber - 1}${r.exposures?.let { " of $it" } ?: ""} shot", r.storage?.let(::sentence)).dotted()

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
                Group("Part-shot") { parked.forEachIndexed { i, r -> if (i > 0) Line(); Item(r.film, partShot(r), onClick = { store.reload(r, camera); opened(r.id) }) { Icon(Icons.Right, null) } } }
            }
            if (kinds.isNotEmpty()) item {
                Group("Film in stock") {
                    kinds.forEachIndexed { i, same ->
                        val r = same[0]
                        val on = roll in same
                        if (i > 0) Line()
                        Item(r.film, listOf(counted(same.size, "roll"), r.exposures?.let { "$it exposures" }, r.expiresOn?.let { "expires ${monthOf(it)}" }).dotted(), Modifier.semantics { selected = on }, { chosen = r.id; iso = "${r.boxIso}" }) {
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
