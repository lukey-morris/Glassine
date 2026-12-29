package com.lukeymorris.glassine.core

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

/** Changes are kept as plain fields, so "cleared" (null) and "not changed" (absent) stay different. */
typealias Fields = Map<String, JsonPrimitive>

fun value(v: Int?): JsonPrimitive = JsonPrimitive(v)
fun value(v: Double?): JsonPrimitive = JsonPrimitive(v)
/** An empty text is the same as none. */
fun value(v: String?): JsonPrimitive = if (v.isNullOrEmpty()) JsonNull else JsonPrimitive(v)

val JsonPrimitive.asDouble: Double? get() = if (isString || this is JsonNull) null else content.toDoubleOrNull()
val JsonPrimitive.asInt: Int? get() = asDouble?.let { d -> d.toInt().takeIf { it.toDouble() == d } }
val JsonPrimitive.asText: String? get() = if (isString) content else null

internal fun Fields.int(key: String) = this[key]?.asInt
internal fun Fields.text(key: String) = this[key]?.asText

object Ids {
    fun make(): String = UUID.randomUUID().toString().replace("-", "")
}

/** The clock time where the photo was taken, as the desktop app stores it. */
object LocalTime {
    private val format = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss")
    fun text(t: LocalDateTime): String = t.format(format)
    /** One typed on the computer has no seconds. */
    fun parse(s: String?): LocalDateTime? = s?.let { runCatching { LocalDateTime.parse(it.take(19).replace(' ', 'T').let { t -> if (t.length == 16) "$t:00" else t }, format) }.getOrNull() }
}
