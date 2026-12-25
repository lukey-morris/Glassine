package com.lukeymorris.glassine.core

import com.lukeymorris.glassine.core.Change.Kind
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

val now: LocalDateTime = LocalDateTime.of(2026, 12, 11, 10, 0)
val instant: Instant = Instant.ofEpochSecond(1_797_000_000)
fun copyOf(n: Notebook): Notebook = Wire.json.decodeFromString(Wire.json.encodeToString(n))

/** The same tests as ios/Core, so both apps treat a roll the same way. */
class NotebookTest {
    private val loaded = """{"id":5,"code":"2026-005","stock_id":12,"format":"35mm","exposures":36,"status":"loaded","camera_id":1,"shot_iso":800,"loaded_on":"2026-12-20T09:00:00","expires_on":null,"log_mode":"frames","film":"Ilford HP5 Plus","box_iso":400,
        "frames":[{"id":90,"client_id":null,"number":1,"lens_id":7,"aperture":5.6,"shutter":"1/60","exposure_comp":null,"taken_at":"2026-12-20T10:00:00","lat":-37.8,"lng":144.96,"location":"Melbourne","place_point":1,"filter":null,"notes":null,"assumed":null,"has_photo":0}]}"""
    private fun inStock(id: Int = 6, more: String = """"expires_on":"2027-02-01"""") =
        """{"id":$id,"code":null,"stock_id":12,"format":"35mm","exposures":36,"status":"in_stock","camera_id":null,"shot_iso":null,"loaded_on":null,$more,"log_mode":"frames","film":"Ilford HP5 Plus","box_iso":400}"""

    /** The shape /sync/state really sends. */
    private fun state(stock: String = inStock(), lens: String = """{"id":7,"name":"50mm f/2","max_aperture":2}""", more: String = "") = """
        {"cameras":[{"id":1,"name":"Leica M4","format":"35mm","default_lens_id":7,"log_mode":"frames"},{"id":2,"name":"XA","format":"35mm","default_lens_id":null,"log_mode":"frames"}],
         "lenses":[$lens],"stocks":[{"id":12,"name":"Ilford HP5 Plus","box_iso":400}],"barcodes":[],"loaded":[$loaded],"in_stock":[$stock]$more}"""

    private fun notebook(json: String = state()) = Notebook().apply { refresh(Wire.library(json), instant) }

    @Test fun `quick shots are numbered and carry settings as assumed`() {
        val n = notebook()
        repeat(10) { n.quickShot(5, at = now) }
        val shots = n.library.loaded[0].shots
        assertEquals((1..11).toList(), shots.map { it.number })
        assertEquals(5.6, shots[10].aperture)
        assertEquals("lens_id,aperture,shutter", shots[10].assumed)
        assertEquals(11, shots.map { it.clientId }.toSet().size)
        val f = assertNotNull(n.quickShot(5, mapOf("aperture" to value(2.0)), now, -37.8, 144.9))
        assertEquals(2.0, f.aperture)
        assertEquals("lens_id,shutter", f.assumed, "a value chosen for the shot isn't a guess")
        assertEquals(-37.8, f.lat)
    }

    @Test fun `a place from the computer is kept until there is a point`() {
        val n = notebook()
        val f = n.library.loaded[0].shots[0]
        assertEquals(listOf<Any?>("Melbourne", -37.8, 1, "mac-90"), listOf(f.location, f.lat, f.placePoint, f.clientId))
        n.edit(f, n.library.loaded[0], mapOf("lat" to value(1.0), "lng" to value(2.0)))
        assertNull(n.library.loaded[0].shots[0].placePoint)
    }

    @Test fun `a whole roll offline`() {
        val n = notebook()
        n.finish(n.library.loaded[0], now)
        assertNull(n.library.rollIn(n.library.cameras[0]))
        n.load(n.library.inStock[0], n.library.cameras[0], 200, now)
        val f = assertNotNull(n.quickShot(6, at = now))
        assertEquals(listOf<Any?>(1, 7), listOf(f.number, f.lensId), "starts from the camera's usual lens")
        assertNull(f.aperture)
        assertEquals(200, n.library.loaded[0].shotIso)
        assertTrue(n.library.inStock.isEmpty())
        assertEquals(listOf(Kind.FINISH, Kind.LOAD, Kind.FRAME), n.outgoing().map { it.kind })
    }

    @Test fun `edits send only what changed and confirm it`() {
        val n = notebook()
        val f = assertNotNull(n.quickShot(5, at = now))
        n.edit(f, n.library.loaded[0], mapOf("aperture" to value(8.0), "notes" to JsonNull))
        val op = ((Wire.json.parseToJsonElement(Wire.push(listOf(n.changes[1]))) as JsonObject)["ops"] as JsonArray)[0] as JsonObject
        assertEquals("frame", (op["type"] as JsonPrimitive).asText)
        assertEquals(8.0, (op["aperture"] as JsonPrimitive).asDouble)
        assertEquals(JsonNull, op["notes"], "cleared, not left out")
        assertFalse("shutter" in op)
        assertEquals("2026-005", (op["roll_code"] as JsonPrimitive).asText)
        assertEquals("lens_id,shutter", n.library.loaded[0].shots.last().assumed)
    }

    @Test fun `refused changes are kept and survive a refresh`() {
        val n = notebook()
        val a = assertNotNull(n.quickShot(5, at = now))
        val b = assertNotNull(n.quickShot(5, at = now))
        val ids = n.changes.map { it.id }
        n.received(listOf(PushResult(ids[0], true, clientId = a.clientId), PushResult(ids[1], false, "No")))
        assertEquals(3, n.library.loaded[0].shots.size, "a sent frame stays visible until the refresh")
        n.refresh(Wire.library(state()), instant)
        assertEquals(listOf<String?>("No"), n.refused.map { it.error })
        assertTrue(n.library.loaded[0].shots.any { it.clientId == b.clientId })
        assertTrue(n.outgoing().isEmpty())
        n.retry()
        assertEquals(1, n.outgoing().size)
    }

    @Test fun `follows a frame the computer knows under another id`() {
        val n = notebook()
        val f = assertNotNull(n.quickShot(5, at = now))
        assertNull(n.setPhoto("a.jpg", f.clientId))
        val first = n.changes[0].id
        n.edit(f, n.library.loaded[0], mapOf("notes" to value("x")))
        n.received(listOf(PushResult(first, true, clientId = "other")))
        assertEquals("other", n.changes[0].fields["client_id"]?.asText)
        assertEquals(listOf("other"), n.waitingPhotos)
        assertEquals("x", n.library.loaded[0].shots.last().notes)
    }

    @Test fun `photos are kept until sent and the roll is done`() {
        val n = notebook()
        val f = n.library.loaded[0].shots[0]
        n.setPhoto("a.jpg", f.clientId)
        assertEquals("a.jpg", n.setPhoto("b.jpg", f.clientId))
        n.uploaded(f.clientId, "a.jpg")
        assertEquals(listOf(f.clientId), n.waitingPhotos, "the newer photo still has to go")
        n.uploaded(f.clientId, "b.jpg")
        assertEquals(emptyList(), n.refresh(Wire.library(state()), instant))
        assertEquals(listOf("b.jpg"), n.refresh(Library(), instant))
    }

    @Test fun `deleting a frame logged on the computer`() {
        val n = notebook()
        assertNull(n.delete(n.library.loaded[0].shots[0], n.library.loaded[0]))
        assertTrue(n.library.loaded[0].shots.isEmpty())
        assertEquals(1, n.library.loaded[0].nextNumber)
        assertEquals(90, n.changes[0].fields["frame_id"]?.asInt)
    }

    @Test fun `a saved notebook reads back`() {
        val n = notebook()
        n.quickShot(5, at = now, lat = 1.5, lng = 2.0)
        n.purchase(Barcode("4006381333931", 12, "35mm", 36, 5), 12, "35mm", 36, 2, 5, null, at = now)
        assertEquals(10, n.changes.last().fields["qty"]?.asInt)
        assertEquals(5, n.library.barcodes.first().pack)
        assertEquals(n, copyOf(n))
    }

    /** What a 0.5.0 computer adds. */
    private fun newer() = notebook(
        state(
            listOf(inStock(6, """"storage":"fridge","expires_on":"2027-02-01""""), inStock(7, """"storage":"fridge","expires_on":"2027-02-01""""), inStock(8, """"storage":"fridge","expires_on":"2026-03-01"""")).joinToString(","),
            more = ""","developing":[],"parked":[],"labs":["Hillvale"],"low":[{"stock_id":12,"stock":"Ilford HP5 Plus","format":"120","left":1}],
                "stats":[{"year":"2026","months":[{"month":1,"rolls":2,"frames":72}],"totals":{"rolls":2,"frames":72,"cost_cents":5000,"cost_per_frame_cents":69},"films":[{"id":12,"name":"Ilford HP5 Plus","count":2}],"cameras":[],"lenses":[]}]""",
        ),
    )

    @Test fun `an older computer is noticed`() {
        val n = notebook()
        assertFalse(n.library.canManageStock)
        assertFalse(n.library.canLogDetails)
        n.finish(n.library.loaded[0], now)
        assertNull(n.library.developing)
    }

    @Test fun `stock is grouped, moved and removed`() {
        val n = newer()
        val g = StockGroup.all(n.library.inStock).first()
        assertEquals(3, g.rolls.size)
        assertEquals(listOf(listOf(8), listOf(6, 7)), g.lots.map { l -> l.rolls.map { it.id } }, "the soonest to expire comes first")
        n.restock(listOf(g.lots[1].rolls[0]), "freezer", "2027-02-01")
        assertEquals(1, n.changes.size)
        assertEquals("freezer", n.changes[0].fields["storage"]?.asText)
        assertFalse("expires_on" in n.changes[0].fields, "only what changed is sent")
        n.restock(n.library.inStock, "freezer", null)
        assertEquals(listOf<String?>("freezer", "freezer", "freezer"), n.library.inStock.map { it.storage })
        assertEquals(JsonNull, n.changes.last().fields["expires_on"])
        n.remove(listOf(n.library.inStock[0]))
        assertEquals(listOf(2), StockGroup.all(n.library.inStock).first().lots.map { it.rolls.size })
        assertEquals(69, n.library.stats?.first()?.totals?.costPerFrameCents)
        assertEquals(n, copyOf(n))
    }

    @Test fun `a roll moves between storage and a camera`() {
        val n = newer()
        val xa = n.library.cameras[1]
        assertEquals(listOf(2), n.library.emptyCameras(n.library.inStock[0]).map { it.id }, "the Leica has film in it")
        n.load(n.library.inStock[0], xa, 400, now)
        n.unload(assertNotNull(n.library.rollIn(xa)), true, "shelf")
        assertEquals("shelf", n.library.inStock.last().storage)
        assertNull(n.library.inStock.last().cameraId)
        assertNull(n.library.rollIn(xa))

        val shot = n.library.loaded[0]
        n.unload(shot, true, "fridge")
        assertEquals("parked", n.changes.last().fields["to"]?.asText, "a roll with frames never goes back to stock")
        val parked = assertNotNull(n.library.parked?.first())
        assertEquals(1, parked.shots.size)
        n.reload(parked, xa, now)
        assertEquals(shot.id, n.library.rollIn(xa)?.id)
        assertEquals(emptyList(), n.library.parked)
        n.quickShot(shot.id, at = now)
        assertEquals(listOf(1, 2), n.library.rollIn(xa)?.shots?.map { it.number }, "logging carries on")
    }

    @Test fun `archived gear leaves the lists but keeps its name`() {
        val n = newer()
        n.setArchived(true, Gear.LENSES, 7)
        n.setSerial("X9", Gear.LENSES, 7)
        n.setArchived(true, Gear.CAMERAS, 2)
        val lib = n.library
        assertEquals(0, lib.lensesInUse().size)
        assertEquals(listOf<String?>("X9"), lib.lensesInUse(7).map { it.serial })
        assertEquals("50mm f/2", lib.lens(7)?.name)
        assertEquals(listOf(1), lib.camerasInUse.map { it.id })
        n.finish(lib.loaded[0], now)
        n.load(n.library.inStock[0], n.library.cameras[0], 400, now)
        assertNull(Notebook.carried(n.library.loaded[0], n.library).lensId, "a new roll doesn't start with an archived lens")
        n.setArchived(false, Gear.CAMERAS, 2)
        assertEquals(2, n.library.camerasInUse.size)
    }

    @Test fun `two of the same are told apart`() {
        val lib = Library(cameras = listOf(Camera(1, "XA", "35mm", serial = "A1"), Camera(2, "XA", "35mm"), Camera(3, "M4", "35mm", serial = "Z")))
        assertEquals(listOf("XA (A1)", "XA", "M4"), lib.cameras.map { lib.title(it) })
    }

    @Test fun `a roll goes to the lab and back offline`() {
        val n = newer()
        n.finish(n.library.loaded[0], now)
        assertEquals("exposed", n.library.developing!!.first().status)
        n.sendToLab(n.library.developing!!.first(), "Hillvale", "2026-12-22")
        val r = n.library.developing!!.first()
        assertEquals(listOf<String?>("at_lab", "Hillvale", "2026-12-22"), listOf(r.status, r.lab, r.sentOn))
        n.developed(r, r.lab, 1800, "2026-12-29")
        assertEquals("developed", n.library.developing!!.first().status)
        assertEquals(1800, n.changes.last().fields["dev_cost_cents"]?.asInt)
        assertEquals(listOf(Kind.FINISH, Kind.STATUS, Kind.STATUS), n.changes.map { it.kind })
    }

    @Test fun `film added offline is listed as waiting`() {
        val n = newer()
        n.purchase(null, 12, "120", 12, 3, 1, null, "shelf", 1450, at = now)
        assertEquals(listOf(Arriving(n.changes[0].id, "Ilford HP5 Plus", "120", 3, "shelf")), n.arriving)
        n.received(listOf(PushResult(n.changes[0].id, false, "No")))
        assertTrue(n.arriving.isEmpty(), "a refused purchase is on the Sync screen instead")
    }

    @Test fun `expiry and money`() {
        val today = LocalDate.of(2026, 12, 22)
        assertEquals(Expiry.EXPIRED, Expiry.of("2026-12-21", today))
        assertEquals(Expiry.SOON, Expiry.of("2026-12-22", today))
        assertEquals(Expiry.SOON, Expiry.of("2027-06-22", today))
        assertEquals(Expiry.FINE, Expiry.of("2027-06-23", today))
        assertEquals(Expiry.FINE, Expiry.of(null, today))
        assertEquals(listOf(1450, 1450, 1999, 300), listOf("14.50", "$14,5", "19.99", "3").map { Cents.parse(it) })
        assertEquals(listOf(null, null, null), listOf("", "1,234.50", "-3").map { Cents.parse(it) }, "not guessed at")
    }

    @Test fun `pairing links and barcodes`() {
        val f = "ab".repeat(32)
        val link = PairingLink.parse("glassine://pair?v=1&h=Desk.local%2C192.168.1.4&p=47312&f=$f&c=x_y-z")
        assertEquals(listOf("Desk.local", "192.168.1.4"), link?.computer?.hosts)
        assertEquals("x_y-z", link?.code)
        assertEquals("https://192.168.1.4:47312/sync/state", link?.computer?.url("192.168.1.4", "/sync/state"))
        for (bad in listOf("glassine://roll/2026-001", "https://example.com", "not a link", "glassine://pair?v=1&h=a@b&p=1&f=$f&c=x", "glassine://pair?v=1&h=a&p=1&f=zz&c=x")) assertNull(PairingLink.parse(bad), bad)
        assertEquals("0036000291452", BarcodeText.normalise("036000291452"))
        assertNull(BarcodeText.normalise("4006381333932"))
    }

    @Test fun scales() {
        assertEquals(2.8, Scales.apertures(2.8).first())
        assertEquals(listOf(1.8, 2.0), Scales.apertures(1.8, 6.3).take(2))
        assertTrue(6.3 in Scales.apertures(null as Double?, 6.3))
        assertEquals("1970-01-01T00:00:00", LocalTime.text(LocalDateTime.of(1970, 1, 1, 0, 0)))
        assertEquals(LocalDateTime.of(1970, 1, 1, 0, 1), LocalTime.parse("1970-01-01 00:01:00.000"))
    }

    // Details added after 0.5.0

    private fun detailed() = notebook(
        state(lens = """{"id":7,"name":"50mm f/2","max_aperture":2,"apertures":"2,2.9,4.5"}""",
            more = ""","formats":[{"name":"Minox","exposures":50}],"relay":{"url":"https://example.com/film/glassine-relay.php","key":"k"},"at":1000"""),
    )

    @Test fun `double exposures, focus and own stops`() {
        val n = detailed()
        assertTrue(n.library.canLogDetails)
        assertEquals(listOf(2.0, 2.9, 4.5, 8.0), Scales.apertures(n.library.lenses[0], 8.0, true))
        val roll = n.library.loaded[0]
        val frame = roll.shots[0]
        n.edit(frame, roll, mapOf("focus" to value("1.5"), "exposure_mode" to value("manual")))
        val e = ExtraExposure("e1", 7, 4.5, "1/30")
        n.save(e, frame, roll, now)
        n.save(e.copy(focus = "inf"), frame, roll)
        n.save(ExtraExposure("e2", aperture = 8.0), frame, roll)
        var shown = n.library.loaded[0].shots[0]
        assertEquals(listOf<String?>("1.5", "manual"), listOf(shown.focus, shown.exposureMode))
        assertEquals(listOf<Double?>(4.5, 8.0), shown.exposures?.map { it.aperture })
        assertEquals("inf", shown.exposures?.get(0)?.focus)
        assertEquals(2, n.library.loaded[0].nextNumber, "still one frame")
        assertEquals(n, copyOf(n))
        n.delete(e, frame, roll)
        shown = n.library.loaded[0].shots[0]
        assertEquals(1, shown.exposures?.size)
        for (ok in listOf("", "1.5", "0,7", ".5", "∞")) assertTrue(Focus.isValid(ok), ok)
        for (bad in listOf("far", "0", "1.5 m", "-1", "99999")) assertFalse(Focus.isValid(bad), bad)
        assertEquals(listOf("inf", "0.7", null), listOf("∞", "0,7", " ").map { Focus.stored(it) })
    }

    @Test fun `cloud messages`() {
        var n = detailed()
        assertEquals("example.com", n.library.relay?.host)
        assertTrue(n.letter().isEmpty)
        val a = assertNotNull(n.quickShot(5, at = now))
        val b = assertNotNull(n.quickShot(5, at = now))
        n.setPhoto("one.jpg", a.clientId)
        val sent = Wire.json.parseToJsonElement(n.letter().encoded("m1")) as JsonObject
        assertEquals(JsonPrimitive("m1"), sent["id"])
        assertEquals(listOf(a.clientId, b.clientId), (sent["ops"] as JsonArray).map { ((it as JsonObject)["client_id"] as JsonPrimitive).asText })
        assertEquals("""[{"client_id":"${a.clientId}","file":"one.jpg"}]""", sent["photos"].toString())

        // An older copy than the last sync on Wi-Fi is ignored, but its answers count.
        val ids = n.changes.map { it.id }
        val empty = """"state":{"cameras":[],"lenses":[],"stocks":[],"barcodes":[],"loaded":[],"in_stock":[]}"""
        n.read(Wire.answer("""{"at":900,"results":[{"id":"${ids[0]}","ok":true},{"id":"${ids[1]}","ok":false,"error":"No"}],"photos":[{"file":"one.jpg","ok":true}],$empty}"""))
        assertEquals(listOf(0, 1, 0), listOf(n.waiting.size, n.refused.size, n.waitingPhotos.size))
        assertEquals(2, n.library.cameras.size)
        assertEquals(listOf("one.jpg"), n.read(Wire.answer("""{"at":2000,$empty}""")), "a sent photo whose roll is gone")
        assertEquals(0, n.library.cameras.size)
        assertEquals(2000, n.syncedAt)

        n = detailed()
        n.read(Wire.answer("""{"at":3000,"off":true}"""))
        assertNull(n.library.relay)
        assertEquals(2, n.library.cameras.size, "only the relay goes")
    }

    @Test fun `reads what the computer encrypts`() {
        // Made by server/src/sync/box.js with the token "phone-token".
        val box = CloudBox("phone-token")
        assertEquals("93e9af0855af56bcf88db6462c21b982", box.id)
        val sealed = Base64.getDecoder().decode("pxMbTHC7GWWpIPFPotpGa5xqDy/2RSx4I3u+PwwahNUBRpcANLrLR0Krsp+5aUir22ek")
        assertEquals("hello from the computer", String(box.open(sealed, "computer")))
        assertFails { box.open(sealed, "phone") }
        assertEquals("hi", String(box.open(box.seal("hi".toByteArray(), "phone"), "phone")))
    }

    @Test fun `shows whole seconds with their unit`() =
        assertEquals(listOf("8 s", "1.5 s", "1/8", "B"), listOf("8", "1.5", "1/8", "B").map(Scales::shown))
}
