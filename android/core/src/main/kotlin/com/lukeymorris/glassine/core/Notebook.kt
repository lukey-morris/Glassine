package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.Change.Kind
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDateTime

/** One change made on the phone, kept until the computer confirms it. The computer accepts repeats safely. */
@Serializable
data class Change(
    val kind: Kind,
    val fields: Map<String, JsonPrimitive>,
    val id: String = Ids.make(),
    /** Why the computer refused it. Refused changes stay here until the user retries or discards them. */
    val error: String? = null,
) {
    @Serializable
    enum class Kind(val key: String) {
        @SerialName("load") LOAD("load"),
        @SerialName("finish") FINISH("finish"),
        @SerialName("frame") FRAME("frame"),
        @SerialName("delete_frame") DELETE_FRAME("delete_frame"),
        @SerialName("purchase") PURCHASE("purchase"),
        @SerialName("stock") STOCK("stock"),
        @SerialName("remove") REMOVE("remove"),
        @SerialName("status") STATUS("status"),
        @SerialName("unload") UNLOAD("unload"),
        @SerialName("reload") RELOAD("reload"),
        @SerialName("gear") GEAR("gear"),
        @SerialName("exposure") EXPOSURE("exposure"),
        @SerialName("delete_exposure") DELETE_EXPOSURE("delete_exposure"),
        @SerialName("add") ADD("add"),
        @SerialName("roll") ROLL("roll"),
        @SerialName("barcode") BARCODE("barcode"),
    }

    internal val message: Fields get() = fields + mapOf("id" to JsonPrimitive(id), "type" to JsonPrimitive(kind.key))
}

/** A reference photo. The file stays while the roll is loaded, so it can be looked at in the field. */
@Serializable
data class Photo(val file: String, val uploaded: Boolean = false, val error: String? = null)

data class Exposure(val lensId: Int? = null, val aperture: Double? = null, val shutter: String? = null)

/**
 * The phone's copy of everything: the last sync, plus the changes still to be sent.
 * The lists in it are never changed in place, so [copy] is a snapshot.
 */
@Serializable
data class Notebook(
    var synced: Library = Library(),
    var changes: List<Change> = emptyList(),
    /** By the frame's client id. */
    var photos: Map<String, Photo> = emptyMap(),
    /** In milliseconds. */
    var syncedAt: Long? = null,
    // See Own.kt.
    internal var lastOwn: Int = 0,
    internal var aliases: Map<Int, Int> = emptyMap(),
    /** The fingerprint of the computer whose ids are in [synced]. */
    var home: String? = null,
    /** The filters and accessories to choose from. */
    var extras: List<Extra> = Extras.starter,
    /** The names that this phone's cameras, lenses, films and rolls have in a shared log. Null until it has shared one. See SharedNotebook.kt. */
    internal var uids: Map<Int, String>? = null,
    var sharing: Boolean = false,
    /** The list of filters and accessories came from the records, so what's missing from it was removed. */
    internal var extrasShared: Boolean = false,
) {
    // Reading

    /** The library with this phone's changes on top. */
    val library: Library
        get() {
            val lib = changes.fold(synced) { l, c -> apply(c, l) }
            return if (syncedAt == null) lib.copy(stats = Stats.all(lib), low = LowStock.all(lib)) else lib // no computer to work them out
        }
    val waiting get() = changes.filter { it.error == null }
    val refused get() = changes.filter { it.error != null }
    val waitingPhotos: List<String>
        get() {
            val own = ownRolls.flatMap { r -> r.shots.map { it.clientId } }.toSet() // the computer doesn't have these frames yet
            return photos.filter { !it.value.uploaded && it.value.error == null && it.key !in own }.keys.sorted()
        }
    val refusedPhotos get() = photos.filter { it.value.error != null }.keys.sorted()
    val unsent get() = waiting.size + waitingPhotos.size

    /** An id as it is now. Something added on the phone changes its id once the computer has it, maybe while it's on screen. */
    fun current(id: Int): Int = aliases[id] ?: id

    // Changing

    internal fun ref(roll: Roll): Fields = mapOf("roll_id" to value(roll.id), "stock_id" to value(roll.stockId)) + (roll.code?.let { mapOf("roll_code" to value(it)) } ?: emptyMap())

    internal fun add(kind: Kind, fields: Fields) {
        val c = Change(kind, current(fields))
        if (staysHere(c)) synced = apply(c, synced) else changes = changes + c
    }

    fun load(roll: Roll, into: Camera, iso: Int, at: LocalDateTime) =
        add(Kind.LOAD, ref(roll) + mapOf("camera_id" to value(into.id), "shot_iso" to value(iso), "date" to value(LocalTime.text(at))) + back(into))
    fun finish(roll: Roll, at: LocalDateTime) = add(Kind.FINISH, ref(roll) + mapOf("date" to value(LocalTime.text(at))))

    /** Changes where rolls are kept or when they expire. Rolls that already match are left alone. */
    fun restock(rolls: List<Roll>, storage: String?, expires: String?) {
        for (r in rolls) {
            val f = buildMap {
                if (storage != r.storage) put("storage", value(storage))
                if (expires != r.expiresOn) put("expires_on", value(expires))
            }
            if (f.isNotEmpty()) add(Kind.STOCK, ref(r) + f)
        }
    }

    /** Out of the camera. Unused film goes back into stock; a part-shot roll keeps its frames and waits to be loaded again. */
    fun unload(roll: Roll, unused: Boolean, storage: String?) =
        add(Kind.UNLOAD, ref(roll) + mapOf("to" to value(if (unused && roll.shots.isEmpty()) "in_stock" else "parked"), "storage" to value(storage)))
    fun reload(roll: Roll, into: Camera, at: LocalDateTime) =
        add(Kind.RELOAD, ref(roll) + mapOf("camera_id" to value(into.id), "date" to value(LocalTime.text(at))) + back(into))
    private fun back(camera: Camera): Fields = library.let { lib -> lib.camera(current(camera.id))?.let(lib::freeBack) }?.let { mapOf("back" to value(it)) } ?: emptyMap()

    fun setSerial(serial: String, kind: Gear, id: Int) = add(Kind.GEAR, mapOf("kind" to value(kind.key), "gear_id" to value(id), "serial" to value(serial)))
    fun setArchived(on: Boolean, kind: Gear, id: Int) = add(Kind.GEAR, mapOf("kind" to value(kind.key), "gear_id" to value(id), "archived" to value(if (on) 1 else 0)))

    fun remove(rolls: List<Roll>) { for (r in rolls) add(Kind.REMOVE, ref(r)) }

    /** [day] is yyyy-MM-dd. A lab of "home" means developed at home. */
    fun sendToLab(roll: Roll, lab: String?, day: String) =
        add(Kind.STATUS, ref(roll) + mapOf("to" to value("at_lab"), "date" to value(day), "lab" to value(lab)))
    fun developed(roll: Roll, lab: String?, cents: Int?, day: String) =
        add(Kind.STATUS, ref(roll) + mapOf("to" to value("developed"), "date" to value(day), "lab" to value(lab)) + (cents?.let { mapOf("dev_cost_cents" to value(it)) } ?: emptyMap()))

    /** Without a computer the roll stays here. A computer keeps it with its scans, so it leaves the phone at the next sync. */
    fun scanned(roll: Roll, day: String) = add(Kind.STATUS, ref(roll) + mapOf("to" to value("scanned"), "date" to value(day)))

    /** One tap, one frame. [set] holds what the user chose for this shot; the rest is carried over and marked as assumed. */
    fun quickShot(rollId: Int, set: Fields = emptyMap(), at: LocalDateTime, lat: Double? = null, lng: Double? = null): Frame? {
        val lib = library
        val roll = lib.loaded.firstOrNull { it.id == current(rollId) } ?: return null
        val c = carried(roll, lib)
        val before: Fields = mapOf("lens_id" to value(c.lensId), "aperture" to value(c.aperture), "shutter" to value(c.shutter))
        val assumed = before.keys.filter { it !in set && before[it] != JsonNull }
        val id = Ids.make()
        val on = extrasOn(roll, lib)?.let { mapOf("filter" to value(it)) } ?: emptyMap() // put on by the user, so it isn't a guess
        var f = before + on + set + mapOf(
            "assumed" to value(assumed.joinToString(",")), "number" to value(roll.nextNumber), "taken_at" to value(LocalTime.text(at)), "client_id" to value(id),
        )
        if (lat != null && lng != null) f = f + mapOf("lat" to value(lat), "lng" to value(lng))
        add(Kind.FRAME, ref(roll) + f)
        return Frame(clientId = id, number = roll.nextNumber).with(f)
    }

    /** What's on the camera for the next shot. Like the lens, it follows the camera from one film back to another. */
    fun extrasOn(roll: Roll, lib: Library = library): String? {
        val other = usedSince(roll, lib)
        return Extras.staying((other ?: roll).shots.lastOrNull()?.filter, extras)
    }

    /** False when there's one with that name. */
    fun add(e: Extra): Boolean {
        val name = Extras.clean(e.name)
        if (name.isEmpty() || extras.any { it.matches(name) }) return false
        extras = extras + e.copy(name = name)
        return true
    }
    fun change(e: Extra) { extras = extras.map { if (it.id == e.id) e else it } }
    fun remove(e: Extra) { extras = extras.filter { it.id != e.id } }

    /** Changes only [fields]. Setting a carried-over value confirms it. */
    fun edit(frame: Frame, roll: Roll, fields: Fields) {
        if (fields.isEmpty()) return
        var f = fields
        if ("assumed" !in f && frame.assumed != null) {
            val left = frame.assumed.split(",").filter { it !in fields }.joinToString(",")
            if (left != frame.assumed) f = f + ("assumed" to value(left))
        }
        add(Kind.FRAME, ref(roll) + mapOf("number" to value(frame.number)) + f + ("client_id" to value(frame.clientId)))
    }

    /** Returns the photo file to delete, if there was one. */
    fun delete(frame: Frame, roll: Roll): String? {
        add(Kind.DELETE_FRAME, ref(roll) + mapOf("client_id" to value(frame.clientId), "frame_id" to value(frame.id)))
        val file = photos[frame.clientId]?.file
        photos = photos - frame.clientId
        return file
    }

    /** Adds an exposure to a frame that has one already, or changes it. */
    fun save(e: ExtraExposure, frame: Frame, roll: Roll, at: LocalDateTime? = null) =
        add(Kind.EXPOSURE, ref(roll) + e.fields + ("number" to value(frame.number)) + (at?.let { mapOf("taken_at" to value(LocalTime.text(it))) } ?: emptyMap()))
    fun delete(e: ExtraExposure, frame: Frame, roll: Roll) =
        add(Kind.DELETE_EXPOSURE, ref(roll) + mapOf("client_id" to value(e.clientId), "number" to value(frame.number)))

    /** With [own], the rolls can be used at once. An older computer has to give them their ids first. */
    fun purchase(box: Barcode?, stockId: Int, format: String, exposures: Int?, boxes: Int, pack: Int, expires: String?, storage: String? = null, cents: Int? = null, own: Boolean = false, at: LocalDateTime) {
        val f = buildMap {
            put("stock_id", value(stockId))
            put("format", value(format))
            put("exposures", value(exposures))
            put("qty", value(boxes * pack))
            put("purchased_on", value(LocalTime.text(at).take(10)))
            put("expires_on", value(expires))
            if (box != null) { put("barcode", value(box.code)); put("pack", value(pack)) }
            if (storage != null) put("storage", value(storage))
            if (cents != null) put("unit_price_cents", value(cents))
        }
        if (own) purchaseOwn(f) else add(Kind.PURCHASE, f)
    }

    /** Returns the replaced photo file, if there was one. */
    fun setPhoto(file: String, clientId: String): String? {
        val old = photos[clientId]?.file
        photos = photos + (clientId to Photo(file))
        return old
    }

    // Syncing

    /** The next changes to send, oldest first. Several rounds may be needed. */
    fun outgoing(limit: Int = 200): List<Change> = addressed(waiting, limit)

    fun received(results: List<PushResult>) {
        for (r in results) {
            val sent = changes.firstOrNull { it.id == r.id } ?: continue
            val adds = sent.kind == Kind.ADD || sent.kind == Kind.ROLL
            if (!r.ok || (adds && r.made == null)) {
                changes = changes.map { if (it.id == sent.id) it.copy(error = r.error ?: "Your computer didn't accept this") else it }
                continue
            }
            changes = changes.filter { it.id != sent.id }
            synced = apply(sent, synced) // so nothing disappears before the fresh copy arrives
            val own = sent.fields.int("own_id")
            if (adds && own != null && r.made != null) settle(own, r.made)
            // The computer already knew this frame under another id: follow it in what's left to send.
            val old = sent.fields.text("client_id")
            val new = r.clientId
            if (old != null && new != null && new != old) {
                changes = changes.map { if (it.fields.text("client_id") == old) it.copy(fields = it.fields + ("client_id" to value(new))) else it }
                synced = synced.eachRoll { roll -> roll.copy(frames = roll.frames?.map { if (it.clientId == old) it.copy(clientId = new) else it }) }
                photos[old]?.let { photos = photos - old + (new to it) }
            }
        }
    }
    fun uploaded(clientId: String, file: String) {
        val p = photos[clientId] ?: return
        if (p.file == file) photos = photos + (clientId to p.copy(uploaded = true)) // or it was replaced while it was being sent
    }
    fun refusedPhoto(clientId: String, error: String) { photos[clientId]?.let { photos = photos + (clientId to it.copy(error = error)) } }

    /** A fresh copy from the computer. Returns the files of sent photos whose rolls are finished. */
    fun refresh(lib: Library, at: Instant): List<String> {
        val own = ownThings
        // Desktop 1.3.0 and earlier don't send the frames of finished rolls, so keep the ones that are here.
        val frames = synced.shot.filter { it.frames != null }.associate { it.id to it.frames }
        synced = lib.copy(developing = lib.developing?.map { if (it.frames == null) it.copy(frames = frames[it.id]) else it })
        syncedAt = at.toEpochMilli()
        keep(own)
        if (lib.adds != null) offer()
        val shown = library.shot.flatMap { r -> r.shots.map { it.clientId } }.toSet()
        val old = photos.filter { it.value.uploaded && it.key !in shown }
        photos = photos - old.keys
        return old.values.map { it.file }.sorted()
    }

    internal fun forgetRelay() { synced = synced.copy(relay = null) }

    fun retry() {
        changes = changes.map { it.copy(error = null) }
        photos = photos.mapValues { it.value.copy(error = null) }
    }
    /** Drops refused changes for good. Returns the photo files to delete. */
    fun discardRefused(): List<String> {
        changes = changes.filter { it.error == null }
        val bad = photos.filter { it.value.error != null }
        photos = photos - bad.keys
        return bad.values.map { it.file }.sorted()
    }

    companion object {
        /**
         * What the next frame starts from: the frame before it, or the camera's usual lens.
         * The lens is on the camera, so a shot since then on another film back decides it.
         */
        fun carried(roll: Roll, lib: Library): Exposure {
            val camera = lib.camera(roll.cameraId)
            val last = roll.shots.lastOrNull()
            val out = if (last != null) Exposure(last.lensId, last.aperture, last.shutter) else Exposure(lensId = lib.lens(camera?.defaultLensId)?.takeIf { !it.isArchived }?.id)
            val lens = usedSince(roll, lib)?.shots?.last()?.lensId
            return if (lens != null) out.copy(lensId = lens) else out
        }

        /** Another film back in the same camera, if that has the latest shot. */
        private fun usedSince(roll: Roll, lib: Library): Roll? =
            lib.camera(roll.cameraId)?.takeIf { it.takesBacks }?.let(lib::rollsIn)?.filter { it.id != roll.id && it.shots.isNotEmpty() }?.maxByOrNull { it.used }
                ?.takeIf { roll.shots.isEmpty() || it.used > roll.used }

        /** Letters for what's in a camera already, the one used longest ago first. */
        private fun Library.lettered(cameraId: Int?): Library {
            val camera = camera(cameraId) ?: return this
            return loaded.filter { it.cameraId == cameraId }.sortedBy { it.used }.fold(this) { lib, r ->
                val back = lib.freeBack(camera, r.id, r.back)
                lib.copy(loaded = lib.loaded.map { if (it.id == r.id) it.copy(back = back) else it })
            }
        }

        internal fun apply(c: Change, lib: Library): Library {
            val f = c.fields
            val id = f.int("roll_id")
            return when (c.kind) {
                Kind.LOAD -> {
                    val r = lib.inStock.firstOrNull { it.id == id } ?: return lib
                    val camera = f.int("camera_id")
                    val back = lib.camera(camera)?.let { lib.freeBack(it, want = f.text("back")) }
                    val loaded = r.copy(back = back, status = "loaded", cameraId = camera, shotIso = f.int("shot_iso") ?: r.boxIso, loadedOn = f.text("date"), logMode = lib.camera(camera)?.logMode ?: r.logMode, frames = emptyList())
                    lib.copy(inStock = lib.inStock - r, loaded = listOf(loaded) + lib.loaded)
                }
                Kind.FINISH -> {
                    val r = lib.loaded.firstOrNull { it.id == id } ?: return lib
                    lib.copy(loaded = lib.loaded - r, developing = lib.developing?.plus(r.copy(status = "exposed", finishedOn = f.text("date"))))
                }
                Kind.UNLOAD -> {
                    val r = lib.loaded.firstOrNull { it.id == id } ?: return lib
                    val left = lib.copy(loaded = lib.loaded - r)
                    val segments = if (r.id < 0 && r.segments == null && r.cameraId != null) listOf(Segment(r.cameraId, 1)) else r.segments
                    val out = r.copy(cameraId = null, back = null, storage = f.text("storage"), segments = segments)
                    if (f.text("to") == "in_stock") left.copy(inStock = lib.inStock + out.copy(status = "in_stock", loadedOn = null, shotIso = null, frames = null, segments = null))
                    else left.copy(parked = lib.parked?.let { listOf(out) + it })
                }
                Kind.RELOAD -> {
                    val r = lib.parked?.firstOrNull { it.id == id } ?: return lib
                    val camera = f.int("camera_id")
                    val segments = if (r.segments == null || camera == null) r.segments else {
                        val s = r.segments.filter { it.start < r.nextNumber }
                        if (s.lastOrNull()?.cameraId != camera) s + Segment(camera, r.nextNumber) else s
                    }
                    lib.copy(parked = lib.parked - r, loaded = listOf(r.copy(cameraId = camera, segments = segments, back = lib.camera(camera)?.let { lib.freeBack(it, want = f.text("back")) })) + lib.loaded)
                }
                Kind.GEAR -> {
                    val gear = f.int("gear_id")
                    when (f.text("kind")) {
                        "cameras" -> lib.copy(cameras = lib.cameras.map {
                            if (it.id != gear) it else it.copy(
                                archived = if ("archived" in f) f.int("archived") else it.archived, serial = if ("serial" in f) f.text("serial") else it.serial,
                                name = f.text("name") ?: it.name, format = f.text("format") ?: it.format, defaultLensId = if ("default_lens_id" in f) f.int("default_lens_id") else it.defaultLensId,
                                backs = if ("backs" in f) f.int("backs") else it.backs,
                            )
                        }).let { l -> if ("backs" in f) l.lettered(gear) else l }
                        "lenses" -> lib.copy(lenses = lib.lenses.map {
                            if (it.id != gear) it else it.copy(
                                archived = if ("archived" in f) f.int("archived") else it.archived, serial = if ("serial" in f) f.text("serial") else it.serial,
                                name = f.text("name") ?: it.name, maxAperture = f["max_aperture"].let { v -> if (v == null) it.maxAperture else v.asDouble },
                            )
                        })
                        else -> lib
                    }
                }
                Kind.STOCK -> lib.copy(inStock = lib.inStock.map {
                    if (it.id != id) it else it.copy(storage = if ("storage" in f) f.text("storage") else it.storage, expiresOn = if ("expires_on" in f) f.text("expires_on") else it.expiresOn)
                })
                Kind.REMOVE -> lib.copy(inStock = lib.inStock.filter { it.id != id }, developing = if (id != null && id < 0) lib.developing?.filter { it.id != id } else lib.developing)
                Kind.STATUS -> {
                    val to = f.text("to")
                    if (to == null || lib.developing?.none { it.id == id } != false) return lib
                    val lab = f.text("lab")
                    val day = f.text("date")
                    lib.copy(
                        labs = if (lab != null && lab != "home") listOf(lab) + (lib.labs ?: emptyList()).filter { it != lab } else lib.labs,
                        developing = lib.developing.map {
                            if (it.id != id) return@map it
                            val r = it.copy(status = to, lab = if ("lab" in f) lab else it.lab, devCostCents = if ("dev_cost_cents" in f) f.int("dev_cost_cents") else it.devCostCents)
                            when (to) { "at_lab" -> r.copy(sentOn = day); "scanned" -> r.copy(scannedOn = day); else -> r.copy(returnedOn = day) }
                        },
                    )
                }
                Kind.FRAME -> {
                    val cid = f.text("client_id") ?: return lib
                    change(id, lib) { r ->
                        // By number too, for one that was also logged on the computer.
                        val at = r.shots.indexOfFirst { it.clientId == cid }.takeIf { it >= 0 } ?: r.shots.indexOfFirst { it.number == f.int("number") }
                        val n = f.int("number")
                        val shots = if (at >= 0) r.shots.mapIndexed { i, s -> if (i == at) s.with(f) else s } else if (n != null) r.shots + Frame(clientId = cid, number = n).with(f) else r.shots
                        r.copy(frames = shots.sortedBy { it.number })
                    }
                }
                Kind.DELETE_FRAME -> change(id, lib) { r -> r.copy(frames = r.frames?.filter { it.clientId != f.text("client_id") }) }
                Kind.EXPOSURE, Kind.DELETE_EXPOSURE -> {
                    val cid = f.text("client_id") ?: return lib
                    change(id, lib) { r ->
                        r.copy(frames = r.frames?.map { s ->
                            if (s.number != f.int("number")) return@map s
                            val all = s.exposures ?: emptyList()
                            val now = when {
                                c.kind == Kind.DELETE_EXPOSURE -> all.filter { it.clientId != cid }
                                all.any { it.clientId == cid } -> all.map { if (it.clientId == cid) it.with(f) else it }
                                else -> all + ExtraExposure(cid).with(f)
                            }
                            s.copy(exposures = now.ifEmpty { null })
                        })
                    }
                }
                Kind.ADD -> addItem(f, lib)
                Kind.ROLL -> addRoll(f, lib)
                Kind.PURCHASE, Kind.BARCODE -> {
                    val b = Barcode(f.text("barcode") ?: return lib, f.int("stock_id") ?: return lib, f.text("format") ?: return lib, f.int("exposures"), f.int("pack") ?: 1)
                    lib.copy(barcodes = lib.barcodes.filter { it.code != b.code } + b)
                }
            }
        }

        /** Changes a roll in a camera, one that's part-shot or a finished one. */
        private fun change(id: Int?, lib: Library, body: (Roll) -> Roll): Library {
            fun List<Roll>.changed() = map { if (it.id == id) body(it) else it }
            return when {
                lib.loaded.any { it.id == id } -> lib.copy(loaded = lib.loaded.changed())
                lib.parked?.any { it.id == id } == true -> lib.copy(parked = lib.parked.changed())
                lib.developing?.any { it.id == id && it.frames != null } == true -> lib.copy(developing = lib.developing.changed())
                else -> lib
            }
        }
    }
}
