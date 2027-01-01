package com.lukeymorris.glassine.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.google.zxing.BarcodeFormat
import com.lukeymorris.glassine.Appearance
import com.lukeymorris.glassine.R
import com.lukeymorris.glassine.SyncState
import com.lukeymorris.glassine.Tab
import com.lukeymorris.glassine.core.Change
import com.lukeymorris.glassine.core.ShotLog
import com.lukeymorris.glassine.core.Change.Kind
import com.lukeymorris.glassine.core.asInt
import com.lukeymorris.glassine.core.asText

/** First launch: start on this phone alone, or pair with the computer. */
@Composable
fun WelcomeScreen() {
    val store = LocalStore.current
    val nav = LocalNav.current
    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp), Arrangement.spacedBy(20.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Image(painterResource(R.drawable.logo), null, Modifier.size(136.dp))
        Text("Glassine", style = MaterialTheme.typography.displaySmall)
        Text("Keep track of your film, and log every frame as you shoot it.", textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge)
        Spacer(Modifier.height(24.dp))
        Text("Use it on its own, or as a companion to Glassine on your computer. You can start on your $device and pair later.", color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        Column(Modifier.widthIn(max = 420.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
            InkButton("Use on this $device", !store.pairing) { store.startAlone() }
            Act(if (store.pairing) "Pairing…" else "Pair with my computer") { nav.open(Screen.Sync) }
            Act("Sync with my other devices") { nav.open(Screen.Devices) }
        }
    }
}

@Composable
fun SettingsScreen(back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val s = store.settings
    val export = rememberExport()
    var allowed by remember { mutableStateOf(store.location.allowed) }
    LifecycleResumeEffect(Unit) { allowed = store.location.allowed; onPauseOrDispose {} }
    val version = remember { context.packageManager.getPackageInfo(context.packageName, 0).run { "$versionName ($longVersionCode)" } }
    Page("Settings", back) { inside ->
        Body(inside) {
            item {
                Group("Logging", "The screen stays on only while a roll is open. That uses more battery.") {
                    Toggle("Save location with shots", s.saveLocation) { s.saveLocation = it }
                    if (s.saveLocation && !allowed) RowButton("Allow precise location", Icons.Pin) { openAppSettings(context) }
                    Toggle("Vibrate when you log a shot", s.vibrate) { s.vibrate = it }
                    Toggle("Keep the screen on", s.keepAwake) { s.keepAwake = it }
                }
            }
            item {
                Group("App") {
                    Choice("Appearance", s.appearance, Appearance.entries.map { it to it.label }) { s.appearance = it }
                    Choice("Open on", store.startPage, store.tabs.map { it to it.label }) { s.startPage = it }
                }
            }
            item {
                Group("Shot log", if (store.canAdd) "One line for each shot, for Excel, Google Sheets or Numbers." else "The rolls on this $device, one line for each shot. Glassine on your computer can export every roll.") {
                    RowButton("Export as a spreadsheet (CSV)", Icons.Share, enabled = ShotLog.rolls(store.library).isNotEmpty()) { export(null) }
                }
            }
            item {
                Group("Sync") {
                    Item("Your devices", if (store.sharing) counted(store.peers.size, "device") else "Off", onClick = { nav.open(Screen.Devices) }) { Icon(Icons.Right, null) }
                    if (!store.sharing || store.hasSheets) Item(if (store.sharing) "Contact sheets" else "Computer", store.computer?.name ?: "Not paired", onClick = { nav.open(Screen.Sync) }) { Icon(Icons.Right, null) }
                }
            }
            item { Group(note = if (store.canAdd) null else "These settings are for this $device. Your library's settings are in Glassine on your computer.") {
                    RowButton("Privacy policy") { runCatching { links.openUri("https://lukeymorris.com/glassine-privacy.html") } } // unless there's no browser
                    Fact("Version", version)
                }
            }
        }
    }
}

/** Pairing, and once that's done, how syncing is going. */
@Composable
fun SyncScreen(back: () -> Unit) {
    val store = LocalStore.current
    if (store.computer == null) { PairScreen(back); return }
    if (store.sharing) { ForSheets(back); return }
    val n = store.notebook
    var discarding by rememberSaveable { mutableStateOf(false) }
    var forgetting by rememberSaveable { mutableStateOf(false) }
    Page("Sync", back) { inside ->
        Body(inside) {
            item {
                Group(note = status(store.sync), noteIsError = store.sync is SyncState.Failed) {
                    Fact("Computer", store.computer?.name)
                    Fact("Last synced", n.syncedAt?.let(::ago)?.let(::sentence) ?: "Not yet")
                    Fact("Waiting to sync", listOfNotNull(n.waiting.size.takeIf { it > 0 }?.let { counted(it, "change") }, n.waitingPhotos.size.takeIf { it > 0 }?.let { counted(it, "photo") }, store.sheets.unsent.takeIf { it > 0 }?.let { counted(it, "contact sheet change") }).joinToString().ifEmpty { "Nothing" })
                    RowButton("Sync now", Icons.Sync, enabled = store.sync != SyncState.Syncing) { store.syncSoon() }
                }
            }
            if (store.refused > 0) item {
                Group("Your computer couldn't save these", "They stay on this $device until you try again or discard them.") {
                    for (c in n.refused) Item(name(c), c.error)
                    for (id in n.refusedPhotos) Item("A reference photo", n.photos[id]?.error)
                    for (c in store.sheets.book.refused) Item("${if (c.type == "marks") "Marks" else "Stars and picks"} on frame ${c.number}${c.rollCode?.let { " of $it" } ?: ""}", c.error)
                    RowButton("Try again") { store.retryRefused() }
                    RowButton("Discard these", danger = true) { discarding = true }
                }
            }
            item {
                val relay = n.synced.relay
                Group(note = if (relay == null) "Optional. This $device and your computer sync on the same Wi-Fi. To sync from anywhere, turn on Cloud sync in Glassine on your computer." else "Away from your Wi-Fi, encrypted messages go through your own website.${if (store.hasSheets) " Contact sheets only sync on your Wi-Fi." else ""} You can turn this off in Glassine on your computer.") {
                    Fact("Cloud sync", relay?.host ?: "Off")
                }
            }
            item { Group { RowButton("Forget this computer", danger = true) { forgetting = true } } }
        }
    }
    if (discarding) Confirm("Discard them for good?", "They haven't reached your computer.", "Discard", onClose = { discarding = false }) { store.discardRefused() }
    if (forgetting) Confirm(
        "Forget this computer?", if (store.unsent > 0) "What hasn't synced stays on this $device, and is sent when you pair with the same computer again." else "You can pair again at any time.", "Forget",
        onClose = { forgetting = false },
    ) { store.unpair() }
}

@Composable
private fun PairScreen(back: () -> Unit) {
    val store = LocalStore.current
    Page("Pair with a computer", back) { inside ->
        Body(inside) {
            item { PairSteps() }
            if (store.sharing) item { Faint("Contact sheets come from the computer that has your scans, on the same Wi-Fi. Your log syncs without it.") }
            else if (store.settings.alone) item { Faint("Everything on this $device goes across to your computer. From then on this app is its companion: you log shots here, and add cameras and lenses on the computer. Glassine for Mac, Windows and Linux is free.") }
        }
    }
}

/** How to pair, and the button that does it. On a screen of its own, and where contact sheets go on a tablet. */
@Composable
fun PairSteps() {
    val store = LocalStore.current
    val nav = LocalNav.current
    Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
        Group(note = "Android isn't named in Glassine's Settings yet, but the same code works here.") {
            listOf("Open Glassine on your computer and go to Settings.", "Under iPhone and iPad, turn on sync and choose Pair an iPhone or iPad.", "Scan the code it shows. Both need to be on the same Wi\u2011Fi.").forEachIndexed { i, step ->
                Row(Modifier.fillMaxWidth().ruled().padding(vertical = 12.dp).semantics(mergeDescendants = true) {}, Arrangement.spacedBy(16.dp)) { Text("${i + 1}", fontWeight = FontWeight.SemiBold); Text(step) }
            }
        }
        BigButton(if (store.pairing) "Pairing…" else "Scan the code", !store.pairing) { nav.open(Screen.PairingCode) }
    }
}

/** Goes back as soon as it has read a code, or the phone's own camera app has. */
@Composable
fun PairingCodeScreen(back: () -> Unit) {
    val store = LocalStore.current
    LaunchedEffect(store.computer) { if (store.computer != null) back() }
    Page("Scan the pairing code", back, close = true) { inside ->
        CodeScanner(listOf(BarcodeFormat.QR_CODE), Modifier.fillMaxSize().padding(inside).padding(16.dp)) { back(); store.pair(it); true }
    }
}

/** While devices share one log, the computer only sends its scans. */
@Composable
private fun ForSheets(back: () -> Unit) {
    val store = LocalStore.current
    var forgetting by rememberSaveable { mutableStateOf(false) }
    Page("Contact sheets", back) { inside ->
        Body(inside) {
            item {
                Group(note = if (store.sync == SyncState.Offline) "Your computer isn't reachable. Open Glassine there, on the same Wi-Fi." else status(store.sync), noteIsError = store.sync is SyncState.Failed) {
                    Fact("Computer", store.computer?.name)
                    RowButton("Sync now", Icons.Sync, enabled = store.sync != SyncState.Syncing) { store.syncSoon() }
                }
            }
            item { Group { RowButton("Forget this computer", danger = true) { forgetting = true } } }
        }
    }
    if (forgetting) Confirm("Forget this computer?", "You can pair again at any time. Your log keeps syncing.", "Forget", onClose = { forgetting = false }) { store.unpair() }
}

private fun status(s: SyncState) = when (s) {
    SyncState.Syncing -> "Syncing…"
    SyncState.Offline -> "Your computer isn't reachable. Shots are saved here and sync when Glassine is open there and both are on the same Wi-Fi."
    SyncState.Left -> "Your changes are on your website. Your computer collects them when Glassine is open there."
    SyncState.Busy -> "Your website only takes so many requests at a time. Your changes are saved here, and Glassine will try again in a few minutes."
    is SyncState.Failed -> s.why
    SyncState.Idle -> null
}

private fun name(c: Change): String {
    val number = c.fields["number"]?.asInt ?: 0
    return when (c.kind) {
        Kind.LOAD -> "Loading a roll"
        Kind.FINISH -> "Finishing a roll"
        Kind.FRAME -> "Frame $number"
        Kind.DELETE_FRAME -> "Deleting a frame"
        Kind.EXPOSURE -> "Another exposure on frame $number"
        Kind.DELETE_EXPOSURE -> "Deleting an exposure from frame $number"
        Kind.UNLOAD -> "Taking a roll out of a camera"
        Kind.RELOAD -> "Loading a part-shot roll"
        Kind.GEAR -> "Changing a camera or lens"
        Kind.STOCK -> "Moving or correcting a roll in stock"
        Kind.REMOVE -> "Removing a roll from stock"
        Kind.STATUS -> if (c.fields["to"]?.asText == "at_lab") "Sending a roll to the lab" else "Marking a roll ${c.fields["to"]?.asText ?: "developed"}"
        Kind.ADD -> "Adding ${c.fields["name"]?.asText ?: "gear"}"
        Kind.ROLL -> "Adding a roll of film"
        Kind.BARCODE -> "Remembering a film box"
        Kind.PURCHASE -> "Adding ${counted(c.fields["qty"]?.asInt ?: 0, "roll")} of film"
    }
}
