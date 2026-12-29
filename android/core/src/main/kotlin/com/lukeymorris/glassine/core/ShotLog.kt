package com.lukeymorris.glassine.core

/**
 * The shot log as a spreadsheet: one line for every exposure. The desktop app writes the same columns (server/src/csv.js),
 * with the ones only it knows (rating, flag and scans) before the serial numbers. The iPhone app's is ios/Core's Csv.swift.
 */
object ShotLog {
    internal val columns = listOf(
        "Roll", "Film", "Film type", "Process", "Box ISO", "Shot at ISO", "Format", "Camera", "Lens", "Frame", "Exposure", "Taken",
        "Aperture", "Shutter", "Exposure compensation", "Exposure mode", "Focus distance (m)", "Filter", "Place", "Latitude", "Longitude", "Notes", "Carried over",
        "Loaded", "Finished", "Lab", "Sent to lab", "Developed", "Scanned", "Camera serial", "Lens serial",
    )
    private val types = mapOf("bw" to "Black and white", "colour_neg" to "Colour negative", "slide" to "Slide")
    private val formats = mapOf("sheet" to "Sheet", "half_frame" to "Half frame")
    private val modes = mapOf("manual" to "Manual", "program" to "Program", "aperture" to "Aperture priority", "shutter" to "Shutter priority")

    /** Every roll that has been in a camera, oldest first. */
    fun rolls(lib: Library): List<Roll> = lib.shot.sortedWith(compareBy({ it.loadedOn ?: "" }, { it.id }))

    /** A roll without frames still gets a line. */
    fun csv(rolls: List<Roll>, lib: Library): String {
        val lines = mutableListOf(columns)
        for (r in rolls) {
            val stock = lib.stocks.firstOrNull { it.id == r.stockId }
            val film = Film.all.firstOrNull { it.title == r.film }
            val about = listOf(r.code ?: "", words(r.film), types[stock?.type ?: film?.type] ?: "", stock?.process ?: film?.process ?: "", "${r.boxIso}", "${r.shotIso ?: r.boxIso}", words(formats[r.format] ?: r.format))
            val dates = listOf(day(r.loadedOn), day(r.finishedOn), if (r.lab == "home") "Home" else words(r.lab), day(r.sentOn), day(r.returnedOn), day(r.scannedOn))
            val usual = lib.camera(r.cameraId ?: r.segments?.lastOrNull()?.cameraId)
            if (r.shots.isEmpty()) lines += about + words(usual?.name) + List(15) { "" } + dates + words(usual?.serial) + ""
            for (f in r.shots) {
                val camera = lib.camera(r.cameraAt(f.number))
                val first = ExtraExposure(f.clientId, f.lensId, f.aperture, f.shutter, focus = f.focus, exposureMode = f.exposureMode, filter = f.filter, notes = f.notes)
                (listOf(first) + (f.exposures ?: emptyList())).forEachIndexed { i, e ->
                    // Frames without a lens of their own were shot with the camera's usual one.
                    val lens = lib.lens(e.lensId ?: f.lensId ?: camera?.defaultLensId)
                    val assumed = if (i == 0) (f.assumed ?: "").split(",").filter { it.isNotEmpty() }.joinToString(", ") { if (it == "lens_id") "lens" else it } else ""
                    lines += about + listOf(
                        words(camera?.name), words(lens?.name), "${f.number}", "${i + 1}", (f.takenAt ?: "").replace('T', ' ').take(16),
                        number(e.aperture), shutter(e.shutter), if (i == 0) number(f.exposureComp) else "", modes[e.exposureMode] ?: "", if (e.focus == "inf") "∞" else e.focus ?: "",
                        words(e.filter), words(f.location), number(f.lat), number(f.lng), words(e.notes), assumed,
                    ) + dates + words(camera?.serial) + words(lens?.serial)
                }
            }
        }
        // The mark at the start tells Excel the file is UTF-8, so names with accents survive.
        return "\uFEFF" + lines.joinToString("") { l -> l.joinToString(",", transform = ::cell) + "\r\n" }
    }

    /** With its unit, because a spreadsheet reads a bare 1/8 as the first of August. */
    private fun shutter(s: String?): String {
        var v = (s ?: "").trim()
        if (v.isNotEmpty() && v.last() in "″\"sS") v = v.dropLast(1).trim()
        return if (v.isNotEmpty() && v.all { it in "0123456789./" }) "$v s" else v
    }
    private fun number(n: Double?) = n?.let(::plainNumber) ?: ""
    private fun day(s: String?) = (s ?: "").take(10)
    /** Words someone typed. A spreadsheet would run a note that starts like a formula, such as "-1 stop". */
    private fun words(s: String?) = if (!s.isNullOrEmpty() && s[0] in "=+-@\t\r") "'$s" else s ?: ""
    private fun cell(s: String) = if (s.any { it in "\",\r\n" } || s != s.trim()) "\"${s.replace("\"", "\"\"")}\"" else s
}

/** "8" or "1.5", never "8.0". */
internal fun plainNumber(n: Double): String = java.math.BigDecimal.valueOf(n).stripTrailingZeros().toPlainString()
