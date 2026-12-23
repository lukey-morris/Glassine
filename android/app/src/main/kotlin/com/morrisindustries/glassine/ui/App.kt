package com.morrisindustries.glassine.ui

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
import androidx.compose.ui.unit.dp
import com.morrisindustries.glassine.Store
import com.morrisindustries.glassine.SyncState
import com.morrisindustries.glassine.Tab
import com.morrisindustries.glassine.core.Gear
import com.morrisindustries.glassine.core.Wire
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString

/** Everything that opens above the tabs. Saved while Android puts the app away, so it holds ids and not rolls. */
@Serializable
sealed interface Screen {
    @Serializable data class RollLog(val rollId: Int) : Screen
    @Serializable data class EditFrame(val rollId: Int, val frame: String) : Screen
    /** A new one without [exposure]. */
    @Serializable data class EditExposure(val rollId: Int, val frame: String, val exposure: String? = null) : Screen
    @Serializable data class TakeOut(val rollId: Int) : Screen
    @Serializable data class LoadCamera(val cameraId: Int) : Screen
    @Serializable data class LoadRoll(val rollId: Int) : Screen
    @Serializable data class Film(val stockId: Int, val format: String) : Screen
    @Serializable data class EditLot(val rollIds: List<Int>) : Screen
    /** With a film already chosen, there's nothing to scan. [once] goes back after adding, instead of scanning the next box. */
    @Serializable data class AddFilm(val stockId: Int? = null, val format: String? = null, val once: Boolean = false) : Screen
    @Serializable data class Finished(val rollId: Int) : Screen
    @Serializable data class NextStep(val rollId: Int, val to: String) : Screen
    @Serializable data object GearList : Screen
    @Serializable data class NewGear(val kind: Gear) : Screen
    @Serializable data class EditGear(val kind: Gear, val id: Int) : Screen
    @Serializable data object Settings : Screen
    @Serializable data object Sync : Screen
}

class Nav(private val stack: SnapshotStateList<Screen>) {
    val top get() = stack.lastOrNull()
    val depth get() = stack.size
    fun open(s: Screen) { if (top != s) stack += s }
    /** Only the screen on top can go back, so tapping twice doesn't close two. */
    fun close(s: Screen) { if (top == s) stack.removeAt(stack.lastIndex) }
    fun replace(s: Screen, with: Screen) { if (top == s) stack[stack.lastIndex] = with }
    /** Back to the tabs. */
    fun home() = stack.clear()
}

val LocalStore = staticCompositionLocalOf<Store> { error("No store") }
val LocalNav = staticCompositionLocalOf<Nav> { error("No nav") }

@Composable
fun App(store: Store) {
    val stack = rememberSaveable(saver = listSaver<SnapshotStateList<Screen>, String>({ l -> l.map { Wire.json.encodeToString(it) } }, { l -> l.map { Wire.json.decodeFromString<Screen>(it) }.toMutableStateList() })) { mutableStateListOf() }
    val nav = remember(stack) { Nav(stack) }
    var tab by rememberSaveable { mutableStateOf(store.settings.startPage) }

    // Paired or forgotten: start from the tabs, or the welcome screen.
    var home by rememberSaveable { mutableStateOf(store.computer?.fingerprint) }
    LaunchedEffect(store.computer?.fingerprint) {
        val now = store.computer?.fingerprint
        if (home != now) { home = now; nav.home() }
    }

    CompositionLocalProvider(LocalStore provides store, LocalNav provides nav) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            val states = rememberSaveableStateHolder()
            val top = nav.top
            val key = if (top == null) "home" else "${nav.depth} $top"
            states.SaveableStateProvider(key) {
                if (top != null) {
                    BackHandler { nav.close(top) }
                    Show(top) { nav.close(top) }
                } else if (!store.started) WelcomeScreen()
                else {
                    BackHandler(tab != store.settings.startPage) { tab = store.settings.startPage }
                    Tabs(tab) { tab = it }
                }
            }
            // A screen that was closed starts afresh the next time.
            val open = stack.mapIndexed { i, s -> "${i + 1} $s" }.toSet() + "home"
            val seen = rememberSaveable(saver = listSaver<MutableList<String>, String>({ it.toList() }, { it.toMutableList() })) { mutableListOf() }
            SideEffect {
                for (k in seen.filter { it !in open }) { states.removeState(k); seen -= k }
                if (key !in seen) seen += key
            }
        }
        store.pairingError?.let { why ->
            AlertDialog({ store.pairingError = null }, title = { Text("Couldn't pair") }, text = { Text(why) }, confirmButton = { TextButton({ store.pairingError = null }) { Text("OK") } })
        }
    }
}

@Composable
private fun Show(s: Screen, back: () -> Unit) = when (s) {
    is Screen.RollLog -> RollScreen(s.rollId, back)
    is Screen.EditFrame -> FrameScreen(s.rollId, s.frame, back)
    is Screen.EditExposure -> ExposureScreen(s.rollId, s.frame, s.exposure, back)
    is Screen.TakeOut -> TakeOutScreen(s.rollId, back)
    is Screen.LoadCamera -> LoadCameraScreen(s, back)
    is Screen.LoadRoll -> LoadRollScreen(s.rollId, back)
    is Screen.Film -> FilmScreen(s.stockId, s.format, back)
    is Screen.EditLot -> LotScreen(s.rollIds, back)
    is Screen.AddFilm -> AddFilmScreen(s, back)
    is Screen.Finished -> FinishedScreen(s.rollId, back)
    is Screen.NextStep -> StepScreen(s.rollId, s.to, back)
    Screen.GearList -> GearScreen(back)
    is Screen.NewGear -> NewGearScreen(s.kind, back)
    is Screen.EditGear -> EditGearScreen(s.kind, s.id, back)
    Screen.Settings -> SettingsScreen(back)
    Screen.Sync -> SyncScreen(back)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Tabs(tab: Tab, onTab: (Tab) -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(tab.label, style = MaterialTheme.typography.headlineMedium) },
                colors = TopAppBarDefaults.topAppBarColors(scrolledContainerColor = MaterialTheme.colorScheme.surface),
                actions = {
                    if (store.computer != null) SyncButton { nav.open(Screen.Sync) }
                    if (tab == Tab.CAMERAS && store.library.canManageStock) IconButton({ nav.open(Screen.GearList) }) { Icon(Icons.Lens, "Gear") }
                    if (tab == Tab.STOCK) IconButton({ nav.open(Screen.AddFilm()) }) { Icon(Icons.Plus, "Add film") }
                    IconButton({ nav.open(Screen.Settings) }) { Icon(Icons.Settings, "Settings") }
                },
            )
        },
        bottomBar = {
            NavigationBar {
                for (t in Tab.entries) NavigationBarItem(
                    selected = t == tab, onClick = { onTab(t) }, label = { Text(t.label) },
                    icon = { Icon(when (t) { Tab.CAMERAS -> Icons.Camera; Tab.STOCK -> Icons.Film; Tab.LAB -> Icons.Flask; Tab.STATS -> Icons.Chart }, null) },
                )
            }
        },
    ) { inside ->
        val states = rememberSaveableStateHolder()
        states.SaveableStateProvider(tab.name) {
            Refreshable(inside) {
                when (tab) { Tab.CAMERAS -> CamerasTab(it); Tab.STOCK -> StockTab(it); Tab.LAB -> LabTab(it); Tab.STATS -> StatsTab(it) }
            }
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
    val n = store.notebook.unsent
    val trouble = store.sync is SyncState.Failed || store.notebook.refused.isNotEmpty() || store.notebook.refusedPhotos.isNotEmpty()
    TextButton(onClick) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            val colour = if (trouble) MaterialTheme.colorScheme.error else Color.Unspecified
            when {
                store.sync == SyncState.Syncing -> Text("Syncing")
                trouble -> { Icon(Icons.Alert, null, tint = MaterialTheme.colorScheme.error); Text("Sync problem", color = colour) }
                n > 0 -> { Icon(Icons.Sync, null); Text("$n to sync") }
                else -> { Icon(Icons.Check, null); Text("Synced") }
            }
        }
    }
}
