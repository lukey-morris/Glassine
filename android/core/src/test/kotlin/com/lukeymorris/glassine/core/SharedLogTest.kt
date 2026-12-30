package com.lukeymorris.glassine.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class SharedLogTest {
    private fun items(o: JsonObject) = o.mapValues { Item(it.value.jsonObject["t"]!!.jsonPrimitive.content, SharedLog.File.fields(it.value.jsonObject["f"]!!.jsonObject)) }
    private fun entries(o: JsonObject) = o.mapValues { SharedLog.File.entry(it.value.jsonObject) }
    /** Groups may come in another order. */
    private fun Map<String, SharedLog.File.Entry>.sorted() = mapValues { (_, e) -> e.t to e.s.sortedWith(compareBy({ it.time }, { it.by })) }

    /** The desktop app's own results, so all three apps show the same log. */
    @Test fun `agrees with the computer`() {
        val cases = Wire.json.parseToJsonElement(java.io.File("../../scripts/sync-cases.json").readText()).jsonArray
        cases.map { it.jsonObject }.forEachIndexed { n, c ->
            val log = SharedLog("d", "d")
            for (l in (c["logs"] as JsonArray).reversed()) log.join(SharedLog.File.read(l.toString()))
            assertEquals(entries(c["joined"]!!.jsonObject).sorted(), log.file().items.sorted(), "case $n")
            val v = log.view()
            val want = c["view"]!!.jsonObject
            val shown = items(want["items"]!!.jsonObject)
            for (uid in v.items.keys + shown.keys) assertEquals(shown[uid], v.items[uid], "case $n, $uid")
            assertEquals(want["into"]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }, v.into, "case $n")
            assertEquals(want["settled"]!!.jsonObject.mapValues { SharedLog.File.fields(it.value.jsonObject) }, v.settled.toMap(), "case $n")
            val change = c["change"]!!.jsonObject
            log.note(items(change["local"]!!.jsonObject), change["gone"]!!.jsonArray.map { it.jsonPrimitive.content }, change["at"]!!.jsonPrimitive.content.toDouble().toLong())
            val changed = entries(c["changed"]!!.jsonObject).sorted()
            assertEquals(changed, log.file().items.sorted(), "case $n")
            val again = SharedLog("e", "e")
            again.join(SharedLog.File.read(log.file().json()))
            assertEquals(changed, again.file().items.sorted(), "case $n")
        }
    }

    @Test fun `a newer version stops it`() {
        val f = SharedLog.File.read("""{"v":2,"device":"b","items":{"x":{"new":1}}}""")
        assertFailsWith<NewerVersion> { SharedLog("a", "a").join(f) }
    }
}
