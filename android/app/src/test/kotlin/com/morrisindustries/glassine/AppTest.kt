package com.morrisindustries.glassine

import android.Manifest
import android.app.Application
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.location.Location
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Looper
import android.os.SystemClock
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.core.net.toUri
import com.morrisindustries.glassine.core.Wire
import com.morrisindustries.glassine.core.asDouble
import com.morrisindustries.glassine.core.asInt
import com.morrisindustries.glassine.core.asText
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.shadows.ShadowNetworkCapabilities
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.time.Duration
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Taps through the real app against a real desktop server (scripts/ios-test-server.js), over the real encrypted
 * connection. Run `npm ci` at the top of the repository first. Pictures of the screens go to app/build/screens.
 */
@RunWith(RobolectricTestRunner::class)
class AppTest {
    @get:Rule val ui = createEmptyComposeRule()
    private val context get() = RuntimeEnvironment.getApplication() as GlassineApp
    private lateinit var activity: ActivityController<MainActivity>

    @Before fun setUp() {
        shadowOf(context as Application).grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        val connections = context.getSystemService(ConnectivityManager::class.java)
        val wifi = ShadowNetworkCapabilities.newInstance().also { shadowOf(it).addTransportType(NetworkCapabilities.TRANSPORT_WIFI) }
        shadowOf(connections).setNetworkCapabilities(connections.activeNetwork, wifi)
    }

    @After fun stop() {
        if (::activity.isInitialized) activity.pause().stop().destroy()
        server?.destroy()
        server?.waitFor()
    }

    // The app

    private fun launch() { activity = Robolectric.buildActivity(MainActivity::class.java).setup() }
    private fun see(text: String, substring: Boolean = false) = ui.waitUntil("\"$text\" on screen", 15_000) { ui.onAllNodesWithText(text, substring).fetchSemanticsNodes().isNotEmpty() }
    private fun press(node: SemanticsNodeInteraction) {
        runCatching { node.performScrollTo() }
        node.assertIsEnabled().performSemanticsAction(SemanticsActions.OnClick)
        ui.waitForIdle()
    }
    private fun tap(text: String) { see(text); press(ui.onAllNodes(hasText(text) and hasClickAction()).onLast()) }
    private fun tapRow(vararg text: String) {
        for (t in text) see(t, true)
        press(ui.onAllNodes(text.map { hasText(it, true) }.reduce(SemanticsMatcher::and) and hasClickAction()).onFirst())
    }
    private fun tapLabel(label: String) = press(ui.onAllNodes(hasContentDescription(label, true) and hasClickAction()).onFirst())
    private fun type(field: String, text: String) { ui.onNode(hasText(field) and hasSetTextAction()).performTextReplacement(text); ui.waitForIdle() }
    private fun choose(label: String, option: String) { tapRow(label); tap(option) }
    private fun back() { ui.runOnUiThread { activity.get().onBackPressedDispatcher.onBackPressed() }; ui.waitForIdle() }
    private fun picture(name: String) {
        ui.waitForIdle()
        ui.runOnUiThread {
            val view = activity.get().window.decorView
            val b = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(b))
            File("build/screens").apply { mkdirs() }.resolve("$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    // The desktop

    private var server: Process? = null
    private fun startDesktop() {
        val root = File(System.getenv("GLASSINE_DESKTOP") ?: "../..").canonicalFile
        assumeTrue("Run npm ci first", File(root, "node_modules/fastify").exists())
        val dir = File("build/desktop").apply { deleteRecursively(); mkdirs() }.canonicalFile
        val log = File(dir, "log.txt")
        server = ProcessBuilder("node", "scripts/ios-test-server.js", "serve", dir.path).directory(root).redirectErrorStream(true).redirectOutput(log).start()
        repeat(300) { if (File(dir, "pair-url").run { exists() && length() > 0 }) return; Thread.sleep(100) }
        error("The desktop server didn't start: ${log.readText()}")
    }
    private fun desktop(path: String, method: String = "GET"): JsonElement {
        val c = URI("http://127.0.0.1:47399$path").toURL().openConnection() as HttpURLConnection
        c.requestMethod = method
        return Wire.json.parseToJsonElement(c.inputStream.use { it.readBytes().decodeToString() })
    }
    private fun list(path: String) = (desktop(path) as JsonArray).map { it as JsonObject }
    private fun JsonObject.of(key: String) = get(key) as? JsonPrimitive
    private fun frames(roll: JsonObject) = ((desktop("/api/rolls/${roll.of("id")}") as JsonObject)["frames"] as JsonArray).map { it as JsonObject }
    private fun pairingLink() = (desktop("/api/phone/pair", "POST") as JsonObject).of("url")!!.content
    /** As if the phone's camera app had read the code. */
    private fun open(link: String) { ui.runOnUiThread { activity.newIntent(Intent(Intent.ACTION_VIEW, link.toUri())) }; ui.waitForIdle() }
    /** Waits for the store. Its timers run on a clock that only moves when told to. */
    private fun wait(what: String, ready: Store.() -> Boolean) = ui.waitUntil(what, 30_000) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)); context.store.ready() }
    private fun synced() = wait("synced") { sync == SyncState.Idle && notebook.unsent == 0 && notebook.syncedAt != null }

    /** A first roll with no computer: add a camera and film, shoot, finish, develop and scan it. */
    private fun useAlone() {
        tap("Use on this phone")
        picture("02-no-cameras")
        tap("Add a camera")
        type("Name", "Mamiya 7")
        choose("Film format", "120")
        picture("03-add-camera")
        tap("Add")
        tap("Load film")
        picture("04-no-film")
        tap("Add film")
        picture("05-scan-box")
        tap("Add without a barcode")
        tapRow("Choose a film")
        type("Find a film", "gold 200")
        picture("06-choose-film")
        tapRow("Kodak Gold 200")
        picture("07-add-film")
        tap("Add 1 roll")
        see("Load Mamiya 7")
        tapRow("Kodak Gold 200")
        tap("Load")
        tap("Log shot 1")
        tap("Log shot 2")
        see("Log shot 3")
        tap("Finish roll")
        tap("Finish")
        tap("Lab")
        tap("Developed at home")
        tap("Save")
        see("Ready to scan")
        picture("08-lab")
        tapRow("Kodak Gold 200")
        see("2 frames", true)
        picture("09-finished-roll")
        back()
        tap("Mark scanned")
        tap("Save")
        see("Scanned")
        tap("Stats")
        see("frames shot", true)
        picture("10-stats")
    }

    @Test fun `works without a computer`() {
        launch()
        picture("01-welcome")
        useAlone()
        // It's all there after a restart, with nothing waiting for a computer.
        ui.waitForIdle()
        val again = Store(context)
        assertEquals(context.store.notebook, again.notebook)
        assertEquals(0, again.notebook.unsent)
        assertEquals(listOf(1, 2), again.library.developing!!.single().shots.map { it.number })
    }

    @Test fun `logs a roll and syncs it`() {
        startDesktop()
        launch()
        open(pairingLink())
        see("Leica M4")
        picture("11-cameras")
        tapLabel("Load film in Leica M4")
        tapRow("HP5 Plus")
        picture("12-load")
        val gps = shadowOf(context.getSystemService(LocationManager::class.java)).apply { setProviderEnabled(LocationManager.FUSED_PROVIDER, true) }
        tap("Load")
        see("Log shot 1")
        ui.runOnUiThread {
            gps.simulateLocation(Location(LocationManager.FUSED_PROVIDER).apply { latitude = -37.8136; longitude = 144.9631; accuracy = 8f; time = System.currentTimeMillis(); elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos() })
        }
        wait("a location") { location.recent != null }
        tapLabel("Aperture")
        tap("f/4")
        for (n in 1..4) tap("Log shot $n")
        tap("Undo")
        see("Log shot 4")
        tapLabel("Another exposure on frame 3")
        picture("13-double-exposure")
        tap("Add")
        see("Log shot 4")
        picture("14-roll")
        press(ui.onAllNodes(SemanticsMatcher("edits frame 3") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == "Edit frame 3" }).onFirst())
        see("Frame 3")
        picture("15-frame")
        type("Notes", "From the phone")
        tap("Save")
        back()
        synced()
        picture("16-synced")

        // Move one of the two rolls left in stock, then buy another.
        tap("Stock")
        picture("17-stock")
        tapRow("HP5 Plus", "35mm")
        tap("Move or edit")
        tapLabel("Fewer")
        choose("Kept in", "Freezer")
        picture("18-move")
        tap("Save")
        see("Freezer", true)
        picture("19-film")
        tap("Add more")
        choose("Kept in", "Fridge")
        tap("Add 1 roll")
        see("Load in camera")
        synced()

        // Load a roll into the other camera, take it out unused, then archive that camera.
        press(ui.onAllNodesWithText("Load in camera").onFirst())
        picture("20-load-from-stock")
        tap("Load")
        back()
        tap("Cameras")
        tapRow("Olympus XA")
        tapLabel("More")
        tap("Take out of the camera")
        picture("21-take-out")
        tap("Take out")
        tapLabel("Gear")
        assertEquals(0, ui.onAllNodesWithContentDescription("Add gear").fetchSemanticsNodes().size, "once paired, gear is added on the computer")
        tapRow("Olympus XA")
        type("Serial number", "A123")
        tap("Save")
        see("A123", true)
        picture("22-gear")
        tapRow("Olympus XA")
        tap("Archive")
        see("Archived")
        back()

        // Finish the roll and send it to the lab.
        tapRow("Leica M4")
        tap("Finish roll")
        picture("23-finish")
        tap("Finish")
        tap("Lab")
        tap("Send to lab")
        picture("24-send")
        tap("Save") // the lab used last is filled in
        see("Mark developed")
        picture("25-lab")
        synced()
        tap("Stats")
        see("Cost per frame", true)
        picture("26-stats")

        // It's all on the computer.
        val roll = list("/api/rolls?status=at_lab").single()
        val shots = frames(roll)
        assertEquals(listOf<Int?>(1, 2, 3), shots.map { it.of("number")?.asInt })
        assertEquals(listOf<Double?>(4.0, 4.0, 4.0), shots.map { it.of("aperture")?.asDouble })
        assertEquals(listOf<String?>("lens_id", "lens_id,aperture", "lens_id,aperture"), shots.map { it.of("assumed")?.asText })
        assertEquals("From the phone", shots[2].of("notes")?.asText)
        assertEquals(List<Double?>(3) { -37.8136 }, shots.map { it.of("lat")?.asDouble })
        assertEquals(1, (shots[2]["exposures"] as JsonArray).size)
        assertEquals("Hillvale", roll.of("lab")?.asText)
        val stock = list("/api/rolls?status=in_stock").filter { it.of("stock_id") == roll.of("stock_id") }
        assertEquals(listOf("freezer", "fridge", "fridge"), stock.map { it.of("storage")!!.content }.sorted())
        val xa = list("/api/cameras").single { it.of("name")?.asText == "Olympus XA" }
        assertEquals(1, xa.of("archived")?.asInt)
        assertEquals("A123", xa.of("serial")?.asText)
        assertEquals(0, list("/api/rolls?status=loaded").size)

        // Settings are kept, and it looks right in the dark.
        tapLabel("Settings")
        choose("Appearance", "Dark")
        choose("Open on", "Stock")
        picture("27-settings-dark")
        tapRow("Computer")
        see("Last synced", true)
        picture("28-sync-dark")
        back()
        back()
        for (t in Tab.entries) { tap(t.label); picture("29-${t.label.lowercase()}-dark") }
        assertEquals(Appearance.DARK to Tab.STOCK, Settings(context).run { appearance to startPage })

        // With the computer away, shots wait on the phone.
        server!!.destroy()
        server!!.waitFor()
        tap("Cameras")
        tapLabel("Load film in Leica M4")
        tapRow("HP5 Plus")
        tap("Load")
        tap("Log shot 1")
        wait("offline") { sync == SyncState.Offline }
        assertEquals(2, context.store.notebook.unsent)
        picture("30-roll-dark")
        back()
        see("2 to sync")
    }

    @Test fun `refuses a computer with another certificate`() {
        startDesktop()
        launch()
        open(pairingLink().replace(Regex("(?<=[?&]f=)[^&]+"), "ab".repeat(32)))
        see("Couldn't pair")
        assertNull(context.store.computer)
        tap("OK")
        // The same computer with the right code, so it was the certificate.
        open(pairingLink())
        see("Leica M4")
    }

    @Test fun `takes everything across when it pairs`() {
        startDesktop()
        launch()
        useAlone()
        open(pairingLink())
        wait("an answer") { computer != null && (sync is SyncState.Failed || sync == SyncState.Idle && notebook.unsent == 0) }
        if (context.store.library.adds == null) {
            // A desktop from before it could take them: the phone says so and keeps everything.
            assertTrue("Update Glassine on your computer" in (context.store.sync as SyncState.Failed).why)
            assertEquals("Kodak Gold 200", context.store.library.developing!!.single { it.id < 0 }.film)
            return
        }
        val roll = list("/api/rolls?status=scanned").single { it.of("camera_name")?.asText == "Mamiya 7" }
        assertEquals("home", roll.of("lab")?.asText)
        assertEquals(listOf<Int?>(1, 2), frames(roll).map { it.of("number")?.asInt })
    }
}
