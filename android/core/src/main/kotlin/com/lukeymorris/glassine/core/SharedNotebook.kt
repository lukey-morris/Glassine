package com.lukeymorris.glassine.core

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.text.Normalizer

// The notebook as part of a log that several devices share (docs/sync.md). A notebook that shares is one without
// a computer: everything in it has an id of its own, below zero, and changes are made in `synced` directly.

/** Starts sharing with what's here. A notebook that belongs to a computer has to go through [leaveForSharing] first. */
fun Notebook.startSharing() { start(); sharing = true; if (uids == null) uids = emptyMap() }

/** Everything stays here, for this device alone. The names stay too, so nothing ends up twice when it's turned on again. */
fun Notebook.stopSharing() { sharing = false }

/** The computer shares its log now, so this phone takes everything from there. Only once the computer has all that was logged here. */
fun Notebook.leaveForSharing(): Boolean {
    if (changes.isNotEmpty() || waitingPhotos.isNotEmpty() || hasOwn) return false
    synced = Library()
    syncedAt = null
    aliases = emptyMap()
    home = null
    uids = null
    startSharing()
    return true
}

/** The records' newest values against what's here. True when there was something to write down. */
fun Notebook.note(log: SharedLog, at: Long = System.currentTimeMillis(), onlyNew: Boolean = false): Boolean {
    val view = log.view()
    if (uids == null) uids = emptyMap()
    val local = records(view)
    if (onlyNew) return log.note(local.filterKeys { it !in view.items }, at = at, view = view)
    // Only what this notebook has had: one that starts empty hasn't deleted anything.
    val had = uids!!.values.toSet()
    val gone = view.items.filter { (uid, i) ->
        when (i.t) {
            "camera", "lens", "roll", "frame", "exposure" -> uid !in local && ((if (i.t == "exposure") view.items[i.f.text("frame")] else i)?.f?.text("roll") ?: uid) in had
            "extra" -> uid !in local && extrasShared
            else -> false
        }
    }.keys
    return log.note(local, gone, at, view)
}

/** Makes the notebook match the records. Call [note] after it, to write down what was settled. Returns the photo files that are no longer needed. */
fun Notebook.write(log: SharedLog): List<String> {
    val view = log.view()
    val ids = mutableMapOf<String, Int>()
    val names = (uids ?: emptyMap()).toMutableMap()
    val before = names.entries.sortedByDescending { it.key }.map { it.key to it.value }
    for ((id, uid) in before) if (uid !in view.into) ids[uid] = id
    // The same camera added on two devices: its id follows the one that stays.
    for ((id, uid) in before) {
        if (uid !in view.into) continue
        val to = view.end(uid)
        val kept = ids[to]
        if (kept != null) { aliases = aliases + (id to kept); names -= id } else { ids[to] = id; names[id] = to }
    }
    fun id(uid: String) = ids.getOrPut(uid) { nextId().also { names[it] = uid } }
    fun ref(v: String?) = v?.let(::id)

    val items = view.items
    fun each(t: String, body: (String, Fields) -> Unit) { for ((uid, i) in items) if (i.t == t) body(uid, i.f) }
    val stocks = mutableMapOf<String, Stock>()
    val cameras = mutableListOf<Camera>()
    val lenses = mutableListOf<Lens>()
    val formats = mutableListOf<FilmFormat>()
    val barcodes = mutableListOf<Barcode>()
    val list = mutableListOf<Pair<Int, Extra>>()
    each("stock") { uid, f ->
        val maker = f.text("manufacturer") ?: ""
        stocks[uid] = Stock(id(uid), "$maker ${f.text("name") ?: ""}".trim(), f.int("box_iso") ?: 100, maker, f.text("type"), f.text("process"))
    }
    each("camera") { uid, f -> cameras += Camera(id(uid), f.text("name") ?: "", f.text("format") ?: "35mm", ref(f.text("default_lens")), f.text("log_mode") ?: "frames", f.text("serial"), f.int("archived"), f.int("backs")) }
    each("lens") { uid, f -> lenses += Lens(id(uid), f.text("name") ?: "", f["max_aperture"]?.asDouble, f.text("apertures"), f.text("serial"), f.int("archived")) }
    each("format") { _, f -> formats += FilmFormat(f.text("name") ?: "", f.int("exposures")) }
    each("barcode") { _, f -> barcodes += Barcode(f.text("code") ?: "", id(f.text("stock")!!), f.text("format") ?: "35mm", f.int("exposures"), f.int("pack") ?: 1) }
    each("extra") { _, f -> list += (f.int("order") ?: 0) to Extra(f.text("name") ?: "", f.int("accessory") == 1, f.int("once") == 1, f.text("power")) }

    val pictures = mutableMapOf<String, String>()
    val exposures = mutableMapOf<String, MutableList<Pair<String, ExtraExposure>>>()
    each("exposure") { uid, f -> exposures.getOrPut(f.text("frame")!!) { mutableListOf() } += (f.text("taken_at") ?: "") to ExtraExposure(uid).with(f).copy(lensId = ref(f.text("lens"))) }
    val frames = mutableMapOf<String, MutableList<Frame>>()
    each("frame") { uid, f ->
        f.text("photo")?.let { pictures[uid] = it }
        frames.getOrPut(f.text("roll")!!) { mutableListOf() } += Frame(clientId = uid, number = f.int("number") ?: 0).with(f).copy(
            lensId = ref(f.text("lens")), location = f.text("location"), placePoint = f.int("place_point"), hasPhoto = if (uid in pictures) 1 else 0,
            exposures = exposures[uid]?.sortedWith(compareBy({ it.first }, { it.second.clientId }))?.map { it.second },
        )
    }
    val rolls = mutableListOf<Roll>()
    each("roll") { uid, f ->
        val stock = stocks[f.text("stock")]
        val status = f.text("status") ?: "in_stock"
        rolls += Roll(
            id = id(uid), code = f.text("code"), stockId = id(f.text("stock")!!), film = stock?.name ?: "Film", boxIso = stock?.boxIso ?: 100, format = f.text("format") ?: "35mm", exposures = f.int("exposures"),
            status = status, cameraId = ref(f.text("camera")), shotIso = f.int("shot_iso"), loadedOn = f.text("loaded_on"), expiresOn = f.text("expires_on"), logMode = f.text("log_mode") ?: "frames",
            storage = f.text("storage"), lab = f.text("lab"), finishedOn = f.text("finished_on"), sentOn = f.text("sent_on"), returnedOn = f.text("returned_on"),
            frames = if (status == "in_stock") null else (frames[uid] ?: emptyList()).sortedBy { it.number },
            purchasedOn = f.text("purchased_on"), priceCents = f.int("price_cents"), devCostCents = f.int("dev_cost_cents"), scannedOn = f.text("scanned_on"),
            segments = f.text("segments")?.let { SharedLog.segments(it).mapNotNull { (u, start) -> start.drop(1).toIntOrNull()?.let { n -> Segment(id(u), n) } } },
            back = f.text("back"), check = f.text("check"),
        )
    }

    // In the order the computer sends them.
    fun name(s: String) = s.lowercase()
    fun uid(r: Roll) = names[r.id] ?: ""
    val latest = compareByDescending<Roll> { it.loadedOn ?: "" }.thenBy(::uid)
    val (stock, shot) = rolls.partition { it.status == "in_stock" }
    val (loaded, done) = shot.partition { it.status == "loaded" }
    val developing = done.sortedWith(compareBy<Roll> { it.returnedOn ?: it.sentOn ?: it.finishedOn ?: "" }.thenBy(::uid))
    // Those used last come first, then any this device knew already.
    val labs = developing.sortedByDescending { it.sentOn ?: it.returnedOn ?: "" }.mapNotNull { it.lab } + (synced.labs ?: emptyList())
    synced = Library(
        cameras = cameras.sortedBy { name(it.name) }, lenses = lenses.sortedBy { name(it.name) }, stocks = stocks.values.sortedBy { name(it.name) }, barcodes = barcodes,
        loaded = loaded.filter { it.cameraId != null }.sortedWith(latest), parked = loaded.filter { it.cameraId == null }.sortedWith(latest),
        inStock = stock.sortedWith(compareBy<Roll> { it.expiresOn ?: "9999" }.thenBy(::uid)), developing = developing,
        labs = labs.filter { it != "home" && it.isNotEmpty() }.distinct().take(10), formats = formats,
    )
    if (list.isNotEmpty()) { extrasShared = true; extras = list.sortedBy { it.first }.map { it.second } }
    uids = names

    val unused = photos.filter { (cid, p) -> pictures[cid] != p.file }
    photos = photos - unused.keys + pictures.filterKeys { it !in photos || it in unused }.mapValues { Photo(it.value) }
    return unused.values.map { it.file }.sorted()
}

/** The user has looked at the frames that were renumbered. */
fun Notebook.checked(roll: Roll) { synced = synced.eachRoll { if (it.id == roll.id) it.copy(check = null) else it } }
val Library.renumbered get() = shot.filter { it.check != null }

/** What's here as records. Things without a name yet get one. */
private fun Notebook.records(known: SharedLog.View): Map<String, Item> {
    val names = uids!!.toMutableMap()
    val lib = synced
    val out = mutableMapOf<String, Item>()
    fun uid(id: Int, make: () -> String = Ids::make) = names.getOrPut(id, make)
    fun ref(id: Int?): JsonPrimitive = names[id]?.let(::JsonPrimitive) ?: JsonNull
    fun flag(v: Int?) = value(v ?: 0)
    fun named(type: String, name: String) = "$type:${Normalizer.normalize(name.trim().lowercase(), Normalizer.Form.NFC)}"

    for (s in lib.stocks) {
        val u = uid(s.id) { named("stock", s.name) }
        if (u in known.items) continue // films aren't changed on a phone
        val film = Film.all.firstOrNull { it.title.equals(s.name, ignoreCase = true) }
        val maker = s.manufacturer ?: film?.manufacturer ?: s.name.substringBefore(" ")
        out[u] = Item("stock", mapOf("manufacturer" to JsonPrimitive(maker), "name" to JsonPrimitive(s.name.removePrefix("$maker ")), "box_iso" to value(s.boxIso), "type" to value(s.type ?: film?.type ?: "colour_neg"), "process" to value(s.process ?: film?.process ?: "C-41")))
    }
    for (l in lib.lenses) out[uid(l.id)] = Item("lens", mapOf("name" to value(l.name), "max_aperture" to value(l.maxAperture), "apertures" to value(l.apertures), "serial" to value(l.serial), "archived" to flag(l.archived)))
    for (c in lib.cameras) {
        out[uid(c.id)] = Item("camera", mapOf("name" to value(c.name), "format" to value(c.format), "default_lens" to ref(c.defaultLensId), "log_mode" to value(c.logMode), "serial" to value(c.serial), "archived" to flag(c.archived), "backs" to flag(c.backs)))
    }
    for (b in lib.barcodes) out["barcode:${b.code}"] = Item("barcode", mapOf("code" to value(b.code), "stock" to ref(b.stockId), "format" to value(b.format), "exposures" to value(b.exposures), "pack" to value(b.pack)))
    if (extrasShared || extras != Extras.starter) {
        val last = known.items.values.filter { it.t == "extra" }.mapNotNull { it.f.int("order") }.maxOrNull() ?: -1
        extras.forEachIndexed { i, e ->
            val u = named("extra", e.name)
            val f = mapOf("name" to value(e.name), "accessory" to value(if (e.accessory) 1 else 0), "once" to value(if (e.once) 1 else 0), "power" to value(e.power))
            out[u] = Item("extra", if (u in known.items) f else f + ("order" to value(last + 1 + i)))
        }
    }
    for (r in lib.shot + lib.inStock) {
        val roll = uid(r.id)
        out[roll] = Item("roll", mapOf(
            "stock" to ref(r.stockId), "format" to value(r.format), "exposures" to value(r.exposures), "status" to value(r.status), "camera" to ref(r.cameraId), "shot_iso" to value(r.shotIso), "loaded_on" to value(r.loadedOn),
            "expires_on" to value(r.expiresOn), "log_mode" to value(r.logMode), "storage" to value(r.storage), "lab" to value(r.lab), "finished_on" to value(r.finishedOn), "sent_on" to value(r.sentOn),
            "returned_on" to value(r.returnedOn), "purchased_on" to value(r.purchasedOn), "price_cents" to value(r.priceCents), "dev_cost_cents" to value(r.devCostCents), "scanned_on" to value(r.scannedOn),
            "back" to value(r.back), "check" to value(r.check), "segments" to value(r.segments?.mapNotNull { s -> names[s.cameraId]?.let { "$it:${s.start}" } }?.joinToString(",")),
        ))
        for (x in r.shots) {
            out[x.clientId] = Item("frame", x.fields - setOf("client_id", "lens_id") + mapOf("roll" to value(roll), "lens" to ref(x.lensId), "location" to value(x.location), "place_point" to value(x.placePoint), "photo" to value(photos[x.clientId]?.file)))
            for (e in x.exposures ?: emptyList()) out[e.clientId] = Item("exposure", e.fields - setOf("client_id", "lens_id") + mapOf("frame" to value(x.clientId), "lens" to ref(e.lensId)))
        }
    }
    uids = names
    return out
}
