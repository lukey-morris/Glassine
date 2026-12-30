package com.lukeymorris.glassine.ui

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.graphics.Bitmap
import android.os.PersistableBundle
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.lukeymorris.glassine.core.Group as Sharing
import com.lukeymorris.glassine.core.JoinLink
import com.lukeymorris.glassine.core.renumbered
import kotlinx.coroutines.delay

/** Sync between all of the user's devices: joining them, and who's there. */
@Composable
fun DevicesScreen(back: () -> Unit) {
    val store = LocalStore.current
    var scanning by rememberSaveable { mutableStateOf(false) }
    var leaving by rememberSaveable { mutableStateOf(false) }
    var removing by remember { mutableStateOf<Sharing.Peer?>(null) }
    store.code?.let { CodeScreen(it) { store.code = null }; return }
    if (scanning) {
        BackHandler { scanning = false }
        Page("Scan the code", { scanning = false }, close = true) { inside ->
            CodeScanner(listOf(BarcodeFormat.QR_CODE), Modifier.fillMaxSize().padding(inside).padding(16.dp)) { text ->
                scanning = false
                JoinLink.parse(text)?.let { store.look(it) } ?: run { store.groupProblem = "That isn't a Glassine sync code. On a device that already syncs, open Settings, then Sync, and choose Add a device." }
                true
            }
        }
        return
    }
    Page("Sync", { store.groupProblem = null; back() }) { inside ->
        Body(inside) {
            (store.groupProblem ?: store.groupFailure)?.let { item { Notice(it, danger = true) } }
            for (r in store.library.renumbered) item { RenumberedNote(r.check!!, r.code ?: r.film) { store.checked(r) } }
            val web = store.web
            if (store.sharing && web != null) {
                item {
                    Group("Your devices", store.groupChecked?.let { "Synced ${ago(it)}. The times show each device's last change." }) {
                        for (p in store.peers) Item(p.name ?: "A device", if (p.isThis) "This $device" else p.seen?.let { sentence(ago(it)) } ?: "Not heard from yet") {
                            if (!p.isThis) Pill("Remove", "Remove ${p.name ?: "this device"}") { removing = p }
                        }
                        RowButton(if (store.groupSyncing) "Syncing…" else "Sync now", Icons.Sync, enabled = !store.groupSyncing) { store.groupNow() }
                    }
                }
                item {
                    Group("Your own website", "Everything is encrypted before it leaves this $device, so your website can't read it.") {
                        Fact("Address", web.host)
                        RowButton(if (store.groupBusy) "One moment…" else "Add a device", Icons.Plus, enabled = !store.groupBusy) { store.invite() }
                        RowButton("Turn off", danger = true, enabled = !store.groupBusy) { leaving = true }
                    }
                }
            } else {
                item { Text("Every device keeps the whole log and works on its own, and none has to be on for the others to sync. Scans stay on your computer.") }
                item {
                    Group(note = "The code is also on any phone or tablet that already syncs, under Settings, Sync, Add a device.") {
                        listOf("Open Glassine on your computer and go to Settings.", "Under Sync, set up your own website and choose Add a device.", "Scan the code it shows.").forEachIndexed { i, step ->
                            Row(Modifier.fillMaxWidth().ruled().padding(vertical = 12.dp), Arrangement.spacedBy(16.dp)) { Text("${i + 1}"); Text(step) }
                        }
                    }
                }
                item { InkButton(if (store.groupBusy) "One moment…" else "Scan the code", !store.groupBusy) { scanning = true } }
            }
        }
    }
    store.joining?.let { look -> JoinDialog(look) }
    if (leaving) Confirm("Turn off sync?", "Everything stays on this $device and on your other devices. New shots won't go between them.", "Turn off", onClose = { leaving = false }) { store.leaveGroup() }
    removing?.let { p -> Confirm("Remove ${p.name ?: "this device"}?", "It stops syncing the next time it's open. Everything logged so far stays on it, and here.", "Remove", onClose = { removing = null }) { store.removePeer(p.id) } }
}

@Composable
private fun JoinDialog(look: Sharing.Look) {
    val store = LocalStore.current
    fun amount(rolls: Int, shots: Int) = "${counted(rolls, "roll")}, ${counted(shots, "shot")}"
    val rolls = store.library.shot + store.library.inStock
    AlertDialog(
        { store.joining = null }, title = { Text("Join these logs?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Group {
                    Fact("This $device", amount(rolls.size, rolls.sumOf { it.shots.size }))
                    Fact(if (look.devices.size > 2) "Your ${look.devices.size} other devices" else look.devices.joinToString(" and ").ifEmpty { "Your other device" }, amount(look.rolls, look.shots))
                }
                Faint(if (store.isCompanion) "This $device takes over the log from your computer, and no longer needs it to sync." else "Cameras, lenses and films with the same name are joined into one. Rolls are never joined or dropped. Glassine keeps a copy from just before.")
            }
        },
        confirmButton = { TextButton({ store.joining = null; store.join(look.link) }) { Text("Join") } }, dismissButton = { TextButton({ store.joining = null }) { Text("Cancel") } },
    )
}

/** The code for another device. */
@Composable
private fun CodeScreen(link: JoinLink, close: () -> Unit) {
    val store = LocalStore.current
    val context = LocalContext.current
    val known = remember { store.peers.map { it.id }.toSet() }
    var copied by remember { mutableStateOf(false) }
    BackHandler(onBack = close)
    LaunchedEffect(Unit) { while (true) { delay(30_000); store.groupNow() } } // the other device may be waiting for this one to notice it
    LaunchedEffect(store.peers) { if (store.peers.any { it.id !in known }) close() }
    Page("Add a device", close, close = true) { inside ->
        Body(inside) {
            item { Text("On the other device, open Glassine, then Settings and Sync, and scan this code. It works once, for a day.") }
            item { Box(Modifier.fillMaxWidth(), Alignment.Center) { Image(remember(link) { qr(link.text) }, "Code to join", Modifier.widthIn(max = 320.dp).fillMaxWidth().aspectRatio(1f).background(Color.White).padding(16.dp), filterQuality = FilterQuality.None) } }
            // Only copying: a code sent in a message could be opened by someone else.
            item {
                Box(Modifier.fillMaxWidth(), Alignment.Center) {
                    Act(if (copied) "Copied" else "Copy the code") {
                        val clip = ClipData.newPlainText("Glassine sync code", link.text)
                        clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
                        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
                        copied = true
                    }
                }
            }
            item { Text("Whoever has this code can read your log, so only use it on your own devices.", Modifier.fillMaxWidth(), MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}
private fun qr(text: String) = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, mapOf(EncodeHintType.MARGIN to 0)).let { m ->
    Bitmap.createBitmap(IntArray(m.width * m.height) { if (m[it % m.width, it / m.width]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }, m.width, m.height, Bitmap.Config.ARGB_8888).asImageBitmap()
}

/** Two devices logged the same frame number, so the later ones were renumbered. */
@Composable
fun RenumberedNote(frames: String, roll: String? = null, done: () -> Unit) {
    val n = frames.split(",")
    Column(Modifier.fillMaxWidth().ruled().padding(bottom = 8.dp)) {
        Text("Two devices logged the same frame number${roll?.let { " on $it" } ?: ""}. Both shots are kept, in the order they were taken. Check frames ${n.first()} to ${n.last()}.")
        Act("They're right", onClick = done)
    }
}
