package com.morrisindustries.glassine.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.morrisindustries.glassine.Store
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** Opens the phone's camera app for a frame's reference photo. null if there isn't one. */
@Composable
fun rememberPhotoTaker(): ((clientId: String) -> Unit)? {
    val store = LocalStore.current
    val context = LocalContext.current
    val available = remember { context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) && Intent(MediaStore.ACTION_IMAGE_CAPTURE).resolveActivity(context.packageManager) != null }
    // Saved, as Android often closes this app while the camera is open.
    var frame by rememberSaveable { mutableStateOf<String?>(null) }
    var denied by rememberSaveable { mutableStateOf(false) }
    fun file(id: String) = File(File(context.cacheDir, "camera").apply { mkdirs() }, "$id.jpg")
    val take = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val id = frame
        if (taken && id != null) store.setPhoto(file(id), id)
        frame = null
    }
    fun open(id: String) = take.launch(FileProvider.getUriForFile(context, "${context.packageName}.files", file(id)))
    // Android wants this for the camera app too, because the scanner asks for it.
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) frame?.let(::open) else denied = true }
    if (denied) Confirm("Glassine can't use the camera", "Allow the camera for Glassine in your phone's Settings to take reference photos.", "Open Settings", danger = false, { denied = false }) { openAppSettings(context) }
    if (!available) return null
    return { id ->
        frame = id
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) open(id) else ask.launch(Manifest.permission.CAMERA)
    }
}

/** A reference photo, read at the size it's shown. */
@Composable
fun Picture(file: File, size: Dp, crop: Boolean = true) {
    val edge = with(LocalDensity.current) { size.roundToPx() } * (if (crop) 2 else 1)
    val image by produceState<ImageBitmap?>(null, file, edge) { value = withContext(Dispatchers.IO) { runCatching { Store.picture(file, edge).asImageBitmap() }.getOrNull() } }
    val shape = Modifier.clip(RoundedCornerShape(8.dp))
    val shown = image
    if (shown == null) Spacer(Modifier.size(size))
    else if (crop) Image(shown, "Reference photo", shape.size(size), contentScale = ContentScale.Crop)
    else Image(shown, "Reference photo", shape.heightIn(max = size), contentScale = ContentScale.Fit)
}
