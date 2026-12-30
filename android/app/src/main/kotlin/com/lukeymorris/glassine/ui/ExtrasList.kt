package com.lukeymorris.glassine.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import com.lukeymorris.glassine.core.Extra
import com.lukeymorris.glassine.core.Extras

/**
 * The filters and accessories on the camera, or on a frame that's been taken. [text] is like "Yellow, Flash 1/4".
 * While [logging], each one stays on or comes off after the shot.
 */
@Composable
fun ExtrasList(text: String?, logging: Boolean, onClose: () -> Unit, onChange: (String?) -> Unit) =
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        val dark = MaterialTheme.colorScheme.isDark
        SideEffect { window?.let { w -> WindowCompat.getInsetsController(w, w.decorView).run { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark } } }
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) { Choices(text, logging, onClose, onChange) }
    }

@Composable
private fun Choices(text: String?, logging: Boolean, onClose: () -> Unit, onChange: (String?) -> Unit) {
    val store = LocalStore.current
    val all = store.notebook.extras
    var power by rememberSaveable { mutableStateOf(all.firstOrNull { it.hasPower }?.let { if (Extras.isOn(it, text)) Extras.power(text, it) else it.power } ?: "") }
    var new by rememberSaveable { mutableStateOf("") }
    var taken by rememberSaveable { mutableStateOf(false) }
    var removing by rememberSaveable { mutableStateOf(false) }

    fun typed(e: Extra) = if (e.hasPower) e.copy(power = power) else e
    // What's on follows from the list, so it's handed over before the list changes.
    fun add(accessory: Boolean) {
        val e = Extra(Extras.clean(new), accessory)
        if (store.add(e)) { onChange(Extras.adding(e, text)); new = "" } else taken = true
    }

    @Composable
    fun Rows(list: List<Extra>) = list.forEach { e ->
        key(e.id) {
            val on = Extras.isOn(e, text)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Tick(e.name, on, Modifier.weight(1f)) { onChange(if (on) Extras.removing(e, text) else Extras.adding(typed(e), text)) }
                if (removing) IconButton({ onChange(Extras.removing(e, text)); store.remove(e) }) { Icon(Icons.Trash, "Take ${e.name} out of the list") }
            }
            if (on && logging) FlowRow(Modifier.padding(start = 38.dp).selectableGroup(), Arrangement.spacedBy(24.dp)) {
                for ((once, name) in listOf(false to "Until I take it off", true to "One shot")) Stay(name, e.once == once) { onChange(text); store.change(e.copy(once = once)) }
            }
            if (on && e.hasPower) Box(Modifier.padding(start = 38.dp, bottom = 8.dp)) {
                Field("Flash power", power, "Like 1/4") { power = it; onChange(Extras.setting(typed(e), text)); if (logging) store.change(typed(e)) }
            }
        }
    }

    Page(if (logging) "On for the next shot" else "Filters and accessories", onClose, close = false, actions = { BarAction("Done", onClick = onClose) }) { inside ->
        Body(inside) {
            val others = Extras.others(text, all)
            if (others.isNotEmpty()) item { Group { for (o in others) Tick(o, true) { onChange(Extras.removing(o, text)) } } }
            item { Group("Filters") { Rows(all.filter { !it.accessory }) } }
            item { Group("Accessories") { Rows(all.filter { it.accessory }) } }
            item {
                Column {
                    Text("Add your own", style = MaterialTheme.typography.titleLarge)
                    Field("Name", new, "Like 85B", capitals = KeyboardCapitalization.Sentences, error = if (taken) "That one is already in the list." else null) { new = it; taken = false }
                    FlowRow(Modifier.padding(top = 4.dp), Arrangement.spacedBy(28.dp)) {
                        val ready = Extras.clean(new).isNotEmpty()
                        Act("Add as a filter", enabled = ready) { add(false) }
                        Act("Add as an accessory", enabled = ready) { add(true) }
                    }
                }
            }
            if (logging) item { Group { RowButton(if (removing) "Finish removing" else "Remove some from the list", Icons.Trash) { removing = !removing } } }
        }
    }
}

@Composable
private fun Tick(name: String, on: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) = Row(
    modifier.fillMaxWidth().ruled().toggleable(on, role = Role.Checkbox) { onClick() }.heightIn(min = 52.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically,
) {
    Checkbox(on, null, colors = CheckboxDefaults.colors(checkedColor = MaterialTheme.colorScheme.onSurface, checkmarkColor = MaterialTheme.colorScheme.surface))
    Text(name)
}

@Composable
private fun Stay(name: String, on: Boolean, onClick: () -> Unit) {
    val yellow = MaterialTheme.colorScheme.tertiary
    Box(Modifier.selectable(on, role = Role.RadioButton, onClick = onClick).heightIn(min = 48.dp), Alignment.Center) {
        Text(
            name, Modifier.drawBehind { if (on) { val y = size.height + 3.dp.toPx(); drawLine(yellow, Offset(0f, y), Offset(size.width, y), 2.5.dp.toPx()) } },
            if (on) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium, fontWeight = if (on) FontWeight.Medium else null,
        )
    }
}

/** The same list for a frame, as a row in its form. */
@Composable
fun ExtrasField(text: String?, onChange: (String?) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().ruled().clickable(role = Role.Button) { open = true }.heightIn(min = 52.dp).padding(vertical = 6.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Filters and accessories")
            Faint(text ?: "None")
        }
        Icon(Icons.Right, null)
    }
    if (open) ExtrasList(text, false, { open = false }, onChange)
}
