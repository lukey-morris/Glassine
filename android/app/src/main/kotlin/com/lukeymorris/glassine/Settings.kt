package com.lukeymorris.glassine

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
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
