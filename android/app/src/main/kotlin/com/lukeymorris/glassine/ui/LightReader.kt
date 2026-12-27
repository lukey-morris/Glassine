package com.lukeymorris.glassine.ui

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.camera.camera2.interop.Camera2CameraInfo
import androidx.camera.camera2.interop.Camera2Interop
import androidx.camera.camera2.interop.ExperimentalCamera2Interop
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.lukeymorris.glassine.core.LightMeter

/** What the phone's camera makes of the light. */
sealed interface Light {
    data object Waiting : Light
    /** An exposure value at ISO 100. [orDarker] when the camera would like a flash, so it may not see how dark it is. */
    data class Reads(val ev: Double, val orDarker: Boolean = false) : Light
    data class Cannot(val why: String, val inSettings: Boolean = false) : Light
}

@Composable
fun CannotRead(c: Light.Cannot) {
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().background(Color.Black).padding(24.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
        Text(c.why, color = Color.White, textAlign = TextAlign.Center)
        if (c.inSettings) Pill("Allow it in Settings") { openAppSettings(context) }
    }
}

/**
 * The camera's picture, and the light it reads: the exposure the phone chooses by itself, turned back into the light it's right for.
 * [spot] is where to read, as parts of the picture, or null for all of it. A new [take] reads there again. No picture is kept.
 */
@Composable
fun LightReader(spot: Offset?, take: Int, modifier: Modifier, onCanSpot: (Boolean) -> Unit, onLight: (Light) -> Unit) {
    val context = LocalContext.current
    val current by rememberUpdatedState(onLight)
    LocalStore.current.pretendLight?.let { ev -> LaunchedEffect(ev, spot, take) { current(Light.Reads(ev)) }; return }

    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    fun allowed() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var on by remember { mutableStateOf(allowed()) }
    var asked by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { on = it; asked = true }
    LaunchedEffect(Unit) { if (hasCamera && !on) ask.launch(Manifest.permission.CAMERA) }
    LifecycleResumeEffect(Unit) { on = allowed(); onPauseOrDispose {} }
    LaunchedEffect(on, asked) {
        if (!hasCamera) current(Light.Cannot("This device has no camera."))
        else if (on) current(Light.Waiting)
        else if (asked) current(Light.Cannot("The meter reads light through your phone's camera. Pictures aren't saved.", inSettings = true))
    }
    if (!hasCamera || !on) return

    val owner = LocalLifecycleOwner.current
    val view = remember { PreviewView(context).apply { scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }
    var camera by remember { mutableStateOf<Camera?>(null) }
    DisposableEffect(owner) {
        val main = ContextCompat.getMainExecutor(context)
        val getting = ProcessCameraProvider.getInstance(context)
        var gone = false
        var preview: Preview? = null
        getting.addListener({
            if (gone) return@addListener
            try {
                val provider = getting.get()
                val reader = ExposureReader { l -> main.execute { if (!gone) current(l) } }
                val p = reader.preview()
                val use = if (provider.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA)) CameraSelector.DEFAULT_BACK_CAMERA else CameraSelector.DEFAULT_FRONT_CAMERA
                val c = provider.bindToLifecycle(owner, use, p)
                reader.opened(c)
                p.surfaceProvider = view.surfaceProvider
                preview = p
                camera = c
            } catch (_: Exception) { current(Light.Cannot("Glassine couldn't start the camera. Close other apps that use it, then try again.")) }
        }, main)
        onDispose { gone = true; preview?.let { getting.get().unbind(it) } }
    }
    LaunchedEffect(camera, spot, take) {
        val c = camera ?: return@LaunchedEffect
        val points = view.meteringPointFactory
        fun action(at: Offset) = FocusMeteringAction.Builder(points.createPoint(at.x * view.width, at.y * view.height, 0.1f), FocusMeteringAction.FLAG_AE).disableAutoCancel().build()
        onCanSpot(c.cameraInfo.isFocusMeteringSupported(action(Offset(0.5f, 0.5f))))
        if (spot != null) c.cameraControl.startFocusAndMetering(action(spot)) else c.cameraControl.cancelFocusAndMetering()
    }
    AndroidView({ view }, modifier)
}

/** Listens to the settings of each picture the camera takes. Called on the camera's own thread. */
@OptIn(ExperimentalCamera2Interop::class)
private class ExposureReader(private val found: (Light) -> Unit) : CameraCaptureSession.CaptureCallback() {
    @Volatile private var usual: Float? = null
    private var last = 0L
    private var missing = 0

    fun preview(): Preview = Preview.Builder().also { Camera2Interop.Extender(it).setSessionCaptureCallback(this) }.build()
    @SuppressLint("UnsafeOptInUsageError")
    fun opened(c: Camera) { usual = Camera2CameraInfo.from(c.cameraInfo).getCameraCharacteristic(CameraCharacteristics.LENS_INFO_AVAILABLE_APERTURES)?.firstOrNull() }

    override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, r: TotalCaptureResult) {
        val now = SystemClock.elapsedRealtime()
        if (now - last < 100) return
        last = now
        val aperture = (r[CaptureResult.LENS_APERTURE] ?: usual)?.toDouble()
        val time = r[CaptureResult.SENSOR_EXPOSURE_TIME]
        val speed = r[CaptureResult.SENSOR_SENSITIVITY]
        if (aperture == null || time == null || speed == null) {
            // Old or simple cameras don't say. A few pictures at the start may not either.
            if (++missing == 20) found(Light.Cannot("This phone's camera doesn't share its exposure settings, so Glassine can't meter with it."))
            return
        }
        // Some phones brighten the picture after the sensor, too.
        val boost = r[CaptureResult.CONTROL_POST_RAW_SENSITIVITY_BOOST] ?: 100
        val dark = r[CaptureResult.CONTROL_AE_STATE] == CameraMetadata.CONTROL_AE_STATE_FLASH_REQUIRED
        LightMeter.light(aperture, time / 1e9, speed * boost / 100.0)?.let { found(Light.Reads(it, dark)) }
    }
}
