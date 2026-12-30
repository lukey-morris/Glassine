package com.lukeymorris.glassine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.util.AtomicFile
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.util.writeText
import com.lukeymorris.glassine.core.*
import com.lukeymorris.glassine.ui.device
import com.lukeymorris.glassine.ui.isTablet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

sealed interface SyncState {
    data object Idle : SyncState
    data object Syncing : SyncState
    data object Offline : SyncState
    /** On the user's website, for the computer to collect. */
    data object Left : SyncState
    data object Busy : SyncState
    data class Failed(val why: String) : SyncState
}

/** The app's state: the notebook, saved after every change, and the connection to the computer. Used on the main thread only. */
class Store(private val context: Context) {
    val settings = Settings(context)
    val location = LocationFinder(context)
    val sheets = SheetStore(context)

    private val book: Notebook
    /** A snapshot, for reading. */
    var notebook by mutableStateOf(Notebook())
        private set
    var library by mutableStateOf(Library())
        private set
    var computer by mutableStateOf<Computer?>(null)
        private set
    var sync by mutableStateOf<SyncState>(SyncState.Idle)
        private set
    var saveError by mutableStateOf<String?>(null)
        private set
    var pairing by mutableStateOf(false)
        private set
    var pairingError by mutableStateOf<String?>(null)
    /** A roll to open, asked for from outside the app. */
    var wanted by mutableStateOf<Int?>(null)
    /** For tests, which have no camera: the light the meter reads. */
    var pretendLight by mutableStateOf<Double?>(null)

    @Serializable private class Pairing(val computer: Computer, val token: String)
    private var token: String? = null
    private val notebookFile = File(context.filesDir, "notebook.json")
    private val pairingFile = File(context.noBackupFilesDir, "computer.json")
    private val photoFolder = File(context.filesDir, "photos").apply { mkdirs() }

    private val scope = MainScope()
    private var timer: Job? = null
    private var again = false
    private var waits = 0
    private var active = false
    private var cloud: CloudClient? = null
    /** Shots taken before the first GPS fix. */
    private data class Placeless(val clientId: String, val rollId: Int, val at: Long)
    private var needPlace = listOf<Placeless>()

    init {
        book = load()
        runCatching { Wire.json.decodeFromString<Pairing>(pairingFile.readText()) }.getOrNull()?.let { computer = it.computer; token = it.token }
        notebook = book.copy()
        library = book.library
        location.onFix = ::placeFound
        openSheets()
    }

    /** Contact sheets are for a tablet's larger screen, and come from the computer. */
    val hasSheets get() = context.isTablet
    val tabs get() = Tab.entries.filter { it != Tab.SHEETS || hasSheets }
    val startPage get() = settings.startPage.takeIf { it in tabs } ?: Tab.CAMERAS
    private fun openSheets() = sheets.use(computer, { computer?.let { c -> token?.let { SyncClient(c, it, ::openLocal) } } }, ::syncSoon)
    /** Everything the computer doesn't have yet. */
    val unsent get() = notebook.unsent + sheets.unsent
    val refused get() = notebook.refused.size + notebook.refusedPhotos.size + sheets.book.refused.size

    private fun load(): Notebook {
        val file = AtomicFile(notebookFile)
        if (!notebookFile.exists() && !File(notebookFile.path + ".bak").exists()) return Notebook()
        return try { Wire.json.decodeFromString(String(file.readFully())) } catch (_: Exception) {
            // Never overwrite shots we can't read: set the file aside.
            notebookFile.renameTo(File(context.filesDir, "notebook-unreadable-${System.currentTimeMillis()}.json"))
            Notebook()
        }
    }

    /** Every change goes through here, so what's on screen is what's saved. */
    private fun <T> change(send: Boolean = true, body: Notebook.() -> T): T {
        val r = book.body()
        if (book != notebook) {
            notebook = book.copy()
            library = book.library
            saveError = try { AtomicFile(notebookFile).writeText(Wire.json.encodeToString(book)); null } catch (e: IOException) {
                "Your $device couldn't save the last change. Free up some storage. (${e.message})"
            }
            showOutside(context, this@Store)
        }
        if (send) syncSoon()
        return r
    }
    fun photoFile(name: String) = File(photoFolder, name)
    private fun removeFiles(files: List<String>) { for (f in files) photoFile(f).delete() }

    // Without a computer

    fun startAlone() { change { book.start() }; settings.alone = true }
    val started get() = computer != null || settings.alone

    private val device get() = context.device

    /** Whether this phone looks after the whole library. Paired, it's a companion: gear, new films and scanning are the computer's. */
    val canAdd get() = computer == null

    fun addCamera(name: String, format: String, lensId: Int?, serial: String, backs: Boolean = false) = change { book.addCamera(name, format, lensId, serial, backs) }
    fun addLens(name: String, maxAperture: Double?, serial: String) = change { book.addLens(name, maxAperture, serial) }
    fun film(f: Film) = change { book.film(f) }
    fun changeGear(kind: Gear, id: Int, fields: Fields) = change { book.change(kind, id, fields) }
    /** A finished roll that only this phone has. */
    fun delete(roll: Roll) = removeFiles(change { book.delete(roll) })

    // Pairing

    fun pair(text: String) {
        if (pairing) return
        val link = PairingLink.parse(text)
        if (link == null) {
            pairingError = "That isn't a Glassine pairing code. On your computer, open Settings and choose Pair an iPhone or iPad."
            return
        }
        pairing = true
        scope.launch {
            try {
                val made = SyncClient(link.computer, null, ::openLocal).pair(link.code, Build.MODEL ?: "Android $device")
                val c = link.computer.copy(name = made.computer)
                AtomicFile(pairingFile).writeText(Wire.json.encodeToString(Pairing(c, made.token)))
                token = made.token
                cloud = null
                change(send = false) { paired(c.fingerprint) }
                computer = c
                openSheets()
                settings.alone = false
                syncSoon()
            } catch (e: Exception) { pairingError = explain(e) } finally { pairing = false }
        }
    }

    /** Forget the computer and go back to the welcome screen. Everything here stays, for either choice there. */
    fun unpair() {
        computer?.let { c -> change(send = false) { unpaired(c.fingerprint) } }
        timer?.cancel()
        token = null
        computer = null
        cloud = null
        openSheets()
        pairingFile.delete()
        sync = SyncState.Idle
    }

    /** The computer is on the Wi-Fi, even when that has no internet and the phone would rather use mobile data. */
    private fun openLocal(url: URL): HttpURLConnection {
        val cm = context.getSystemService(ConnectivityManager::class.java)
        fun near(n: android.net.Network?, vararg kinds: Int) = cm.getNetworkCapabilities(n)?.let { c -> kinds.any { c.hasTransport(it) } } ?: false
        if (near(cm.activeNetwork, NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.TRANSPORT_ETHERNET, NetworkCapabilities.TRANSPORT_VPN)) return url.openConnection() as HttpURLConnection
        @Suppress("DEPRECATION")
        val wifi = cm.allNetworks.firstOrNull { near(it, NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.TRANSPORT_ETHERNET) } ?: throw IOException("No Wi-Fi")
        return wifi.openConnection(url) as HttpURLConnection
    }

    // Syncing

    /** On screen or not. Nothing is tried again while the app is in the background. */
    fun setActive(on: Boolean) {
        active = on
        if (on && settings.widgetShot.isNotEmpty()) { settings.widgetShot = ""; showOutside(context, this) } // from here on, it's undone in the app
        if (on) syncSoon() else timer?.cancel()
    }

    /** Sync now, or once more after the sync that's running. */
    fun syncSoon() {
        if (computer == null) return
        if (sync == SyncState.Syncing) { again = true; return }
        timer?.cancel()
        sync = SyncState.Syncing
        scope.launch { runSync() }
    }

    private suspend fun runSync() {
        val computer = computer
        val token = token
        if (computer == null || token == null) { sync = SyncState.Idle; return }
        val client = SyncClient(computer, token, ::openLocal)
        fun gone() = this.token != token // forgotten or paired again meanwhile, so the answers are for nobody
        val result: SyncState = try {
            if (book.synced.relay != null) client.find()
            do {
                again = false
                while (true) {
                    val out = book.outgoing()
                    if (out.isEmpty()) break
                    val results = client.push(out)
                    if (gone()) return
                    // Without an answer for each change, this loop would never end.
                    if (!results.mapNotNull { it.id }.containsAll(out.map { it.id })) throw SyncError.Failed("Your computer sent an answer Glassine doesn't understand. Update both apps.")
                    change(send = false) { received(results) }
                }
                for (id in book.waitingPhotos) {
                    val file = book.photos[id]?.file ?: continue
                    val data = read(file)
                    if (data == null) { change(send = false) { refusedPhoto(id, "The photo is missing from this $device") }; continue }
                    try {
                        client.upload(data, id)
                        if (gone()) return
                        change(send = false) { uploaded(id, file) }
                    } catch (e: SyncError.Refused) { change(send = false) { refusedPhoto(id, e.message!!) } }
                }
                val fresh = client.state()
                if (gone()) return
                if (!book.canTake(fresh)) throw SyncError.Failed("Update Glassine on your computer to version 0.6.4 or later to bring across what you've added on this $device. It's safe here until then.")
                removeFiles(change(send = false) { refresh(fresh, Instant.now()) })
                if ((hasSheets || sheets.unsent > 0) && fresh.sheets != null) { sheets.sync(client); if (gone()) return }
            } while (again || book.outgoing().isNotEmpty() || (hasSheets && fresh.sheets != null && sheets.unsent > 0))
            SyncState.Idle
        } catch (_: SyncError.Unreachable) { syncByCloud(token) } catch (e: Exception) { SyncState.Failed(explain(e)) }
        if (gone()) return
        sync = result
        if (unsent > 0) {
            // Web hosts block whoever asks too often, so slow down while waiting for the computer to collect.
            waits = if (result == SyncState.Left || result == SyncState.Busy) min(waits + 1, 4) else 0
            val pause = if (waits == 0) 30L else min(30L shl waits, 300)
            timer?.cancel()
            if (active) timer = scope.launch { delay(pause * 1000); syncSoon() }
        }
    }

    /** The computer isn't here. If the user turned cloud sync on, leave changes on their website and collect what's there. */
    private suspend fun syncByCloud(token: String): SyncState {
        val relay = book.synced.relay
        if (relay == null) { cloud = null; return SyncState.Offline }
        val cloud = cloud?.takeIf { it.relay == relay } ?: CloudClient(relay, token).also { cloud = it }
        return try {
            val answer = cloud.collect()
            if (this.token != token) return SyncState.Idle
            if (answer != null) removeFiles(change(send = false) { book.read(answer) })
            if (book.synced.relay == null) return SyncState.Offline // it was turned off
            for (id in book.waitingPhotos) if (!photoFile(book.photos.getValue(id).file).exists()) change(send = false) { refusedPhoto(id, "The photo is missing from this $device") }
            do { again = false; cloud.leave(book.letter(), ::read) } while (again)
            if (book.unsent > 0) SyncState.Left else if (sheets.unsent > 0) SyncState.Offline else SyncState.Idle // marks only go by Wi-Fi
        } catch (_: SyncError.Busy) { SyncState.Busy } catch (_: SyncError.Unreachable) { SyncState.Offline } catch (e: Exception) { SyncState.Failed(explain(e)) }
    }

    private suspend fun read(file: String): ByteArray? = withContext(Dispatchers.IO) { runCatching { photoFile(file).readBytes() }.getOrNull() }

    fun retryRefused() { sheets.retry(); change { retry() } }
    fun discardRefused() { sheets.discardRefused(); removeFiles(change { discardRefused() }) }

    // Logging

    fun roll(id: Int) = library.roll(notebook.current(id))

    fun quickShot(rollId: Int, set: Fields): Frame? {
        val fix = if (settings.saveLocation) location.recent else null
        val f = change { quickShot(rollId, set, LocalDateTime.now(), fix?.lat, fix?.lng) }
        if (f != null && settings.saveLocation && fix == null) needPlace = needPlace + Placeless(f.clientId, rollId, System.currentTimeMillis())
        return f
    }
    /** What's on the camera, unless something else was chosen for the [next] shot. */
    fun extrasOn(roll: Roll, next: Fields = emptyMap()): String? = if ("filter" in next) next["filter"]?.asText else notebook.extrasOn(roll, library)
    fun add(e: Extra) = change { add(e) }
    fun change(e: Extra) = change { change(e) }
    fun remove(e: Extra) = change { remove(e) }
    /** Takes a shot back. What was only on for that shot goes back on: the result is for the next one. */
    fun undo(f: Frame, roll: Roll): Fields {
        delete(f, roll)
        val now = roll(roll.id) ?: return emptyMap()
        return if (f.filter == extrasOn(now)) emptyMap() else mapOf("filter" to value(f.filter))
    }

    // From a widget, the Quick Settings tile or the shortcut

    /** Logs on the roll used last, or on [rollId]. Returns the roll with the shot counted, or null when there's none to log on. */
    fun logOutside(rollId: Int? = null): GlanceRoll? {
        val rolls = library.glance
        val id = (if (rollId == null) rolls.firstOrNull() else rolls.firstOrNull { it.id == notebook.current(rollId) })?.id ?: return null
        val f = quickShot(id, emptyMap()) ?: return null
        settings.widgetShot = f.clientId
        showOutside(context, this)
        return library.glance.firstOrNull { it.id == id }
    }
    fun canUndoOutside(rollId: Int) = settings.widgetShot.isNotEmpty() && roll(rollId)?.shots?.lastOrNull()?.clientId == settings.widgetShot
    fun undoOutside(rollId: Int) {
        val roll = roll(rollId) ?: return
        if (canUndoOutside(rollId)) delete(roll.shots.last(), roll)
        settings.widgetShot = ""
        showOutside(context, this)
    }

    private fun placeFound() {
        val waiting = needPlace.filter { System.currentTimeMillis() - it.at < 120_000 }
        needPlace = emptyList()
        if (!settings.saveLocation || waiting.isEmpty()) return
        val fix = location.recent ?: return
        change {
            for (w in waiting) {
                val roll = library.roll(current(w.rollId)) ?: continue
                val f = roll.shots.firstOrNull { it.clientId == w.clientId && it.lat == null } ?: continue
                edit(f, roll, mapOf("lat" to value(fix.lat), "lng" to value(fix.lng)))
            }
        }
    }

    fun edit(f: Frame, roll: Roll, fields: Fields) {
        if ("lat" in fields) needPlace = needPlace.filter { it.clientId != f.clientId } // or a late fix would undo it
        change { edit(f, roll, fields) }
    }
    fun delete(f: Frame, roll: Roll) {
        needPlace = needPlace.filter { it.clientId != f.clientId }
        removeFiles(listOfNotNull(change { delete(f, roll) }))
    }
    fun save(e: ExtraExposure, f: Frame, roll: Roll, at: LocalDateTime? = null) = change { save(e, f, roll, at) }
    fun delete(e: ExtraExposure, f: Frame, roll: Roll) = change { delete(e, f, roll) }
    /** [at] is when it went in the camera, if that wasn't just now. */
    fun load(roll: Roll, into: Camera, iso: Int, at: LocalDateTime? = null) = change { load(roll, into, iso, at ?: LocalDateTime.now()) }
    fun finish(roll: Roll) = change { finish(roll, LocalDateTime.now()) }
    fun unload(roll: Roll, unused: Boolean, storage: String?) = change { unload(roll, unused, storage) }
    fun reload(roll: Roll, into: Camera) = change { reload(roll, into, LocalDateTime.now()) }

    fun purchase(box: Barcode?, stockId: Int, format: String, exposures: Int?, boxes: Int, pack: Int, expires: LocalDate?, storage: String?, cents: Int?) =
        change { purchase(box, stockId, format, exposures, boxes, pack, expires?.toString(), storage, cents, canAdd, LocalDateTime.now()) }
    fun restock(rolls: List<Roll>, storage: String?, expires: String?) = change { restock(rolls, storage, expires) }
    fun remove(rolls: List<Roll>) = change { remove(rolls) }
    fun setSerial(serial: String, kind: Gear, id: Int) = change { setSerial(serial, kind, id) }
    fun setArchived(on: Boolean, kind: Gear, id: Int) = change { setArchived(on, kind, id) }
    fun sendToLab(roll: Roll, lab: String, day: LocalDate) = change { sendToLab(roll, lab, day.toString()) }
    fun developed(roll: Roll, lab: String, cents: Int?, day: LocalDate) = change { developed(roll, lab, cents, day.toString()) }
    fun scanned(roll: Roll, day: LocalDate) = change { scanned(roll, day.toString()) }

    // Reference photos

    /** Takes in a picture from the camera app, made smaller. Its own metadata isn't kept. */
    fun setPhoto(taken: File, clientId: String) {
        val name = "${Ids.make()}.jpg"
        scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    keepPhoto(picture(taken, 1600), name)
                    taken.delete()
                }
                removeFiles(listOfNotNull(change { setPhoto(name, clientId) }))
            } catch (e: IOException) { saveError = "The photo couldn't be saved. (${e.message})" }
        }
    }
    /** The same with one from the photo library. */
    fun setPhoto(chosen: Uri, clientId: String, failed: () -> Unit) {
        val name = "${Ids.make()}.jpg"
        scope.launch {
            val image = try { withContext(Dispatchers.IO) { picture(ImageDecoder.createSource(context.contentResolver, chosen), 1600) } } catch (_: IOException) { null } catch (_: SecurityException) { null }
            if (image == null) { failed(); return@launch }
            try {
                withContext(Dispatchers.IO) { keepPhoto(image, name) }
                removeFiles(listOfNotNull(change { setPhoto(name, clientId) }))
            } catch (e: IOException) { saveError = "The photo couldn't be saved. (${e.message})" }
        }
    }
    private fun keepPhoto(image: Bitmap, name: String) { photoFile(name).outputStream().use { image.compress(Bitmap.CompressFormat.JPEG, 80, it) } }
    /** null while it's only on the computer, or there is none. */
    fun photo(f: Frame): File? = notebook.photos[f.clientId]?.let { photoFile(it.file) }

    companion object {
        /** The right way up, and at most [edge] pixels on its longer side. */
        fun picture(file: File, edge: Int): Bitmap = picture(ImageDecoder.createSource(file), edge)
        private fun picture(from: ImageDecoder.Source, edge: Int): Bitmap = ImageDecoder.decodeBitmap(from) { d, info, _ ->
            val k = min(1.0, edge.toDouble() / max(info.size.width, info.size.height))
            d.setTargetSize(max(1, (info.size.width * k).roundToInt()), max(1, (info.size.height * k).roundToInt()))
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    }
}
