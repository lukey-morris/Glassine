package com.lukeymorris.glassine

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.lukeymorris.glassine.core.Library
import com.lukeymorris.glassine.core.Roll
import com.lukeymorris.glassine.core.ShotLog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.OutputStream
import java.time.LocalDate

/** Makes a file and opens Android's share menu. [name] is without its ending. */
suspend fun share(context: Context, name: String, ending: String, type: String, write: (OutputStream) -> Unit) {
    val file = withContext(Dispatchers.IO) {
        val folder = File(context.cacheDir, "shared").apply { deleteRecursively(); mkdirs() }
        File(folder, name.replace('/', '-') + ending).also { f -> f.outputStream().buffered().use(write) }
    }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    val send = Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    send.clipData = ClipData.newRawUri(name, uri)
    context.startActivity(Intent.createChooser(send, name))
}

/** A roll as a spreadsheet, or every roll that has been in a camera. */
suspend fun shareShotLog(context: Context, lib: Library, roll: Roll? = null) =
    share(context, "Glassine ${roll?.let { it.code ?: it.film } ?: "shot log"} ${LocalDate.now()}", ".csv", "text/csv") { out -> out.write(ShotLog.csv(roll?.let(::listOf) ?: ShotLog.rolls(lib), lib).toByteArray()) }
