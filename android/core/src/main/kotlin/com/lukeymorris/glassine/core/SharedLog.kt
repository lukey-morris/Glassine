package com.lukeymorris.glassine.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// The log that devices share. How it works: docs/sync.md. The same is in server/src/sync/log.js and in the iPhone
// app's SharedLog.swift, so change them together. scripts/sync-cases.json checks that they agree.

/** Something in the log, as it's shown. */
class Item(val t: String, f: Fields) {
    val f: Fields = f.mapValues { plain(it.value) }
    override fun equals(other: Any?) = other is Item && t == other.t && f == other.f
    override fun hashCode() = 31 * t.hashCode() + f.hashCode()
    override fun toString() = "$t $f"
}

/** 8 and 8.0 are the same number. */
internal fun plain(v: JsonPrimitive): JsonPrimitive {
    val d = v.asDouble ?: return v
    return if (d == Math.rint(d) && Math.abs(d) < 1e15) JsonPrimitive(d.toLong()) else JsonPrimitive(d)
}

@Serializable
data class Device(
    val name: String? = null,
    val added: Long? = null,
    val left: Long? = null,
    /** 1 when it reads and writes the website. */
    val web: Int? = null,
    /** A computer's certificate, which a phone paired with it knows it by. */
    val pair: String? = null,
) {
    internal val at get() = maxOf(added ?: 0, left ?: 0)
    val isGone get() = (left ?: 0) >= (added ?: 0)
}

class NewerVersion : Exception()

class SharedLog(val device: String, val name: String) {
    internal class Stamp(val value: JsonPrimitive, val time: Long, val by: String) {
        fun isNewerThan(b: Stamp) = if (time != b.time) time > b.time else by > b.by
        val isOn get() = value != JsonNull && value.asInt != 0
    }
    internal class Record(val t: String) { val f = sortedMapOf<String, Stamp>() }

    var devices: Map<String, Device> = emptyMap()
        internal set
    internal val items = sortedMapOf<String, Record>()
    private var clock = 0L
    val isEmpty get() = items.isEmpty()

    // Files

    /** Everything this device knows. The fields set at one moment are together: [time, device, {field: value}]. */
    class File(val v: Int, val device: String, val name: String?, val at: Long?, val devices: Map<String, Device>, val items: Map<String, Entry>, val photos: List<String> = emptyList(), val up: List<String> = emptyList()) {
        data class Group(val time: Long, val by: String, val fields: Fields)
        data class Entry(val t: String, val s: List<Group>)

        /** [photos] are the reference photos this device holds, and [up] those it left on the website. */
        fun with(photos: List<String>, up: List<String>, at: Long? = this.at) = File(v, device, name, at, devices, items, photos, up)

        fun json(): String = JsonObject(buildMap {
            put("v", JsonPrimitive(v)); put("device", JsonPrimitive(device)); put("name", JsonPrimitive(name)); put("at", JsonPrimitive(at))
            put("devices", JsonObject(devices.toSortedMap().mapValues { Wire.json.encodeToJsonElement(Device.serializer(), it.value) }))
            put("items", JsonObject(items.mapValues { (_, e) -> entry(e) }))
            put("photos", JsonArray(photos.map(::JsonPrimitive))); put("up", JsonArray(up.map(::JsonPrimitive)))
        }).toString()

        companion object {
            fun read(text: String): File {
                val o = Wire.json.parseToJsonElement(text).jsonObject
                val list = { k: String -> (o[k] as? JsonArray)?.map { it.jsonPrimitive.content } ?: emptyList() }
                return File(
                    o["v"]!!.jsonPrimitive.asInt!!, o["device"]!!.jsonPrimitive.content, (o["name"] as? JsonPrimitive)?.asText, (o["at"] as? JsonPrimitive)?.asDouble?.toLong(),
                    (o["devices"] as? JsonObject)?.mapValues { Wire.json.decodeFromJsonElement(Device.serializer(), it.value) } ?: emptyMap(),
                    // A version this one can't read may have other items.
                    if (o["v"]!!.jsonPrimitive.asInt!! > VERSION) emptyMap() else o["items"]!!.jsonObject.mapValues { entry(it.value.jsonObject) }, list("photos"), list("up"),
                )
            }
            internal fun entry(o: JsonObject) = Entry(o["t"]!!.jsonPrimitive.content, o["s"]!!.jsonArray.map { g ->
                g.jsonArray.let { Group(it[0].jsonPrimitive.content.toLong(), it[1].jsonPrimitive.content, fields(it[2].jsonObject)) }
            })
            internal fun fields(o: JsonObject): Fields = o.mapValues { plain(it.value.jsonPrimitive) }
            private fun entry(e: Entry) = JsonObject(mapOf("t" to JsonPrimitive(e.t), "s" to JsonArray(e.s.map { JsonArray(listOf(JsonPrimitive(it.time), JsonPrimitive(it.by), JsonObject(it.fields))) })))
        }
    }

    fun file(at: Long = System.currentTimeMillis()) = File(VERSION, device, name, at, devices, items.mapValues { (_, r) ->
        File.Entry(r.t, r.f.entries.groupBy { it.value.time to it.value.by }.map { (k, all) -> File.Group(k.first, k.second, all.associate { it.key to it.value.value }) })
    })

    fun copy(): SharedLog = SharedLog(device, name).also { it.join(file()) }

    /** Takes in another device's file, or this one's own. True when something was new. */
    fun join(file: File): Boolean {
        if (file.v > VERSION) throw NewerVersion()
        var changed = false
        for ((uid, e) in file.items) {
            val r = items.getOrPut(uid) { changed = true; Record(e.t) }
            for (g in e.s) {
                clock = maxOf(clock, g.time)
                for ((k, v) in g.fields) {
                    val now = Stamp(v, g.time, g.by)
                    val old = r.f[k]
                    if (old == null || now.isNewerThan(old)) { r.f[k] = now; changed = true }
                }
            }
        }
        for ((id, d) in file.devices) if (devices[id]?.let { d.at > it.at } != false) { devices = devices + (id to d); changed = true }
        return changed
    }

    // Changes made here

    /** Stamps what differs between this device's library and the records. [gone] are uids this device had, and deleted. */
    fun note(local: Map<String, Item>, gone: Collection<String> = emptyList(), at: Long = System.currentTimeMillis(), view: View = view()): Boolean {
        val todo = mutableListOf<Triple<String, String, Fields>>()
        for ((uid, i) in local) {
            if (uid in view.into) continue
            val known = view.items[uid]?.f
            val out = i.f.filter { (k, v) -> v != (known?.get(k) ?: JsonNull) }.toMutableMap()
            // The library is brought in line after every join, so something deleted that's here has been put back.
            if (known == null && items[uid]?.f?.get("_x")?.isOn == true) out["_x"] = JsonPrimitive(0)
            view.settled[uid]?.forEach { (k, v) -> out.putIfAbsent(k, v) }
            if (known == null || out.isNotEmpty()) todo += Triple(uid, i.t, out)
        }
        val lost = gone.toSet()
        for ((uid, f) in view.settled) if (uid !in local && uid !in lost) todo += Triple(uid, items[uid]!!.t, f)
        for (uid in gone) {
            val i = view.items[uid] ?: continue
            // It went with its roll, and comes back with it.
            if ((i.t == "frame" || i.t == "exposure") && (i.f.text("roll") ?: i.f.text("frame")) in lost) continue
            todo += Triple(uid, i.t, mapOf("_x" to JsonPrimitive(1)))
        }
        for ((uid, to) in view.into) if (items[uid]!!.f["_in"]?.value?.asText != to) todo += Triple(uid, items[uid]!!.t, mapOf("_in" to JsonPrimitive(to)))
        if (todo.isEmpty()) return false
        clock = maxOf(at, clock + 1)
        for ((uid, t, f) in todo) {
            val r = items.getOrPut(uid) { Record(t) }
            for ((k, v) in f) r.f[k] = Stamp(v, clock, device)
        }
        return true
    }

    // What's shown

    class View {
        internal val shown = sortedMapOf<String, Pair<String, MutableMap<String, JsonPrimitive>>>()
        val items: Map<String, Item> by lazy { shown.mapValues { Item(it.value.first, it.value.second) } }
        /** Uids that became another one. */
        var into: Map<String, String> = emptyMap()
            internal set
        /** What was changed to settle disagreements, which [note] writes down. */
        val settled = mutableMapOf<String, MutableMap<String, JsonPrimitive>>()

        internal fun end(uid: String): String { var u = uid; while (true) u = into[u] ?: return u }
        internal fun settle(uid: String, vararg f: Pair<String, JsonPrimitive>) {
            for ((k, v) in f) { if (v == JsonNull) shown[uid]!!.second.remove(k) else shown[uid]!!.second[k] = v }
            settled.getOrPut(uid) { mutableMapOf() }.putAll(f)
        }
    }

    fun view(): View {
        val v = View()
        v.into = twins()

        // The newest thing about each item, leaving out its deletion.
        val last = mutableMapOf<String, Long>()
        for ((uid, r) in items) for ((k, s) in r.f) if (!k.startsWith("_")) last[uid] = maxOf(last[uid] ?: 0, s.time)
        for ((t, parent) in listOf("exposure" to "frame", "frame" to "roll")) {
            for ((uid, r) in items) if (r.t == t) r.f[parent]?.value?.asText?.let { p -> last[p] = maxOf(last[p] ?: 0, last[uid] ?: 0) }
        }
        val dead = items.filter { (uid, r) -> r.f["_x"]?.let { it.isOn && it.time >= (last[uid] ?: 0) } == true }.keys

        fun shown(k: String, s: Stamp): JsonPrimitive {
            val t = s.value.asText ?: return s.value
            if (k in REFS) return JsonPrimitive(v.end(t))
            if (k == "segments") return JsonPrimitive(segments(t).joinToString(",") { (uid, start) -> v.end(uid) + start })
            return s.value
        }
        val out = v.shown
        for ((uid, r) in items) if (uid !in v.into) out[uid] = r.t to r.f.filter { (k, s) -> !k.startsWith("_") && s.value != JsonNull }.mapValuesTo(mutableMapOf()) { (k, s) -> shown(k, s) }
        for ((uid, r) in items) { // what only the other one knew
            val f = out[v.end(v.into[uid] ?: continue)]?.second ?: continue
            for ((k, s) in r.f) if (!k.startsWith("_") && s.value != JsonNull && k !in f) f[k] = shown(k, s)
        }

        // Deleted things go, with what was in them. Gear and film stay while something uses them.
        for ((t, parent) in listOf("roll" to null, "frame" to "roll", "exposure" to "frame")) {
            val gone = out.filter { (uid, i) -> i.first == t && (uid in dead || (parent != null && i.second.text(parent)?.let { it in out } != true)) }.keys.toList()
            out -= gone.toSet()
        }
        val used = mutableSetOf<String>()
        fun uses(f: Fields) {
            for (k in listOf("camera", "lens", "stock", "default_lens")) f.text(k)?.let { used += it }
            for ((uid, _) in segments(f.text("segments"))) used += uid
        }
        val shots = setOf("roll", "frame", "exposure")
        val users = shots + setOf("camera", "barcode")
        for (i in out.values) if (i.first in shots) uses(i.second)
        for (t in listOf("camera", "barcode", "")) { // a camera can use a lens
            val gone = out.filter { (uid, i) -> (if (t.isEmpty()) i.first !in users else i.first == t) && uid in dead && uid !in used }.keys.toSet()
            out -= gone
            for (i in out.values) if (i.first == t) uses(i.second)
        }
        for (uid in items.keys) { // half an item can't be shown yet
            val (t, f) = out[uid] ?: continue
            if (NEED[t]?.any { it !in f } == true || f.text("stock")?.let { it !in out } == true) { out.remove(uid); continue }
            for (k in listOf("camera", "lens", "default_lens")) if (f.text(k)?.let { it !in out } == true) f.remove(k)
        }

        settleCameras(v)
        val codes = mutableSetOf<String>()
        for ((uid, i) in out) if (i.first == "roll") i.second.text("code")?.let { if (!codes.add(it)) v.settle(uid, "code" to JsonNull) }
        settleNumbers(v)
        return v
    }

    /** Cameras and lenses that are the same one, added on two devices. */
    private fun twins(): Map<String, String> {
        class One(val uid: String, val by: String, val serial: String)
        class Kept(val uid: String, var serial: String, val all: MutableList<One>)
        val into = mutableMapOf<String, String>()
        val groups = mutableMapOf<List<String?>, MutableList<One>>()
        for ((uid, r) in items) {
            val to = r.f["_in"]?.value?.asText
            if (to != null) { if (to in items && to < uid) into[uid] = to; continue }
            if (r.f["_x"]?.isOn == true || (r.t != "camera" && r.t != "lens")) continue
            val name = r.f["name"] ?: continue
            var first: Stamp? = null
            for ((k, s) in r.f) if (!k.startsWith("_") && first?.isNewerThan(s) != false) first = s
            groups.getOrPut(listOf(r.t, lower(name.value), if (r.t == "camera") r.f["format"]?.value?.asText else null)) { mutableListOf() } += One(uid, first!!.by, lower(r.f["serial"]?.value))
        }
        for (g in groups.values) {
            fun sole(a: One) = g.count { it.by == a.by } == 1
            val kept = mutableListOf<Kept>()
            for (a in g) {
                val k = kept.firstOrNull { k -> k.all.all { it.by != a.by } && (k.serial == a.serial || ((k.serial.isEmpty() || a.serial.isEmpty()) && k.all.all(::sole) && sole(a))) }
                if (k == null) { kept += Kept(a.uid, a.serial, mutableListOf(a)); continue }
                into[a.uid] = k.uid
                if (k.serial.isEmpty()) k.serial = a.serial
                k.all += a
            }
        }
        return into
    }

    private fun settleCameras(v: View) {
        val inside = v.shown.filter { it.value.first == "roll" && it.value.second.text("status") == "loaded" && it.value.second.text("camera") != null }.keys.groupBy { v.shown[it]!!.second.text("camera")!! }
        for ((camera, rolls) in inside) {
            if (rolls.size < 2) continue
            // The one put in last is last.
            val order = rolls.sortedWith { a, b ->
                val x = items[a]!!.f["camera"]!!
                val y = items[b]!!.f["camera"]!!
                if (x.isNewerThan(y)) 1 else if (y.isNewerThan(x)) -1 else a.compareTo(b)
            }
            if ((v.shown[camera]!!.second["backs"]?.asDouble ?: 0.0) == 0.0) {
                for (uid in order.dropLast(1)) v.settle(uid, "segments" to (v.shown[uid]!!.second["segments"] ?: JsonPrimitive("$camera:1")), "camera" to JsonNull, "back" to JsonNull)
            } else {
                fun back(uid: String) = v.shown[uid]!!.second.text("back")
                val used = order.mapNotNull(::back).toMutableSet()
                val seen = mutableSetOf<String>()
                for (uid in order) {
                    if (back(uid)?.let { it in seen } == true) v.settle(uid, "back" to value(('A'..'Z').map { "$it" }.firstOrNull { it !in used }))
                    back(uid)?.let { seen += it; used += it }
                }
            }
        }
    }

    private fun settleNumbers(v: View) {
        class Shot(val uid: String, val n: Int, val at: String)
        val rolls = v.shown.filter { it.value.first == "frame" }.map { (uid, i) -> i.second.text("roll")!! to Shot(uid, i.second.int("number") ?: 0, (i.second.text("taken_at") ?: "").replace(' ', 'T')) }.groupBy({ it.first }, { it.second })
        for ((roll, shots) in rolls) {
            val all = shots.sortedWith(compareBy<Shot> { it.n }.thenBy { it.at }.thenBy { it.uid })
            var i = 0
            while (i < all.size) {
                // A run is every frame that ends up beside a number used twice.
                var end = i + 1
                var next = all[i].n + 1
                while (end < all.size && all[end].n < next) { end++; next++ }
                if (end > i + 1) {
                    val n = all[i].n
                    var run = all.subList(i, end)
                    if (run.all { it.at.isNotEmpty() }) run = run.sortedWith(compareBy<Shot> { it.at }.thenBy { it.n }.thenBy { it.uid })
                    run.forEachIndexed { j, s -> if (s.n != n + j) v.settle(s.uid, "number" to JsonPrimitive((n + j).toLong())) }
                    // For the user to look at. Cleared once they have.
                    v.settle(roll, "check" to JsonPrimitive((n until n + run.size).joinToString(",")))
                }
                i = end
            }
        }
    }

    companion object {
        const val VERSION = 1
        private val REFS = setOf("roll", "frame", "camera", "lens", "default_lens", "stock")
        private val NEED = mapOf("roll" to listOf("stock", "status", "format"), "frame" to listOf("number"), "barcode" to listOf("stock"), "camera" to listOf("name"), "lens" to listOf("name"), "stock" to listOf("name"))
        private fun lower(v: JsonPrimitive?) = (v?.asText ?: "").trim().lowercase()
        /** A camera's uid, and ":" with the frame it starts at. */
        internal fun segments(text: String?) = (text ?: "").split(",").mapNotNull { s -> s.lastIndexOf(':').takeIf { it >= 0 }?.let { s.take(it) to s.drop(it) } }
    }
}
