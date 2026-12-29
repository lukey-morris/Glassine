package com.lukeymorris.glassine.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.lukeymorris.glassine.core.Barcode
import com.lukeymorris.glassine.core.BarcodeText
import com.lukeymorris.glassine.core.Cents
import com.lukeymorris.glassine.core.Expiry
import com.lukeymorris.glassine.core.Film
import com.lukeymorris.glassine.core.StockGroup
import com.lukeymorris.glassine.core.arriving
import java.time.LocalDate
import java.time.LocalDateTime

private fun matches(name: String, find: String) = find.split(" ").all { name.contains(it, ignoreCase = true) }

/** Film waiting to be shot: what there is, where it's kept and what expires first. */
@Composable
fun StockTab(inside: PaddingValues, chosen: Screen.Film? = null) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    var find by rememberSaveable { mutableStateOf("") }
    var wanted by rememberSaveable { mutableStateOf<String?>(null) }
    val places = lib.inStock.mapNotNull { it.storage }.distinct().sorted()
    val place = wanted.takeIf { it in places } // the last roll may have left it
    val everything = find.isBlank() && place == null
    val shown = lib.inStock.filter { (place == null || it.storage == place) && matches(it.film, find) }
    val arriving = store.notebook.arriving
    val low = (lib.low ?: emptyList()).filter { l -> arriving.none { it.film == l.stock && it.format == l.format } }
    val parked = lib.parked ?: emptyList()

    Body(inside) {
        if (!lib.canManageStock && store.notebook.syncedAt != null) item { UpdateNote("move and correct stock") }
        if (lib.inStock.isEmpty() && arriving.isEmpty() && parked.isEmpty() && low.isEmpty()) {
            if (lib.canManageStock) item { Empty(Icons.Film, "No film in stock", "Add film you've bought to keep track of it.", "Add film") { nav.choose(Screen.AddFilm()) } }
            return@Body
        }
        if (lib.inStock.isNotEmpty()) item {
            val first = lib.inStock.filter { it.expiresOn != null }.minByOrNull { it.expiresOn!! }
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Faint("${counted(lib.inStock.size, "roll")} in stock.${first?.let { " Shoot ${it.film} first." } ?: ""}")
                if (hasExpiryLine(lib.inStock) && !LocalPane.current) Bed { ExpiryLine(lib.inStock) }
            }
        }
        if (lib.inStock.isNotEmpty()) item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Find(find) { find = it }
                if (places.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()).selectableGroup(), Arrangement.spacedBy(22.dp)) {
                    for (p in listOf(null) + places) Pick(p?.let(::sentence) ?: "All", p == place) { wanted = p }
                }
            }
        }
        if (everything && low.isNotEmpty()) item {
            Group("Running low") {
                low.forEachIndexed { i, l ->
                    Item(l.stock, "${if (l.left == 0) "None" else counted(l.left, "roll")} left, ${formatName(l.format)}", start = { Canister(l.stock, lib.stocks.firstOrNull { it.id == l.stockId }?.boxIso ?: 0, l.format, 54.dp) }) { Pill("Add", "Add ${l.stock}") { nav.choose(Screen.AddFilm(l.stockId, l.format)) } }
                }
            }
        }
        if (everything && parked.isNotEmpty()) item {
            Group("Part-shot, not in a camera") { parked.forEachIndexed { i, r -> Item(r.film, partShot(r), start = { Canister(r, 54.dp) }) { Pill("Load", "Load ${r.film} again") { nav.choose(Screen.LoadRoll(r.id)) } } } }
        }
        if (arriving.isNotEmpty()) item {
            Group("Just added", "You can move and load these once they've synced with your computer.") {
                arriving.forEachIndexed { i, a -> Item(a.film, listOf(counted(a.rolls, "roll"), formatName(a.format), a.storage).dotted(), start = { Canister(a.film, lib.stocks.firstOrNull { it.name == a.film }?.boxIso ?: 0, a.format, 54.dp) }) }
            }
        }
        if (shown.isNotEmpty()) item {
            Group(if (everything) null else counted(shown.size, "roll")) {
                StockGroup.all(shown).forEachIndexed { i, g ->
                    Item(g.first.film, (listOf(formatName(g.first.format)) + g.places).dotted(), Modifier.chosen(chosen != null && store.notebook.current(chosen.stockId) == g.first.stockId && chosen.format == g.first.format), { nav.choose(Screen.Film(g.first.stockId, g.first.format)) }, { Canister(g.first, 54.dp) }, below = { ExpiryText(g.first.expiresOn) }) {
                        Text("${g.rolls.size}", Modifier.semantics { contentDescription = counted(g.rolls.size, "roll") }, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Medium))
                    }
                }
            }
        } else if (find.isNotBlank()) item { Empty(Icons.Search, "No film called \u201c$find\u201d", "Check the spelling, or try part of the name.") }
    }
}

@Composable
private fun Find(value: String, onChange: (String) -> Unit) = Field(
    null, value, "Find a film", leading = { Icon(Icons.Search, null) },
    trailing = if (value.isEmpty()) null else { { IconButton({ onChange("") }) { Icon(Icons.Close, "Clear") } } }, onChange = onChange,
)

/** One of a few words, with the yellow line under the chosen one. */
@Composable
fun Pick(text: String, on: Boolean, onClick: () -> Unit) {
    val yellow = MaterialTheme.colorScheme.tertiary
    Box(Modifier.selectable(on, role = Role.Tab, onClick = onClick).heightIn(min = 48.dp), Alignment.Center) {
        Text(text, Modifier.drawBehind { if (on) (size.height + 4.dp.toPx()).let { y -> drawLine(yellow, Offset(0f, y), Offset(size.width, y), 2.5.dp.toPx()) } }, if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant, fontWeight = if (on) FontWeight.Medium else null)
    }
}

/** Says so in words and with an icon when film is out of date or nearly, not by colour alone. */
@Composable
private fun ExpiryText(expires: String?) {
    if (expires == null) return
    val month = monthOf(expires)
    val state = Expiry.of(expires, LocalDate.now())
    val colour = when (state) { Expiry.EXPIRED -> MaterialTheme.colorScheme.error; Expiry.SOON -> MaterialTheme.colorScheme.onSurface; Expiry.FINE -> MaterialTheme.colorScheme.onSurfaceVariant }
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (state != Expiry.FINE) Icon(Icons.Alert, null, Modifier.size(16.dp), colour)
        Text(if (state == Expiry.EXPIRED) "Expired $month" else "Expires $month", style = MaterialTheme.typography.bodyMedium, color = colour)
    }
}

/** One film: its rolls, in lots that share an expiry and a place. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FilmScreen(stockId: Int, format: String, back: () -> Unit) {
    val store = LocalStore.current
    val nav = LocalNav.current
    val lib = store.library
    val id = store.notebook.current(stockId)
    val g = StockGroup.all(lib.inStock.filter { it.stockId == id && it.format == format }).firstOrNull()
    Page(g?.first?.film ?: lib.stocks.firstOrNull { it.id == id }?.name ?: "Film", back.takeUnless { LocalPane.current }) { inside ->
        Body(inside) {
            if (g == null) { item { Empty(Icons.Film, "None left in stock", "Add more when you buy some.", "Add more") { nav.open(Screen.AddFilm(id, format)) } }; return@Body }
            if (!lib.canManageStock) item { UpdateNote("move and correct stock") }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Canister(g.first, 92.dp)
                    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) { Text(formatName(format), style = MaterialTheme.typography.titleLarge); Faint("ISO ${g.first.boxIso}") }
                    Text("${g.rolls.size}", Modifier.semantics { contentDescription = counted(g.rolls.size, "roll") }, style = Thin, fontSize = 76.sp, lineHeight = 76.sp)
                }
            }
            item {
                Group {
                    g.lots.forEachIndexed { i, lot ->
                        Item(counted(lot.rolls.size, "roll"), listOf(lot.first.storage?.let(::sentence) ?: "No place set", lot.first.exposures?.let { "$it exposures" }).dotted(), below = {
                            ExpiryText(lot.first.expiresOn)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(22.dp)) {
                                Pill("Load in camera", main = true) { nav.open(Screen.LoadRoll(lot.first.id)) }
                                if (lib.canManageStock) Pill("Move or edit") { nav.open(Screen.EditLot(lot.rolls.map { it.id })) }
                            }
                        })
                    }
                }
            }
            item { Group { RowButton("Add more", Icons.Plus) { nav.open(Screen.AddFilm(id, format)) } } }
        }
    }
}

/** Puts one roll in an empty camera that takes its format. */
@Composable
fun LoadRollScreen(rollId: Int, back: () -> Unit) {
    val store = LocalStore.current
    val roll = store.roll(rollId)
    if (roll == null || roll.cameraId != null) { LaunchedEffect(Unit) { back() }; return }
    val partShot = roll.status == "loaded"
    val cameras = store.library.emptyCameras(roll)
    var chosen by rememberSaveable { mutableStateOf(cameras.singleOrNull()?.id) }
    var iso by rememberSaveable { mutableStateOf("${roll.shotIso ?: roll.boxIso}") }
    var loadedOn by rememberSaveable { mutableStateOf<LocalDateTime?>(null) }
    val camera = cameras.firstOrNull { it.id == chosen?.let(store.notebook::current) }
    val n = iso.toIntOrNull() ?: 0
    Page("Load ${roll.film}", back, close = true, actions = {
        BarAction("Load", camera != null && n > 0) { if (partShot) store.reload(roll, camera!!) else store.load(roll, camera!!, n, loadedOn); back() }
    }) { inside ->
        Body(inside) {
            if (cameras.isEmpty()) { item { Empty(Icons.Camera, "No empty ${formatName(roll.format)} camera", "Finish the roll in a camera or take it out first.") }; return@Body }
            item { FilmHead(roll, formatName(roll.format)) }
            item {
                Group(if (cameras.any { it.takesBacks }) "Cameras" else "Empty cameras") {
                    cameras.forEachIndexed { i, c -> Item(store.library.title(c), store.library.freeBack(c)?.let { "Goes in back $it" }, modifier = Modifier.semantics { selected = c == camera }, onClick = { chosen = c.id }) { RadioButton(c == camera, null) } }
                }
            }
            if (!partShot) item { Group { Field("Shoot at ISO", iso, keyboard = KeyboardType.Number) { iso = it }; LoadedOn(loadedOn) { loadedOn = it } } }
        }
    }
}

@Composable
fun LotScreen(rollIds: List<Int>, back: () -> Unit) {
    val store = LocalStore.current
    val ids = rollIds.map(store.notebook::current)
    val rolls = store.library.inStock.filter { it.id in ids }
    val first = rolls.firstOrNull()
    if (first == null) { LaunchedEffect(Unit) { back() }; return }
    var many by rememberSaveable { mutableIntStateOf(rolls.size) }
    var place by rememberSaveable { mutableStateOf(first.storage) }
    var dated by rememberSaveable { mutableStateOf(first.expiresOn != null) }
    var expires by rememberSaveable(stateSaver = keptDay) { mutableStateOf(day(first.expiresOn) ?: LocalDate.now()) }
    var removing by rememberSaveable { mutableStateOf(false) }
    val n = many.coerceAtMost(rolls.size)
    val chosen = rolls.take(n)
    val date = if (dated) (first.expiresOn?.takeIf { day(it) == expires } ?: expires.toString()) else null
    Page(first.film, back, close = true, actions = { BarAction("Save", place != first.storage || date != first.expiresOn) { back(); store.restock(chosen, place, date) } }) { inside ->
        Body(inside) {
            if (rolls.size > 1) item { Group(note = "How many of these rolls to change.") { Stepper("$n of ${counted(rolls.size, "roll")}", n, 1..rolls.size) { many = it } } }
            item {
                Group {
                    PlaceChoice(place) { place = it }
                    Toggle("Has an expiry date", dated) { dated = it }
                    if (dated) DayPicker("Expires", expires) { expires = it }
                }
            }
            item { Group { RowButton("Remove ${counted(n, "roll")}", danger = true) { removing = true } } }
        }
    }
    if (removing) Confirm(
        "Remove ${counted(n, "roll")} from stock?", (if (store.computer == null) "" else "They're deleted from Glassine on your computer too. ") + "Use this for film you've sold, given away or added by mistake.",
        "Remove", onClose = { removing = false },
    ) { back(); store.remove(chosen) }
}

@Composable
fun PlaceChoice(place: String?, onChange: (String?) -> Unit) {
    val all = (listOf("fridge", "freezer", "shelf") + (LocalStore.current.library.inStock.mapNotNull { it.storage } + listOfNotNull(place)).sorted()).distinct()
    Choice("Kept in", place, listOf<Pair<String?, String>>(null to "Not set") + all.map { it to sentence(it) }, onChange = onChange)
}

@Composable
fun formatChoices() = formatNames.toList() + (LocalStore.current.library.formats ?: emptyList()).map { it.name to it.name }

private val usualExposures = mapOf("35mm" to "36", "120" to "10", "sheet" to "1", "half_frame" to "72")

/** Add film to stock by scanning its box. A new barcode is learned the first time. */
@Composable
fun AddFilmScreen(start: Screen.AddFilm, back: () -> Unit) {
    val store = LocalStore.current
    val lib = store.library
    val own = lib.formats ?: emptyList()
    var scanning by rememberSaveable { mutableStateOf(start.stockId == null) }
    var choosing by rememberSaveable { mutableStateOf(false) }
    var code by rememberSaveable { mutableStateOf<String?>(null) }
    var known by rememberSaveable { mutableStateOf(false) }
    var stockId by rememberSaveable { mutableStateOf(start.stockId) }
    var format by rememberSaveable { mutableStateOf(start.format ?: "35mm") }
    var exposures by rememberSaveable { mutableStateOf(usualExposures[format] ?: own.firstOrNull { it.name == format }?.exposures?.toString() ?: "") }
    var pack by rememberSaveable { mutableIntStateOf(1) }
    var boxes by rememberSaveable { mutableIntStateOf(1) }
    var dated by rememberSaveable { mutableStateOf(false) }
    var expires by rememberSaveable(stateSaver = keptDay) { mutableStateOf(LocalDate.now().plusYears(1)) }
    var price by rememberSaveable { mutableStateOf("") }
    var added by rememberSaveable { mutableStateOf<String?>(null) }
    val stock = lib.stocks.firstOrNull { it.id == stockId?.let(store.notebook::current) }

    fun found(text: String): Boolean {
        val c = BarcodeText.normalise(text) ?: return false
        code = c
        boxes = 1
        dated = false
        price = "" // the next box can have its own price and expiry
        val b = lib.barcodes.firstOrNull { it.code == c }
        known = b != null
        stockId = b?.stockId
        pack = b?.pack ?: 1
        if (b != null) { format = b.format; exposures = b.exposures?.toString() ?: "" }
        scanning = false
        return true
    }

    if (choosing) { FilmPicker({ choosing = false }) { stockId = it; choosing = false }; return }
    Page("Add film", back, close = added == null) { inside ->
        if (scanning) Column(Modifier.fillMaxSize().padding(inside).padding(GUTTER), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
            added?.let { Text(it) }
            CodeScanner(listOf(BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A), Modifier.fillMaxWidth().weight(1f), ::found)
            Faint("Point the camera at the barcode on the film box.")
            Pill("Add without a barcode") { code = null; known = false; scanning = false }
        } else Body(inside) {
            if (code != null) item { Text(if (known) "Glassine knows this box. Check the details and add it." else "This box is new to Glassine. Choose its film once, and the next scan fills it in.") }
            item {
                Group {
                    Item("Film", stock?.name ?: "Choose a film", onClick = { choosing = true }, start = stock?.let { s -> { Canister(s.name, s.boxIso, format, 54.dp) } }) { Icon(Icons.Right, null) }
                    Choice("Format", format, formatChoices()) { f ->
                        format = f
                        if (!known) exposures = usualExposures[f] ?: own.firstOrNull { it.name == f }?.exposures?.toString() ?: ""
                    }
                    Field("Exposures", exposures, "None", KeyboardType.Number) { exposures = it }
                    Stepper("Rolls in each box: $pack", pack, 1..100) { pack = it }
                    Stepper("Boxes: $boxes", boxes, 1..50) { boxes = it }
                }
            }
            item {
                Group {
                    PlaceChoice(store.settings.storage.ifEmpty { null }) { store.settings.storage = it ?: "" }
                    // An older computer would drop the price without saying so.
                    if (lib.canManageStock) Field("Price per roll", price, "None", KeyboardType.Decimal, error = if (price.isEmpty() || Cents.parse(price) != null) null else "Enter a price, like 14.50") { price = it }
                    Toggle("Has an expiry date", dated) { dated = it }
                    if (dated) DayPicker("Expires", expires) { expires = it }
                }
            }
            item {
                val total = counted(boxes * pack, "roll")
                InkButton("Add $total", stock != null && boxes * pack <= 500 && (price.isEmpty() || Cents.parse(price) != null)) {
                    val n = exposures.toIntOrNull()
                    val id = stock!!.id
                    store.purchase(code?.let { Barcode(it, id, format, n, pack) }, id, format, n, boxes, pack, if (dated) expires else null, store.settings.storage.ifEmpty { null }, Cents.parse(price))
                    if (start.stockId != null || start.once || code == null) back()
                    else { added = "Added $total. Scan the next box, or go back."; scanning = true }
                }
            }
        }
    }
}

/** The library's films, and without a computer the built-in list too. */
@Composable
private fun FilmPicker(back: () -> Unit, onChoose: (Int) -> Unit) {
    val store = LocalStore.current
    var find by rememberSaveable { mutableStateOf("") }
    var typing by rememberSaveable { mutableStateOf(false) }
    androidx.activity.compose.BackHandler { if (typing) typing = false else back() }
    if (typing) { TypeFilm(find, { typing = false }) { onChoose(store.film(it)) }; return }
    val stocks = store.library.stocks
    val films = remember(stocks, store.canAdd) {
        val have = stocks.map { it.name.lowercase() }.toSet()
        (stocks.map { Triple(it.name, it.boxIso, { it.id }) } + if (store.canAdd) Film.all.filter { it.title.lowercase() !in have }.map { f -> Triple(f.title, f.boxIso, { store.film(f) }) } else emptyList())
            .sortedBy { it.first.lowercase() }
    }
    Page("Film", back) { inside ->
        Column(Modifier.padding(inside).consumeWindowInsets(inside).imePadding()) {
            Box(Modifier.padding(horizontal = GUTTER, vertical = 8.dp)) { Find(find) { find = it } }
            androidx.compose.foundation.lazy.LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(horizontal = GUTTER)) {
                if (store.canAdd) item { RowButton("Type in another film", Icons.Plus) { typing = true } }
                val shown = films.filter { matches(it.first, find) }
                items(shown.size) { i -> val f = shown[i]; Item(f.first, onClick = { onChoose(f.third()) }, start = { Canister(f.first, f.second, "35mm", 46.dp) }) { Faint("ISO ${f.second}") } }
            }
        }
    }
}

/** A film that isn't in the list. */
@Composable
private fun TypeFilm(find: String, back: () -> Unit, onAdd: (Film) -> Unit) {
    var maker by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf(find) }
    var iso by rememberSaveable { mutableStateOf("") }
    var type by rememberSaveable { mutableStateOf("colour_neg") }
    val n = iso.toIntOrNull() ?: 0
    Page("Another film", back, close = true, actions = { BarAction("Add", maker.isNotBlank() && name.isNotBlank() && n in 1..50000) { onAdd(Film(maker.trim(), name.trim(), n, type)) } }) { inside ->
        Body(inside) {
            item {
                Group {
                    Field("Brand", maker, "Like Kodak") { maker = it }
                    Field("Name", name, "Like Gold 200") { name = it }
                    Field("ISO on the box", iso, "Like 200", KeyboardType.Number) { iso = it }
                    Choice("Type", type, listOf("colour_neg" to "Colour negative", "bw" to "Black and white", "slide" to "Slide")) { type = it }
                }
            }
        }
    }
}
