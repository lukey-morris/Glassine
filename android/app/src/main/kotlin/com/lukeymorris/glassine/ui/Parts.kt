package com.lukeymorris.glassine.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.Wire
import com.lukeymorris.glassine.shareShotLog
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** Keeps a draft while Android puts the app away, for example to take a photo. */
inline fun <reified T> kept() = Saver<T, String>({ Wire.json.encodeToString(it) }, { Wire.json.decodeFromString(it) })
val keptDay = Saver<LocalDate, String>({ it.toString() }, { LocalDate.parse(it) })

/** A screen above the tabs, or beside them without a way back. [close] is for something that can be cancelled. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Page(title: String, onBack: (() -> Unit)?, close: Boolean = false, actions: @Composable RowScope.() -> Unit = {}, bottom: @Composable () -> Unit = {}, content: @Composable (PaddingValues) -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() }) },
                navigationIcon = { if (onBack != null) IconButton(onBack) { Icon(if (close) Icons.Close else Icons.Left, if (close) "Cancel" else "Back") } },
                actions = actions,
                colors = TopAppBarDefaults.topAppBarColors(scrolledContainerColor = MaterialTheme.colorScheme.surface),
            )
        },
        bottomBar = bottom,
        content = content,
    )
}

/** The screens' scrolling body, clear of the keyboard. In a wide window it stays an easy width to read, unless it's laid out to be [full]. */
@Composable
fun Body(inside: PaddingValues, full: Boolean = false, content: LazyListScope.() -> Unit) = LazyColumn(
    Modifier.fillMaxSize().padding(inside).consumeWindowInsets(inside).imePadding(),
    contentPadding = PaddingValues(horizontal = if (full || LocalPane.current) 16.dp else maxOf(16.dp, (LocalWidth.current - 640.dp) / 2), vertical = 16.dp),
    verticalArrangement = Arrangement.spacedBy(24.dp),
    content = content,
)

@Composable
fun BarAction(text: String, enabled: Boolean = true, onClick: () -> Unit) = TextButton(onClick, enabled = enabled) { Text(text, fontWeight = FontWeight.SemiBold) }

/** A soft card with an optional heading above and a note below. */
@Composable
fun Group(title: String? = null, note: String? = null, noteIsError: Boolean = false, content: @Composable ColumnScope.() -> Unit) = Column {
    if (title != null) Text(title, Modifier.padding(start = 16.dp, bottom = 8.dp).semantics { heading() }, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Surface(Modifier.fillMaxWidth(), RoundedCornerShape(20.dp), MaterialTheme.colorScheme.surfaceContainer) { Column(Modifier.padding(vertical = 4.dp), content = content) }
    if (note != null) Text(note, Modifier.padding(start = 16.dp, end = 16.dp, top = 8.dp), style = MaterialTheme.typography.bodySmall, color = if (noteIsError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
fun Line() = HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)

@Composable
fun Item(title: String, detail: String? = null, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, below: (@Composable ColumnScope.() -> Unit)? = null, end: @Composable RowScope.() -> Unit = {}) = Row(
    Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).then(modifier).heightIn(min = 60.dp).padding(horizontal = 16.dp, vertical = 10.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        if (!detail.isNullOrEmpty()) Faint(detail)
        below?.invoke(this)
    }
    end()
}

/** The main button on a screen: a pale yellow. */
@Composable
fun softButton() = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.colorScheme.onPrimaryContainer)

/** The row that's open beside its list. */
fun Modifier.chosen(on: Boolean) = if (!on) this else semantics { selected = true }.drawBehind {
    val edge = 4.dp.toPx()
    drawRoundRect(Amber.copy(alpha = 0.2f), Offset(edge, 0f), Size(size.width - edge * 2, size.height), CornerRadius(16.dp.toPx()))
}

@Composable
fun Faint(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun Fact(name: String, value: String?) {
    if (value != null) Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.heightIn(min = 44.dp).padding(horizontal = 16.dp, vertical = 8.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        Text(name, Modifier.weight(1f))
        Text(value, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End)
    }
}

/** The main action: near-black on light, near-white on dark. */
@Composable
fun InkButton(text: String, enabled: Boolean = true, onClick: () -> Unit) =
    Button(onClick, Modifier.fillMaxWidth().heightIn(min = 52.dp), enabled, CircleShape) { Text(text, style = MaterialTheme.typography.titleMedium) }

@Composable
fun Pill(text: String, label: String? = null, enabled: Boolean = true, onClick: () -> Unit) = OutlinedButton(
    onClick, Modifier.heightIn(min = 44.dp).then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier), enabled, CircleShape,
    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline), contentPadding = PaddingValues(horizontal = 16.dp),
) { Text(text) }

@Composable
fun RowButton(text: String, icon: ImageVector? = null, danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val colour = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    Row(Modifier.fillMaxWidth().clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 52.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        val tint = if (enabled) colour else colour.copy(alpha = 0.4f)
        if (icon != null) Icon(icon, null, tint = tint)
        Text(text, color = tint, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun Field(
    label: String, value: String, hint: String = "", keyboard: KeyboardType = KeyboardType.Text, capitals: KeyboardCapitalization = KeyboardCapitalization.None,
    error: String? = null, lines: Int = 1, onChange: (String) -> Unit,
) = OutlinedTextField(
    value, onChange, Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 12.dp), label = { Text(label) }, placeholder = { Text(hint) },
    supportingText = error?.let { { Text(it) } }, isError = error != null, singleLine = lines == 1, minLines = lines, shape = RoundedCornerShape(12.dp),
    keyboardOptions = KeyboardOptions(capitalization = capitals, autoCorrectEnabled = lines > 1, keyboardType = keyboard),
)

/** A setting with a few choices, shown in a menu. */
@Composable
fun <T> Choice(label: String, value: T, options: List<Pair<T, String>>, enabled: Boolean = true, onChange: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val shown = options.firstOrNull { it.first == value }?.second ?: ""
    Box {
        Row(
            Modifier.fillMaxWidth().clickable(enabled, role = Role.DropdownList) { open = true }.heightIn(min = 52.dp).padding(horizontal = 16.dp, vertical = 8.dp),
            Arrangement.spacedBy(8.dp), Alignment.CenterVertically,
        ) {
            Text(label, Modifier.weight(1f))
            Text(shown, Modifier.widthIn(max = 200.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (enabled) Icon(Icons.Down, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Box(Modifier.align(Alignment.BottomEnd)) { ChoiceMenu(open, value, options, { open = false }, onChange) }
    }
}

@Composable
fun <T> ChoiceMenu(open: Boolean, value: T, options: List<Pair<T, String>>, onClose: () -> Unit, onChange: (T) -> Unit) = DropdownMenu(open, onClose, Modifier.heightIn(max = 400.dp)) {
    for ((v, name) in options) DropdownMenuItem(
        { Text(name) }, { onChange(v); onClose() }, Modifier.heightIn(min = 48.dp),
        trailingIcon = if (v == value) { { Icon(Icons.Check, "Chosen") } } else null,
    )
}

@Composable
fun Toggle(label: String, on: Boolean, onChange: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(on, role = Role.Switch, onValueChange = onChange).heightIn(min = 56.dp).padding(horizontal = 16.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Text(label, Modifier.weight(1f))
    Switch(on, null, colors = SwitchDefaults.colors(checkedTrackColor = Amber, checkedThumbColor = OnAmber))
}

@Composable
fun Stepper(label: String, value: Int, range: IntRange, onChange: (Int) -> Unit) = Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(label, Modifier.weight(1f))
    IconButton({ onChange(value - 1) }, enabled = value > range.first) { Icon(Icons.Minus, "Fewer") }
    IconButton({ onChange(value + 1) }, enabled = value < range.last) { Icon(Icons.Plus, "More") }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DayPicker(label: String, value: LocalDate, onChange: (LocalDate) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { open = true }.heightIn(min = 52.dp).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Text(longDay(value.toString())!!, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (open) {
        val state = rememberDatePickerState(initialSelectedDateMillis = value.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton({
                    state.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                    open = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton({ open = false }) { Text("Cancel") } },
        ) { DatePicker(state) }
    }
}

@Composable
fun Confirm(title: String, text: String, action: String, danger: Boolean = true, onClose: () -> Unit, onConfirm: () -> Unit) = AlertDialog(
    onDismissRequest = onClose, title = { Text(title) }, text = { Text(text) },
    confirmButton = { TextButton({ onClose(); onConfirm() }) { Text(action, color = if (danger) MaterialTheme.colorScheme.error else Color.Unspecified) } },
    dismissButton = { TextButton(onClose) { Text("Cancel") } },
)

/** What goes here, and how to add the first one. */
@Composable
fun Empty(icon: ImageVector, title: String, text: String, action: String? = null, onAction: () -> Unit = {}) = Column(
    Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 64.dp), Arrangement.spacedBy(12.dp), Alignment.CenterHorizontally,
) {
    Icon(icon, null, Modifier.size(40.dp), MaterialTheme.colorScheme.onSurfaceVariant)
    Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
    if (action != null) { Spacer(Modifier.height(4.dp)); Pill(action, onClick = onAction) }
}

@Composable
fun Notice(text: String, danger: Boolean = false) = Row(
    Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(20.dp)).padding(16.dp), Arrangement.spacedBy(12.dp),
) {
    val colour = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
    Icon(Icons.Alert, null, tint = colour)
    Text(text, color = colour)
}

/** Shown where a computer on an older version can't send what this screen needs. */
@Composable
fun UpdateNote(what: String) = Notice("To $what, update Glassine on your computer to 0.5.0 or later, then sync.")

/** Shares a roll's shot log as a spreadsheet, or every roll's. */
@Composable
fun rememberExport(): (Roll?) -> Unit {
    val store = LocalStore.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var problem by remember { mutableStateOf<String?>(null) }
    problem?.let { why -> AlertDialog({ problem = null }, { TextButton({ problem = null }) { Text("OK") } }, title = { Text("Couldn't export") }, text = { Text(why) }) }
    return { roll -> scope.launch { try { shareShotLog(context, store.library, roll) } catch (e: IOException) { problem = "Free up some storage, then try again. (${e.message})" } } }
}
