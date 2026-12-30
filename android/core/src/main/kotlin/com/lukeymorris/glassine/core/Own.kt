package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.Change.Kind
import kotlinx.serialization.json.JsonNull

// Cameras, lenses, film and rolls added on the phone.
//
// They get ids below zero, so they never clash with the computer's. Until a computer takes them they live in
// `synced`, and changes to them are made there directly: nothing has to be sent, so nothing piles up. When a
// computer does, `offer` turns them into ordinary changes, and `settle` swaps in the ids it answers with.

/** A film from the built-in list, or typed in. */
data class Film(val manufacturer: String, val name: String, val boxIso: Int, val type: String, val process: String = mapOf("bw" to "BW", "slide" to "E-6")[type] ?: "C-41") {
    val title get() = "$manufacturer $name"

    companion object {
        /** The desktop app's list. The file is made from server/src/seed.js by scripts/android-films.js. */
        val all: List<Film> by lazy {
            Film::class.java.getResourceAsStream("/films.txt")!!.bufferedReader().readLines().map { it.split("|") }.filter { it.size == 5 }
                .map { Film(it[0], it[1], it[2].toInt(), it[3], it[4]) }
        }
    }
}

// Without a computer

/** Get ready to be used before any sync. */
fun Notebook.start() {
    if (syncedAt == null && synced.developing == null) synced = synced.copy(parked = emptyList(), developing = emptyList(), labs = emptyList(), formats = emptyList())
}

/** Whether anything added here is still only on this phone. */
val Notebook.hasOwn get() = !ownThings.isEmpty || changes.any { it.kind == Kind.ADD || it.kind == Kind.ROLL }

/** An older computer can't take what was added here, and its copy would hide it. */
fun Notebook.canTake(lib: Library) = lib.adds != null || !hasOwn

fun Notebook.addLens(name: String, maxAperture: Double?, serial: String?): Int =
    addOwn(mapOf("kind" to value("lenses"), "name" to value(name), "max_aperture" to value(maxAperture), "serial" to value(serial)))
fun Notebook.addCamera(name: String, format: String, lensId: Int?, serial: String?, backs: Boolean = false): Int =
    addOwn(mapOf("kind" to value("cameras"), "name" to value(name), "format" to value(format), "default_lens_id" to value(lensId), "log_mode" to value("frames"), "serial" to value(serial)) + if (backs) mapOf("backs" to value(1)) else emptyMap())

/** The film's id, adding it if it isn't in the library yet. */
fun Notebook.film(f: Film): Int = library.stocks.firstOrNull { it.name.equals(f.title, ignoreCase = true) }?.id
    ?: addOwn(mapOf("kind" to value("stocks"), "manufacturer" to value(f.manufacturer), "name" to value(f.name), "box_iso" to value(f.boxIso), "film_type" to value(f.type), "process" to value(f.process)))

/** Changes the name, format, usual lens or widest aperture. */
fun Notebook.change(kind: Gear, id: Int, fields: Fields) {
    if (fields.isNotEmpty()) add(Kind.GEAR, fields + mapOf("kind" to value(kind.key), "gear_id" to value(id)))
}

/** Deletes a finished roll that only this phone has. Returns its photo files. */
fun Notebook.delete(roll: Roll): List<String> {
    remove(listOf(roll))
    val mine = roll.shots.map { it.clientId }.toSet()
    val files = photos.filterKeys { it in mine }.values.map { it.file }
    photos = photos - mine
    return files
}

// Changing computers

/** Remember which computer this is. Ids from another one mean nothing here, so only what was added on the phone comes along. */
fun Notebook.paired(with: String) {
    if (home != null && home != with) leaveComputer()
    home = with
    sharing = false
    uids = null
    extrasShared = false
}
/** What's added from now on waits here for the next computer. */
fun Notebook.unpaired(from: String) { home = from; synced = synced.copy(adds = null, backs = null) }

/** The parts of a library that were added on the phone. */
internal class Own(val cameras: List<Camera>, val lenses: List<Lens>, val stocks: List<Stock>, val barcodes: List<Barcode>, val rolls: List<Roll>) {
    val isEmpty get() = cameras.isEmpty() && lenses.isEmpty() && stocks.isEmpty() && rolls.isEmpty()
}

internal val Notebook.ownRolls get() = (synced.shot + synced.inStock).filter { it.id < 0 }
internal val Notebook.ownThings
    get() = Own(synced.cameras.filter { it.id < 0 }, synced.lenses.filter { it.id < 0 }, synced.stocks.filter { it.id < 0 }, synced.barcodes.filter { it.stockId < 0 }, ownRolls)

internal fun Notebook.nextId(): Int { lastOwn -= 1; return lastOwn }

/** Whether a change is only about something no computer has been told of. */
internal fun Notebook.staysHere(c: Change): Boolean = when (c.kind) {
    Kind.ADD, Kind.ROLL, Kind.BARCODE -> synced.adds == null
    Kind.PURCHASE -> false
    Kind.GEAR -> c.fields.int("gear_id").let { id -> id != null && id < 0 && (synced.camera(id) != null || synced.lens(id) != null) }
    else -> c.fields.int("roll_id").let { id -> id != null && id < 0 && synced.roll(id) != null }
}

private fun Notebook.addOwn(fields: Fields): Int {
    val id = nextId()
    add(Kind.ADD, fields + ("own_id" to value(id)))
    return id
}

internal fun Notebook.purchaseOwn(p: Fields) {
    val f = p - setOf("qty", "barcode", "pack", "unit_price_cents") + mapOf("price_cents" to (p["unit_price_cents"] ?: JsonNull), "status" to value("in_stock"))
    repeat(p.int("qty") ?: 0) { add(Kind.ROLL, f + ("own_id" to value(nextId()))) }
    if ("barcode" in p) add(Kind.BARCODE, p.filterKeys { it in setOf("barcode", "pack", "stock_id", "format", "exposures") })
}

// Making them

internal fun addItem(f: Fields, lib: Library): Library {
    val id = f.int("own_id") ?: return lib
    val name = f.text("name") ?: return lib
    return when (f.text("kind")) {
        "cameras" -> lib.copy(cameras = (lib.cameras + Camera(id, name, f.text("format") ?: "35mm", f.int("default_lens_id"), f.text("log_mode") ?: "frames", f.text("serial"), f.int("archived"), f.int("backs"))).sortedBy { it.name.lowercase() })
        "lenses" -> lib.copy(lenses = (lib.lenses + Lens(id, name, f["max_aperture"]?.asDouble, null, f.text("serial"), f.int("archived"))).sortedBy { it.name.lowercase() })
        "stocks" -> {
            val maker = f.text("manufacturer") ?: ""
            lib.copy(stocks = (lib.stocks + Stock(id, "$maker $name", f.int("box_iso") ?: 100, maker, f.text("film_type"), f.text("process"))).sortedBy { it.name.lowercase() })
        }
        else -> lib
    }
}

internal fun addRoll(f: Fields, lib: Library): Library {
    val stockId = f.int("stock_id") ?: return lib
    val status = f.text("status") ?: return lib
    val stock = lib.stocks.firstOrNull { it.id == stockId }
    return place(
        Roll(
            id = f.int("own_id") ?: return lib, stockId = stockId, film = stock?.name ?: "Film", boxIso = stock?.boxIso ?: 100, format = f.text("format") ?: "35mm",
            exposures = f.int("exposures"), status = status, cameraId = f.int("camera_id"), shotIso = f.int("shot_iso"), loadedOn = f.text("loaded_on"), expiresOn = f.text("expires_on"),
            logMode = f.text("log_mode") ?: "frames", storage = f.text("storage"), lab = f.text("lab"), finishedOn = f.text("finished_on"), sentOn = f.text("sent_on"), returnedOn = f.text("returned_on"),
            frames = if (status == "in_stock") null else emptyList(), purchasedOn = f.text("purchased_on"), priceCents = f.int("price_cents"), devCostCents = f.int("dev_cost_cents"),
            scannedOn = f.text("scanned_on"), segments = Segment.parse(f.text("cameras")), back = f.text("back"),
        ),
        lib,
    )
}

private fun place(r: Roll, lib: Library) = when {
    r.status == "in_stock" -> lib.copy(inStock = lib.inStock + r)
    r.status == "loaded" && r.cameraId != null -> lib.copy(loaded = lib.loaded + r)
    r.status == "loaded" -> lib.copy(parked = (lib.parked ?: emptyList()) + r)
    else -> lib.copy(developing = (lib.developing ?: emptyList()) + r)
}

// Handing them over

/** Puts what was added here back into a fresh copy from the computer. */
internal fun Notebook.keep(own: Own) {
    val known = synced.barcodes.map { it.code }.toSet()
    synced = own.rolls.fold(
        synced.copy(cameras = synced.cameras + own.cameras, lenses = synced.lenses + own.lenses, stocks = synced.stocks + own.stocks, barcodes = synced.barcodes + own.barcodes.filter { it.code !in known }),
    ) { lib, r -> place(r, lib) }
}

/** Turns everything added here into changes to send, gear and film first. */
internal fun Notebook.offer() {
    val own = ownThings
    if (own.isEmpty && own.barcodes.isEmpty()) return
    // Told to the computer, so it can match the one it has even if only one side has the serial number.
    fun only(n: Int) = value(if (n == 1) 1 else 0)
    val first = own.lenses.map { l ->
        Change(Kind.ADD, mapOf("own_id" to value(l.id), "kind" to value("lenses"), "name" to value(l.name), "max_aperture" to value(l.maxAperture), "serial" to value(l.serial), "archived" to value(l.archived),
            "only" to only(own.lenses.count { it.name.equals(l.name, ignoreCase = true) })))
    } + own.cameras.map { c ->
        Change(Kind.ADD, mapOf("own_id" to value(c.id), "kind" to value("cameras"), "name" to value(c.name), "format" to value(c.format), "default_lens_id" to value(c.defaultLensId), "log_mode" to value(c.logMode),
            "serial" to value(c.serial), "archived" to value(c.archived), "backs" to value(c.backs), "only" to only(own.cameras.count { it.name.equals(c.name, ignoreCase = true) && it.format == c.format })))
    } + own.stocks.map { s ->
        val maker = s.manufacturer ?: ""
        Change(Kind.ADD, mapOf("own_id" to value(s.id), "kind" to value("stocks"), "manufacturer" to value(maker), "name" to value(s.name.removePrefix("$maker ")), "box_iso" to value(s.boxIso), "film_type" to value(s.type), "process" to value(s.process)))
    } + own.barcodes.map { b ->
        Change(Kind.BARCODE, mapOf("barcode" to value(b.code), "stock_id" to value(b.stockId), "format" to value(b.format), "exposures" to value(b.exposures), "pack" to value(b.pack)))
    }

    // The oldest first, as the computer numbers them in this order. Last in the queue, so a camera is
    // emptied by what's already waiting before one of these is loaded in it.
    val rolls = own.rolls.sortedWith(compareBy({ it.loadedOn ?: "9999" }, { -it.id })).flatMap { r ->
        listOf(Change(Kind.ROLL, mapOf("own_id" to value(r.id), "stock_id" to value(r.stockId), "format" to value(r.format), "exposures" to value(r.exposures), "status" to value(r.status), "camera_id" to value(r.cameraId),
            "shot_iso" to value(r.shotIso), "loaded_on" to value(r.loadedOn), "expires_on" to value(r.expiresOn), "log_mode" to value(r.logMode), "storage" to value(r.storage), "lab" to value(r.lab),
            "finished_on" to value(r.finishedOn), "sent_on" to value(r.sentOn), "returned_on" to value(r.returnedOn), "purchased_on" to value(r.purchasedOn), "price_cents" to value(r.priceCents),
            "dev_cost_cents" to value(r.devCostCents), "scanned_on" to value(r.scannedOn), "cameras" to value(r.segments?.let(Segment::text)), "back" to value(r.back)))) +
            r.shots.flatMap { f ->
                listOf(Change(Kind.FRAME, ref(r) + f.fields)) + (f.exposures ?: emptyList()).map { Change(Kind.EXPOSURE, ref(r) + it.fields + ("number" to value(f.number))) }
            }
    }
    fun List<Roll>.theirs() = filter { it.id > 0 }
    synced = synced.copy(
        cameras = synced.cameras.filter { it.id > 0 }, lenses = synced.lenses.filter { it.id > 0 }, stocks = synced.stocks.filter { it.id > 0 }, barcodes = synced.barcodes.filter { it.stockId > 0 },
        loaded = synced.loaded.theirs(), parked = synced.parked?.theirs(), developing = synced.developing?.theirs(), inStock = synced.inStock.theirs(),
    )
    changes = first + changes + rolls
}

private val idFields = listOf("camera_id", "lens_id", "default_lens_id", "stock_id", "roll_id", "gear_id")

internal fun Notebook.current(f: Fields): Fields = if (aliases.isEmpty()) f else renumbered(f) { aliases[it] ?: it }

private fun renumbered(f: Fields, new: (Int) -> Int): Fields = f.mapValues { (k, v) ->
    val id = v.asInt
    if (k in idFields && id != null) value(new(id))
    else if (k == "cameras" && v.asText != null) value(Segment.text(Segment.parse(v.asText)!!.map { it.copy(cameraId = new(it.cameraId)) }))
    else v
}

/**
 * The changes as they're sent: something the computer has no id for yet is named after the change that adds it.
 * Stops at the first one about something that hasn't been offered, so the order is kept.
 */
internal fun Notebook.addressed(list: List<Change>, limit: Int): List<Change> {
    val adding = changes.mapNotNull { c -> c.fields.int("own_id")?.let { it to c.id } }.toMap()
    val out = mutableListOf<Change>()
    for (c in list.take(limit)) {
        val named = c.fields.mapValues { (k, v) ->
            val id = v.asInt
            if (k in idFields && id != null && id < 0) value(adding[id] ?: return out)
            else if (k == "cameras" && v.asText != null) value(Segment.parse(v.asText)!!.joinToString(",") { "${adding[it.cameraId] ?: it.cameraId}:${it.start}" })
            else v
        }
        out += c.copy(fields = named)
    }
    return out
}

/** The computer's id for something added here. It can be one it had already. */
internal fun Notebook.settle(own: Int, made: Int) {
    aliases = aliases + (own to made)
    val lib = synced
    synced = lib.copy(
        cameras = if (lib.camera(own) != null) lib.cameras.filter { it.id != made } else lib.cameras,
        lenses = if (lib.lens(own) != null) lib.lenses.filter { it.id != made } else lib.lenses,
        stocks = if (lib.stocks.any { it.id == own }) lib.stocks.filter { it.id != made } else lib.stocks,
    )
    // Ids below zero are never used twice, so one rule covers every kind of thing.
    val new = { id: Int -> if (id == own) made else id }
    changes = changes.map { it.copy(fields = renumbered(it.fields, new)) }
    synced = synced.copy(
        cameras = synced.cameras.map { it.copy(id = new(it.id), defaultLensId = it.defaultLensId?.let(new)) },
        lenses = synced.lenses.map { it.copy(id = new(it.id)) },
        stocks = synced.stocks.map { it.copy(id = new(it.id)) },
        barcodes = synced.barcodes.map { it.copy(stockId = new(it.stockId)) },
    ).eachRoll { regeared(it.copy(id = new(it.id)), new, new, new) }
}

private fun regeared(r: Roll, camera: (Int) -> Int, lens: (Int) -> Int, stock: (Int) -> Int) = r.copy(
    stockId = stock(r.stockId),
    cameraId = r.cameraId?.let(camera),
    segments = r.segments?.map { it.copy(cameraId = camera(it.cameraId)) },
    frames = r.frames?.map { f -> f.copy(lensId = f.lensId?.let(lens), exposures = f.exposures?.map { it.copy(lensId = it.lensId?.let(lens)) }) },
)

// Leaving a computer for another

private fun Notebook.leaveComputer() {
    val lib = library
    val own = ownThings
    aliases = emptyMap() // they lead to the old computer's ids
    // Gear and film of the old computer that rolls added here use: copy it, so they keep it.
    val cameras = mutableMapOf<Int, Camera>()
    val lenses = mutableMapOf<Int, Lens>()
    val stocks = mutableMapOf<Int, Stock>()
    fun lens(id: Int): Int {
        val l = lib.lens(id)
        return if (id < 0 || l == null) id else lenses.getOrPut(id) { l.copy(id = nextId()) }.id
    }
    fun camera(id: Int): Int {
        val c = lib.camera(id)
        return if (id < 0 || c == null) id else cameras.getOrPut(id) { c.copy(id = nextId(), defaultLensId = c.defaultLensId?.let(::lens)) }.id
    }
    fun stock(id: Int): Int {
        val s = lib.stocks.firstOrNull { it.id == id }
        return if (id < 0 || s == null) id else stocks.getOrPut(id) {
            val known = Film.all.firstOrNull { it.title.equals(s.name, ignoreCase = true) }
            s.copy(id = nextId(), manufacturer = known?.manufacturer ?: s.manufacturer ?: s.name.substringBefore(" "), type = known?.type ?: s.type ?: "colour_neg", process = known?.process ?: s.process ?: "C-41")
        }.id
    }

    val rolls = own.rolls.map { regeared(it, ::camera, ::lens, ::stock) }
    val mine = own.cameras.map { it.copy(defaultLensId = it.defaultLensId?.let(::lens)) }
    changes = changes.mapNotNull { c ->
        val about = c.fields.int("roll_id") ?: c.fields.int("gear_id")
        if (about != null && about > 0) {
            if (c.kind == Kind.GEAR) null // a serial number or archiving, on gear that isn't here
            else c.copy(error = "This belongs to a roll on the computer you used before")
        } else c.copy(fields = c.fields.mapValues { (k, v) ->
            val id = v.asInt
            when {
                k == "camera_id" && id != null -> value(camera(id))
                (k == "lens_id" || k == "default_lens_id") && id != null -> value(lens(id))
                k == "stock_id" && id != null -> value(stock(id))
                k == "cameras" && v.asText != null -> value(Segment.text(Segment.parse(v.asText)!!.map { it.copy(cameraId = camera(it.cameraId)) }))
                else -> v
            }
        })
    }
    synced = rolls.fold(
        Library(
            cameras = mine + cameras.values, lenses = own.lenses + lenses.values, stocks = own.stocks + stocks.values, barcodes = own.barcodes,
            parked = emptyList(), developing = emptyList(), labs = synced.labs ?: emptyList(), formats = synced.formats ?: emptyList(),
        ),
    ) { l, r -> place(r, l) }
    syncedAt = null
}
