package com.lukeymorris.glassine.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.Store
import com.lukeymorris.glassine.SyncState
import com.lukeymorris.glassine.Tab
import com.lukeymorris.glassine.core.Fields
import com.lukeymorris.glassine.core.Gear
import com.lukeymorris.glassine.core.Wire
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonPrimitive

/** Everything that opens above the tabs. Saved while Android puts the app away, so it holds ids and not rolls. */
@Serializable
sealed interface Screen {
    @Serializable data class RollLog(val rollId: Int) : Screen
    @Serializable data class EditFrame(val rollId: Int, val frame: String) : Screen
    /** A new one without [exposure]. */
    @Serializable data class EditExposure(val rollId: Int, val frame: String, val exposure: String? = null) : Screen
    /** The light meter, for a roll or for no film. [next] is what's already chosen for the next shot. */
    @Serializable data class Meter(val rollId: Int? = null, val next: Map<String, JsonPrimitive> = emptyMap()) : Screen
    @Serializable data class LongExposure(val rollId: Int, val next: Map<String, JsonPrimitive> = emptyMap()) : Screen
    @Serializable data class TakeOut(val rollId: Int) : Screen
    @Serializable data class LoadCamera(val cameraId: Int) : Screen
    @Serializable data class LoadRoll(val rollId: Int) : Screen
    @Serializable data class Film(val stockId: Int, val format: String) : Screen
    @Serializable data class EditLot(val rollIds: List<Int>) : Screen
    /** With a film already chosen, there's nothing to scan. [once] goes back after adding, instead of scanning the next box. */
    @Serializable data class AddFilm(val stockId: Int? = null, val format: String? = null, val once: Boolean = false) : Screen
    @Serializable data class Finished(val rollId: Int) : Screen
    @Serializable data class NextStep(val rollId: Int, val to: String) : Screen
    /** A contact sheet, and one of its frames large. */
    @Serializable data class Sheet(val rollId: Int) : Screen
    @Serializable data class SheetFrame(val rollId: Int, val frameId: Int) : Screen
    @Serializable data object GearList : Screen
    @Serializable data class NewGear(val kind: Gear) : Screen
    @Serializable data class EditGear(val kind: Gear, val id: Int) : Screen
    @Serializable data object Settings : Screen
    @Serializable data object Sync : Screen
}

/** What the roll's next shot becomes after the light meter or the timer, and the shot they logged. */
class Handed(val next: Fields, val logged: String?)

class Nav(private val stack: SnapshotStateList<Screen>) {
    val top get() = stack.lastOrNull()
    val depth get() = stack.size
    /** What a wide window shows before anything's opened. Something opened over it comes back to it. */
    var first: Screen? = null
    fun open(s: Screen) {
        first?.let { if (stack.isEmpty() && it != s) stack += it }
        if (s is Screen.EditFrame && top is Screen.EditFrame) stack.removeAt(stack.lastIndex) // chosen from the frames beside it
        if (top != s) stack += s
    }
    /** From one of the tabs' lists, in place of what was open beside it. */
    fun choose(s: Screen) { if (stack.size != 1 || top != s) { stack.clear(); stack += s } }
    /** Only the screen on top can go back, so tapping twice doesn't close two. */
    fun close(s: Screen) { if (top == s) stack.removeAt(stack.lastIndex) }
    fun replace(s: Screen, with: Screen) { if (top == s) stack[stack.lastIndex] = with }
    var handed by mutableStateOf<Handed?>(null)
    fun hand(next: Fields, logged: String? = null) { handed = Handed(next, logged) }
    /** Goes to another tab. */
    var showTab: (Tab) -> Unit = {}
    /** Back to the tabs. */
    fun home() = stack.clear()
}

val LocalStore = staticCompositionLocalOf<Store> { error("No store") }
val LocalNav = staticCompositionLocalOf<Nav> { error("No nav") }

@Composable
fun App(store: Store) {
    val stack = rememberSaveable(saver = listSaver<SnapshotStateList<Screen>, String>({ l -> l.map { Wire.json.encodeToString(it) } }, { l -> l.map { Wire.json.decodeFromString<Screen>(it) }.toMutableStateList() })) { mutableStateListOf() }
    val nav = remember(stack) { Nav(stack) }
    var chosen by rememberSaveable { mutableStateOf(store.startPage) }
    val tab = chosen.takeIf { it in store.tabs } ?: Tab.CAMERAS // a foldable has one less when it's closed
    nav.showTab = { chosen = it }

    // Paired or forgotten: start from the tabs, or the welcome screen.
    var home by rememberSaveable { mutableStateOf(store.computer?.fingerprint) }
    LaunchedEffect(store.computer?.fingerprint) {
        val now = store.computer?.fingerprint
        if (home != now) { home = now; nav.home() }
    }

    // From a widget.
    LaunchedEffect(store.wanted) {
        val id = store.wanted ?: return@LaunchedEffect
        store.wanted = null
        if (store.roll(id)?.status == "loaded") { chosen = Tab.CAMERAS; nav.choose(Screen.RollLog(id)) }
    }

    CompositionLocalProvider(LocalStore provides store, LocalNav provides nav) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            val states = rememberSaveableStateHolder()
            val size = LocalWindowInfo.current.containerDpSize
            val wide = size.isWide() && store.started
            // What a wide window has open beside its lists. Only what's above that covers the tabs.
            var last by rememberSaveable(stateSaver = kept<List<Screen>>()) { mutableStateOf(emptyList()) }
            val opened = if (wide) panes(tab, stack) else emptyList()
            val first = if (wide) opened.firstOrNull() ?: firstPane(tab, store, last, size.width) else null
            SideEffect {
                nav.first = first
                opened.firstOrNull()?.let { s -> if (s !in last) last = last.filter { it::class != s::class } + s }
            }
            val inside = opened.ifEmpty { listOfNotNull(first) }
            val top = if (wide && stack.size == opened.size) null else nav.top
            val key = if (top == null) "home" else "${nav.depth} $top"
            CompositionLocalProvider(LocalWidth provides size.width) { states.SaveableStateProvider(key) {
                if (top != null) {
                    BackHandler { nav.close(top) }
                    Show(top) { nav.close(top) }
                } else if (!store.started) WelcomeScreen()
                else if (wide) WideTabs(tab, { chosen = it }, inside, states, size.width)
                else {
                    BackHandler(tab != store.startPage) { chosen = store.startPage }
                    Tabs(tab) { chosen = it }
                }
            } }
            // A screen that was closed starts afresh the next time.
            val open = (stack.ifEmpty { inside }).mapIndexed { i, s -> "${i + 1} $s" }.toSet() + "home"
            val seen = rememberSaveable(saver = listSaver<MutableList<String>, String>({ it.toList() }, { it.toMutableList() })) { mutableListOf() }
            SideEffect {
                for (k in seen.filter { it !in open }) { states.removeState(k); seen -= k }
                for (k in open) if (k !in seen) seen += k
            }
        }
        store.pairingError?.let { why ->
            AlertDialog({ store.pairingError = null }, title = { Text("Couldn't pair") }, text = { Text(why) }, confirmButton = { TextButton({ store.pairingError = null }) { Text("OK") } })
        }
    }
}

@Composable
private fun Show(s: Screen, back: () -> Unit) = when (s) {
    is Screen.RollLog -> RollScreen(s.rollId, back = back)
    is Screen.EditFrame -> FrameScreen(s.rollId, s.frame, back = back)
    is Screen.EditExposure -> ExposureScreen(s.rollId, s.frame, s.exposure, back)
    is Screen.Meter -> MeterScreen(s, back)
    is Screen.LongExposure -> LongExposureScreen(s, back)
    is Screen.TakeOut -> TakeOutScreen(s.rollId, back)
    is Screen.LoadCamera -> LoadCameraScreen(s, back)
    is Screen.LoadRoll -> LoadRollScreen(s.rollId, back = back)
    is Screen.Film -> FilmScreen(s.stockId, s.format, back)
    is Screen.EditLot -> LotScreen(s.rollIds, back)
    is Screen.AddFilm -> AddFilmScreen(s, back)
    is Screen.Finished -> FinishedScreen(s.rollId, back)
    is Screen.NextStep -> StepScreen(s.rollId, s.to, back)
    is Screen.Sheet -> SheetScreen(s.rollId, back)
    is Screen.SheetFrame -> SheetFrameScreen(s, back)
    Screen.GearList -> GearScreen(back)
    is Screen.NewGear -> NewGearScreen(s.kind, back)
    is Screen.EditGear -> EditGearScreen(s.kind, s.id, back)
    Screen.Settings -> SettingsScreen(back)
    Screen.Sync -> SyncScreen(back)
}

@Composable
private fun Tabs(tab: Tab, onTab: (Tab) -> Unit) {
    Scaffold(
        topBar = { TabBar(tab) },
        bottomBar = {
            Column {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                NavigationBar(containerColor = MaterialTheme.colorScheme.background) {
                    val ink = MaterialTheme.colorScheme.onSurface
                    val colours = NavigationBarItemDefaults.colors(selectedIconColor = ink, selectedTextColor = ink, indicatorColor = Color.Transparent)
                    for (t in LocalStore.current.tabs) NavigationBarItem(
                        selected = t == tab, onClick = { onTab(t) }, label = { Text(t.label, fontWeight = if (t == tab) FontWeight.SemiBold else null) },
                        icon = { Icon(t.icon, null) }, colors = colours,
                    )
                }
            }
        },
    ) { TabBody(tab, null, it) }
}

val Tab.icon get() = when (this) { Tab.CAMERAS -> Icons.Camera; Tab.STOCK -> Icons.Film; Tab.LAB -> Icons.Flask; Tab.SHEETS -> Icons.Sheet; Tab.STATS -> Icons.Chart }

/** On every tab: whether it's synced, and the settings. */
@Composable
fun AppActions() {
    val store = LocalStore.current
    val nav = LocalNav.current
    if (store.computer != null) SyncButton { nav.open(Screen.Sync) }
    IconButton({ nav.open(Screen.Settings) }) { Icon(Icons.Settings, "Settings") }
}
/** One tab's own. */
@Composable
fun TabActions(tab: Tab) {
    val store = LocalStore.current
    val nav = LocalNav.current
    // The meter's layout is the phone's, for now.
    if (tab == Tab.CAMERAS && store.library.camerasInUse.isNotEmpty() && !LocalContext.current.isTablet) IconButton({ nav.open(Screen.Meter()) }) { Icon(Icons.Meter, "Light meter") }
    if (tab == Tab.CAMERAS && store.library.canManageStock) IconButton({ nav.open(Screen.GearList) }) { Icon(Icons.Camera, "Gear") }
    if (tab == Tab.STOCK) IconButton({ nav.open(Screen.AddFilm()) }) { Icon(Icons.Plus, "Add film") }
}

/** The tab's name under its buttons, or beside them where there's more width than height. */
@Composable
fun TabBar(tab: Tab) {
    @Composable fun Name(modifier: Modifier = Modifier) = Text(tab.label, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineLarge, maxLines = 1)
    Column(Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)).padding(horizontal = GUTTER - 12.dp)) { // an icon has 12 of its own
        if (LocalWidth.current >= 600.dp) Row(Modifier.heightIn(min = 64.dp), verticalAlignment = Alignment.CenterVertically) { Name(Modifier.padding(start = 12.dp).weight(1f)); TabActions(tab); AppActions() }
        else {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) { AppActions(); Spacer(Modifier.weight(1f)); TabActions(tab) }
            Name(Modifier.padding(start = 12.dp, bottom = 6.dp))
        }
    }
}

/** What's in a tab. [chosen] is what's open beside it. */
@Composable
fun TabBody(tab: Tab, chosen: Screen?, inside: PaddingValues = PaddingValues()) {
    val states = rememberSaveableStateHolder()
    states.SaveableStateProvider(tab.name) {
        Refreshable(inside) {
            when (tab) { Tab.CAMERAS -> CamerasTab(it, chosen as? Screen.RollLog); Tab.STOCK -> StockTab(it, chosen as? Screen.Film); Tab.LAB -> LabTab(it); Tab.SHEETS -> SheetsTab(it, chosen as? Screen.Sheet); Tab.STATS -> StatsTab(it) }
        }
    }
}

/** Pull down to sync. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Refreshable(inside: PaddingValues, content: @Composable (PaddingValues) -> Unit) {
    val store = LocalStore.current
    if (store.computer == null) { content(inside); return }
    var pulled by remember { mutableStateOf(false) }
    LaunchedEffect(store.sync) { if (store.sync != SyncState.Syncing) pulled = false }
    androidx.compose.material3.pulltorefresh.PullToRefreshBox(pulled, { pulled = true; store.syncSoon() }, Modifier.padding(inside).consumeWindowInsets(inside)) { content(PaddingValues()) }
}

/** Shows at a glance whether anything is still waiting to be sent. */
@Composable
private fun SyncButton(onClick: () -> Unit) {
    val store = LocalStore.current
    val n = store.unsent
    val trouble = store.sync is SyncState.Failed || store.refused > 0
    if (n == 0 && !trouble && store.sync != SyncState.Syncing) { IconButton(onClick) { Icon(Icons.Synced, "Synced") }; return }
    TextButton(onClick, contentPadding = PaddingValues(horizontal = 12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            val colour = if (trouble) MaterialTheme.colorScheme.error else Color.Unspecified
            when {
                store.sync == SyncState.Syncing -> Text("Syncing")
                trouble -> { Icon(Icons.Alert, null, tint = MaterialTheme.colorScheme.error); Text("Sync problem", color = colour) }
                else -> { Icon(Icons.Sync, null); Text("$n to sync") }
            }
        }
    }
}
