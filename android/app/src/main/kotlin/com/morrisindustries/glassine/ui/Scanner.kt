package com.morrisindustries.glassine.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import java.util.concurrent.Executors

fun openAppSettings(context: Context) = context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri()))

/** Reads codes from camera pictures. */
class CodeReader(formats: List<BarcodeFormat>) {
    private val reader = MultiFormatReader().apply { setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to formats, DecodeHintType.TRY_HARDER to true)) }

    /** [light] is the picture's brightness, one byte per pixel and [stride] bytes per line, [turn] degrees from upright. */
    fun read(light: ByteArray, stride: Int, width: Int, height: Int, turn: Int): String? {
        // A barcode's lines have to be upright, so turn the picture the way the phone is held.
        val sideways = turn % 180 != 0
        val w = if (sideways) height else width
        val h = if (sideways) width else height
        val data = ByteArray(width * height)
        for (y in 0 until height) for (x in 0 until width) {
            val to = when (turn) { 90 -> x * w + (w - 1 - y); 180 -> (h - 1 - y) * w + (w - 1 - x); 270 -> (h - 1 - x) * w + y; else -> y * w + x }
            data[to] = light[y * stride + x]
        }
        return try { reader.decodeWithState(BinaryBitmap(HybridBinarizer(PlanarYUVLuminanceSource(data, w, h, 0, 0, w, h, false)))).text } catch (_: ReaderException) { null } finally { reader.reset() }
    }
}

/** Live camera picture that reads one code, then stops. [found] says whether the code was the right kind. */
@Composable
fun CodeScanner(formats: List<BarcodeFormat>, modifier: Modifier = Modifier, found: (String) -> Boolean) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val hasCamera = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) }
    fun allowed() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var on by remember { mutableStateOf(allowed()) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { on = it }
    LaunchedEffect(Unit) { if (hasCamera && !on) ask.launch(Manifest.permission.CAMERA) }
    LifecycleResumeEffect(Unit) { on = allowed(); onPauseOrDispose {} }

    Box(modifier.clip(RoundedCornerShape(20.dp)).background(Color.Black), Alignment.Center) {
        if (!hasCamera) Text("This device has no camera.", color = Color.White)
        else if (!on) Column(Modifier.padding(24.dp), Arrangement.spacedBy(16.dp), Alignment.CenterHorizontally) {
            Text("Glassine needs the camera to read codes.", color = Color.White, textAlign = TextAlign.Center)
            InkButton("Allow it in Settings") { openAppSettings(context) }
        } else {
            val current by rememberUpdatedState(found)
            val controller = remember { LifecycleCameraController(context) }
            DisposableEffect(controller, owner) {
                val thread = Executors.newSingleThreadExecutor()
                val reader = CodeReader(formats)
                var done = false
                controller.cameraSelector = CameraSelector.DEFAULT_BACK_CAMERA
                controller.setEnabledUseCases(LifecycleCameraController.IMAGE_ANALYSIS)
                controller.imageAnalysisResolutionSelector = ResolutionSelector.Builder()
                    .setResolutionStrategy(ResolutionStrategy(android.util.Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)).build()
                controller.imageAnalysisBackpressureStrategy = ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST
                controller.setImageAnalysisAnalyzer(thread) { image ->
                    val text = image.use {
                        val plane = it.planes[0]
                        val light = ByteArray(plane.buffer.remaining()).also(plane.buffer::get)
                        reader.read(light, plane.rowStride, it.width, it.height, it.imageInfo.rotationDegrees)
                    }
                    if (text != null) ContextCompat.getMainExecutor(context).execute { if (!done && current(text)) done = true }
                }
                controller.bindToLifecycle(owner)
                onDispose { done = true; controller.unbind(); controller.clearImageAnalysisAnalyzer(); thread.shutdown() }
            }
            AndroidView({ PreviewView(it).apply { this.controller = controller; scaleType = PreviewView.ScaleType.FILL_CENTER; implementationMode = PreviewView.ImplementationMode.COMPATIBLE } }, Modifier.fillMaxSize())
        }
    }
}
