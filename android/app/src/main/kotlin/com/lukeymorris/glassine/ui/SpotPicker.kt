package com.lukeymorris.glassine.ui

import android.Manifest
import android.content.Context
import android.graphics.PointF
import android.location.Geocoder
import android.view.View
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.LifecycleEventObserver
import com.lukeymorris.glassine.core.Frame
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.Spot
import com.lukeymorris.glassine.core.exactSpot
import com.lukeymorris.glassine.core.neighbour
import com.lukeymorris.glassine.core.spot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapLibreMapOptions
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.Style
import org.maplibre.android.snapshotter.MapSnapshotter
import java.io.IOException
import kotlin.math.roundToInt

/** Close enough to see streets, or a whole suburb. */
private const val STREETS = 15.0
private const val SUBURB = 11.0
private val Spot.point get() = LatLng(lat, lng)
val keptSpot = Saver<Spot?, String>({ it?.toString() ?: "" }, { s -> s.split(",").mapNotNull { it.toDoubleOrNull() }.let { if (it.size == 2) Spot(it[0], it[1]) else null } })

fun distance(metres: Double) = when {
    metres < 995 -> "${(metres / 10).roundToInt() * 10} m"
    metres < 99_500 -> "%.1f km".format(metres / 1000)
    else -> "${(metres / 1000).roundToInt()} km"
}

/** The desktop app's map (scripts/android-map.js), from OpenFreeMap. */
private fun style(context: Context, dark: Boolean) = Style.Builder().fromJson(context.assets.open("map-${if (dark) "dark" else "light"}.json").use { it.readBytes().decodeToString() })

/** Null where the map can't run, such as in tests. Everything else on the screen still works. */
private fun <T> withMaps(context: Context, make: () -> T): T? = try { MapLibre.getInstance(context); make() } catch (_: LinkageError) { null }

/** A picture of where a frame was taken. Nothing is shown until it's loaded, or without a connection. */
@Composable
fun SpotPicture(spot: Spot, near: Boolean, label: String) = BoxWithConstraints(Modifier.fillMaxWidth()) {
    val context = LocalContext.current
    val density = LocalDensity.current.density
    val dark = MaterialTheme.colorScheme.isDark
    val across = maxWidth.value.roundToInt()
    var picture by remember { mutableStateOf<ImageBitmap?>(null) }
    DisposableEffect(spot, near, dark, across) {
        val maker = if (across == 0) null else withMaps(context) {
            val camera = CameraPosition.Builder().target(spot.point).zoom(if (near) SUBURB else STREETS - 0.5).build()
            MapSnapshotter(context, MapSnapshotter.Options((across * density).roundToInt(), (180 * density).roundToInt()).withPixelRatio(density).withStyleBuilder(style(context, dark)).withCameraPosition(camera).withLogo(false))
                .also { m -> m.start({ picture = it.bitmap.asImageBitmap() }, { picture = null }) }
        }
        onDispose { maker?.cancel() }
    }
    picture?.let {
        Box(Modifier.fillMaxWidth().height(180.dp).semantics(mergeDescendants = true) { contentDescription = label }, Alignment.Center) {
            Image(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            Mark()
        }
    }
}

/** The exact point. */
@Composable
private fun Mark() = Box(Modifier.size(17.dp).background(Color.White, CircleShape).padding(3.dp).background(Amber, CircleShape))

/** Moves a frame: the map slides under a viewfinder that stays in the middle. Nothing is saved here, only handed to [onSet]. */
@Composable
fun SpotPicker(frame: Frame, roll: Roll, start: Spot?, onClose: () -> Unit, onSet: (Spot?) -> Unit) =
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        val dark = MaterialTheme.colorScheme.isDark
        SideEffect { window?.let { w -> WindowCompat.getInsetsController(w, w.decorView).run { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark } } }
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { Picker(frame, roll, start, onClose, onSet) }
    }

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Picker(frame: Frame, roll: Roll, start: Spot?, onClose: () -> Unit, onSet: (Spot?) -> Unit) {
    val store = LocalStore.current
    val scope = rememberCoroutineScope()
    val other = roll.neighbour(frame)
    /** What's in the viewfinder. Null while the map shows too much for that to mean anything. */
    var at by rememberSaveable(stateSaver = keptSpot) { mutableStateOf(start ?: other?.spot) }
    /** Where the map was last sent, and how many times. */
    var goal by remember { mutableStateOf(at to 0) }
    var note by remember { mutableStateOf<String?>(null) }
    var finding by remember { mutableIntStateOf(0) } // which search for where the phone is still counts

    fun go(s: Spot) { finding++; note = null; at = s; goal = s to goal.second + 1 }
    fun here() {
        val mine = ++finding
        note = "Finding where you are…"
        scope.launch {
            val s = store.location.here()
            if (finding != mine) return@launch
            if (s != null) go(s) else note = "Couldn't find where you are. Check that location is on, or slide the map."
        }
    }
    val typing = WindowInsets.isImeVisible
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (store.location.allowed) here() else note = "Precise location is off for Glassine. You can allow it in Settings."
    }

    Page("Place frame ${frame.number}", onClose, close = true, actions = { BarAction("Set", at != null) { onSet(at) } }, bottom = {
        // In large text it would leave no map above the keyboard.
        if (!typing) Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background)) {
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Column(Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal).exclude(WindowInsets.ime)).padding(horizontal = GUTTER, vertical = 10.dp)) {
                Text(at?.text ?: "No spot chosen yet", fontWeight = FontWeight.Medium)
                val saved = frame.exactSpot
                val now = at
                Faint(note ?: when {
                    saved == null || now == null -> "Slide the map until the spot is in the viewfinder."
                    saved.metresTo(now) < 1 -> "Where it was saved"
                    else -> "${distance(saved.metresTo(now))} from where it was saved"
                })
                FlowRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    if (other != null) Pill("Same as frame ${other.number}") { go(other.spot!!) }
                    Pill("Where I am now") { if (store.location.allowed) here() else ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }
                    if (start != null) CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.error) { Pill("Remove", "Remove the location") { onSet(null) } }
                }
            }
        }
    }) { inside ->
        Box(Modifier.fillMaxSize().padding(inside).consumeWindowInsets(inside).imePadding().clipToBounds().background(MaterialTheme.colorScheme.surfaceVariant).testTag("spotMap")) {
            SlidingMap(goal.first, goal.second, roll.shots.filter { it.exactSpot != null }, frame) { finding++; note = null; at = it }
            Box(Modifier.align(Alignment.Center).size(128.dp, 96.dp).corners(MaterialTheme.colorScheme.onSurface), Alignment.Center) { if (at != null) Mark() }
            Credit(Modifier.align(Alignment.BottomEnd))
            if (Geocoder.isPresent()) Search(Modifier.align(Alignment.TopCenter)) { go(it) }
        }
    }
}

/** The map asks for this in return for its data. */
@Composable
private fun Credit(modifier: Modifier) {
    val links = LocalUriHandler.current
    Text(
        "© OpenMapTiles © OpenStreetMap", modifier.clickable { runCatching { links.openUri("https://www.openstreetmap.org/copyright") } }.padding(horizontal = 8.dp, vertical = 4.dp),
        MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelSmall,
    )
}

/** [onMove] is only called when a finger moves the map, so a spot that was chosen stays exactly that. [sent] goes up each time the map should go to [goal]. */
@Composable
private fun SlidingMap(goal: Spot?, sent: Int, shots: List<Frame>, own: Frame, onMove: (Spot) -> Unit) {
    val context = LocalContext.current
    val dark = MaterialTheme.colorScheme.isDark
    val move by rememberUpdatedState(onMove)
    var map by remember { mutableStateOf<MapLibreMap?>(null) }
    var moves by remember { mutableIntStateOf(0) }
    val view = remember {
        withMaps(context) {
            val camera = CameraPosition.Builder().target(goal?.point ?: LatLng(0.0, 0.0)).zoom(if (goal == null) 1.0 else STREETS).build()
            MapView(
                context, MapLibreMapOptions.createFromAttributes(context).camera(camera).textureMode(true).minZoomPreference(1.0).maxZoomPreference(19.0)
                    .logoEnabled(false).attributionEnabled(false).compassEnabled(false).rotateGesturesEnabled(false).tiltGesturesEnabled(false),
            ).apply { onCreate(null); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS }
        }
    } ?: return

    val life = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(life, view) {
        var started = false
        var resumed = false
        var gone = false
        val watch = LifecycleEventObserver { _, e ->
            when (e) {
                Lifecycle.Event.ON_START -> { view.onStart(); started = true }
                Lifecycle.Event.ON_RESUME -> { view.onResume(); resumed = true }
                Lifecycle.Event.ON_PAUSE -> { view.onPause(); resumed = false }
                Lifecycle.Event.ON_STOP -> { view.onStop(); started = false }
                else -> {}
            }
        }
        life.addObserver(watch) // which first catches up
        view.getMapAsync { m ->
            if (gone) return@getMapAsync
            var finger = false
            m.addOnCameraMoveStartedListener { why -> finger = why == MapLibreMap.OnCameraMoveStartedListener.REASON_API_GESTURE }
            m.addOnCameraMoveListener {
                moves++
                // The middle of the view, whatever the map calls its centre.
                if (finger) m.projection.fromScreenLocation(PointF(view.width / 2f, view.height / 2f)).let { move(Spot(it.latitude, it.longitude)) }
            }
            map = m
        }
        onDispose {
            gone = true
            map = null
            life.removeObserver(watch)
            if (resumed) view.onPause()
            if (started) view.onStop()
            view.onDestroy()
        }
    }
    LaunchedEffect(map, dark) { map?.setStyle(style(context, dark)) { moves++ } }
    LaunchedEffect(map, sent) { if (sent > 0 && goal != null) map?.animateCamera(CameraUpdateFactory.newLatLngZoom(goal.point, STREETS)) }

    AndroidView({ view }, Modifier.fillMaxSize())
    map?.let { m ->
        for (f in shots) key(f.clientId) {
            Box(Modifier.layout { measurable, limits ->
                val p = measurable.measure(limits.copy(minWidth = 0, minHeight = 0))
                layout(p.width, p.height) {
                    moves // so it's placed again
                    val at = m.projection.toScreenLocation(f.spot!!.point)
                    p.place((at.x - p.width / 2f).roundToInt(), (at.y - p.height / 2f).roundToInt())
                }
            }) { Dot(f.number, f.clientId == own.clientId) }
        }
    }
}

@Composable
private fun Dot(number: Int, own: Boolean) = Box(
    Modifier.alpha(if (own) 0.6f else 1f).defaultMinSize(26.dp, 26.dp).background(MaterialTheme.colorScheme.background, CircleShape).border(1.5.dp, MaterialTheme.colorScheme.outline, CircleShape).padding(horizontal = 5.dp),
    Alignment.Center,
) { Text("$number", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelSmall) }

private class Found(val name: String, val detail: String?, val spot: Spot)

/** Finds a place with whatever looks up addresses on this phone. On most phones that's Google's. */
@Composable
private fun Search(modifier: Modifier, onFound: (Spot) -> Unit) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val theme = MaterialTheme.colorScheme
    var query by rememberSaveable { mutableStateOf("") }
    var chosen by rememberSaveable { mutableStateOf("") } // it isn't looked up again
    var found by remember { mutableStateOf<List<Found>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 2 || query == chosen) { found = null; return@LaunchedEffect }
        delay(500) // until the typing pauses
        val answer = withContext(Dispatchers.IO) { try { lookUp(context, q) } catch (_: IOException) { null } }
        failed = answer == null
        found = answer ?: emptyList()
    }
    Surface(modifier.padding(horizontal = 14.dp, vertical = 10.dp).widthIn(max = 520.dp).fillMaxWidth(), RoundedCornerShape(14.dp), theme.background, shadowElevation = 4.dp) {
        Column {
            Row(Modifier.heightIn(min = 48.dp).padding(start = 14.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
                Icon(Icons.Search, null, tint = theme.onSurfaceVariant)
                BasicTextField(
                    query, { query = it }, Modifier.weight(1f).padding(vertical = 12.dp).semantics { contentDescription = "Find a place" }, singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = theme.onSurface), cursorBrush = SolidColor(theme.onSurface), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                ) { inner -> Box { if (query.isEmpty()) Text("Find a place", color = theme.onSurfaceVariant); inner() } }
                if (query.isNotEmpty()) IconButton({ query = "" }) { Icon(Icons.Close, "Clear") }
            }
            found?.let { all -> Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                for (p in all) {
                    HorizontalDivider(color = theme.outlineVariant)
                    Column(Modifier.fillMaxWidth().clickable { chosen = p.name; query = p.name; found = null; focus.clearFocus(); onFound(p.spot) }.heightIn(min = 48.dp).padding(horizontal = 14.dp, vertical = 6.dp), Arrangement.Center) {
                        Text(p.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (p.detail != null) Text(p.detail, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = theme.onSurfaceVariant)
                    }
                }
                if (all.isEmpty()) { HorizontalDivider(color = theme.outlineVariant); Faint(if (failed) "Couldn't search. Check your connection." else "Nothing found", Modifier.padding(14.dp)) }
            } }
        }
    }
}

@Suppress("DEPRECATION") // the one that doesn't wait needs Android 13
private fun lookUp(context: Context, query: String) = Geocoder(context).getFromLocationName(query, 4).orEmpty().filter { it.hasLatitude() && it.hasLongitude() }.map { a ->
    val address = a.getAddressLine(0)
    val name = a.featureName?.takeIf { n -> n.any(Char::isLetter) } ?: address?.substringBefore(",") ?: query
    Found(name, address?.takeIf { it != name }, Spot(a.latitude, a.longitude))
}
