package com.morrisindustries.glassine

import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import com.morrisindustries.glassine.ui.CodeReader
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class CodeReaderTest {
    private class Frame(val light: ByteArray, val stride: Int, val width: Int, val height: Int)

    /** The code as the camera sees it: on its side by [turn] degrees, with padding at the end of each line. */
    private fun frame(text: String, format: BarcodeFormat, w: Int, h: Int, turn: Int): Frame {
        val code = MultiFormatWriter().encode(text, format, w, h)
        val (width, height) = if (turn % 180 == 0) w to h else h to w
        val stride = width + 16
        val light = ByteArray(stride * height)
        for (uy in 0 until h) for (ux in 0 until w) {
            // Turning the frame clockwise by [turn] puts this pixel at ux, uy.
            val (x, y) = when (turn) { 90 -> uy to w - 1 - ux; 180 -> w - 1 - ux to h - 1 - uy; 270 -> h - 1 - uy to ux; else -> ux to uy }
            light[y * stride + x] = if (code[ux, uy]) 20 else -26
        }
        return Frame(light, stride, width, height)
    }

    @Test fun `reads codes whichever way the phone is held`() {
        val link = "glassine://pair?v=1&h=desk.local%2C192.168.1.4&p=47312&f=${"ab".repeat(32)}&c=${"x".repeat(24)}"
        for (turn in listOf(0, 90, 180, 270)) {
            val qr = frame(link, BarcodeFormat.QR_CODE, 480, 480, turn)
            assertEquals(link, CodeReader(listOf(BarcodeFormat.QR_CODE)).read(qr.light, qr.stride, qr.width, qr.height, turn), "pairing code, $turn")
            val box = frame("4006381333931", BarcodeFormat.EAN_13, 480, 240, turn)
            assertEquals("4006381333931", CodeReader(listOf(BarcodeFormat.EAN_13)).read(box.light, box.stride, box.width, box.height, turn), "film box, $turn")
        }
    }

    @Test fun `finds nothing in a plain picture`() = assertNull(CodeReader(listOf(BarcodeFormat.QR_CODE)).read(ByteArray(640 * 480) { 99 }, 640, 640, 480, 90))
}
