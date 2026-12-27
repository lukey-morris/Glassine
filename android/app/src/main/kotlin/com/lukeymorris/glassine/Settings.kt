package com.lukeymorris.glassine

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import com.lukeymorris.glassine.core.LightMeter
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

enum class Appearance(val label: String) { SYSTEM("Same as Android"), LIGHT("Light"), DARK("Dark") }
enum class Tab(val label: String) { CAMERAS("Cameras"), STOCK("Stock"), LAB("Lab"), SHEETS("Sheets"), STATS("Stats") }

/** What can be changed in Settings, and small things worth remembering. Kept on this phone only. */
class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    /** Used without a computer, chosen on the welcome screen. */
    var alone by flag("alone", false)
    var saveLocation by flag("saveLocation", true)
    /** So a roll only asks for the location permission once. */
    var askedLocation by flag("askedLocation", false)
    var vibrate by flag("vibrate", true)
    var keepAwake by flag("keepAwake", false)
    var appearance by choice("appearance", Appearance.SYSTEM, Appearance.entries)
    var startPage by choice("startPage", Tab.CAMERAS, Tab.entries)
    /** On contact sheets. Otherwise only a pen draws, and fingers scroll. */
    var drawWithFinger by flag("drawWithFinger", false)
    var shareMarks by flag("shareMarks", true)
    /** Exposure settings the light meter starts from, and thirds of a stop to add to every reading. */
    var meterIso by Kept(prefs.getInt("meterIso", 400)) { prefs.edit { putInt("meterIso", it) } }
    /** Whether it keeps following the light, or reads it once. */
    var meterLive by flag("meterLive", false)
    var meterMatch by Kept(prefs.getFloat("meterMatch", 0f).toDouble()) { prefs.edit { putFloat("meterMatch", it.toFloat()) } }
    /** A camera's fastest shutter, by its name: ids change when the phone is paired. */
    fun fastest(camera: String?) = prefs.getString("fastest:${camera ?: ""}", null)?.takeIf { it in LightMeter.fastestShutters } ?: "1/1000"
    fun setFastest(camera: String?, shutter: String) = prefs.edit { putString("fastest:${camera ?: ""}", shutter) }
    /** The frame last logged from a widget, which can undo it until the app is opened. */
    var widgetShot by Kept(prefs.getString("widgetShot", "") ?: "") { prefs.edit { putString("widgetShot", it) } }
    /** The camera a widget is for, or null for the one used last. */
    fun widgetCamera(widget: Int): Int? = if (prefs.contains("widget:$widget")) prefs.getInt("widget:$widget", 0) else null
    fun setWidgetCamera(widget: Int, camera: Int?) = prefs.edit { if (camera == null) remove("widget:$widget") else putInt("widget:$widget", camera) }
    /** Where the last film went; empty for not set. */
    var storage by Kept(prefs.getString("storage", "fridge") ?: "") { prefs.edit { putString("storage", it) } }

    private fun flag(key: String, usual: Boolean) = Kept(prefs.getBoolean(key, usual)) { prefs.edit { putBoolean(key, it) } }
    private fun <T : Enum<T>> choice(key: String, usual: T, all: List<T>) = Kept(all.firstOrNull { it.name == prefs.getString(key, null) } ?: usual) { prefs.edit { putString(key, it.name) } }

    private class Kept<T>(start: T, private val save: (T) -> Unit) : ReadWriteProperty<Any?, T> {
        private var value by mutableStateOf(start)
        override fun getValue(thisRef: Any?, property: KProperty<*>) = value
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: T) { this.value = value; save(value) }
    }
}
