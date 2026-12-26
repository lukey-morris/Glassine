package com.lukeymorris.glassine

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.text.TextPaint
import android.text.TextUtils
import androidx.core.content.FileProvider
import androidx.core.graphics.createBitmap
import com.lukeymorris.glassine.core.Fitted
import com.lukeymorris.glassine.core.Sheet
import com.lukeymorris.glassine.core.SheetFrame
import com.lukeymorris.glassine.ui.DrawnMark
import com.lukeymorris.glassine.ui.apertureText
import com.lukeymorris.glassine.ui.counted
import com.lukeymorris.glassine.ui.dotted
import com.lukeymorris.glassine.ui.flagText
import com.lukeymorris.glassine.ui.formatName
import com.lukeymorris.glassine.ui.longDay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.OutputStream
import kotlin.math.roundToInt

/** A contact sheet on white paper, four across like the computer's. [pictures] is frame → its picture's file. */
class SheetPaper(private val sheet: Sheet, private val pictures: Map<Int, File>, private val marks: Boolean) {
    val name = listOf("Glassine", sheet.roll.code ?: sheet.roll.film, "contact sheet").joinToString(" ").replace(Regex("""[/\\:*?"<>|]"""), "-")

    fun pdf(out: OutputStream) {
        val doc = PdfDocument()
        try {
            var left = sheet.frames
            var number = 1
            do {
                val top = if (number == 1) MARGIN + HEAD else MARGIN
                val fits = maxOf(1, ((PAGE_HEIGHT - top - MARGIN + GAP) / ROW).toInt()) * COLUMNS
                val page = doc.startPage(PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, number).create())
                if (number == 1) header(page.canvas)
                draw(page.canvas, left.take(fits), top)
                doc.finishPage(page)
                left = left.drop(fits)
                number++
            } while (left.isNotEmpty())
            doc.writeTo(out)
        } finally { doc.close() }
    }

    fun jpeg(out: OutputStream) {
        val rows = (sheet.frames.size + COLUMNS - 1) / COLUMNS
        val height = 2 * MARGIN + HEAD + rows * ROW
        val image = createBitmap((PAGE_WIDTH * SHARP).roundToInt(), (height * SHARP).roundToInt())
        val c = Canvas(image)
        c.drawColor(Color.WHITE)
        c.scale(SHARP, SHARP)
        header(c)
        draw(c, sheet.frames, MARGIN + HEAD)
        image.compress(Bitmap.CompressFormat.JPEG, 88, out)
        image.recycle()
    }

    private val ink = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG)
    private val smooth = Paint(Paint.FILTER_BITMAP_FLAG)
    private val blank = Paint().apply { color = 0xFFF0F0F0.toInt() }

    /** [y] is the bottom of the letters. */
    private fun write(c: Canvas, text: String, x: Float, y: Float, width: Float, size: Float, bold: Boolean = false) {
        ink.textSize = size
        ink.typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        ink.color = if (bold) Color.BLACK else Color.DKGRAY
        c.drawText(TextUtils.ellipsize(text, ink, width, TextUtils.TruncateAt.END).toString(), x, y, ink)
    }

    private fun header(c: Canvas) {
        val r = sheet.roll
        val width = PAGE_WIDTH - 2 * MARGIN
        write(c, listOfNotNull(r.code, r.film).joinToString("  "), MARGIN, MARGIN + 16, width, 16f, bold = true)
        write(c, listOf("ISO ${r.shotIso ?: r.boxIso}", formatName(r.format), r.camera, longDay(r.scannedOn)?.let { "scanned $it" }, counted(r.frames, "frame")).dotted(), MARGIN, MARGIN + 32, width, 9f)
    }

    private fun draw(c: Canvas, frames: List<SheetFrame>, top: Float) {
        val placed = ArrayList<Pair<SheetFrame, Fitted>>()
        for ((i, f) in frames.withIndex()) {
            val x = MARGIN + i % COLUMNS * (CELL + GAP)
            val y = top + i / COLUMNS * ROW
            c.drawRect(x, y, x + CELL, y + CELL_HEIGHT, blank)
            pictures[f.id]?.takeIf { it.exists() }?.let { runCatching { Store.picture(it, (CELL * SHARP).roundToInt()) }.getOrNull() }?.let { p ->
                val at = Fitted.inside(p.width.toDouble() / p.height, x.toDouble(), y.toDouble(), CELL.toDouble(), CELL_HEIGHT.toDouble())
                c.drawBitmap(p, null, RectF(at.x.toFloat(), at.y.toFloat(), (at.x + at.width).toFloat(), (at.y + at.height).toFloat()), smooth)
                placed += f to at
            }
            ink.typeface = Typeface.DEFAULT_BOLD
            write(c, listOf("${f.number}", flagText(f.flag, ink), "★".repeat((f.rating ?: 0).coerceIn(0, 5))).filter { it.isNotEmpty() }.joinToString(" "), x, y + CELL_HEIGHT + 9, CELL, 7f, bold = true)
            write(c, listOf(apertureText(f.aperture), f.shutter, f.lens).dotted(), x, y + CELL_HEIGHT + 18, CELL, 6.5f)
        }
        // After every picture, as a mark can run over the next frame.
        if (marks) for ((f, at) in placed) for (m in f.marks) DrawnMark(m).draw(c, at, onPaper = true)
    }

    /** Makes the file and opens Android's share menu. */
    suspend fun share(context: Context, asPdf: Boolean) {
        val file = withContext(Dispatchers.IO) {
            val folder = File(context.cacheDir, "shared").apply { deleteRecursively(); mkdirs() }
            File(folder, name + if (asPdf) ".pdf" else ".jpg").also { f -> f.outputStream().buffered().use { if (asPdf) pdf(it) else jpeg(it) } }
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND).setType(if (asPdf) "application/pdf" else "image/jpeg").putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri(name, uri)
        context.startActivity(Intent.createChooser(send, name))
    }

    private companion object {
        // A4, in points.
        const val PAGE_WIDTH = 595
        const val PAGE_HEIGHT = 842
        const val MARGIN = 28f
        const val HEAD = 52f
        const val COLUMNS = 4
        const val GAP = 7f
        const val CELL = (PAGE_WIDTH - 2 * MARGIN - GAP * (COLUMNS - 1)) / COLUMNS
        const val CELL_HEIGHT = CELL * 2 / 3
        const val ROW = CELL_HEIGHT + 24 + GAP
        /** Pixels for each point. */
        const val SHARP = 3f
    }
}
