package com.lukeymorris.glassine

import android.Manifest
import android.animation.ValueAnimator
import android.app.Application
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Insets
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.location.Location
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Bundle
import android.os.Looper
import android.os.SystemClock
import android.view.Display
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.widget.TextView
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import androidx.core.view.children
import androidx.core.content.FileProvider
import com.lukeymorris.glassine.core.Film
import com.lukeymorris.glassine.core.Gear
import com.lukeymorris.glassine.core.Mark
import com.lukeymorris.glassine.core.Wire
import com.lukeymorris.glassine.core.asDouble
import com.lukeymorris.glassine.core.asInt
import com.lukeymorris.glassine.core.asText
import com.lukeymorris.glassine.core.value
import com.lukeymorris.glassine.ui.Canister
import com.lukeymorris.glassine.ui.GlassineTheme
import com.lukeymorris.glassine.ui.MarkCanvas
import com.lukeymorris.glassine.ui.hasPrint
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
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowNetworkCapabilities
import org.robolectric.util.ReflectionHelpers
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
        // Robolectric's own code for reading pictures has to start on this thread, or it stops the whole test run.
        val dot = File(context.cacheDir, "dot.png").apply { outputStream().use { Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it) } }
        BitmapFactory.decodeFile(dot.path)
    }

    @After fun stop() {
        if (::activity.isInitialized) activity.pause().stop().destroy()
        server?.destroy()
        server?.waitFor()
        php?.destroy()
        Store.website = { Website(it) }
        // It remembers the first test's folder, and each test has its own.
        (FileProvider::class.java.getDeclaredField("sCache").apply { isAccessible = true }.get(null) as MutableMap<*, *>).clear()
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
    /** Slides a scale to a value, as TalkBack does. */
    private fun slide(scale: String, to: String) {
        val node = ui.onNodeWithContentDescription(scale)
        val last = node.fetchSemanticsNode().config[SemanticsProperties.ProgressBarRangeInfo].range.endInclusive.toInt()
        for (i in 0..last) { node.performSemanticsAction(SemanticsActions.SetProgress) { it(i.toFloat()) }; ui.waitForIdle(); if (set(scale) == to) return }
        error("$scale has no $to")
    }
    private fun set(scale: String) = ui.onNodeWithContentDescription(scale).fetchSemanticsNode().config[SemanticsProperties.StateDescription]
    private fun back() { ui.runOnUiThread { activity.get().onBackPressedDispatcher.onBackPressed() }; ui.waitForIdle() }
    /** Goes before the name when the same steps are pictured on something else. */
    private var on = ""
    private fun closeSheet() { ui.onNode(SemanticsMatcher.keyIsDefined(SemanticsActions.Dismiss)).performSemanticsAction(SemanticsActions.Dismiss); ui.waitForIdle() }
    private fun picture(name: String, of: Window? = null) {
        ui.waitForIdle()
        ui.runOnUiThread {
            val view = (of ?: activity.get().window).decorView
            val b = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(b))
            File("build/screens").apply { mkdirs() }.resolve("$on$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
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
        repeat(300) {
            if (File(dir, "pair-url").run { exists() && length() > 0 }) return
            if (!server!!.isAlive) error("The desktop server stopped: ${log.readText()}")
            Thread.sleep(100)
        }
        error("The desktop server didn't start: ${log.readText()}")
    }
    private fun desktop(path: String, method: String = "GET"): JsonElement {
        val c = URI("http://127.0.0.1:47399$path").toURL().openConnection() as HttpURLConnection
        c.requestMethod = method
        return Wire.json.parseToJsonElement(c.inputStream.use { it.readBytes().decodeToString() })
    }
    private fun list(path: String) = (desktop(path) as JsonArray).map { it as JsonObject }
    private fun send(path: String, method: String = "POST", vararg fields: Pair<String, Any?>): JsonElement {
        val c = URI("http://127.0.0.1:47399$path").toURL().openConnection() as HttpURLConnection
        c.requestMethod = method
        c.doOutput = true
        c.setRequestProperty("Content-Type", "application/json")
        c.outputStream.use { it.write(JsonObject(fields.associate { (k, v) -> k to if (v is Boolean) JsonPrimitive(v) else if (v is Number) JsonPrimitive(v) else JsonPrimitive(v as String?) }).toString().toByteArray()) }
        check(c.responseCode < 400) { "$path: ${c.errorStream.use { it.readBytes().decodeToString() }}" }
        return Wire.json.parseToJsonElement(c.inputStream.use { it.readBytes().decodeToString() })
    }
    private var php: Process? = null
    /** The user's website, with Sync turned on there by the computer. The app only takes a secure address, so that's changed on the way. */
    private fun startWebsite() {
        assumeTrue("Needs PHP", runCatching { ProcessBuilder("php", "-v").start().waitFor() == 0 }.getOrDefault(false))
        val dir = File("build/website").apply { deleteRecursively(); mkdirs() }.canonicalFile
        File(dir, "glassine-relay.php").writeBytes(URI("http://127.0.0.1:47399/api/phone/relay/file").toURL().readBytes())
        val port = java.net.ServerSocket(0).use { it.localPort }
        php = ProcessBuilder("php", "-d", "post_max_size=20M", "-S", "127.0.0.1:$port", "-t", dir.path).redirectErrorStream(true).redirectOutput(File(dir, "log.txt")).start()
        val url = "http://127.0.0.1:$port/glassine-relay.php"
        for (i in 1..100) if (runCatching { URI(url).toURL().readBytes() }.isSuccess) break else Thread.sleep(50)
        Store.website = { r -> Website(r, limit = 1000) { URI("$it".replace("https:", "http:")).toURL().openConnection() as HttpURLConnection } }
        send("/api/group/website", "PUT", "url" to url)
        send("/api/group/on", "POST", "web" to true)
    }
    private fun joinLink() = (send("/api/group/invite") as JsonObject).of("url")!!.content.replace("u=http%3A", "u=https%3A")
    private fun rolls() = context.store.library.run { loaded + developing.orEmpty() + parked.orEmpty() }
    /** Both ways, until the website has it all. */
    private fun shared() { repeat(2) { ui.runOnUiThread { context.store.groupNow() }; wait("sent") { !groupSyncing }; send("/api/group/sync") }; ui.runOnUiThread { context.store.groupNow() }; wait("received") { !groupSyncing } }
    private fun JsonObject.of(key: String) = get(key) as? JsonPrimitive
    private fun frames(roll: JsonObject) = ((desktop("/api/rolls/${roll.of("id")}") as JsonObject)["frames"] as JsonArray).map { it as JsonObject }
    private fun pairingLink() = (desktop("/api/phone/pair", "POST") as JsonObject).of("url")!!.content
    /** As if the phone's camera app had read the code. */
    private fun open(link: String) { ui.runOnUiThread { activity.newIntent(Intent(Intent.ACTION_VIEW, link.toUri())) }; ui.waitForIdle() }
    private fun fix(lat: Double, lng: Double) = Location(LocationManager.FUSED_PROVIDER).apply { latitude = lat; longitude = lng; accuracy = 8f; time = System.currentTimeMillis(); elapsedRealtimeNanos = SystemClock.elapsedRealtimeNanos() }
    /** Waits for the store. Its timers run on a clock that only moves when told to. */
    private fun wait(what: String, ready: Store.() -> Boolean) = ui.waitUntil(what, 30_000) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)); context.store.ready() }
    private fun synced() = wait("synced") { sync == SyncState.Idle && unsent == 0 && notebook.syncedAt != null }

    /** A first roll with no computer: add a camera and film, shoot, finish, develop and scan it. */
    private fun useAlone(device: String = "phone") {
        tap("Use on this $device")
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
            gps.simulateLocation(fix(-37.8136, 144.9631))
        }
        wait("a location") { location.recent != null }
        assertEquals("Not set", set("Aperture"))
        slide("Aperture", "f/4")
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
        // Move it. The map itself can't run here, but everything around it can.
        tap("Change location")
        see("Place frame 3")
        see("Where it was saved")
        fun window() = ShadowDialog.getLatestDialog().window!!
        picture("15-move", window())
        tap("Where I am now")
        ui.runOnUiThread { gps.simulateLocation(fix(-37.8059, 144.9722)) }
        ui.waitUntil("found", 15_000) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)); ui.onAllNodesWithText("37.80590° S, 144.97220° E").fetchSemanticsNodes().isNotEmpty() }
        see("from where it was saved", true)
        picture("15-moved", window())
        tap("Set")
        see("Save to keep it", true)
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
        // A finished roll still opens, to correct a shot.
        tapRow("HP5 Plus", "Hillvale")
        see("3 frames", true)
        picture("25-finished-roll")
        tapRow("1", "f/4")
        see("Frame 1")
        tap("Change location")
        tapLabel("Remove the location")
        see("No location saved")
        tap("Save")
        see("3 frames", true)
        back()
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
        assertEquals(listOf(null, -37.8136, -37.8059), shots.map { it.of("lat")?.asDouble })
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
        for (t in context.store.tabs) { tap(t.label); picture("29-${t.label.lowercase()}-dark") }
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

    // Tablets

    private fun gone(text: String, substring: Boolean = false) = assertEquals(0, ui.onAllNodesWithText(text, substring).fetchSemanticsNodes().size, "\"$text\" isn't on screen")
    private fun there(label: String) = ui.onAllNodesWithContentDescription(label).fetchSemanticsNodes().isNotEmpty()
    private fun tapFrame(n: Int) = press(ui.onNode(SemanticsMatcher("edits frame $n") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == "Edit frame $n" }))
    /** Picks up a roll's canister, beside its name, and puts it down under a stage's heading. */
    private fun drag(film: String, stage: String, shot: String) {
        val from = ui.onNodeWithText(film, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val to = ui.onNodeWithText(stage).fetchSemanticsNode().boundsInRoot
        val start = Offset(from.left - 90, from.center.y)
        val end = Offset(to.left + 120, to.bottom + 260)
        ui.onAllNodes(isRoot()).onFirst().performTouchInput { down(start); for (i in 1..10) moveTo(start + (end - start) * (i / 10f)) }
        picture(shot)
        ui.onAllNodes(isRoot()).onFirst().performTouchInput { up() }
        ui.waitForIdle()
    }
    /** As if the tablet was turned, or its window made narrower. */
    private fun resize(size: String) {
        val kept = Bundle()
        activity.pause().stop().saveInstanceState(kept).destroy()
        RuntimeEnvironment.setQualifiers(size)
        activity = Robolectric.buildActivity(MainActivity::class.java).setup(kept)
        ui.waitForIdle()
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun `uses a tablet's width`() {
        startDesktop()
        launch()
        picture("40-tablet-welcome")
        open(pairingLink())
        see("No film loaded")
        picture("41-tablet-empty")
        tapLabel("Load film in Leica M4")
        tapRow("HP5 Plus")
        picture("42-tablet-load")
        tap("Load")
        see("No frame chosen")
        for (n in 1..3) tap("Log shot $n")
        // The latest frame is beside the roll, and each new one takes its place.
        see("Frame 3")
        gone("Save")
        type("Notes", "Typed and left")
        see("Save")
        picture("43-tablet-cameras")
        // Choosing another frame keeps what was typed.
        tapFrame(1)
        see("Frame 1")
        gone("Frame 3")
        see("Typed and left") // in the list
        type("Notes", "A mistake")
        tapLabel("Cancel")
        gone("A mistake")
        choose("Exposure compensation", "+1")
        tap("Save")
        gone("Save")
        see("Frame 1")
        type("Notes", "Half typed")

        // Turning it saves that too. Turned upright, then beside another app, and back.
        resize("w800dp-h1280dp-xhdpi")
        see("Frame 1")
        see("Half typed")
        picture("44-tablet-upright")
        resize("w600dp-h960dp-xhdpi")
        see("Frame 1")
        gone("Log shot 4") // the frame covers the roll
        picture("45-small-tablet-frame")
        tapLabel("Cancel")
        see("Log shot 4")
        gone("Frame 1")
        picture("46-small-tablet-roll")
        resize("w411dp-h891dp-xhdpi")
        see("Log shot 4")
        gone("Stock") // the phone's layout: a roll covers the tabs
        back()
        see("Stock")
        resize("w1280dp-h800dp-xhdpi")
        tap("Log shot 4")
        see("Frame 4")

        // An exposure covers everything, then comes back to where it was.
        tapLabel("Another exposure on frame 4")
        see("Another exposure")
        gone("Log shot 5")
        tap("Add")
        see("Frame 4")
        see("2 exposures", true)

        tap("Stock")
        see("Move or edit")
        picture("47-tablet-stock")
        tapRow("Portra 400")
        assertEquals(3, ui.onAllNodesWithText("Kodak Portra 400").fetchSemanticsNodes().size, "running low, in the list and open beside it")
        tap("Load in camera")
        see("Load Kodak Portra 400")
        back()
        see("Move or edit")
        tap("Cameras")
        see("Log shot 5") // still the same roll
        tap("Finish roll")
        tap("Finish")
        see("No film loaded")
        tap("Lab")
        see("At the lab")
        picture("48-tablet-lab")
        // Picked up and put down at the lab. Cancelling leaves it where it was.
        drag("Ilford HP5 Plus", "At the lab", "48b-tablet-drag")
        see("Send to lab")
        back()
        see("Developed at home")
        tap("Send to lab")
        picture("49-tablet-send")
        tap("Save")
        see("Mark developed")
        tap("Stats")
        see("Cost per frame", true)
        picture("50-tablet-stats")
        resize("w800dp-h1280dp-xhdpi")
        picture("51-tablet-stats-upright")
        tap("Lab")
        picture("52-tablet-lab-upright")
        tap("Stock")
        picture("53-tablet-stock-upright")
        tapLabel("Settings")
        picture("54-tablet-settings")
        choose("Appearance", "Dark")
        back()
        resize("w600dp-h960dp-xhdpi")
        picture("55-small-tablet-stock-dark")
        synced()
        val shots = frames(list("/api/rolls?status=at_lab").single())
        assertEquals(listOf<String?>("Half typed", null, "Typed and left", null), shots.map { it.of("notes")?.asText })
        assertEquals(1.0, shots[0].of("exposure_comp")?.asDouble)
    }

    // Contact sheets

    private fun canvas(): MarkCanvas {
        fun find(v: View): MarkCanvas? = v as? MarkCanvas ?: (v as? ViewGroup)?.children?.firstNotNullOfOrNull(::find)
        var found: MarkCanvas? = null
        ui.waitUntil("a sheet to draw on", 15_000) { found = find(activity.get().window.decorView); found?.isLaidOut == true }
        return found!!
    }
    /** What TalkBack finds on the sheet: "Frame 1, 1 mark" and where it is. */
    @Suppress("DEPRECATION")
    private fun onSheet(): Map<String, Rect> = canvas().let { v ->
        val host = v.accessibilityNodeProvider
        (0 until 8).mapNotNull { host.createAccessibilityNodeInfo(it) }.associate { n -> n.contentDescription.toString() to Rect().also(n::getBoundsInParent) }
    }
    private fun frame(n: Int) = onSheet().entries.single { it.key == "Frame $n" || it.key.startsWith("Frame $n,") }.value
    /** One touch across a frame, from and to fractions of it. */
    private fun stroke(n: Int, from: Pair<Double, Double>, to: Pair<Double, Double>, tool: Int = MotionEvent.TOOL_TYPE_STYLUS, button: Int = 0, end: Int = MotionEvent.ACTION_UP) {
        val at = frame(n)
        val start = SystemClock.uptimeMillis()
        val who = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = tool })
        fun send(action: Int, k: Double, time: Long) {
            val where = arrayOf(MotionEvent.PointerCoords().apply {
                x = (at.left + at.width() * (from.first + (to.first - from.first) * k)).toFloat()
                y = (at.top + at.height() * (from.second + (to.second - from.second) * k)).toFloat()
                pressure = (0.2 + 0.5 * k).toFloat()
            })
            ui.runOnUiThread { canvas().dispatchTouchEvent(MotionEvent.obtain(start, start + time, action, 1, who, where, 0, button, 1f, 1f, 1, 0, InputDevice.SOURCE_STYLUS, 0)) }
        }
        send(MotionEvent.ACTION_DOWN, 0.0, 0)
        if (from != to) for (i in 1..20) send(MotionEvent.ACTION_MOVE, i / 20.0, i * 8L)
        send(end, 1.0, 170)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(600)) // a hand is let through again half a second after the pen
        ui.waitForIdle()
    }
    private fun marked() = onSheet().keys.filter { "mark" in it }
    private fun pictures() = ui.waitUntil("the pictures", 30_000) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)); context.store.sheets.run { !loading && book.sheets.values.any { s -> s.frames.all { picture(it) != null } } } }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun `marks a contact sheet`() {
        startDesktop()
        launch()
        open(pairingLink())
        see("Leica M4")
        synced()
        tap("Sheets")
        see("No roll chosen")
        picture("60-tablet-sheets")
        tapRow("Kodak Portra 400")
        pictures()
        picture("61-tablet-sheet")
        assertEquals(8, onSheet().size)

        stroke(1, 0.2 to 0.2, 0.6 to 0.7)
        assertEquals(listOf("Frame 1, 1 mark"), marked())
        tapLabel("Yellow pencil")
        stroke(2, 0.1 to 0.5, 0.9 to 0.5)
        tapLabel("White pencil")
        stroke(3, 0.3 to 0.3, 1.2 to 0.6) // over the edge, onto the next frame
        tapLabel("Crop")
        stroke(4, 0.25 to 0.25, 0.75 to 0.75) // the upright one
        assertEquals(4, marked().size)
        tapLabel("Undo")
        assertEquals(3, marked().size)
        tapLabel("Redo")
        assertEquals(4, marked().size)
        // A finger or palm draws nothing, and a line Android takes back leaves nothing.
        stroke(5, 0.2 to 0.2, 0.6 to 0.7, MotionEvent.TOOL_TYPE_FINGER)
        stroke(5, 0.2 to 0.2, 0.6 to 0.7, end = MotionEvent.ACTION_CANCEL)
        assertEquals(4, marked().size)
        // The pen's other end and its button rub out.
        stroke(2, 0.5 to 0.2, 0.5 to 0.8, MotionEvent.TOOL_TYPE_ERASER)
        assertEquals(3, marked().size)
        tapLabel("Undo")
        assertEquals(4, marked().size)
        tapLabel("Red pencil")
        stroke(2, 0.5 to 0.2, 0.5 to 0.8, button = MotionEvent.BUTTON_STYLUS_PRIMARY)
        assertEquals(3, marked().size)
        tapLabel("Undo")
        tapLabel("Draw with a finger")
        stroke(6, 0.5 to 0.5, 0.5 to 0.5, MotionEvent.TOOL_TYPE_FINGER)
        assertEquals(5, marked().size, "a dot")
        tapLabel("Draw with a finger")
        picture("62-tablet-marked")

        // The loupe goes where it's put and doesn't draw.
        tapLabel("Loupe")
        stroke(2, 0.5 to 0.9, 0.6 to 0.9, MotionEvent.TOOL_TYPE_FINGER)
        stroke(3, 0.5 to 0.5, 0.5 to 0.5)
        assertEquals(5, marked().size)
        picture("62b-tablet-loupe")
        tapLabel("Red pencil")

        // A tap opens the frame.
        stroke(1, 0.5 to 0.5, 0.5 to 0.5, MotionEvent.TOOL_TYPE_FINGER)
        see("Pick")
        tap("Pick")
        tapLabel("4 stars")
        ui.waitUntil("the larger picture", 15_000) { context.noBackupFilesDir.walk().any { it.name.endsWith("-large.jpg") } }
        stroke(1, 0.2 to 0.8, 0.8 to 0.8)
        picture("63-tablet-frame")
        tapLabel("Next frame")
        see("Frame 2")
        back()
        assertTrue("Frame 1, pick, 4 stars, 2 marks" in onSheet().keys)
        tapLabel("Hide marks")
        picture("64-tablet-hidden")
        tapLabel("Show marks")

        // All of it reached the computer.
        synced()
        val roll = list("/api/rolls?status=scanned").single { r -> r.of("id")?.asInt == context.store.sheets.book.rolls!!.single().id }
        val there = frames(roll)
        assertEquals(listOf(1, 2, 3, 4, 6), there.filter { it.of("marks")?.asText != null }.map { it.of("number")!!.asInt })
        assertEquals(listOf<Int?>(1, 4), there[0].run { listOf(of("flag")?.asInt, of("rating")?.asInt) })
        val first = Wire.json.decodeFromString<List<Mark>>(there[0].of("marks")!!.content)
        assertEquals(listOf(Mark.Colour.RED, Mark.Colour.RED), first.map { it.colour })
        // Frame 1 is three wide and two high, so 0.7 of the way down is 0.467 of its width.
        first[0].points.last().let { assertEquals(0.6, it.x, 0.01); assertEquals(0.467, it.y, 0.01) }
        assertTrue(first[0].points.first().pressure < first[0].points.last().pressure, "the line gets thicker")

        // The copy to share. Robolectric can't make PDFs, so scripts/android-check.js tries that one.
        val sheet = context.store.sheets.run { book.sheets.values.single() }
        val paper = SheetPaper(sheet, context.store.sheets.files(sheet), true)
        File("build/screens/65-shared.jpg").outputStream().use { paper.jpeg(it) }
        tapLabel("Share")
        picture("66-tablet-share")
        tap("Share as a picture")
        var sent: Intent? = null
        ui.waitUntil("the share menu", 15_000) { shadowOf(Looper.getMainLooper()).idle(); sent = sent ?: shadowOf(activity.get()).nextStartedActivity; sent != null }
        assertEquals(Intent.ACTION_CHOOSER, sent!!.action)
        assertTrue(File(context.cacheDir, "shared").listFiles()!!.single().run { name.startsWith("Glassine ") && length() > 10_000 })

        // Turned, beside another app, and with the computer away.
        resize("w800dp-h1280dp-xhdpi")
        pictures()
        assertEquals(5, marked().size)
        picture("67-tablet-sheet-upright")
        tapLabel("Back")
        see("5 marked", true)
        picture("68-tablet-sheets-upright")
        server!!.destroy()
        server!!.waitFor()
        tap("Lab")
        tap("Open contact sheet")
        ui.runOnUiThread { context.store.settings.appearance = Appearance.DARK }
        resize("w600dp-h960dp-xhdpi")
        pictures()
        stroke(5, 0.2 to 0.2, 0.6 to 0.7)
        tapLabel("Clear marks")
        tap("Clear marks")
        assertEquals(0, marked().size)
        tapLabel("Undo")
        assertEquals(6, marked().size)
        picture("69-small-tablet-sheet-dark")
        wait("offline") { sync == SyncState.Offline && unsent > 0 }
        see("Kodak Portra 400")
        tapLabel("Back")
        see("to sync", true)
        // It's all kept on the tablet.
        val before = context.store.sheets.book.changes
        var again = SheetStore(context)
        ui.waitUntil("everything saved", 10_000) { again = SheetStore(context).also { it.use(context.store.computer, { null }, {}) }; again.book.changes == before }
        assertEquals(6, again.book.waiting.size)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun `works on a tablet without a computer`() {
        on = "tablet-"
        launch()
        useAlone("tablet")
        assertEquals(listOf(1, 2), context.store.library.developing!!.single().shots.map { it.number })
    }

    /** The steps are on the empty screen itself, or behind a button in a narrow window. */
    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun `pairs from the empty contact sheets`() {
        startDesktop()
        startWebsite()
        launch()
        tap("Use on this tablet")
        tap("Sheets")
        see("Your scanned rolls will be listed here.")
        see("Everything on this tablet goes across", true)
        gone("No roll chosen")
        ui.onNodeWithText("Scan the code").assertIsDisplayed()
        picture("80-pair-wide")
        tap("Scan the code")
        see("Scan the pairing code")
        tapLabel("Cancel")
        resize("w800dp-h1280dp-xhdpi")
        ui.onNodeWithText("Scan the code").assertIsDisplayed()
        gone("Your scanned rolls will be listed here.")
        picture("81-pair-upright")
        // Beside another app, there's only room for a button.
        resize("w400dp-h800dp-xhdpi")
        // The window stays as it is, on a screen that's a tablet's again.
        shadowOf(context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)).run { setRealWidth(2560); setRealHeight(1600) }
        tap("Lab")
        tap("Sheets")
        gone("Scan the code")
        picture("82-pair-narrow")
        tap("Pair with your computer")
        ui.onNodeWithText("Scan the code").assertIsDisplayed()
        picture("83-pair-steps")
        back()
        // With Sync on, the log doesn't need the computer.
        open(joinLink())
        tap("Join")
        wait("joined") { sharing && !groupBusy }
        ui.runOnUiThread { context.store.settings.appearance = Appearance.DARK }
        resize("w1280dp-h800dp-xhdpi")
        back()
        see("Sync carries your log", true)
        gone("Everything on this tablet goes across", true)
        picture("84-pair-sync-dark")
        // Read by the tablet's camera app while the scanner is open.
        tap("Scan the code")
        open(pairingLink())
        ui.waitUntil("the scanned roll", 30_000) { shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(100)); ui.onAllNodesWithText("Kodak Portra 400").fetchSemanticsNodes().isNotEmpty() }
        gone("Scan the pairing code")
        gone("Scan the code")
        see("No roll chosen")
        picture("85-paired")
    }

    @Test @Config(qualifiers = "w600dp-h960dp-xhdpi") fun `has room for the pairing steps in large text`() {
        RuntimeEnvironment.setFontScale(2f)
        launch()
        tap("Use on this tablet")
        tap("Sheets")
        picture("86-pair-large-text")
        ui.onNodeWithText("Scan the code").performScrollTo().assertIsDisplayed()
        picture("87-pair-large-text-end")
    }

    @Test fun `draws the film in its real colours`() {
        val drawn = Film.all.filter { hasPrint(it.title) }
        assertEquals(188, drawn.size, "every film with a drawing is in the list under the same name")
        val main = drawn.filterIndexed { i, _ -> i % 4 == 0 }
        val others = listOf("Konica Centuria 100", "Yodica Vega", "Rollei RPX 25", "Kodak Verichrome Pan", "ADOX HR-50", "AgfaPhoto APX 100", "Agfa Vista 200", "Ilford SFX 200", "Fujifilm C200", "Fujifilm Velvia 100", "Fujifilm Neopan 400", "Fujifilm Astia 100F", "Kodak Vision3 500T", "Kodak Plus-X 125", "Kodak Elite Chrome 100", "Kodak ProImage 100", "Kodak Portra 160NC", "CineStill RedRum", "CineStill BwXX", "Lomography LomoChrome Purple XR 100-400", "Lomography Lady Grey 400", "Foma Retropan 320", "Kentmere Pan 200", "Harman Switch Azure 125").map { t -> Film.all.first { it.title == t } }
        launch()
        for (dark in listOf(false, true)) {
            ui.runOnUiThread {
                activity.get().setContent {
                    GlassineTheme(dark) {
                        Surface(Modifier.fillMaxSize()) {
                            FlowRow(Modifier.padding(12.dp), Arrangement.spacedBy(6.dp), Arrangement.spacedBy(6.dp)) {
                                for (f in main + others) Canister(f.title, f.boxIso, "35mm", 58.dp)
                                for (f in main.takeLast(12)) Canister(f.title, f.boxIso, if (f.name.startsWith("T")) "sheet" else "120", 58.dp)
                            }
                        }
                    }
                }
            }
            picture(if (dark) "85-canisters-dark" else "85-canisters")
        }
    }

    @Test @Config(qualifiers = "w800dp-h360dp-xhdpi") fun `logs with the phone on its side`() {
        loaded()
        slide("Shutter", "1/250")
        picture("86-roll-side")
        tap("Log shot 1")
        assertEquals("1/250", shots().single().shutter)
        assertEquals("1/250, same as the last shot", set("Shutter"))
    }

    @Test @Config(qualifiers = "w891dp-h411dp-xhdpi") fun `keeps the phone's layout on its side`() {
        launch()
        tap("Use on this phone")
        val stock = ui.onNodeWithText("Stock").fetchSemanticsNode()
        assertTrue(stock.boundsInRoot.top > activity.get().window.decorView.height / 2, "the tabs are along the bottom")
    }

    // The light meter, long exposures and logging from outside

    private fun loaded(device: String = "phone") {
        launch()
        tap("Use on this $device")
        ui.runOnUiThread {
            val store = context.store
            val lens = store.addLens("Summicron 50mm f/2", 2.0, "")
            val camera = store.addCamera("Leica M4", "35mm", lens, "")
            val film = store.film(Film.all.first { it.title == "Ilford HP5 Plus" })
            store.purchase(null, film, "35mm", 36, 1, 1, null, null, null)
            store.load(store.library.inStock[0], store.library.camera(camera)!!, 400)
        }
        tapRow("Leica M4")
        see("Log shot 1")
    }
    private fun shots() = context.store.library.loaded.single().shots
    private fun light(ev: Double) { ui.runOnUiThread { context.store.pretendLight = ev }; ui.waitForIdle() }
    private fun dial() = ui.onNodeWithContentDescription("Aperture and shutter pairs").fetchSemanticsNode().config[SemanticsProperties.StateDescription]

    @Test fun `meters the light`() {
        context.store.pretendLight = 13.0
        loaded()
        tap("Light meter")
        assertEquals("f/8 at 1/500", dial())
        see("EV\u00A013.0  ·  ISO\u00A0400")
        picture("70-meter")
        // It has read the light once, and doesn't follow it until asked.
        light(14.0)
        assertEquals("f/8 at 1/500", dial())
        tap("Meter again")
        assertEquals("f/8 at 1/1000", dial())
        light(9.0)
        assertEquals("f/8 at 1/1000", dial())
        tap("Live")
        light(8.9)
        assertEquals("f/8 at 1/30", dial())
        tap("Once")
        assertEquals("f/8 at 1/30", dial())
        light(14.0)
        assertEquals("f/8 at 1/30", dial())
        tap("Live")
        light(13.4) // between two shutters, which still sit in the middle
        picture("70b-meter-live")
        light(13.0)
        // Slide to smaller and wider apertures.
        ui.onNodeWithContentDescription("Aperture and shutter pairs").performTouchInput { swipe(center, center.copy(x = center.x - 70.dp.toPx() * 1.2f), 400) }
        ui.waitForIdle()
        assertEquals("f/11 at 1/250", dial())
        ui.onNodeWithContentDescription("Aperture and shutter pairs").performTouchInput { click(center.copy(x = center.x - 2 * 70.dp.toPx())) }
        ui.waitForIdle()
        assertEquals("f/5.6 at 1/1000", dial())
        light(15.0)
        see("Too bright by 2 stops. Use a smaller aperture.")
        ui.onNodeWithText("Log shot 1").assertIsNotEnabled()
        picture("71-meter-too-bright")
        light(13.0)
        tapLabel("1/1000, keep this shutter")
        light(11.0)
        assertEquals("f/2.8 at 1/1000", dial())
        tapLabel("f/2.8, keep this aperture")
        light(13.0)
        tap("Spot")
        tap("Shadow")
        assertEquals("f/2.8 at 1/8000".length, dial().length)
        see("Too bright", true)
        tap("Whole")
        // More light for the film, kept with the shot.
        tapLabel("Adjustments")
        tapLabel("More, Exposure compensation")
        tapLabel("More, Exposure compensation")
        picture("72-meter-adjust", ShadowDialog.getLatestDialog().window!!)
        closeSheet()
        ui.onNodeWithContentDescription("Aperture and shutter pairs").performTouchInput { click(center.copy(x = center.x + 2 * 70.dp.toPx())) }
        ui.waitForIdle()
        assertEquals("f/5.6 at 1/500", dial())
        tap("Log shot 1")
        see("Shot 1 logged")
        picture("73-meter-logged")
        tap("Log shot 2")
        assertEquals(listOf(5.6, 5.6), shots().map { it.aperture })
        assertEquals(listOf("1/500", "1/500"), shots().map { it.shutter })
        assertEquals(listOf(1.0, 1.0), shots().map { it.exposureComp })
        assertEquals(listOf("lens_id", "lens_id"), shots().map { it.assumed })
        tap("Undo")
        assertEquals(1, shots().size)
        tap("Use settings")
        see("Log shot 2")
        picture("74-metered-roll")
        assertEquals(listOf("f/5.6", "1/500"), listOf("Aperture", "Shutter").map(::set))

        // At night the film needs longer than the meter says.
        light(1.0)
        tap("Light meter")
        see("needs about", true)
        picture("75-meter-night")
        tap("Timer")
        see("Expose for")
        picture("76-long-exposure")
        press(ui.onAllNodes(hasText("Start ", true) and hasClickAction()).onFirst())
        see("Get ready to open")
        SystemClock.sleep(6000)
        ui.waitUntil("the shutter open", 15_000) { ui.onAllNodesWithText("Shutter closed early").fetchSemanticsNodes().isNotEmpty() }
        picture("77-timer")
        tap("Shutter closed early")
        press(ui.onAllNodes(hasText("Log shot 2 at", true) and hasClickAction()).onFirst())
        see("Light meter")
        assertEquals(2, shots().size)
        back()
        tap("Undo")
        assertEquals(1, shots().size)

        // For no film, from the cameras.
        back()
        light(13.0)
        ui.runOnUiThread { context.store.settings.appearance = Appearance.DARK }
        tapLabel("Light meter")
        picture("78-meter-no-film-dark")
        tapLabel("Adjustments")
        tapLabel("Less, ISO")
        closeSheet()
        see("EV\u00A013.0  ·  ISO\u00A0320")
    }

    @Test @Config(qualifiers = "w740dp-h360dp-xhdpi") fun `meters with the phone on its side`() {
        context.store.pretendLight = 5.0
        loaded()
        tap("Light meter")
        see("Slow to hold by hand. Try a tripod.")
        picture("79-meter-side")
        tap("Log shot 1")
        assertEquals("1/2", shots().single().shutter)
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun `meters on a small phone`() {
        context.store.pretendLight = 13.0
        loaded()
        picture("80-roll-small")
        tap("Light meter")
        picture("81-meter-small")
        tap("Log shot 1")
        assertEquals(1, shots().size)
    }

    private fun loading() = ui.onAllNodesWithTag("loading").fetchSemanticsNodes().isNotEmpty()

    @Test fun `opens with a loading screen that a tap skips`() {
        ui.mainClock.autoAdvance = false
        launch()
        ui.mainClock.advanceTimeByFrame()
        assertTrue(loading())
        ui.mainClock.advanceTimeBy(800)
        picture("loading")
        assertTrue(loading())
        ui.mainClock.advanceTimeBy(900)
        assertTrue(!loading(), "it's over after 1.6 seconds")
        assertTrue(ui.onAllNodesWithText("Use on this phone").fetchSemanticsNodes().isNotEmpty())

        // Opened again while Android still has the app: straight in.
        activity.pause().stop().destroy()
        launch()
        ui.mainClock.advanceTimeByFrame()
        assertTrue(!loading())

        activity.pause().stop().destroy()
        context.started = false
        launch()
        ui.mainClock.advanceTimeBy(300)
        assertTrue(loading())
        ui.onNodeWithTag("loading").performTouchInput { click() }
        ui.mainClock.advanceTimeBy(250)
        assertTrue(!loading(), "a tap skips it")
        ui.mainClock.autoAdvance = true
    }

    @Test fun `slides to the next tab`() {
        launch()
        useAlone() // ends on Stats
        tap("Lab")
        fun title(name: String) = ui.onAllNodes(hasText(name) and isHeading()).fetchSemanticsNodes().map { it.boundsInRoot.left }
        val rest = title("Lab").first()
        ui.mainClock.autoAdvance = false
        ui.onNode(hasText("Stats") and hasClickAction()).performSemanticsAction(SemanticsActions.OnClick)
        val seen = List(7) { ui.mainClock.advanceTimeByFrame(); title("Stats") to title("Lab") }
        assertTrue(seen.last().let { (stats, lab) -> stats.first() > rest && lab.all { it < rest } }, "both move left: $seen")
        picture("tab-moving")
        ui.mainClock.advanceTimeBy(500)
        ui.onNode(hasText("Stats") and hasClickAction()).assertIsSelected()
        assertEquals(rest, title("Stats").first())
        assertEquals(emptyList(), title("Lab"), "the last tab has gone")
        ui.mainClock.autoAdvance = true
    }

    @Test fun `buttons shrink while they're pressed`() {
        loaded()
        val button = ui.onNode(hasText("Log shot 1") and hasClickAction())
        fun width() = button.fetchSemanticsNode().boundsInRoot.width
        val whole = width()
        fun pressed(): Float {
            button.performTouchInput { down(center) }
            ui.mainClock.advanceTimeBy(400)
            return width() / whole
        }
        assertEquals(0.96f, pressed(), 0.005f)
        button.performTouchInput { cancel() }
        ui.mainClock.advanceTimeBy(400)
        assertEquals(whole, width())

        ReflectionHelpers.callStaticMethod<Unit>(ValueAnimator::class.java, "setDurationScale", ReflectionHelpers.ClassParameter.from(Float::class.javaPrimitiveType, 0f))
        assertEquals(1f, pressed(), "still when animations are turned off")
        button.performTouchInput { cancel() }
    }

    @Test fun `still has a location after standing still`() {
        val gps = shadowOf(context.getSystemService(LocationManager::class.java)).apply { setProviderEnabled(LocationManager.FUSED_PROVIDER, true) }
        loaded()
        ui.runOnUiThread { gps.simulateLocation(fix(-37.8136, 144.9631)) }
        wait("a location") { location.recent != null }
        repeat(2) {
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMinutes(4))
            ui.runOnUiThread { gps.simulateLocation(fix(-37.8136, 144.9631)) }
            shadowOf(Looper.getMainLooper()).idle()
        }
        tap("Log shot 1")
        assertEquals(-37.8136, shots().single().lat)
    }

    /** The keyboard leaves room for the map and the places found, however large the text. */
    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun `moves a shot on a small phone with large text`() {
        RuntimeEnvironment.setFontScale(2f)
        loaded()
        tap("Log shot 1")
        val row = SemanticsMatcher("edits frame 1") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == "Edit frame 1" }
        ui.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(row)
        press(ui.onAllNodes(row).onFirst())
        ui.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText("Add a location"))
        tap("Add a location")
        see("Place frame 1")
        val window = ShadowDialog.getLatestDialog().window!!
        picture("92-move-large", window)
        fun map() = ui.onNodeWithTag("spotMap").fetchSemanticsNode().boundsInWindow.height / context.resources.displayMetrics.density
        assertTrue(map() >= 150, "the map is ${map()} dp high")
        val keyboard = (260 * context.resources.displayMetrics.density).toInt()
        ui.runOnUiThread { window.decorView.dispatchApplyWindowInsets(WindowInsets.Builder().setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, keyboard)).setVisible(WindowInsets.Type.ime(), true).build()) }
        ui.waitForIdle()
        picture("93-move-typing", window)
        assertTrue(map() in 150f..245f, "the map is ${map()} dp high above the keyboard")
    }

    @Test fun `says so without a camera`() {
        loaded()
        tap("Light meter")
        see("This device has no camera.")
        ui.onNodeWithText("Log shot 1").assertIsNotEnabled()
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun `has no meter on a tablet yet`() {
        startDesktop()
        launch()
        open(pairingLink())
        see("No film loaded")
        tapLabel("Load film in Leica M4")
        tapRow("HP5 Plus")
        tap("Load")
        see("Log shot 1")
        gone("Light meter")
        assertEquals(false, there("Light meter"))
    }

    @Test fun `logs without opening the app`() {
        loaded()
        val store = context.store
        val host = AppWidgetManager.getInstance(context)
        val widget = shadowOf(host).createWidget(RollWidget::class.java, R.layout.widget_roll)
        fun view() = shadowOf(host).getViewFor(widget)
        fun text(id: Int) = view().findViewById<TextView>(id).text.toString()
        fun press(id: Int) { view().findViewById<View>(id).performClick(); shadowOf(Looper.getMainLooper()).idle() }
        ui.runOnUiThread {
            host.updateAppWidgetOptions(widget, Bundle().apply { putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 300) })
            showOutside(context, store)
            assertEquals(listOf("Leica M4", "0", "1"), listOf(R.id.widget_camera, R.id.widget_count, R.id.widget_next).map(::text))
            press(R.id.widget_log)
            press(R.id.widget_log)
            assertEquals(listOf("2", "/ 36", "Undo 2"), listOf(R.id.widget_count, R.id.widget_all, R.id.widget_undo).map(::text))
            for ((dp, name) in listOf(300 to "82-widget", 150 to "83-widget-small")) {
                host.updateAppWidgetOptions(widget, Bundle().apply { putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, dp) })
                showOutside(context, store)
                val v = view()
                val d = context.resources.displayMetrics.density
                val (w, h) = (dp * d).toInt() to (140 * d).toInt()
                v.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h, View.MeasureSpec.EXACTLY))
                v.layout(0, 0, w, h)
                val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                v.draw(Canvas(b))
                File("build/screens").apply { mkdirs() }.resolve("$name.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
            }
            press(R.id.widget_undo)
            assertEquals("1", text(R.id.widget_count))
            store.logOutside()
        }
        assertEquals(listOf(1, 2), shots().map { it.number })
        // Once the app has been opened, only the app undoes.
        ui.runOnUiThread { store.setActive(true); assertEquals(false, store.canUndoOutside(shots().first().number)); store.undoOutside(store.library.loaded.single().id) }
        assertEquals(2, shots().size)
        ui.runOnUiThread { store.finish(store.library.loaded.single()); assertNull(store.logOutside()) }
        assertEquals(View.VISIBLE, view().findViewById<View>(R.id.widget_empty).visibility)
    }

    @Test fun `keeps a roll in each film back`() {
        on = "backs-"
        startDesktop()
        launch()
        open(pairingLink())
        see("Leica M4")
        synced()
        fun gear() { tapLabel("Gear"); tapRow("Leica M4") }
        gear()
        tap("Takes film backs")
        see("Lets you load more than one roll at a time.")
        picture("1-gear")
        tap("Save")
        back()

        // The first one went in the camera an hour ago.
        tapLabel("Load film in Leica M4")
        see("Load back A")
        tapRow("HP5 Plus")
        see("Loaded")
        picture("2-load")
        tap("Load")
        see("Log shot 1 on back A")

        // Settings that aren't on the dials stay on them for this roll.
        val typing = hasSetTextAction() and hasAnyAncestor(isDialog())
        tapLabel("Other shutter speed")
        ui.onNode(typing).performTextReplacement("fast")
        tap("Use")
        see("Type a speed such as 1/50, or seconds such as 3.")
        picture("3-other", ShadowDialog.getLatestDialog().window!!)
        ui.onNode(typing).performTextReplacement("1/050")
        tap("Use")
        assertEquals("1/50", set("Shutter"))
        tapLabel("Other aperture")
        ui.onNode(typing).performTextReplacement("f/3.5")
        tap("Use")
        assertEquals("f/3.5", set("Aperture"))
        tap("Log shot 1 on back A")

        tapLabel("More")
        tap("Load a back")
        see("Load back B")
        tapRow("HP5 Plus")
        tap("Load")
        see("Back B is on the camera.")
        picture("4-back-b")
        slide("Aperture", "f/8")
        slide("Shutter", "1/125")
        Thread.sleep(1000) // times are kept to the second, and the last back used is the one with the latest
        tap("Log shot 1 on back B")
        tapLabel("Back A, ")
        see("Log shot 2 on back A")
        assertEquals(listOf("f/3.5", "1/50").map { "$it, same as the last shot" }, listOf(set("Aperture"), set("Shutter")), "each back keeps its own settings")
        slide("Shutter", "1/60")
        slide("Shutter", "1/50") // still there, from the shot before
        assertEquals("Shot 2 logged on Leica M4, back B", context.store.run { var r: String? = null; ui.runOnUiThread { r = logOutside()!!.let { "Shot ${it.shots} logged on ${it.place}" } }; r })

        // Put a shot's time right.
        val was = context.store.roll(context.store.library.rollsIn(context.store.library.cameras.first { it.name == "Leica M4" })[0].id)!!.shots[0].takenAt!!
        tapFrame(1)
        tapRow("Time taken")
        picture("5-time", ShadowDialog.getLatestDialog().window!!)
        val hour = if (was.substring(11, 13).toInt() % 12 == 5) 7 else 5
        press(ui.onAllNodes(hasContentDescription("$hour o'clock") and hasClickAction() and hasAnyAncestor(isDialog())).onFirst())
        tap("OK")
        see("Save to keep the change.", true)
        picture("6-frame")

        // A reference photo from the photo library.
        fun choosePhoto(from: File) {
            ui.onAllNodes(hasScrollToNodeAction()).onFirst().performScrollToNode(hasText("Choose from your photos"))
            tap("Choose from your photos")
            val asked = shadowOf(activity.get()).nextStartedActivityForResult
            ui.runOnUiThread { shadowOf(activity.get()).receiveResult(asked.intent, android.app.Activity.RESULT_OK, Intent().setData(android.net.Uri.fromFile(from))) }
            ui.waitForIdle()
        }
        choosePhoto(File(context.cacheDir, "not-a-photo.txt").apply { writeText("no") })
        see("That photo couldn't be opened")
        tap("OK")
        choosePhoto(File(context.cacheDir, "dot.png"))
        wait("the photo") { notebook.photos.isNotEmpty() }
        tap("Save")
        back()

        see("Used last")
        picture("7-cameras")
        gear()
        tap("Takes film backs")
        see("Finish or take out the other rolls first.")
        back(); back()
        synced()
        val rolls = list("/api/rolls?status=loaded").sortedBy { it.of("back")?.content }
        assertEquals(listOf<String?>("A", "B"), rolls.map { it.of("back")?.content })
        assertEquals(listOf(1, 2), rolls.map { frames(it).size })
        val frame = frames(rolls[0])[0]
        assertEquals(listOf<String?>("3.5", "1/50"), listOf("aperture", "shutter").map { frame.of(it)?.content })
        val now = frame.of("taken_at")!!.content
        assertEquals(was.take(10) + was.substring(13, 16), now.take(10) + now.substring(13, 16))
        assertEquals(hour, now.substring(11, 13).toInt() % 12)
    }

    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun `swaps film backs on a tablet`() {
        on = "backs-tablet-"
        loaded("tablet")
        val store = context.store
        val lib = store.library
        ui.runOnUiThread {
            store.purchase(null, lib.stocks[0].id, "35mm", 36, 1, 1, null, null, null)
            store.changeGear(Gear.CAMERAS, lib.cameras.first { it.name == "Leica M4" }.id, mapOf("backs" to value(1)))
            store.load(store.library.inStock.first { it.format == "35mm" }, store.library.cameras.first { it.name == "Leica M4" }, 400)
        }
        see("Load a back")
        tapLabel("Back B, ")
        tap("Log shot 1 on back B")
        see("Log shot 2 on back B")
        gone("Used last")
        picture("1")
        resize("w700dp-h1000dp-xhdpi")
        see("Log shot 2 on back B")
        picture("2-narrow")
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun `names three film backs on a small phone with large text`() {
        on = "backs-small-"
        RuntimeEnvironment.setFontScale(1.6f)
        loaded()
        val store = context.store
        ui.runOnUiThread {
            store.purchase(null, store.library.stocks[0].id, "35mm", 36, 2, 1, null, null, null)
            store.changeGear(Gear.CAMERAS, store.library.cameras[0].id, mapOf("backs" to value(1)))
            repeat(2) { store.load(store.library.inStock[0], store.library.cameras[0], 400) }
        }
        ui.waitForIdle()
        picture("1")
        assertEquals(listOf(true, true, true), listOf("A", "B", "C").map { there("Back $it, Ilford HP5 Plus, 0 shot") })
    }

    @Test fun `logs filters and accessories with the shot`() {
        on = "extras-"
        startDesktop()
        launch()
        open(pairingLink())
        see("Leica M4")
        synced()
        tapLabel("Load film in Leica M4")
        tapRow("HP5 Plus")
        tap("Load")
        see("Log shot 1")
        val typing = { name: String -> ui.onNode(hasText(name) and hasSetTextAction() and hasAnyAncestor(isDialog())) }
        assertEquals("None", set("Filters and accessories"))

        // A filter stays on, and a flash comes off after its shot.
        tapLabel("Filters and accessories")
        tap("Yellow")
        tap("Flash")
        ui.onAllNodes(isSelected() and hasText("Until I take it off")).assertCountEquals(1)
        ui.onAllNodes(isSelected() and hasText("One shot")).assertCountEquals(1)
        typing("Flash power").performTextReplacement("1/4")
        picture("1-list", ShadowDialog.getLatestDialog().window!!)
        ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(isDialog())).performScrollToNode(hasText("Remove some from the list"))
        typing("Name").performTextReplacement("yellow")
        tap("Add as a filter")
        see("That one is already in the list.")
        typing("Name").performTextReplacement("85B")
        tap("Add as a filter")
        picture("2-own", ShadowDialog.getLatestDialog().window!!)
        tap("Done")
        assertEquals("Yellow, Flash 1/4, 85B", set("Filters and accessories"))
        picture("3-on")
        tap("Log shot 1")
        see("Flash 1/4 is off again.")
        assertEquals("Yellow, 85B", set("Filters and accessories"))
        picture("4-off-again")
        tap("Undo")
        see("Log shot 1")
        assertEquals("Yellow, Flash 1/4, 85B", set("Filters and accessories"), "taking the shot back puts it back on")
        tap("Log shot 1")
        tap("Log shot 2")

        // Set to one shot, it's still on for the next one. Then it isn't.
        tapLabel("Filters and accessories")
        press(ui.onAllNodes(hasText("One shot") and hasClickAction()).onFirst())
        tap("Done")
        assertEquals("Yellow, 85B", set("Filters and accessories"))
        tap("Log shot 3")
        see("Yellow is off again.")
        assertEquals("85B", set("Filters and accessories"))

        // The same list on a frame that's been taken.
        tapLabel("Filters and accessories")
        ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(isDialog())).performScrollToNode(hasText("Remove some from the list"))
        tap("Remove some from the list")
        ui.onNode(hasScrollToIndexAction() and hasAnyAncestor(isDialog())).performScrollToNode(hasContentDescription("Take 85B out of the list"))
        tapLabel("Take 85B out of the list")
        tap("Done")
        assertEquals("None", set("Filters and accessories"))
        press(ui.onNode(hasContentDescription("Edit frame 1") or hasText("Yellow, Flash 1/4, 85B", true) and hasClickAction()))
        see("Frame 1")
        tapRow("Filters and accessories")
        ui.onAllNodes(hasText("One shot") and hasAnyAncestor(isDialog())).assertCountEquals(0)
        typing("Flash power").performTextReplacement("1/8")
        press(ui.onNode(hasText("85B") and hasClickAction() and hasAnyAncestor(isDialog()))) // it's kept here after it left the list
        picture("5-frame-list", ShadowDialog.getLatestDialog().window!!)
        tap("Done")
        see("Yellow, Flash 1/8")
        picture("6-frame")
        tap("Save")
        synced()
        val roll = list("/api/rolls?status=loaded").first()
        assertEquals(listOf<String?>("Yellow, Flash 1/8", "Yellow, 85B", "Yellow, 85B"), frames(roll).map { it.of("filter")?.content })
    }

    @Test @Config(qualifiers = "w320dp-h568dp-xhdpi") fun `chooses filters on a small phone with large text`() {
        on = "extras-small-"
        RuntimeEnvironment.setFontScale(1.6f)
        loaded()
        tapLabel("Filters and accessories")
        tap("Yellow")
        picture("1", ShadowDialog.getLatestDialog().window!!)
        tap("Done")
        assertEquals("Yellow", set("Filters and accessories"))
        picture("2")
    }

    @Test fun `exports the shot log`() {
        loaded()
        tap("Log shot 1")
        tapLabel("More")
        tap("Export shot log (CSV)")
        var sent: Intent? = null
        ui.waitUntil("the share menu", 15_000) { shadowOf(Looper.getMainLooper()).idle(); sent = sent ?: shadowOf(activity.get()).nextStartedActivity; sent != null }
        assertEquals(Intent.ACTION_CHOOSER, sent!!.action)
        assertTrue(File(context.cacheDir, "shared").listFiles()!!.single().run { extension == "csv" && "Leica M4,Summicron 50mm f/2,1,1," in readText() })
        back()
        tapLabel("Settings")
        see("Export as a spreadsheet (CSV)")
        see(context.packageManager.getPackageInfo(context.packageName, 0).run { "$versionName ($longVersionCode)" })
        tapRow("Privacy policy")
        assertEquals("https://lukeymorris.com/glassine-privacy.html", shadowOf(context as Application).nextStartedActivity.dataString)
        picture("84-settings-export")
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
        synced()
        val roll = list("/api/rolls?status=scanned").single { it.of("camera_name")?.asText == "Mamiya 7" }
        assertEquals("home", roll.of("lab")?.asText)
        assertEquals(listOf<Int?>(1, 2), frames(roll).map { it.of("number")?.asInt })
    }

    @Test fun `keeps one log with the computer through a website`() {
        startDesktop()
        startWebsite()
        launch()
        tap("Sync with my other devices")
        see("Scan the code it shows.")
        picture("70-sync-off")
        back()
        useAlone()
        // Something that isn't a code, then the real one.
        open("glassine://share?v=1&u=https%3A%2F%2Fexample.com")
        see("Couldn't pair")
        tap("OK")
        open(joinLink())
        see("Join these logs?")
        see("1 roll, 2 shots")
        picture("71-join", ShadowDialog.getLatestDialog().window!!)
        tap("Join")
        see("This phone")
        wait("both devices") { peers.size == 2 && !groupBusy }
        assertNull(context.store.groupProblem)
        shared()
        picture("72-devices")
        val mine = list("/api/rolls?status=scanned").single { it.of("camera_name")?.asText == "Mamiya 7" }
        assertEquals(listOf<Int?>(1, 2), frames(mine).map { it.of("number")?.asInt })
        assertEquals(5, rolls().size)

        // Loaded on the computer, and shot on both without seeing each other.
        val roll = list("/api/rolls?status=in_stock").first { it.of("stock_name")?.asText == "HP5 Plus" || it.of("format")?.asText == "35mm" }.of("id")
        val leica = list("/api/cameras").first { it.of("name")?.asText == "Leica M4" }.of("id")!!.asInt
        send("/api/rolls/$roll/load", "POST", "camera_id" to leica, "shot_iso" to 400)
        shared()
        back()
        tap("Cameras")
        tapRow("Leica M4")
        tap("Log shot 1")
        send("/api/rolls/$roll/frames", "POST", "aperture" to 8)
        shared()
        see("Check frames 1 to 2.", true)
        picture("73-renumbered")
        tap("They're right")
        shared()
        assertEquals(2, frames(list("/api/rolls?status=loaded").single()).size)
        assertTrue(ui.onAllNodesWithText("Check frames", true).fetchSemanticsNodes().isEmpty())
        back()

        // Gear is added on any of them.
        assertTrue(context.store.canAdd)
        tapLabel("Synced")
        tap("Add a device")
        wait("a code") { code != null }
        see("Copy the code")
        picture("74-code")
        back()
        tap("Turn off")
        press(ui.onAllNodesWithText("Turn off").onLast())
        wait("off") { !sharing && !groupBusy }
        see("Scan the code it shows.")
        assertEquals(6, rolls().size)
        // It's all there after a restart.
        assertEquals(context.store.notebook, Store(context).notebook)
        send("/api/group/sync")
        assertEquals(1, ((desktop("/api/group") as JsonObject)["devices"] as JsonArray).size)
    }

    @Test fun `follows its computer to a shared log`() {
        startDesktop()
        startWebsite()
        launch()
        open(pairingLink())
        see("Leica M4")
        synced()
        val before = rolls().size
        open(joinLink())
        see("takes over the log from your computer", true)
        tap("Join")
        wait("joined") { sharing && !groupBusy }
        assertNull(context.store.computer)
        assertNull(context.store.groupProblem)
        assertTrue(context.store.canAdd)
        assertEquals(2, context.store.library.cameras.size)
        assertTrue(rolls().size >= before)
        see("This phone")
        // Closed and opened again.
        val again = Store(context)
        assertTrue(again.sharing)
        assertEquals(2, again.peers.size)
    }
}
