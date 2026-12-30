package com.lukeymorris.glassine.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.LocalDateTime

// Anything added to these needs a default. The phone reads back copies saved by earlier versions, and one it
// can't read may hold unsent shots.

@Serializable
data class Camera(
    val id: Int,
    val name: String,
    val format: String,
    @SerialName("default_lens_id") val defaultLensId: Int? = null,
    @SerialName("log_mode") val logMode: String = "frames",
    val serial: String? = null,
    val archived: Int? = null,
    /** 1 when it takes film backs, so it can hold more than one roll. */
    val backs: Int? = null,
) {
    val isArchived get() = archived == 1
    val takesBacks get() = backs == 1
}

@Serializable
data class Lens(
    val id: Int,
    val name: String,
    @SerialName("max_aperture") val maxAperture: Double? = null,
    /** The lens's own stops, like "2,2.9,4.5", when it doesn't have the usual ones. */
    val apertures: String? = null,
    val serial: String? = null,
    val archived: Int? = null,
) {
    val isArchived get() = archived == 1
}

/** A film format the user added on the computer, like Minox. */
@Serializable
data class FilmFormat(val name: String, val exposures: Int? = null)

@Serializable
data class Stock(
    val id: Int,
    val name: String,
    @SerialName("box_iso") val boxIso: Int,
    // Only for films added on the phone.
    val manufacturer: String? = null,
    val type: String? = null,
    val process: String? = null,
)

@Serializable
data class Barcode(val code: String, @SerialName("stock_id") val stockId: Int, val format: String, val exposures: Int? = null, val pack: Int = 1)

/** A second or later exposure on the same frame. */
@Serializable
data class ExtraExposure(
    @SerialName("client_id") val clientId: String,
    @SerialName("lens_id") val lensId: Int? = null,
    val aperture: Double? = null,
    val shutter: String? = null,
    val focus: String? = null,
    @SerialName("exposure_mode") val exposureMode: String? = null,
    val filter: String? = null,
    val notes: String? = null,
) {
    internal val fields: Fields
        get() = mapOf(
            "client_id" to value(clientId), "lens_id" to value(lensId), "aperture" to value(aperture), "shutter" to value(shutter),
            "focus" to value(focus), "exposure_mode" to value(exposureMode), "filter" to value(filter), "notes" to value(notes),
        )

    internal fun with(f: Fields) = copy(
        lensId = if ("lens_id" in f) f.int("lens_id") else lensId,
        aperture = f["aperture"].let { if (it == null) aperture else it.asDouble },
        shutter = if ("shutter" in f) f.text("shutter") else shutter,
        focus = if ("focus" in f) f.text("focus") else focus,
        exposureMode = if ("exposure_mode" in f) f.text("exposure_mode") else exposureMode,
        filter = if ("filter" in f) f.text("filter") else filter,
        notes = if ("notes" in f) f.text("notes") else notes,
    )
}

@Serializable
data class Frame(
    /** The row on the computer, once it has one. */
    val id: Int? = null,
    /** Frames logged on the computer may come without one. See [Library.tidied]. */
    @SerialName("client_id") val clientId: String = "",
    val number: Int,
    @SerialName("lens_id") val lensId: Int? = null,
    val aperture: Double? = null,
    val shutter: String? = null,
    @SerialName("exposure_comp") val exposureComp: Double? = null,
    @SerialName("taken_at") val takenAt: String? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    /** A place name typed on the computer. */
    val location: String? = null,
    /** 1 when the point is the middle of that place, not where the camera was. */
    @SerialName("place_point") val placePoint: Int? = null,
    val filter: String? = null,
    val notes: String? = null,
    /** Carried-over fields nobody has confirmed, e.g. "aperture,shutter". */
    val assumed: String? = null,
    @SerialName("has_photo") val hasPhoto: Int = 0,
    /** Metres as text, or "inf". */
    val focus: String? = null,
    @SerialName("exposure_mode") val exposureMode: String? = null,
    val exposures: List<ExtraExposure>? = null,
) {
    fun isAssumed(field: String) = assumed?.split(",")?.contains(field) ?: false

    /** Everything about the frame that's sent. */
    internal val fields: Fields
        get() = mapOf(
            "client_id" to value(clientId), "number" to value(number), "lens_id" to value(lensId), "aperture" to value(aperture), "shutter" to value(shutter),
            "exposure_comp" to value(exposureComp), "taken_at" to value(takenAt), "lat" to value(lat), "lng" to value(lng), "filter" to value(filter),
            "notes" to value(notes), "assumed" to value(assumed), "focus" to value(focus), "exposure_mode" to value(exposureMode),
        )

    /** Sets the fields that are present, leaving the rest alone. */
    internal fun with(f: Fields) = copy(
        number = f.int("number") ?: number,
        lensId = if ("lens_id" in f) f.int("lens_id") else lensId,
        aperture = f["aperture"].let { if (it == null) aperture else it.asDouble },
        shutter = if ("shutter" in f) f.text("shutter") else shutter,
        exposureComp = f["exposure_comp"].let { if (it == null) exposureComp else it.asDouble },
        takenAt = if ("taken_at" in f) f.text("taken_at") else takenAt,
        lat = f["lat"].let { if (it == null) lat else it.asDouble },
        lng = f["lng"].let { if (it == null) lng else it.asDouble },
        placePoint = if ("lat" in f) null else placePoint,
        filter = if ("filter" in f) f.text("filter") else filter,
        notes = if ("notes" in f) f.text("notes") else notes,
        focus = if ("focus" in f) f.text("focus") else focus,
        exposureMode = if ("exposure_mode" in f) f.text("exposure_mode") else exposureMode,
        assumed = if ("assumed" in f) f.text("assumed") else assumed,
    )
}

/** The camera that took over a roll, from which frame. */
@Serializable
data class Segment(@SerialName("camera_id") val cameraId: Int, val start: Int) {
    companion object {
        fun text(all: List<Segment>) = all.joinToString(",") { "${it.cameraId}:${it.start}" }
        fun parse(text: String?): List<Segment>? = text?.split(",")?.mapNotNull { s ->
            val p = s.split(":").mapNotNull { it.toIntOrNull() }
            if (p.size == 2) Segment(p[0], p[1]) else null
        }
    }
}

@Serializable
data class Roll(
    val id: Int,
    val code: String? = null,
    @SerialName("stock_id") val stockId: Int,
    val film: String,
    @SerialName("box_iso") val boxIso: Int,
    val format: String,
    val exposures: Int? = null,
    val status: String,
    @SerialName("camera_id") val cameraId: Int? = null,
    @SerialName("shot_iso") val shotIso: Int? = null,
    @SerialName("loaded_on") val loadedOn: String? = null,
    @SerialName("expires_on") val expiresOn: String? = null,
    @SerialName("log_mode") val logMode: String = "frames",
    val storage: String? = null,
    val lab: String? = null,
    @SerialName("finished_on") val finishedOn: String? = null,
    @SerialName("sent_on") val sentOn: String? = null,
    @SerialName("returned_on") val returnedOn: String? = null,
    val frames: List<Frame>? = null,
    // Only for rolls added on the phone, until the computer has them.
    @SerialName("purchased_on") val purchasedOn: String? = null,
    @SerialName("price_cents") val priceCents: Int? = null,
    @SerialName("dev_cost_cents") val devCostCents: Int? = null,
    @SerialName("scanned_on") val scannedOn: String? = null,
    /** Set once the roll has been taken out part-shot. */
    val segments: List<Segment>? = null,
    /** The film back it's in, "A" or "B", in a camera that takes them. */
    val back: String? = null,
    /** Frames that were renumbered because two devices logged the same number, like "4,5". Until the user has looked. */
    val check: String? = null,
) {
    val shots get() = frames ?: emptyList()
    /** Where the time of a frame without one starts: its own day if that's known, else the frame before it, else when the roll was loaded. */
    fun likelyTime(of: Frame, now: LocalDateTime): LocalDateTime {
        val before = shots.lastOrNull { it.number < of.number && LocalTime.parse(it.takenAt) != null }?.takenAt
        return LocalTime.parse(of.takenAt?.let { it.take(10) + "T12:00:00" }) ?: LocalTime.parse(before) ?: LocalTime.parse(loadedOn) ?: now
    }
    /** When it was last shot, or loaded. */
    internal val used get() = maxOf(shots.mapNotNull { it.takenAt }.maxOrNull() ?: "", loadedOn ?: "").replace(' ', 'T')
    val nextNumber get() = (shots.maxOfOrNull { it.number } ?: 0) + 1

    internal val shotDay get() = loadedOn ?: finishedOn ?: sentOn ?: returnedOn ?: purchasedOn ?: ""
    /** Every camera it was in. */
    internal val cameraIds get() = ((segments?.map { it.cameraId } ?: emptyList()) + listOfNotNull(cameraId)).toSet()
    internal fun cameraAt(number: Int) = segments?.lastOrNull { it.start <= number }?.cameraId ?: cameraId
}

enum class Gear(val key: String) { CAMERAS("cameras"), LENSES("lenses") }

/** What the computer knew at the last sync. */
@Serializable
data class Library(
    val cameras: List<Camera> = emptyList(),
    val lenses: List<Lens> = emptyList(),
    val stocks: List<Stock> = emptyList(),
    val barcodes: List<Barcode> = emptyList(),
    val loaded: List<Roll> = emptyList(),
    @SerialName("in_stock") val inStock: List<Roll> = emptyList(),
    // Null when the computer is on a version before 0.5.0.
    /** Part-shot rolls taken out to finish later. */
    val parked: List<Roll>? = null,
    /** Finished, but not scanned yet. */
    val developing: List<Roll>? = null,
    val labs: List<String>? = null,
    val low: List<LowStock>? = null,
    val stats: List<Stats>? = null,
    /** The formats added on the computer. */
    val formats: List<FilmFormat>? = null,
    /** Set while cloud sync is on. */
    val relay: Relay? = null,
    /** The computer's clock when it made this copy, in milliseconds. */
    val at: Double? = null,
    /** Set when the computer takes cameras, lenses and film added on the phone. */
    val adds: Int? = null,
    /** Set when the computer sends contact sheets. */
    val sheets: Int? = null,
    /** Set when the computer takes more than one roll in a camera with film backs. */
    val backs: Int? = null,
) {
    /** Rolls that have been in a camera. */
    internal val shot get() = loaded + (parked ?: emptyList()) + (developing ?: emptyList())

    /** A roll wherever it is: in a camera, part-shot, in stock or finished. */
    fun roll(id: Int) = (shot + inStock).firstOrNull { it.id == id }

    /** Whether another camera or lens has this name, so it needs a serial number of its own to be told apart. */
    fun isTaken(kind: Gear, name: String, format: String?, serial: String?, except: Int? = null): Boolean {
        fun same(a: String?, b: String?) = (a ?: "").equals(b ?: "", ignoreCase = true)
        return when (kind) {
            Gear.CAMERAS -> cameras.any { it.id != except && same(it.name, name) && it.format == format && same(it.serial, serial) }
            Gear.LENSES -> lenses.any { it.id != except && same(it.name, name) && same(it.serial, serial) }
        }
    }

    /** Whether the computer keeps focus distance, exposure mode and extra exposures. An older one would drop them without saying so. */
    val canLogDetails get() = formats != null

    /** Whether the computer understands moving stock, following rolls to the lab, and prices. */
    val canManageStock get() = developing != null

    fun camera(id: Int?) = cameras.firstOrNull { it.id == id }
    fun lens(id: Int?) = lenses.firstOrNull { it.id == id }
    /** What's in a camera: one roll, or one for each film back. */
    fun rollsIn(camera: Camera): List<Roll> {
        val all = loaded.filter { it.cameraId == camera.id }
        return if (camera.takesBacks) all.sortedWith(compareBy({ it.back ?: "~" }, { it.id })) else all
    }
    /** The roll in a camera. With film backs, the one used last. */
    fun rollIn(camera: Camera): Roll? = if (camera.takesBacks) rollsIn(camera).maxByOrNull { it.used } else loaded.firstOrNull { it.cameraId == camera.id }

    /** Whether film backs can be turned on. An older computer would refuse the second roll. */
    val canUseBacks get() = adds == null || backs != null

    /** The letter for a roll going into a camera: the one asked for if it's free, else the first that is. Null for a camera without film backs. */
    fun freeBack(camera: Camera, roll: Int? = null, want: String? = null): String? {
        if (!camera.takesBacks) return null
        val used = rollsIn(camera).filter { it.id != roll }.mapNotNull { it.back }
        return if (want != null && want !in used) want else ('A'..'Z').map { "$it" }.firstOrNull { it !in used }
    }

    /** Gear to choose from: not archived, or already in use here. */
    val camerasInUse get() = cameras.filter { !it.isArchived || rollIn(it) != null }
    fun lensesInUse(including: Int? = null) = lenses.filter { !it.isArchived || it.id == including }
    /** The cameras a roll can go in: empty, or with film backs. */
    fun emptyCameras(roll: Roll) = cameras.filter { !it.isArchived && it.format == roll.format && (it.takesBacks || rollIn(it) == null) }

    /** The name, with the serial number when there are two of the same. */
    fun title(c: Camera) = title(c.name, c.serial, cameras.count { it.name == c.name })
    fun title(l: Lens) = title(l.name, l.serial, lenses.count { it.name == l.name })
    private fun title(name: String, serial: String?, twins: Int) = if (twins > 1 && serial != null) "$name ($serial)" else name

    /** Frames logged on the computer may have no client id. This one is stable, and the computer adopts it on the first edit. */
    internal fun tidied(): Library {
        fun tidy(rolls: List<Roll>) = rolls.map { r -> r.copy(frames = r.frames?.map { if (it.clientId.isEmpty()) it.copy(clientId = "mac-${it.id ?: 0}") else it }) }
        return copy(loaded = tidy(loaded), parked = parked?.let(::tidy), developing = developing?.let(::tidy))
    }

    /** Every list of rolls, changed the same way. */
    internal fun eachRoll(change: (Roll) -> Roll) =
        copy(loaded = loaded.map(change), inStock = inStock.map(change), parked = parked?.map(change), developing = developing?.map(change))
}
