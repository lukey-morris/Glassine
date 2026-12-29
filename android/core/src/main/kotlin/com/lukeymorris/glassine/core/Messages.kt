package com.lukeymorris.glassine.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.URI
import java.net.URLDecoder

@Serializable
data class PushResult(
    val id: String? = null,
    val ok: Boolean,
    val error: String? = null,
    @SerialName("client_id") val clientId: String? = null,
    /** The computer's id for something added on the phone. */
    val made: Int? = null,
)

@Serializable
data class Paired(val token: String, val computer: String)

object Wire {
    /** Also for the saved copy, so a later version's file still opens. */
    val json = Json { ignoreUnknownKeys = true; coerceInputValues = true }

    @Serializable private class Results(val results: List<PushResult>)

    fun push(changes: List<Change>): String = JsonObject(mapOf("ops" to JsonArray(changes.map { JsonObject(it.message) }))).toString()
    fun results(text: String): List<PushResult> = json.decodeFromString<Results>(text).results
    fun library(text: String): Library = json.decodeFromString<Library>(text).tidied()
    @Serializable private class SheetList(val sheets: List<SheetRoll>)
    fun sheets(text: String): List<SheetRoll> = json.decodeFromString<SheetList>(text).sheets
    fun answer(text: String): Answer = json.decodeFromString<Answer>(text).let { it.copy(state = it.state?.tidied()) }
    fun error(text: String): String? = runCatching { (json.parseToJsonElement(text) as JsonObject)["error"]?.jsonPrimitive?.asText }.getOrNull()
}

/** The computer's address and the fingerprint of its certificate, from the pairing QR code. */
@Serializable
data class Computer(val hosts: List<String>, val port: Int, val fingerprint: String, val name: String = "") {
    fun url(host: String, path: String) = "https://$host:$port$path"
}

data class PairingLink(val computer: Computer, val code: String) {
    companion object {
        /** null for any QR code that isn't a Glassine pairing code. */
        fun parse(text: String): PairingLink? {
            val uri = runCatching { URI(text) }.getOrNull() ?: return null
            if (uri.scheme != "glassine" || uri.host != "pair") return null
            val q = (uri.rawQuery ?: "").split("&").filter { "=" in it }.associate {
                it.substringBefore("=") to (runCatching { URLDecoder.decode(it.substringAfter("="), "UTF-8") }.getOrNull() ?: "")
            }
            val hosts = (q["h"] ?: "").split(",").filter { it.isNotEmpty() }
            val port = q["p"]?.toIntOrNull() ?: return null
            val fingerprint = q["f"] ?: return null
            val code = q["c"] ?: return null
            val ok = q["v"] == "1" && hosts.isNotEmpty() && hosts.all { Regex("[A-Za-z0-9.-]+").matches(it) } && port in 1..65535 &&
                Regex("[0-9a-f]{64}").matches(fingerprint) && code.isNotEmpty()
            return if (ok) PairingLink(Computer(hosts, port, fingerprint), code) else null
        }
    }
}

object BarcodeText {
    /** EAN-8, UPC-A or EAN-13 with a correct check digit, written as the desktop app stores it. */
    fun normalise(text: String): String? {
        val d = text.filter { !it.isWhitespace() && it != '-' }
        if (d.length !in listOf(8, 12, 13) || !d.all { it in '0'..'9' }) return null
        val sum = d.reversed().mapIndexed { i, c -> (c - '0') * (if (i % 2 == 1) 3 else 1) }.sum()
        return if (sum % 10 != 0) null else if (d.length == 12) "0$d" else d
    }
}

/** Focus distances, kept as metres or "inf". */
object Focus {
    fun shown(stored: String?) = if (stored == "inf") "∞" else stored ?: ""
    fun stored(typed: String): String? {
        val t = typed.trim().replace(',', '.')
        return if (t.isEmpty()) null else if (t == "∞") "inf" else t
    }
    fun isValid(typed: String): Boolean {
        val s = stored(typed) ?: return true
        if (s == "inf") return true
        return Regex("""\d+(\.\d+)?|\.\d+""").matches(s) && s.toDouble().let { it > 0 && it <= 10000 }
    }
}

object Scales {
    private val full = listOf(1.0, 1.4, 2.0, 2.8, 4.0, 5.6, 8.0, 11.0, 16.0, 22.0, 32.0)
    private val half = listOf(1.2, 1.7, 2.4, 3.3, 4.8, 6.7, 9.5, 13.0, 19.0, 27.0)
    val shutters = listOf("B", "30", "15", "8", "4", "2", "1", "1/2", "1/4", "1/8", "1/15", "1/30", "1/60", "1/125", "1/250", "1/500", "1/1000", "1/2000", "1/4000")
    /** Settings on a roll that aren't usual stops, so they can stay on its dials. */
    fun oddApertures(roll: Roll) = roll.shots.mapNotNull { it.aperture }.filter { it !in full && it !in half }.distinct().sorted()
    fun oddShutters(roll: Roll) = roll.shots.mapNotNull { it.shutter }.filter { it !in shutters }.distinct().sorted()

    /** A typed speed as a frame keeps it: "1/060" is "1/60", "3 s" is "3" and "0,5" is "0.5". Null when it isn't one. The other apps read them the same way (web/src/scales.jsx). */
    fun readShutter(text: String): String? {
        var t = text.trim().replace(',', '.').lowercase()
        if (t == "b" || t == "bulb") return "B"
        listOf("\u2033", "\"", "seconds", "second", "sec", "s").firstOrNull(t::endsWith)?.let { t = t.removeSuffix(it).trim() }
        val p = t.split("/").map { it.trim() }
        if (p.size > 2 || (p.size == 2 && p[0] != "1")) return null
        val n = typed(p.last())?.takeIf { it <= 99999 } ?: return null
        return if (p.size == 2 && n != 1.0) "1/${plainNumber(n)}" else plainNumber(n)
    }
    /** "f/3.5" or "3,5" as a number. Null when it isn't an aperture. */
    fun readAperture(text: String): Double? {
        val t = text.trim().replace(',', '.').lowercase().removePrefix("f").trim().removePrefix("/").trim()
        return typed(t)?.let { kotlin.math.round(it * 100) / 100 }?.takeIf { it > 0 && it <= 999 }
    }
    /** Digits and a point only, above zero. */
    private fun typed(s: String) = if (s.isEmpty() || s.any { it !in "0123456789." }) null else s.toDoubleOrNull()?.takeIf { it > 0 }

    /** "8 s" for whole seconds, which a frame keeps as "8". The rest as they are. */
    fun shown(shutter: String) = if (shutter.toDoubleOrNull() == null) shutter else "$shutter s"

    /** The lens's own stops if it has them, or the usual ones it can do. */
    fun apertures(lens: Lens?, including: Double? = null, halfStops: Boolean = false): List<Double> {
        val own = (lens?.apertures ?: "").split(",").mapNotNull { it.trim().toDoubleOrNull() }
        return if (own.isEmpty()) apertures(lens?.maxAperture, including, halfStops) else (own + listOfNotNull(including)).distinct().sorted()
    }
    /** Stops the lens can do, always including the value already set. */
    fun apertures(widest: Double?, including: Double? = null, halfStops: Boolean = false): List<Double> {
        val list = (if (halfStops) full + half else full).filter { it >= (widest ?: 0.0) - 0.05 }
        return (list + listOfNotNull(widest, including)).distinct().sorted()
    }
}
