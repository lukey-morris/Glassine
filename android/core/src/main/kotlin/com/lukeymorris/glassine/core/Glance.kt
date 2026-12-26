package com.lukeymorris.glassine.core

/** What the widget, the Quick Settings tile and the shortcut show of a loaded roll. */
data class GlanceRoll(
    val id: Int, val cameraId: Int, val camera: String, val film: String, val shots: Int, val exposures: Int?,
    /** What the next shot carries over. */
    val aperture: Double?, val shutter: String?, val lens: String?,
)

/** The rolls that can be logged from outside the app, the one used last first. */
val Library.glance: List<GlanceRoll>
    get() {
        fun used(r: Roll) = maxOf(r.shots.mapNotNull { it.takenAt }.maxOrNull() ?: "", r.loadedOn ?: "").replace(' ', 'T')
        return loaded.filter { it.logMode != "roll_only" }.mapNotNull { r -> camera(r.cameraId)?.let { r to it } }.sortedByDescending { used(it.first) }.map { (r, c) ->
            val next = Notebook.carried(r, this)
            GlanceRoll(r.id, c.id, title(c), r.film, r.nextNumber - 1, r.exposures, next.aperture, next.shutter, lens(next.lensId)?.name)
        }
    }
