package com.lukeymorris.glassine.ui

import android.text.format.DateFormat
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.Wire
import com.lukeymorris.glassine.shareShotLog
import kotlinx.coroutines.launch
import kotlinx.serialization.encodeToString
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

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
                colors = TopAppBarDefaults.topAppBarColors(scrolledContainerColor = MaterialTheme.colorScheme.surface, actionIconContentColor = MaterialTheme.colorScheme.onSurface),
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
    contentPadding = PaddingValues(horizontal = if (full || LocalPane.current) GUTTER else maxOf(GUTTER, (LocalWidth.current - 640.dp) / 2), vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(28.dp),
    content = content,
)

/** What a screen is for goes at the end of its bar, with the yellow line. */
@Composable
fun BarAction(text: String, enabled: Boolean = true, main: Boolean = true, onClick: () -> Unit) = Act(text, Modifier.padding(horizontal = 8.dp), main, enabled = enabled, onClick = onClick)

/** A thin line under a row. */
@Composable
fun Modifier.ruled(): Modifier {
    val colour = MaterialTheme.colorScheme.outlineVariant
    return drawBehind { val w = 1.dp.toPx(); drawLine(colour, Offset(0f, size.height - w / 2), Offset(size.width, size.height - w / 2), w) }
}

/** Rows between thin lines, with an optional heading above and a note below. */
@Composable
fun Group(title: String? = null, note: String? = null, noteIsError: Boolean = false, content: @Composable ColumnScope.() -> Unit) = Column {
    if (title != null) Text(title, Modifier.padding(bottom = 8.dp).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    content()
    if (note != null) Text(note, Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodyMedium, color = if (noteIsError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
fun Item(
    title: String, detail: String? = null, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, start: (@Composable () -> Unit)? = null, below: (@Composable ColumnScope.() -> Unit)? = null,
    end: @Composable RowScope.() -> Unit = {},
) = Row(
    Modifier.fillMaxWidth().ruled().then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).then(modifier).heightIn(min = 60.dp).padding(vertical = 8.dp),
    Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
) {
    start?.invoke()
    Column(Modifier.weight(1f), Arrangement.spacedBy(2.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        if (!detail.isNullOrEmpty()) Faint(detail)
        below?.invoke(this)
    }
    end()
}

/** Filled buttons are for logging a shot, so it's easy to hit without looking, and for pairing. Over the camera and the timer it's white. */
@Composable
fun Solid(
    onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, shape: Shape = ButtonDefaults.shape,
    colors: ButtonColors = ButtonDefaults.buttonColors(MaterialTheme.colorScheme.primaryContainer, MaterialTheme.colorScheme.onPrimaryContainer), content: @Composable RowScope.() -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    Button(onClick, modifier.shrinks(source), enabled, shape, colors, interactionSource = source, content = content)
}

/** For the one thing to do on a screen that has nothing else yet. */
@Composable
fun BigButton(text: String, enabled: Boolean = true, onClick: () -> Unit) = Solid(onClick, Modifier.fillMaxWidth().heightIn(min = 56.dp), enabled, RoundedCornerShape(18.dp)) {
    Text(text, textAlign = TextAlign.Center, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.SemiBold))
}

/** An action is words with a line under them. The [main] one on a screen has a yellow line. */
@Composable
fun Act(text: String, modifier: Modifier = Modifier, main: Boolean = false, label: String? = null, enabled: Boolean = true, style: TextStyle = MaterialTheme.typography.labelLarge, onClick: () -> Unit) {
    val ink = LocalContentColor.current
    val yellow = MaterialTheme.colorScheme.tertiary
    val source = remember { MutableInteractionSource() }
    Box(
        modifier.shrinks(source).clickable(source, LocalIndication.current, enabled, role = Role.Button, onClick = onClick).then(if (label != null) Modifier.semantics { contentDescription = label } else Modifier).alpha(if (enabled) 1f else 0.4f).heightIn(min = 48.dp).widthIn(min = 40.dp),
        Alignment.Center,
    ) {
        Text(text, Modifier.drawBehind {
            val w = (if (main) 2.5.dp else 1.5.dp).toPx()
            val y = size.height + 3.dp.toPx()
            drawLine(if (main) yellow else ink.copy(alpha = 0.42f), Offset(0f, y), Offset(size.width, y), w)
        }, style = style, textAlign = TextAlign.Center)
    }
}

/** The row that's open beside its list. */
fun Modifier.chosen(on: Boolean) = if (!on) this else semantics { selected = true }.drawBehind {
    val x = -10.dp.toPx()
    drawLine(Amber, Offset(x, 6.dp.toPx()), Offset(x, size.height - 6.dp.toPx()), 3.dp.toPx())
}

@Composable
fun Faint(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)

@Composable
fun Fact(name: String, value: String?) {
    if (value != null) Row(Modifier.fillMaxWidth().ruled().semantics(mergeDescendants = true) {}.heightIn(min = 48.dp).padding(vertical = 10.dp), Arrangement.spacedBy(16.dp), Alignment.CenterVertically) {
        Text(name, Modifier.weight(1f))
        Text(value, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.End)
    }
}

/** What a whole screen leads to. */
@Composable
fun InkButton(text: String, enabled: Boolean = true, onClick: () -> Unit) = Box(Modifier.fillMaxWidth(), Alignment.Center) { Act(text, main = true, enabled = enabled, style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Medium), onClick = onClick) }

/** A small action among other things. */
@Composable
fun Pill(text: String, label: String? = null, enabled: Boolean = true, main: Boolean = false, onClick: () -> Unit) = Act(text, main = main, label = label, enabled = enabled, onClick = onClick)

@Composable
fun RowButton(text: String, icon: ImageVector? = null, danger: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val colour = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    Row(Modifier.fillMaxWidth().ruled().clickable(enabled, role = Role.Button, onClick = onClick).heightIn(min = 52.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        val tint = if (enabled) colour else colour.copy(alpha = 0.4f)
        if (icon != null) Icon(icon, null, tint = tint)
        Text(text, color = tint, fontWeight = FontWeight.Medium)
    }
}

/** Something to type on a line. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Field(
    label: String?, value: String, hint: String = "", keyboard: KeyboardType = KeyboardType.Text, capitals: KeyboardCapitalization = KeyboardCapitalization.None,
    error: String? = null, lines: Int = 1, leading: (@Composable () -> Unit)? = null, trailing: (@Composable () -> Unit)? = null, onChange: (String) -> Unit,
) = Column(Modifier.fillMaxWidth()) {
    val theme = MaterialTheme.colorScheme
    val source = remember { MutableInteractionSource() }
    val clear = Color.Transparent
    val colours = TextFieldDefaults.colors(
        focusedContainerColor = clear, unfocusedContainerColor = clear, errorContainerColor = clear,
        focusedIndicatorColor = theme.tertiary, unfocusedIndicatorColor = theme.outline, focusedLabelColor = theme.onSurfaceVariant,
    )
    BasicTextField(
        value, onChange, Modifier.fillMaxWidth().semantics(mergeDescendants = true) { if (error != null) error(error) }.defaultMinSize(minHeight = 56.dp),
        textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 18.sp, color = theme.onSurface), cursorBrush = SolidColor(theme.onSurface), interactionSource = source,
        singleLine = lines == 1, minLines = lines, keyboardOptions = KeyboardOptions(capitalization = capitals, autoCorrectEnabled = lines > 1, keyboardType = keyboard),
    ) { inner ->
        TextFieldDefaults.DecorationBox(
            value, inner, true, lines == 1, VisualTransformation.None, source, error != null, label?.let { { Text(it) } }, { Text(hint) }, leading, trailing, colors = colours,
            contentPadding = if (label == null) PaddingValues(vertical = 14.dp) else PaddingValues(vertical = 8.dp),
            container = { TextFieldDefaults.Container(true, error != null, source, colors = colours, shape = RectangleShape) },
        )
    }
    if (error != null) Text(error, Modifier.padding(top = 4.dp, bottom = 8.dp), theme.error, style = MaterialTheme.typography.bodyMedium)
}

/** A setting with a few choices, shown in a menu. */
@Composable
fun <T> Choice(label: String, value: T, options: List<Pair<T, String>>, enabled: Boolean = true, onChange: (T) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val shown = options.firstOrNull { it.first == value }?.second ?: ""
    Box {
        Row(
            Modifier.fillMaxWidth().ruled().clickable(enabled, role = Role.DropdownList) { open = true }.heightIn(min = 52.dp).padding(vertical = 8.dp),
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
    Modifier.fillMaxWidth().ruled().toggleable(on, role = Role.Switch, onValueChange = onChange).heightIn(min = 56.dp),
    Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Text(label, Modifier.weight(1f))
    Switch(on, null, colors = SwitchDefaults.colors(checkedTrackColor = Amber, checkedThumbColor = OnAmber))
}

@Composable
fun Stepper(label: String, value: Int, range: IntRange, onChange: (Int) -> Unit) = Row(Modifier.fillMaxWidth().ruled().heightIn(min = 56.dp), verticalAlignment = Alignment.CenterVertically) {
    Text(label, Modifier.weight(1f))
    IconButton({ onChange(value - 1) }, enabled = value > range.first) { Icon(Icons.Minus, "Fewer") }
    IconButton({ onChange(value + 1) }, enabled = value < range.last) { Icon(Icons.Plus, "More") }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DayPicker(label: String, value: LocalDate, latest: LocalDate? = null, onChange: (LocalDate) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().ruled().clickable(role = Role.Button) { open = true }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Text(longDay(value.toString())!!, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (open) {
        val state = rememberDatePickerState(
            initialSelectedDateMillis = value.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
            selectableDates = object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = latest == null || !Instant.ofEpochMilli(utcTimeMillis).atZone(ZoneOffset.UTC).toLocalDate().isAfter(latest)
                override fun isSelectableYear(year: Int) = latest == null || year <= latest.year
            },
        )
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

/** To the minute. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HourPicker(label: String, value: LocalTime, onChange: (LocalTime) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().ruled().clickable(role = Role.Button) { open = true }.heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f))
        Text(value.format(DateTimeFormatter.ofPattern("HH:mm")), color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (open) {
        val state = rememberTimePickerState(value.hour, value.minute, DateFormat.is24HourFormat(LocalContext.current))
        // The clock face is taller than a phone on its side, so that one gets the boxes to type in.
        val tall = LocalWindowInfo.current.containerDpSize.height >= 560.dp
        AlertDialog(
            onDismissRequest = { open = false },
            confirmButton = { TextButton({ onChange(LocalTime.of(state.hour, state.minute)); open = false }) { Text("OK") } },
            dismissButton = { TextButton({ open = false }) { Text("Cancel") } },
            title = { Text(label) },
            text = { Box(Modifier.fillMaxWidth(), Alignment.Center) { if (tall) TimePicker(state) else TimeInput(state) } },
        )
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
    Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 64.dp), Arrangement.spacedBy(10.dp), Alignment.CenterHorizontally,
) {
    Icon(icon, null, Modifier.size(40.dp), MaterialTheme.colorScheme.onSurfaceVariant)
    Text(title, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
    if (action != null) { Spacer(Modifier.height(4.dp)); Pill(action, main = true, onClick = onAction) }
}

@Composable
fun Notice(text: String, danger: Boolean = false) = Row(
    Modifier.fillMaxWidth().ruled().padding(bottom = 16.dp), Arrangement.spacedBy(12.dp),
) {
    val colour = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
    Icon(Icons.Alert, null, tint = colour)
    Text(text, color = colour)
}

/** Shown where a computer on an older version can't send what this screen needs. */
@Composable
fun UpdateNote(what: String, version: String = "0.5.0 or later") = Notice("To $what, update Glassine on your computer to $version, then sync.")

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
