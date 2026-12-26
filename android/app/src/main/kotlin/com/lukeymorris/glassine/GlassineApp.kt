package com.lukeymorris.glassine

import android.app.Application

class GlassineApp : Application() {
    val store by lazy { Store(this) }

    override fun onCreate() {
        super.onCreate()
        addShortcut(this)
    }
}
