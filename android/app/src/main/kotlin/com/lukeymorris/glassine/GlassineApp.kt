package com.lukeymorris.glassine

import android.app.Application

class GlassineApp : Application() {
    val store by lazy { Store(this) }
    /** Whether a screen has been opened since Android started the app. */
    var started = false

    override fun onCreate() {
        super.onCreate()
        addShortcut(this)
    }
}
