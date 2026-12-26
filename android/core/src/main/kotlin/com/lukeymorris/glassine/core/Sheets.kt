package com.lukeymorris.glassine.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.Transient
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement

/** A roll with scans on the computer. */
@Serializable
data class SheetRoll(
    val id: Int,
    @SerialName("stock_id") val stockId: Int,
    val code: String? = null,
    val film: String,
    @SerialName("box_iso") val boxIso: Int,
    @SerialName("shot_iso") val shotIso: Int? = null,
    val format: String,
    val camera: String? = null,
    @SerialName("loaded_on") val loadedOn: String? = null,
    @SerialName("scanned_on") val scannedOn: String? = null,
    /** How many frames have a scan, and how many have marks. */
    val frames: Int = 0,
    val marked: Int = 0,
    /** For a film format of the user's own. */
    @SerialName("width_mm") val widthMm: Double? = null,
    @SerialName("height_mm") val heightMm: Double? = null,
)

/** A scanned frame, with its marks. */
@Serializable
data class SheetFrame(
    val id: Int,
    val number: Int,
    val aperture: Double? = null,
    val shutter: String? = null,
    val lens: String? = null,
    val notes: String? = null,
    val rating: Int? = null,
    /** 1 is a pick, -1 a reject. */
    val flag: Int? = null,
    @SerialName("scan_id") val scanId: Int,
    /** Changes when the scan's file does. null when the file is missing. */
    val version: String? = null,
    val marks: List<Mark> = emptyList(),
)

@Serializable
data class Sheet(val roll: SheetRoll, val frames: List<SheetFrame>)

/** A change to a frame on a contact sheet, waiting for the computer. */
@Serializable
data class SheetChange(
    val id: String = Ids.make(),
    /** marks or rate */
    val type: String,
    @SerialName("roll_id") val rollId: Int,
    @SerialName("stock_id") val stockId: Int,
    @SerialName("roll_code") val rollCode: String? = null,
    @SerialName("frame_id") val frameId: Int,
    /** The frame's number, for telling the user about it. */
    val number: Int = 0,
    val marks: List<Mark>? = null,
    /** When the marks were drawn, in milliseconds. */
    val at: Long? = null,
    val rating: Int? = null,
    val flag: Int? = null,
    /** Why the computer refused it. */
    val error: String? = null,
)

/**
 * Contact sheets on this tablet, and what was drawn on them that the computer doesn't have yet.
 * Kept apart from the notebook, so nothing here can touch shots that are waiting to sync.
 */
@Serializable
data class SheetBook(
    /** null until the computer has sent its list. */
    val rolls: List<SheetRoll>? = null,
    val changes: List<SheetChange> = emptyList(),
    /** The sheets that were opened. Each is saved in a file of its own. */
    @Transient val sheets: Map<Int, Sheet> = emptyMap(),
) {
    val waiting get() = changes.filter { it.error == null }
    val refused get() = changes.filter { it.error != null }

    fun frame(rollId: Int, frameId: Int?) = sheets[rollId]?.frames?.firstOrNull { it.id == frameId }

    /** The rolls that aren't on the computer's [list] any more, unless they have changes waiting. */
    fun gone(list: List<SheetRoll>): List<Int> = (rolls ?: emptyList()).map { it.id }.filter { id -> list.none { it.id == id } && changes.none { it.rollId == id } }
    /** The computer's list. */
    fun take(list: List<SheetRoll>) = copy(rolls = list, sheets = sheets - gone(list).toSet())

    /** A sheet from the computer or from this tablet's own copy. What's waiting here is newer. */
    fun take(sheet: Sheet): SheetBook {
        val mine = changes.filter { it.rollId == sheet.roll.id }
        val frames = sheet.frames.map { f ->
            mine.filter { it.frameId == f.id }.fold(f) { g, c -> g.copy(marks = c.marks ?: g.marks, rating = c.rating ?: g.rating, flag = c.flag ?: g.flag) }
        }
        return copy(sheets = sheets + (sheet.roll.id to sheet.copy(frames = frames)))
    }

    /** Replaces a frame's marks. Only the last change to a frame is sent. [at] is in milliseconds. */
    fun mark(rollId: Int, frameId: Int, marks: List<Mark>, at: Long) = edit("marks", rollId, frameId, { it.copy(marks = marks) }) { it.copy(marks = marks, at = at) }
    fun rate(rollId: Int, frameId: Int, stars: Int) = edit("rate", rollId, frameId, { it.copy(rating = stars) }) { it.copy(rating = stars) }
    fun flag(rollId: Int, frameId: Int, flag: Int) = edit("rate", rollId, frameId, { it.copy(flag = flag) }) { it.copy(flag = flag) }

    private fun edit(type: String, rollId: Int, frameId: Int, show: (SheetFrame) -> SheetFrame, send: (SheetChange) -> SheetChange): SheetBook {
        val sheet = sheets[rollId] ?: return this
        val frame = frame(rollId, frameId) ?: return this
        val old = changes.firstOrNull { it.type == type && it.rollId == rollId && it.frameId == frameId }
        // A new id each time, so an answer about an earlier version doesn't count for this one.
        val c = send((old ?: SheetChange(type = type, rollId = rollId, stockId = sheet.roll.stockId, rollCode = sheet.roll.code, frameId = frameId, number = frame.number)).copy(id = Ids.make(), error = null))
        return copy(changes = changes.filter { it !== old } + c, sheets = sheets + (rollId to sheet.copy(frames = sheet.frames.map { if (it.id == frameId) show(it) else it })))
    }

    /** The next changes to send. Few at a time, as marks can be large and the computer takes up to 2 MB. */
    fun outgoing(): List<SheetChange> {
        var points = 0
        return waiting.take(100).withIndex().takeWhile { (i, c) ->
            points += c.marks?.sumOf { it.points.size } ?: 0
            i == 0 || points < 30000
        }.map { it.value }
    }
    fun received(results: List<PushResult>): SheetBook {
        val answers = results.associateBy { it.id }
        return copy(changes = changes.mapNotNull { c ->
            val r = answers[c.id]
            if (r == null) c else if (r.ok) null else c.copy(error = r.error ?: "Your computer didn't accept this")
        })
    }
    fun retry() = copy(changes = changes.map { it.copy(error = null) })
    fun discardRefused() = copy(changes = waiting)

    companion object {
        fun message(changes: List<SheetChange>): String = Wire.json.encodeToString(JsonObject.serializer(), JsonObject(mapOf("ops" to Wire.json.encodeToJsonElement(changes))))
    }
}
