package com.lukeymorris.glassine

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import android.view.accessibility.AccessibilityManager
import com.lukeymorris.glassine.ui.App
import com.lukeymorris.glassine.ui.GlassineTheme
import com.lukeymorris.glassine.ui.Loading
import com.lukeymorris.glassine.ui.isDark

class MainActivity : ComponentActivity() {
    /** Only when the app is started, not when it's come back to. It doesn't hold up a widget or a pairing code, or say anything to TalkBack. */
    private var loading by mutableStateOf(false)
    private val store get() = (application as GlassineApp).store

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as GlassineApp
        loading = !app.started && savedInstanceState == null && intent.action != Intent.ACTION_VIEW && !getSystemService(AccessibilityManager::class.java).isTouchExplorationEnabled
        app.started = true
        if (savedInstanceState == null) open(intent)
        setContent {
            val dark = store.settings.appearance.isDark()
            LaunchedEffect(dark) {
                val bars = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(bars, bars)
            }
            GlassineTheme(dark) { Box { App(store); if (loading) Loading { loading = false } } }
        }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }
    private fun open(intent: Intent) {
        val link = intent.data?.takeIf { intent.action == Intent.ACTION_VIEW } ?: return
        loading = false
        if (link.host == "roll") store.wanted = link.lastPathSegment?.toIntOrNull() else store.pair(link.toString())
    }

    override fun onStart() { super.onStart(); store.setActive(true) }
    override fun onStop() { super.onStop(); if (!isChangingConfigurations) store.setActive(false) }
}
