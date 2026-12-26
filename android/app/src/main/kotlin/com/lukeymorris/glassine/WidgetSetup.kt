package com.lukeymorris.glassine

import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.RadioButton
import com.lukeymorris.glassine.ui.Body
import com.lukeymorris.glassine.ui.GlassineTheme
import com.lukeymorris.glassine.ui.Group
import com.lukeymorris.glassine.ui.Item
import com.lukeymorris.glassine.ui.Line
import com.lukeymorris.glassine.ui.Page
import com.lukeymorris.glassine.ui.isDark

/** Which camera a widget shows. Opened from the widget's own settings. */
class WidgetSetup : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val store = (application as GlassineApp).store
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID) { finish(); return }
        fun choose(camera: Int?) {
            store.settings.setWidgetCamera(id, camera)
            showOutside(this, store)
            setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
            finish()
        }
        val now = store.settings.widgetCamera(id)?.let(store.notebook::current)
        setContent {
            GlassineTheme(store.settings.appearance.isDark()) {
                val lib = store.library
                Page("Camera on the widget", { finish() }, close = true) { inside ->
                    Body(inside) {
                        item {
                            Group {
                                Item("The camera used last", onClick = { choose(null) }) { RadioButton(now == null, null) }
                                for (c in lib.camerasInUse.filter { it.logMode != "roll_only" }) { Line(); Item(lib.title(c), lib.rollIn(c)?.film ?: "Empty", onClick = { choose(c.id) }) { RadioButton(now == c.id, null) } }
                            }
                        }
                    }
                }
            }
        }
    }
}
