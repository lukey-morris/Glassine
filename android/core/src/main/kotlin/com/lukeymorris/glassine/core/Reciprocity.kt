package com.lukeymorris.glassine.core

import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.round

/** How much more light a film needs in a long exposure, from its maker's own data sheet. The same figures as ios/Core's Reciprocity.swift. */
object Reciprocity {
    sealed interface Answer {
        /** The metered time is right. */
        data object AsMetered : Answer
        /** Leave the shutter open for this many seconds. */
        data class Time(val seconds: Double) : Answer
        /** Keep the time and open the lens, with a colour filter if the maker lists one. 0 stops means only the filter. */
        data class Open(val stops: Double, val filter: String?) : Answer
        /** Longer than the maker recommends. */
        data object TooLong : Answer
        /** The maker says to test it, or Glassine has no figures for this film. */
        data class Unknown(val testing: Boolean) : Answer
    }

    /** Who published the figures, and where. */
    class Film internal constructor(val maker: String, val sheet: String, internal val table: Table)

    internal sealed interface Table {
        /** The metered time to the power of p, above one second. */
        class Power(val p: Double) : Table
        /** Metered and corrected seconds. In between, the curve through them. */
        class Times(vararg val points: Pair<Double, Double>) : Table
        class Step(val upTo: Double, val stops: Double, val filter: String?)
        /** Nothing up to [none] seconds, then what's listed for the next time on the sheet. */
        class Stops(val none: Double, vararg val list: Step) : Table
        /** Nothing up to [none] seconds, and no figures after it. */
        class Test(val none: Double) : Table
    }

    /** By the names in films.txt. */
    val films: Map<String, Film> = buildMap {
        for ((name, p) in listOf(
            "Ilford SFX 200" to 1.43, "Ilford Pan F Plus" to 1.33, "Ilford Delta 100" to 1.26, "Ilford Delta 400" to 1.41, "Ilford Delta 3200" to 1.33, "Ilford FP4 Plus" to 1.26,
            "Ilford HP5 Plus" to 1.31, "Ilford XP2 Super" to 1.31, "Ilford Ortho Plus" to 1.25, "Kentmere Pan 100" to 1.26, "Kentmere Pan 400" to 1.30,
        )) put(name, Film("Ilford", "Film reciprocity failure compensation", Table.Power(p)))
        fun kodak(name: String, sheet: String, table: Table) = put("Kodak $name", Film("Kodak", sheet, table))
        for (name in listOf("Tri-X 320", "Tri-X 400")) kodak(name, "F-4017", Table.Times(1.0 to 2.0, 10.0 to 50.0, 100.0 to 1200.0))
        // One second is listed as a third of a stop.
        for ((name, last) in listOf("T-Max 100" to 200.0, "T-Max 400" to 300.0, "T-Max P3200" to 400.0)) kodak(name, "F-4016", Table.Times(1.0 to 1.26, 10.0 to 15.0, 100.0 to last))
        for ((name, sheet) in listOf("Portra 160" to "E-4051", "Portra 400" to "E-4050", "Portra 800" to "E-4040", "Ektar 100" to "E-4046", "Gold 200" to "E-7022", "UltraMax 400" to "E-7023")) kodak(name, sheet, Table.Test(1.0))
        kodak("Ektachrome E100", "E-4000", Table.Stops(10.0, Table.Step(120.0, 0.0, "CC10R")))
        fun fuji(name: String, table: Table) = put("Fujifilm $name", Film("Fujifilm", "Film data sheet", table))
        fuji("Velvia 50", Table.Stops(1.0, Table.Step(4.0, 1.0 / 3, "5M"), Table.Step(8.0, 0.5, "7.5M"), Table.Step(16.0, 2.0 / 3, "10M"), Table.Step(32.0, 1.0, "12.5M")))
        fuji("Provia 100F", Table.Stops(128.0, Table.Step(240.0, 1.0 / 3, "2.5G")))
        fuji("Neopan Acros 100 II", Table.Stops(119.0, Table.Step(1000.0, 0.5, null)))
        fun foma(iso: Int, one: Double, ten: Double, hundred: Double) = put("Foma Fomapan $iso", Film("Foma", "Film data sheet", Table.Times(1.0 to one, 10.0 to ten, 100.0 to hundred)))
        foma(100, 2.0, 80.0, 1600.0)
        foma(200, 3.0, 90.0, 1800.0)
        foma(400, 1.5, 60.0, 800.0)
    }

    /** For metered times of a second or more. */
    fun answer(film: String, metered: Double): Answer {
        if (metered < 1) return Answer.AsMetered
        return when (val table = films[film]?.table) {
            null -> Answer.Unknown(testing = false)
            is Table.Power -> if (metered <= 1) Answer.AsMetered else Answer.Time(rounded(metered.pow(table.p)))
            is Table.Times -> {
                val j = table.points.indexOfFirst { it.first >= metered }
                if (j < 0) return Answer.TooLong
                val b = table.points[j]
                if (b.first == metered) return Answer.Time(rounded(b.second))
                val a = table.points[j - 1]
                val k = ln(metered / a.first) / ln(b.first / a.first)
                Answer.Time(rounded(exp(ln(a.second) + k * ln(b.second / a.second))))
            }
            is Table.Stops -> if (metered <= table.none) Answer.AsMetered else table.list.firstOrNull { metered <= it.upTo }?.let { Answer.Open(it.stops, it.filter) } ?: Answer.TooLong
            is Table.Test -> if (metered <= table.none) Answer.AsMetered else Answer.Unknown(testing = true)
        }
    }

    /** To what a person can time: a tenth under 3 seconds, whole seconds up to a minute, then 5 and 30 seconds. */
    private fun rounded(s: Double): Double = when {
        s < 3 -> round(s * 10) / 10
        s < 60 -> round(s)
        s < 600 -> round(s / 5) * 5
        else -> round(s / 30) * 30
    }

    /** Times to choose from as the meter's reading. */
    val metered = listOf(1.0, 1.5, 2.0, 3.0, 4.0, 6.0, 8.0, 10.0, 12.0, 15.0, 20.0, 25.0, 30.0, 45.0, 60.0, 90.0, 120.0, 180.0, 240.0, 300.0, 480.0, 600.0, 900.0)

    /** Seconds from a shutter setting like "8", "1/4" or "2s". Null for B. */
    fun seconds(shutter: String?): Double? {
        val p = (shutter ?: "").trim(' ', '″', '"', 's', 'S').split("/").map { it.toDoubleOrNull()?.takeIf { n -> n > 0 } ?: return null }
        return when (p.size) { 1 -> p[0]; 2 -> p[0] / p[1]; else -> null }
    }
    /** As a frame keeps it: "15" or "1.5". */
    fun shutter(seconds: Double): String = plainNumber(seconds)
}
