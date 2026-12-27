package com.lukeymorris.glassine.ui

import android.content.Context
import android.graphics.Typeface
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.core.content.res.ResourcesCompat
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import com.lukeymorris.glassine.R
import com.lukeymorris.glassine.Tab
import com.lukeymorris.glassine.core.Roll
import kotlinx.coroutines.launch

/** The light table's colours for [MarkCanvas], which draws outside Compose. The rest of the app has them in Bed.kt. */
data class Lamp(val light: List<Color>, val line: Color, val sleeve: Color, val ink: Color, val faint: Color) {
    companion object {
        val LIGHT = Lamp(listOf(Color.White, Color.White, Color(0xFFF2F8FA), Color(0xFFE2EBEF)), Color(0xFFD5DEE2), Color(0x6BDAE6EB), Color(0xFF17181A), Color(0xFF526067))
        /** Turned down in dark mode, but still lit from below. */
        val DARK = Lamp(listOf(Color(0xFFDFE6E8), Color(0xFFDFE6E8), Color(0xFFCBD5D9), Color(0xFFA9B6BC)), Color(0xFFA9B6BC), Color(0x6BDAE6EB), Color(0xFF17181A), Color(0xFF3F4C52))
        val STOPS = floatArrayOf(0f, 0.42f, 0.76f, 1f)
    }
}

/** Barlow for what's drawn on a canvas. */
fun Context.lettering(weight: Int): Typeface = runCatching { ResourcesCompat.getFont(this, if (weight >= 500) R.font.barlow_medium else R.font.barlow_regular) }.getOrNull() ?: Typeface.DEFAULT

/** A roll on the board. [step] is called with the stage it's dragged to, and only for those in [to]. */
class BoardRoll(val key: String, val film: String, val details: List<String>, val to: Map<Int, () -> Unit>, val open: (() -> Unit)?, val canister: @Composable () -> Unit, val actions: @Composable FlowRowScope.() -> Unit)

/**
 * Rolls on the light table, a column for each stage. A canister is picked up and put down at its next stage, and goes
 * back where it was until that step is saved. The same steps are words under the roll.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RollBoard(stages: List<Pair<String, List<BoardRoll>>>, across: Int) {
    val places = remember { mutableStateMapOf<Int, Rect>() }
    var held by remember { mutableStateOf<BoardRoll?>(null) }
    var over by remember { mutableStateOf<Int?>(null) }
    Bed(inner = PaddingValues()) {
        val line = MaterialTheme.colorScheme.outlineVariant
        val yellow = MaterialTheme.colorScheme.tertiary
        stages.withIndex().chunked(across).forEachIndexed { n, row ->
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = if (stages.size <= across) 480.dp else 220.dp).zIndex(if (row.any { (_, s) -> held in s.second }) 1f else 0f).then(if (n > 0) Modifier.drawBehind { drawRect(line, size = Size(size.width, 1.dp.toPx())) } else Modifier)) {
                row.forEachIndexed { i, (stage, s) ->
                    val (title, pieces) = s
                    val target = held?.to?.containsKey(stage) == true
                    Column(
                        Modifier.weight(1f).fillMaxHeight().zIndex(if (held in pieces) 1f else 0f).onGloballyPositioned { places[stage] = it.boundsInRoot() }.drawBehind {
                            if (i > 0) drawRect(line, size = Size(1.dp.toPx(), size.height))
                            // Where it can go, and where it is.
                            if (target) drawRect(yellow.copy(alpha = if (over == stage) 1f else 0.45f), size = Size(size.width, (if (over == stage) 4 else 2).dp.toPx()))
                        }.padding(horizontal = 14.dp, vertical = 18.dp),
                        Arrangement.spacedBy(18.dp),
                    ) {
                        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                        if (pieces.isEmpty()) Faint("None")
                        for (p in pieces) key(p.key) {
                            OnBoard(p, { held = p }, { at -> over = places.entries.firstOrNull { at in it.value }?.key }) { at ->
                                held = null
                                over = null
                                places.entries.firstOrNull { at in it.value }?.key?.let { p.to[it] }?.invoke()
                            }
                        }
                    }
                }
                repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OnBoard(p: BoardRoll, up: () -> Unit, moved: (Offset) -> Unit, down: (Offset) -> Unit) {
    val scope = rememberCoroutineScope()
    val by = remember { Animatable(Offset.Zero, Offset.VectorConverter) }
    var lifted by remember { mutableStateOf(false) }
    var here by remember { mutableStateOf<LayoutCoordinates?>(null) }
    val now by rememberUpdatedState(p)
    val onUp by rememberUpdatedState(up)
    val onMove by rememberUpdatedState(moved)
    val onDown by rememberUpdatedState(down)
    Row(Modifier.fillMaxWidth().zIndex(if (lifted) 1f else 0f).then(p.open?.let { Modifier.clickable(onClickLabel = "Open", onClick = it) } ?: Modifier), Arrangement.spacedBy(12.dp)) {
        Box(
            // Placed before it's moved, so [here] stays where the roll belongs.
            Modifier.onGloballyPositioned { here = it }.then(
                if (p.to.isEmpty()) Modifier else Modifier.pointerInput(p.key) {
                    var at = Offset.Zero
                    fun root(o: Offset) = here?.takeIf { it.isAttached }?.localToRoot(o) ?: Offset.Unspecified
                    fun back() { lifted = false; scope.launch { by.animateTo(Offset.Zero) } }
                    detectDragGestures(
                        onDragStart = { at = it; if (now.to.isNotEmpty()) { lifted = true; onUp() } },
                        onDragEnd = { back(); onDown(root(at)) },
                        onDragCancel = { back(); onDown(Offset(-1f, -1f)) },
                    ) { change, amount ->
                        change.consume()
                        at += amount
                        scope.launch { by.snapTo(by.value + amount) }
                        onMove(root(at))
                    }
                },
            ).graphicsLayer {
                translationX = by.value.x
                translationY = by.value.y
                val s = if (lifted) 1.08f else 1f
                scaleX = s
                scaleY = s
            },
        ) { p.canister() }
        Column(Modifier.weight(1f).align(Alignment.CenterVertically)) {
            Text(p.film, style = MaterialTheme.typography.titleMedium)
            for (d in p.details) Faint(d)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp), content = p.actions)
        }
    }
}

/** Every roll that isn't in stock, from the camera to its scans. [details] is what's said about a finished one. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LabBoard(details: (Roll) -> String) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    var finishing by rememberSaveable { mutableStateOf<Int?>(null) }
    val rolls = lib.developing ?: emptyList()
    // Scanned on the computer, which only sends them as contact sheets.
    val sheets = if (store.canAdd || !store.hasSheets) emptyList() else store.sheets.book.rolls.orEmpty().take(30)
    fun step(r: Roll, to: String) { nav.open(Screen.NextStep(r.id, to)) }
    // Paired, finished rolls are looked at on the computer.
    fun finished(r: Roll): (() -> Unit)? = if (store.canAdd && r.frames != null) { { nav.open(Screen.Finished(r.id)) } } else null
    fun piece(r: Roll, details: List<String>, to: Map<Int, () -> Unit>, open: (() -> Unit)? = finished(r), actions: @Composable FlowRowScope.() -> Unit) =
        BoardRoll("${r.id}", r.film, details, to, open, { Canister(r, 92.dp) }, actions)
    fun of(status: String) = rolls.filter { it.status == status }
    val stages = listOf(
        "Loaded" to lib.loaded.filter { it.cameraId != null }.map { r ->
            piece(r, listOfNotNull(lib.camera(r.cameraId)?.name, "${r.nextNumber - 1}${r.exposures?.let { " of $it" } ?: ""}".takeIf { r.logMode != "roll_only" }), mapOf(1 to { finishing = r.id }), { nav.showTab(Tab.CAMERAS); nav.choose(Screen.RollLog(r.id)) }) {}
        },
        "Ready to develop" to of("exposed").map { r ->
            piece(r, listOf(details(r)), mapOf(2 to { step(r, "at_lab") }, 3 to { step(r, "developed") })) {
                Pill("Send to lab", main = true) { step(r, "at_lab") }
                Pill("Developed at home") { step(r, "developed") }
            }
        },
        "At the lab" to of("at_lab").map { r -> piece(r, listOf(details(r)), mapOf(3 to { step(r, "developed") })) { Pill("Mark developed", main = true) { step(r, "developed") } } },
        "Ready to scan" to of("developed").map { r ->
            piece(r, listOf(details(r)), if (store.canAdd) mapOf(4 to { step(r, "scanned") }) else emptyMap()) { if (store.canAdd) Pill("Mark scanned", main = true) { step(r, "scanned") } }
        },
        "Scanned" to of("scanned").sortedByDescending { it.scannedOn }.map { piece(it, listOf(details(it)), emptyMap()) {} } + sheets.map { r ->
            fun open() { nav.home(); nav.showTab(Tab.SHEETS); nav.open(Screen.Sheet(r.id)) }
            BoardRoll("sheet ${r.id}", r.film, listOfNotNull(r.camera, r.code), emptyMap(), ::open, { Canister(r.film, r.boxIso, r.format, 92.dp) }) {
                Pill("Open contact sheet", onClick = ::open)
            }
        },
    )
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (stages.dropLast(1).any { (_, s) -> s.any { it.to.isNotEmpty() } }) Faint("Drag a canister to the roll's next stage.")
        RollBoard(stages, LocalWidth.current.let { if (it >= 960.dp) 5 else if (it >= 700.dp) 3 else 2 })
    }
    finishing?.let { id ->
        val roll = store.roll(id)?.takeIf { it.status == "loaded" } ?: return@let
        FinishDialog(roll, { finishing = null }) { store.finish(roll) }
    }
}
