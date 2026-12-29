package com.lukeymorris.glassine.core

/** What the widget, the Quick Settings tile and the shortcut show of a loaded roll. */
data class GlanceRoll(
    val id: Int, val cameraId: Int, val camera: String, val film: String, val shots: Int, val exposures: Int?,
    /** What the next shot carries over. */
    val aperture: Double?, val shutter: String?, val lens: String?,
    /** The film back it's in, when the camera takes them. */
    val back: String? = null,
) {
    /** "Hasselblad 500C/M, back B" */
    val place get() = if (back == null) camera else "$camera, back $back"
}

/** The rolls that can be logged from outside the app, the one used last first. */
val Library.glance: List<GlanceRoll>
    get() {
        return loaded.filter { it.logMode != "roll_only" }.mapNotNull { r -> camera(r.cameraId)?.let { r to it } }.sortedByDescending { it.first.used }.map { (r, c) ->
            val next = Notebook.carried(r, this)
            GlanceRoll(r.id, c.id, title(c), r.film, r.nextNumber - 1, r.exposures, next.aperture, next.shutter, lens(next.lensId)?.name, r.back)
        }
    }
