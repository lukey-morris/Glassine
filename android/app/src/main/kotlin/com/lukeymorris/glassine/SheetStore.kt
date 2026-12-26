package com.lukeymorris.glassine

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.AtomicFile
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.util.writeText
import com.lukeymorris.glassine.core.Computer
import com.lukeymorris.glassine.core.Mark
import com.lukeymorris.glassine.core.MarkHistory
import com.lukeymorris.glassine.core.Sheet
import com.lukeymorris.glassine.core.SheetBook
import com.lukeymorris.glassine.core.SheetFrame
import com.lukeymorris.glassine.core.Wire
import com.lukeymorris.glassine.ui.MarkTool
import com.lukeymorris.glassine.ui.device
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import java.io.File
import java.io.IOException

/**
 * Contact sheets on this tablet: the computer's list, the sheets that were opened, and smaller copies of their scans.
 * Used on the main thread only.
 */
class SheetStore(private val context: Context) {
    var book by mutableStateOf(SheetBook())
        private set
    /** The open sheet's pictures that are here, by [name]. */
    private var pictures by mutableStateOf(emptyMap<String, Bitmap>())
    /** Pictures still to come for the open sheet: how many of how many. */
    var arriving by mutableStateOf<Pair<Int, Int>?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    /** Why the open sheet couldn't be fetched. */
    var problem by mutableStateOf<String?>(null)
        private set
    var saveProblem by mutableStateOf<String?>(null)
        private set

    // Drawing, here so it's the same on the sheet and on one large frame, and stays when the tablet is turned.
    var tool by mutableStateOf<MarkTool>(MarkTool.Pen(Mark.Colour.RED))
    var showMarks by mutableStateOf(true)
    var history by mutableStateOf(MarkHistory())
        private set

    /** Each computer has folders of its own, so its ids can't be mixed up with another's. */
    private class Place(val books: File, val pictures: File) {
        val book get() = File(books, "book.json")
        fun sheet(id: Int) = File(books, "roll-$id.json")
        fun pictures(id: Int) = File(pictures, "roll-$id")
    }
    private var place: Place? = null
    private var connect: () -> SyncClient? = { null }
    private var changed: () -> Unit = {}
    private var edits = 0
    private val scope = MainScope()
    /** One thing at a time and in order, so an older copy never replaces a newer one. */
    private val disk = Dispatchers.IO.limitedParallelism(1)
    private var soon: Job? = null
    private var opening: Job? = null
    private var openRoll: Int? = null
    private var again = false

    /** Opens what's kept from this computer. Nothing is deleted when it's forgotten, in case it's paired again. */
    fun use(computer: Computer?, connect: () -> SyncClient?, changed: () -> Unit) {
        soon?.cancel()
        close()
        this.connect = connect
        this.changed = changed
        saveProblem = null
        val p = computer?.fingerprint?.take(16)?.let { Place(File(context.filesDir, "sheets/$it"), File(context.noBackupFilesDir, "sheets/$it")) }
        place = p
        book = if (p == null) SheetBook() else runBlocking(disk) { read(p) }
    }
    private fun read(p: Place): SheetBook {
        if (!p.book.exists() && !File(p.book.path + ".bak").exists()) return SheetBook()
        return try { Wire.json.decodeFromString(String(AtomicFile(p.book).readFully())) } catch (_: Exception) {
            p.book.renameTo(File(p.books, "book-unreadable-${System.currentTimeMillis()}.json")) // never overwrite marks that can't be read
            SheetBook()
        }
    }

    private fun save(sheet: Int? = null) {
        val p = place ?: return
        val book = book
        scope.launch(disk) {
            val why = try {
                p.books.mkdirs()
                AtomicFile(p.book).writeText(Wire.json.encodeToString(book))
                book.sheets[sheet]?.let { AtomicFile(p.sheet(it.roll.id)).writeText(Wire.json.encodeToString(it)) }
                null
            } catch (e: IOException) { "Your ${context.device} couldn't save the last change. Free up some storage. (${e.message})" }
            withContext(Dispatchers.Main) { saveProblem = why }
        }
    }

    // Changes

    val unsent get() = book.waiting.size

    /** One step, which can be undone: frame → its marks from now on. */
    fun mark(roll: Int, now: Map<Int, List<Mark>>) {
        val before = now.keys.associateWith { marks(roll, it) }.filter { it.value != now[it.key] }
        if (before.isEmpty()) return
        history = history.add(before)
        apply(roll, now.filterKeys { it in before })
    }
    fun clear(roll: Int) = mark(roll, book.sheets[roll]?.frames.orEmpty().associate { it.id to emptyList() })
    fun undo(roll: Int) = step(roll, history.undo { marks(roll, it) })
    fun redo(roll: Int) = step(roll, history.redo { marks(roll, it) })
    private fun step(roll: Int, to: Pair<Map<Int, List<Mark>>, MarkHistory>?) {
        if (to == null) return
        history = to.second
        apply(roll, to.first)
    }
    private fun marks(roll: Int, frame: Int) = book.frame(roll, frame)?.marks ?: emptyList()
    private fun apply(roll: Int, marks: Map<Int, List<Mark>>) = keep(roll, marks.entries.fold(book) { b, (f, m) -> b.mark(roll, f, m, System.currentTimeMillis()) })

    fun rate(roll: Int, frame: Int, stars: Int) = keep(roll, book.rate(roll, frame, stars))
    fun flag(roll: Int, frame: Int, flag: Int) = keep(roll, book.flag(roll, frame, flag))
    private fun keep(roll: Int, now: SheetBook) {
        edits++
        book = now
        save(roll)
        // A moment after the last stroke, not after each one.
        soon?.cancel()
        soon = scope.launch { delay(2000); changed() }
    }

    fun retry() { book = book.retry(); save() }
    fun discardRefused() {
        val rolls = book.refused.map { it.rollId }.toSet()
        if (rolls.isEmpty()) return
        // What was refused is still drawn on the saved sheets, so they're fetched afresh.
        val p = place
        book = book.discardRefused().let { it.copy(sheets = it.sheets - rolls) }
        history = MarkHistory()
        save()
        if (p != null) scope.launch(disk) { for (id in rolls) AtomicFile(p.sheet(id)).delete() }
        openRoll?.let { if (it in rolls) open(it) }
    }

    // Syncing

    /** Sends what's waiting, then asks for the list again. Called by Store once the computer has answered. */
    suspend fun sync(client: SyncClient) {
        val p = place
        while (true) {
            val out = book.outgoing()
            if (out.isEmpty()) break
            val results = client.pushSheets(out)
            if (place !== p) return
            if (!results.mapNotNull { it.id }.containsAll(out.map { it.id })) throw SyncError.Failed("Your computer sent an answer Glassine doesn't understand. Update both apps.")
            edits++
            book = book.received(results)
            save()
        }
        val list = client.sheets()
        if (place !== p || p == null) return
        val gone = book.gone(list)
        book = book.take(list)
        save()
        if (gone.isNotEmpty()) scope.launch(disk) { for (id in gone) { AtomicFile(p.sheet(id)).delete(); p.pictures(id).deleteRecursively() } }
    }

    /** Shows this tablet's copy straight away, then the computer's when it answers. */
    fun open(id: Int) {
        if (openRoll != id) { close(); openRoll = id }
        if (opening?.isActive == true) { again = true; return }
        opening = scope.launch { do { again = false; load(id) } while (again) }
    }
    private fun close() {
        opening?.cancel()
        openRoll = null
        pictures = emptyMap()
        arriving = null
        loading = false
        problem = null
        history = MarkHistory()
    }

    private suspend fun load(id: Int) {
        val p = place ?: return
        loading = true
        try {
            if (book.sheets[id] == null) {
                val mine = withContext(disk) { runCatching { Wire.json.decodeFromString<Sheet>(String(AtomicFile(p.sheet(id)).readFully())) }.getOrNull() }
                if (mine != null && book.sheets[id] == null) book = book.take(mine)
            }
            book.sheets[id]?.let { show(it, p) }
            val client = connect() ?: return
            var fresh: Sheet
            // Marks sent while the answer was on its way aren't in it, so ask again.
            do { val seen = edits; fresh = client.sheet(id) } while (seen != edits)
            book = book.take(fresh)
            save(id)
            problem = null
            collect(fresh, client, p)
        } catch (e: CancellationException) { throw e } catch (e: Exception) { problem = explain(e) } finally { if (openRoll == id) { loading = false; arriving = null } }
    }

    // Pictures

    private fun name(f: SheetFrame, large: Boolean = false) = f.version?.let { v -> "${f.scanId}-${v.filter(Char::isLetterOrDigit)}${if (large) "-large" else ""}.jpg" }

    /** The picture, once it's here. */
    fun picture(f: SheetFrame): Bitmap? = name(f)?.let(pictures::get)

    /** Frame → its picture's file, for sharing the sheet. */
    fun files(sheet: Sheet): Map<Int, File> {
        val folder = place?.pictures(sheet.roll.id) ?: return emptyMap()
        return sheet.frames.mapNotNull { f -> name(f)?.let { f.id to File(folder, it) } }.toMap()
    }

    private suspend fun decode(file: File): Bitmap? = withContext(Dispatchers.IO) { BitmapFactory.decodeFile(file.path) }

    /** What's saved already. */
    private suspend fun show(sheet: Sheet, p: Place) {
        val new = HashMap<String, Bitmap>()
        coroutineScope {
            val few = Semaphore(4)
            for (n in sheet.frames.mapNotNull(::name)) if (n !in pictures) launch { few.withPermit { decode(File(p.pictures(sheet.roll.id), n))?.let { new[n] = it } } }
        }
        if (new.isNotEmpty()) pictures = pictures + new
    }

    /** All of a sheet's pictures, so it can be looked at away from home. */
    private suspend fun collect(sheet: Sheet, client: SyncClient, p: Place) {
        val folder = p.pictures(sheet.roll.id)
        val names = sheet.frames.flatMap { listOfNotNull(name(it), name(it, true)) }.toSet()
        val here = withContext(Dispatchers.IO) {
            folder.mkdirs()
            folder.listFiles().orEmpty().filter { it.name in names || !it.delete() }.map { it.name }.toSet() // the rest are of scans that changed or went
        }
        show(sheet, p)
        val missing = sheet.frames.filter { f -> name(f).let { it != null && it !in here } }
        if (missing.isEmpty()) return
        var done = 0
        arriving = 0 to missing.size
        coroutineScope {
            val few = Semaphore(4)
            for (f in missing) launch {
                few.withPermit {
                    val n = name(f)!!
                    fetch(client, f, false, File(folder, n))?.let { pictures = pictures + (n to it) }
                    arriving = ++done to missing.size
                }
            }
        }
    }
    /** null if it couldn't be had. The next time the sheet is opened tries again. */
    private suspend fun fetch(client: SyncClient, f: SheetFrame, large: Boolean, to: File): Bitmap? = try {
        val data = client.scan(f.scanId, large)
        withContext(Dispatchers.IO) {
            val part = File(to.path + ".part")
            part.writeBytes(data)
            part.renameTo(to)
        }
        decode(to)
    } catch (_: SyncError) { null } catch (_: IOException) { null }

    /** The larger copy of one frame, for when it's opened. null if the smaller one has to do. */
    suspend fun large(roll: Int, f: SheetFrame): Bitmap? {
        val p = place ?: return null
        val file = File(p.pictures(roll), name(f, true) ?: return null)
        if (withContext(Dispatchers.IO) { file.exists() }) return decode(file)
        return fetch(connect() ?: return null, f, true, file)
    }
}
