package com.morrisindustries.glassine

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import com.morrisindustries.glassine.ui.App
import com.morrisindustries.glassine.ui.GlassineTheme
import com.morrisindustries.glassine.ui.isDark

class MainActivity : ComponentActivity() {
    private val store get() = (application as GlassineApp).store

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) open(intent)
        setContent {
            val dark = store.settings.appearance.isDark()
            LaunchedEffect(dark) {
                val bars = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                enableEdgeToEdge(bars, bars)
            }
            GlassineTheme(dark) { App(store) }
        }
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        open(intent)
    }
    private fun open(intent: Intent) { if (intent.action == Intent.ACTION_VIEW) intent.dataString?.let(store::pair) }

    override fun onStart() { super.onStart(); store.setActive(true) }
    override fun onStop() { super.onStop(); if (!isChangingConfigurations) store.setActive(false) }
}
