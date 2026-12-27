package com.lukeymorris.glassine

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.core.location.LocationListenerCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.location.LocationRequestCompat
import com.lukeymorris.glassine.core.Spot
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.roundToLong

/** Keeps a recent position while a roll is on screen. Logging never waits for it. */
class LocationFinder(private val context: Context) {
    data class Place(val lat: Double, val lng: Double)

    var onFix: () -> Unit = {}
    private val manager = context.getSystemService(LocationManager::class.java)
    private var last: Location? = null
    private val listener = LocationListenerCompat { l ->
        last = l
        if (recent != null) onFix()
    }

    val allowed get() = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** A fix from the last five minutes, good enough to put on a map. */
    val recent: Place?
        get() {
            val l = last ?: return null
            val age = (SystemClock.elapsedRealtimeNanos() - l.elapsedRealtimeNanos) / 1_000_000_000
            if (!l.hasAccuracy() || l.accuracy >= 1000 || age >= 300) return null
            return Place((l.latitude * 1e6).roundToLong() / 1e6, (l.longitude * 1e6).roundToLong() / 1e6)
        }

    @SuppressLint("MissingPermission") // checked by `allowed`
    fun start() {
        if (!allowed) return
        listen(5000, listener)
    }
    fun stop() = manager.removeUpdates(listener)

    /**
     * Asks for high accuracy, because Android 12 and later otherwise only look for the right block, and may never use GPS.
     * It asks for no least distance, or a phone that stays put would hear nothing until its last fix is too old to use.
     */
    @SuppressLint("MissingPermission") // checked by `allowed`
    private fun listen(millis: Long, to: LocationListenerCompat) {
        val request = LocationRequestCompat.Builder(millis).setQuality(LocationRequestCompat.QUALITY_HIGH_ACCURACY).build()
        for (p in providers()) LocationManagerCompat.requestLocationUpdates(manager, p, request, to, context.mainLooper)
    }

    private fun providers(): List<String> {
        val all = manager.allProviders
        return if (Build.VERSION.SDK_INT >= 31 && LocationManager.FUSED_PROVIDER in all) listOf(LocationManager.FUSED_PROVIDER)
        else listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { it in all }
    }

    /** Where the phone is, found afresh. Null when that takes too long. */
    @SuppressLint("MissingPermission")
    suspend fun here(): Spot? {
        if (!allowed) return null
        val found = MutableStateFlow<Location?>(null)
        val once = LocationListenerCompat { l -> if (l.hasAccuracy() && l.accuracy < (found.value?.accuracy ?: 1000f)) found.value = l }
        try {
            listen(1000, once)
            // The first answer can be rough, so it waits a while for a good one.
            withTimeoutOrNull(15_000) { found.first { it != null && it.accuracy <= 30 } }
        } finally { manager.removeUpdates(once) }
        return found.value?.let { Spot(it.latitude, it.longitude) }
    }
}
