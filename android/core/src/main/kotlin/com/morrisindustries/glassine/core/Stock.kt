package com.morrisindustries.glassine.core

import com.morrisindustries.glassine.core.Change.Kind
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.LocalDate
import kotlin.math.roundToInt

/** Rolls of one film and format. */
data class StockGroup(val lots: List<Lot>) {
    /** Rolls that are the same in every way that matters: exposures, expiry and where they're kept. */
    data class Lot(val rolls: List<Roll>) { val first get() = rolls[0] }

    val rolls get() = lots.flatMap { it.rolls }
    val first get() = lots[0].first
    val id get() = "${first.stockId}-${first.format}"
    val places get() = rolls.mapNotNull { it.storage }.distinct().sorted()

    companion object {
        /** By film name. Within a film, what expires first comes first and undated rolls come last. */
        fun all(rolls: List<Roll>): List<StockGroup> = rolls.groupBy { it.stockId to it.format }.values.map { mine ->
            StockGroup(mine.sortedWith(compareBy({ it.expiresOn ?: "9999" }, { it.id })).groupBy { Triple(it.expiresOn, it.storage, it.exposures) }.values.map(::Lot))
        }.sortedWith(compareBy({ it.first.film.lowercase() }, { it.first.format }))
    }
}

/** Film added on the phone that the computer hasn't received yet. It can't be moved or loaded until it has. */
data class Arriving(val id: String, val film: String, val format: String, val rolls: Int, val storage: String?)

val Notebook.arriving: List<Arriving>
    get() = waiting.filter { it.kind == Kind.PURCHASE }.map { c ->
        Arriving(c.id, synced.stocks.firstOrNull { it.id == c.fields.int("stock_id") }?.name ?: "Film", c.fields.text("format") ?: "", c.fields.int("qty") ?: 1, c.fields.text("storage"))
    }

enum class Expiry {
    EXPIRED, SOON, FINE;

    companion object {
        /** Dates are yyyy-MM-dd. Soon means within six months, as on the computer. */
        fun of(expires: String?, today: LocalDate): Expiry {
            val e = expires?.let { runCatching { LocalDate.parse(it.take(10)) }.getOrNull() } ?: return FINE
            return if (e < today) EXPIRED else if (e <= today.plusMonths(6)) SOON else FINE
        }
    }
}

object Cents {
    /** "14.50" or "14,5" as 1450. null for anything that isn't clearly a price. */
    fun parse(text: String): Int? {
        val m = Regex("""(\d{1,6})(\.(\d{0,2}))?""").matchEntire(text.filter { !it.isWhitespace() && it != '$' }.replace(',', '.')) ?: return null
        return m.groupValues[1].toInt() * 100 + m.groupValues[3].padEnd(2, '0').toInt()
    }
}

/** Film you use that's nearly gone, as the computer worked it out at the last sync. */
@Serializable
data class LowStock(@SerialName("stock_id") val stockId: Int, val stock: String, val format: String, val left: Int) {
    companion object {
        // Worked out on the phone while there's no computer to do it. The same rules as server/src/routes/insights.js.
        fun all(lib: Library, today: LocalDate = LocalDate.now(), limit: Int = 2): List<LowStock> {
            val yearAgo = today.minusYears(1).toString()
            return (lib.shot + lib.inStock).groupBy { it.stockId to it.format }.values.mapNotNull { mine ->
                val left = mine.count { it.status == "in_stock" }
                val used = mine.filter { it.status != "in_stock" }
                if (left > limit || used.isEmpty() || (left == 0 && (used.size < 2 || used.none { it.shotDay >= yearAgo }))) null
                else LowStock(mine[0].stockId, mine[0].film, mine[0].format, left)
            }.sortedWith(compareBy({ it.left }, { it.stock.lowercase() }, { it.format }))
        }
    }
}

/** One year, or every year together when [year] is null. Worked out by the computer, so it covers all rolls, not only those on the phone. */
@Serializable
data class Stats(
    val year: String? = null,
    val months: List<Month>? = null,
    val totals: Totals,
    val films: List<Count> = emptyList(),
    val cameras: List<Count> = emptyList(),
    val lenses: List<Count> = emptyList(),
) {
    @Serializable
    data class Totals(val rolls: Int, val frames: Int, @SerialName("cost_cents") val costCents: Int, @SerialName("cost_per_frame_cents") val costPerFrameCents: Int? = null)
    @Serializable
    data class Month(val month: Int, val rolls: Int, val frames: Int)
    @Serializable
    data class Count(val id: Int, val name: String? = null, val count: Int)

    val id get() = year ?: "all"

    companion object {
        /** Every year that has rolls, newest first, then all of them together. */
        fun all(lib: Library): List<Stats> {
            if (lib.shot.isEmpty()) return emptyList()
            val byYear = lib.shot.groupBy { it.shotDay.take(4) }.filterKeys { it.isNotEmpty() }
            return byYear.keys.sortedDescending().map { summary(byYear.getValue(it), it, lib) } + summary(lib.shot, null, lib)
        }

        private fun summary(rolls: List<Roll>, year: String?, lib: Library): Stats {
            var cents = 0
            var priced = 0
            var pricedFrames = 0
            for (r in rolls) {
                if (r.priceCents == null && r.devCostCents == null) continue
                val cost = (r.priceCents ?: 0) + (r.devCostCents ?: 0)
                val n = r.shots.size.takeIf { it > 0 } ?: r.exposures ?: 0
                cents += cost
                if (r.status != "loaded" && n > 0) { priced += cost; pricedFrames += n } // one still in the camera would look far too dear
            }
            fun top(ids: List<Int>, name: (Int) -> String?) = ids.groupingBy { it }.eachCount().map { Count(it.key, name(it.key), it.value) }
                .sortedWith(compareByDescending<Count> { it.count }.thenBy { it.name ?: "" }).take(10)
            return Stats(
                year = year,
                months = if (year == null) null else (1..12).map { m ->
                    val mine = rolls.filter { it.shotDay.drop(5).take(2).toIntOrNull() == m }
                    Month(m, mine.size, mine.sumOf { it.shots.size })
                },
                totals = Totals(rolls.size, rolls.sumOf { it.shots.size }, cents, if (pricedFrames > 0) (priced.toDouble() / pricedFrames).roundToInt() else null),
                films = top(rolls.map { it.stockId }) { id -> lib.stocks.firstOrNull { it.id == id }?.name },
                cameras = top(rolls.flatMap { it.cameraIds }) { lib.camera(it)?.name },
                lenses = top(rolls.flatMap { r -> r.shots.mapNotNull { it.lensId ?: lib.camera(r.cameraAt(it.number))?.defaultLensId } }) { lib.lens(it)?.name },
            )
        }
    }
}
