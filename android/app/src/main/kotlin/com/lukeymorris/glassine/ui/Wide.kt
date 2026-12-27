package com.lukeymorris.glassine.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.Store
import com.lukeymorris.glassine.Tab
import com.lukeymorris.glassine.core.StockGroup

/** How wide the window is, or the part of it a screen is shown in. */
val LocalWidth = compositionLocalOf { 0.dp }
/** Whether this is one part of a wide window, beside what it was opened from. */
val LocalPane = compositionLocalOf { false }

/** A tablet, in windows big enough for more than the phone's layout. A phone on its side is too short. */
fun DpSize.isWide() = width >= 600.dp && height >= 480.dp

/** Beside the tabs, there's room for a roll and one of its frames from here. */
private val BESIDE = 720.dp
/** And for the cameras in a list of their own. */
private val COLUMNS = 1000.dp

/** The screens at the bottom of [stack] that a wide window shows inside [tab], instead of over it. */
fun panes(tab: Tab, stack: List<Screen>): List<Screen> {
    val first = stack.firstOrNull()
    val second = stack.getOrNull(1)
    return when {
        tab == Tab.CAMERAS && first is Screen.RollLog -> if (second is Screen.EditFrame && second.rollId == first.rollId) stack.take(2) else stack.take(1)
        tab == Tab.STOCK && first is Screen.Film -> stack.take(1)
        tab == Tab.SHEETS && first is Screen.Sheet -> stack.take(1)
        else -> emptyList()
    }
}

/** What to show first when nothing's been opened: [last] if it's still there. */
fun firstPane(tab: Tab, store: Store, last: List<Screen>, width: Dp): Screen? = when (tab) {
    Tab.CAMERAS -> {
        val lib = store.library
        last.firstOrNull { s -> s is Screen.RollLog && store.roll(s.rollId)?.let { it.status == "loaded" && it.cameraId != null } == true }
            ?: lib.camerasInUse.firstNotNullOfOrNull(lib::rollIn)?.let { Screen.RollLog(it.id) }
    }
    Tab.STOCK -> {
        val films = StockGroup.all(store.library.inStock).map { it.first }
        last.firstOrNull { s -> s is Screen.Film && films.any { it.stockId == store.notebook.current(s.stockId) && it.format == s.format } }
            ?: films.firstOrNull()?.let { Screen.Film(it.stockId, it.format) }
    }
    // Without room for the list beside it, going back has to lead to the list.
    Tab.SHEETS -> if (width < COLUMNS) null else last.firstOrNull { s -> s is Screen.Sheet && store.sheets.book.rolls.orEmpty().any { it.id == s.rollId } }
    else -> null
}

/** The tabs across the top, and what's open in the chosen one. [open] is what [panes] or [firstPane] gave. */
@Composable
fun WideTabs(tab: Tab, onTab: (Tab) -> Unit, open: List<Screen>, states: SaveableStateHolder, width: Dp) {
    val store = LocalStore.current
    val nav = LocalNav.current
    fun choose(t: Tab) { if (t != tab) { nav.home(); onTab(t) } }
    BackHandler(tab != store.startPage) { choose(store.startPage) }
    Column(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
        TopLine(tab, ::choose, width)
        BoxWithConstraints(Modifier.weight(1f)) {
            val across = maxWidth
            if (tab == Tab.SHEETS) Sheets(open.firstOrNull() as? Screen.Sheet, states, width, across)
            else Column {
                // Above both the list and the film, as it's about all of them.
                val stock = store.library.inStock
                if (tab == Tab.STOCK && open.isNotEmpty() && hasExpiryLine(stock)) Bed(Modifier.padding(horizontal = GUTTER, vertical = 4.dp), PaddingValues(horizontal = 24.dp, vertical = 14.dp)) { ExpiryLine(stock, height = 64.dp) }
                Row(Modifier.weight(1f)) {
                    val first = open.firstOrNull()
                    when {
                        tab == Tab.CAMERAS && store.library.camerasInUse.isNotEmpty() -> Cameras(first as? Screen.RollLog, open.getOrNull(1) as? Screen.EditFrame, states, width, across)
                        tab == Tab.STOCK && first != null -> {
                            val list = if (width >= COLUMNS) 360.dp else across * 0.45f
                            Part(list) { TabBody(tab, first) }
                            Part(across - list) { Kept(states, 1, first) { FilmScreen((first as Screen.Film).stockId, first.format) { nav.home() } } }
                        }
                        else -> Part(across, pane = false) { TabBody(tab, null) }
                    }
                }
            }
        }
    }
}

/** The tabs as words, with a yellow line under where you are. */
@Composable
private fun TopLine(tab: Tab, onTab: (Tab) -> Unit, width: Dp) = Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = GUTTER - 12.dp, end = GUTTER - 12.dp), verticalAlignment = Alignment.CenterVertically) {
    if (width >= 900.dp) Text("Glassine", Modifier.padding(start = 12.dp, end = 20.dp), style = MaterialTheme.typography.titleMedium)
    Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()).selectableGroup()) {
        for (t in LocalStore.current.tabs) {
            val on = t == tab
            val yellow = MaterialTheme.colorScheme.tertiary
            Box(
                Modifier.heightIn(min = 48.dp).selectable(on, role = Role.Tab) { onTab(t) }.padding(horizontal = 12.dp)
                    .drawBehind { if (on) drawRect(yellow, Offset(0f, size.height - 8.dp.toPx()), Size(size.width, 2.5.dp.toPx())) },
                Alignment.Center,
            ) { Text(t.label, style = MaterialTheme.typography.titleMedium, color = if (on) MaterialTheme.colorScheme.onBackground else MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
    TabActions(tab)
    AppActions()
}

@Composable
private fun RowScope.Cameras(roll: Screen.RollLog?, chosen: Screen.EditFrame?, states: SaveableStateHolder, width: Dp, across: Dp) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val columns = width >= COLUMNS
    val beside = width >= BESIDE
    // The latest frame until another is chosen, so a shot can be put right as soon as it's logged.
    val frame = chosen ?: if (beside && roll != null) store.roll(roll.rollId)?.shots?.lastOrNull()?.let { Screen.EditFrame(roll.rollId, it.clientId) } else null
    val list = if (columns) 280.dp else 0.dp
    val details = if (!beside) across else if (columns) 350.dp else across * 0.46f
    if (columns) Part(list) { TabBody(Tab.CAMERAS, roll) }
    Column(Modifier.weight(1f)) {
        if (!columns) CameraStrip(roll?.rollId, across)
        Row(Modifier.weight(1f)) {
            if (roll == null) Body(PaddingValues()) { item { Empty(Icons.Film, "No film loaded", "Load film in a camera to start logging your shots.") } }
            else {
                if (beside || frame == null) Part(across - list - if (beside) details else 0.dp) { Kept(states, 1, roll) { RollScreen(roll.rollId, frame?.frame) { nav.home() } } }
                if (frame != null) Part(details) { Kept(states, 2, frame) { FrameScreen(frame.rollId, frame.frame, beside) { nav.close(frame) } } }
                else if (beside) Part(details) { Body(PaddingValues()) { item { Empty(Icons.Lens, "No frame chosen", "Each shot's details appear here once you log it.") } } }
            }
        }
    }
}

@Composable
private fun Sheets(open: Screen.Sheet?, states: SaveableStateHolder, width: Dp, across: Dp) {
    val nav = LocalNav.current
    val columns = width >= COLUMNS
    var listed by rememberSaveable { mutableStateOf(true) }
    val list = if (!columns) across else if (listed || open == null) 320.dp else 0.dp
    Row {
        if (list > 0.dp && (columns || open == null)) Part(list, pane = columns) { TabBody(Tab.SHEETS, open) }
        if (open != null) Part(if (columns) across - list else across) { Kept(states, 1, open) { if (columns) SheetScreen(open.rollId, null) { listed = !listed } else SheetScreen(open.rollId, nav::home) } }
        else if (columns) Part(across - list) { Box(Modifier.safeDrawingPadding()) { Empty(Icons.Sheet, "No roll chosen", "Choose a roll to see its contact sheet.") } }
    }
}

@Composable
private fun Part(width: Dp, pane: Boolean = true, content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalWidth provides width, LocalPane provides pane) { Box(Modifier.width(width).fillMaxHeight()) { content() } }

/** Under the same name as when it's a screen of its own, so what's typed stays when the window changes size. */
@Composable
private fun Kept(states: SaveableStateHolder, depth: Int, s: Screen, content: @Composable () -> Unit) = key(s) { states.SaveableStateProvider("$depth $s", content) }
