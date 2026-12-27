package com.lukeymorris.glassine.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.os.Bundle
import android.text.TextPaint
import android.text.TextUtils
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.FrameLayout
import android.widget.OverScroller
import androidx.compose.ui.graphics.toArgb
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.customview.widget.ExploreByTouchHelper
import androidx.input.motionprediction.MotionEventPredictor
import com.lukeymorris.glassine.core.Fitted
import com.lukeymorris.glassine.core.Mark
import com.lukeymorris.glassine.core.SheetFrame
import com.lukeymorris.glassine.core.SheetRoll
import com.lukeymorris.glassine.core.Strips
import java.util.IdentityHashMap
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

sealed interface MarkTool {
    data class Pen(val colour: Mark.Colour) : MarkTool
    data class Crop(val colour: Mark.Colour) : MarkTool
    data object Eraser : MarkTool
    /** Draws nothing: a magnifying glass to slide over the film. */
    data object Loupe : MarkTool
}

/**
 * A contact sheet to draw on: strips of film as on the computer, with the marks on top. Or one frame, large.
 * A pen draws while fingers scroll and pinch. With [finger] on, one finger draws and two scroll.
 * A pen's eraser end, or its button held down, rubs out. With the loupe out, one finger or the pen moves it.
 */
@SuppressLint("ViewConstructor") // only made in code
class MarkCanvas(context: Context, private var place: Float) : FrameLayout(context) {
    /** Frames' marks after a line is finished or rubbed out. */
    var changed: (Map<Int, List<Mark>>) -> Unit = {}
    /** A frame was tapped. While fingers draw, a tap makes a dot instead. null when there's nothing to open. */
    var open: ((SheetFrame) -> Unit)? = null
    /** The pen landed while the marks were hidden. */
    var reveal: () -> Unit = {}
    /** How far down the sheet is scrolled, 0 to 1, each time it comes to rest. */
    var rested: (Float) -> Unit = {}

    private val d = resources.displayMetrics.density
    private val sheet = Layer { drawSheet(it) }
    private val top = Layer { c -> live?.draw(c, liveAt); if (tool == MarkTool.Loupe && roll != null) drawLoupe(c) }

    private var roll: SheetRoll? = null
    private var wanted = emptyList<SheetFrame>()
    private var tool: MarkTool = MarkTool.Pen(Mark.Colour.RED)
    private var finger = false
    private var showMarks = true
    private var bottom = 0f

    // Laid out at the view's width, then moved and enlarged.
    private var cells = emptyList<Cell>()
    private var strips = emptyList<Strip>()
    private var tall = 0f
    private var zoom = 1f
    private var ox = 0f
    private var oy = 0f

    init {
        addView(sheet)
        addView(top)
        isFocusable = true
    }

    private class Layer(context: Context, val content: (Canvas) -> Unit) : View(context) {
        override fun onDraw(c: Canvas) = content(c)
    }
    private fun Layer(content: (Canvas) -> Unit) = Layer(context, content)

    private class Cell(var frame: SheetFrame, val box: RectF) {
        var picture: Bitmap? = null
        var at = Fitted(box.left.toDouble(), box.top.toDouble(), box.width().toDouble(), box.height().toDouble())
        var marks = emptyList<DrawnMark>()

        fun fit(p: Bitmap?) {
            picture = p
            if (p != null) at = Fitted.inside(p.width.toDouble() / p.height, box.left.toDouble(), box.top.toDouble(), box.width().toDouble(), box.height().toDouble())
        }
        /** Back to the marks that are saved. */
        fun reset() {
            if (marks.size == frame.marks.size && marks.indices.all { marks[it].mark === frame.marks[it] }) return
            val had = marks.associateByTo(IdentityHashMap()) { it.mark }
            marks = frame.marks.map { had[it] ?: DrawnMark(it) }
        }
    }
    private class Strip(val box: RectF, val cells: List<Cell>)

    // Showing

    /** Without a roll, the one frame is shown large. [bottom] is left clear for the tools, in pixels. */
    fun show(roll: SheetRoll?, frames: List<SheetFrame>, picture: (SheetFrame) -> Bitmap?, tool: MarkTool, finger: Boolean, showMarks: Boolean, bed: Lamp?, bottom: Float) {
        val stale = this.roll != roll || wanted.map { it.id } != frames.map { it.id } || this.bottom != bottom
        this.roll = roll
        wanted = frames
        this.tool = tool
        this.finger = finger
        this.showMarks = showMarks
        this.bottom = bottom
        if (bed != null && bed != this.bed) { this.bed = bed; caption.color = bed.faint.toArgb(); lit = null }
        this.picture = picture
        if (stale) arrange()
        for ((cell, f) in cells.zip(frames)) {
            cell.frame = f
            val p = picture(f)
            if (p != null && p !== cell.picture) cell.fit(p)
            if (mode != Mode.DRAW) cell.reset() // a line in progress isn't lost if a sync arrives meanwhile
        }
        if (mode == Mode.LOUPE && tool != MarkTool.Loupe) mode = Mode.IGNORE
        sheet.invalidate()
        top.invalidate()
        reader.invalidateRoot()
    }
    private var picture: (SheetFrame) -> Bitmap? = { null }

    override fun onSizeChanged(w: Int, h: Int, oldW: Int, oldH: Int) {
        super.onSizeChanged(w, h, oldW, oldH)
        cancel()
        zoom = 1f
        ox = 0f
        lit = null
        loupe = null
        arrange()
    }

    private fun arrange() {
        val w = width.toFloat()
        if (w < 1 || height < 1) return
        val roll = roll
        if (roll == null) {
            strips = emptyList()
            // A little room around it, for marks that run past the edges.
            cells = wanted.map { Cell(it, RectF(w * 0.04f, height * 0.03f, w * 0.96f, height * 0.97f)) }
            tall = height.toFloat()
        } else {
            val film = Strips.of(roll)
            val inner = max(w - MARGIN * 2 * d, 1f)
            val cols = film.columns((inner / d).toDouble())
            val gap = GAP * d
            val cw = (inner - gap * (cols + 1)) / cols
            val ch = cw / film.ratio.toFloat()
            var y = MARGIN * d
            strips = wanted.chunked(cols).map { row ->
                val box = RectF(MARGIN * d, y, MARGIN * d + inner, y + EDGE * d * 2 + ch)
                val made = row.mapIndexed { i, f -> val x = box.left + gap + i * (cw + gap); Cell(f, RectF(x, y + EDGE * d, x + cw, y + EDGE * d + ch)) }
                y = box.bottom + (CAPTION + BETWEEN) * d
                Strip(box, made)
            }
            cells = strips.flatMap { it.cells }
            tall = y - BETWEEN * d + bottom
        }
        for (c in cells) { c.fit(picture(c.frame)); c.reset() }
        oy = -place * tall * zoom
        keepInside()
        sheet.invalidate()
    }

    private fun keepInside() {
        ox = ox.coerceIn(width - width * zoom, 0f)
        oy = oy.coerceIn(min(0f, height - tall * zoom), 0f)
    }
    private fun rest() { place = if (tall > 0) -oy / (tall * zoom) else 0f; rested(place); reader.invalidateRoot() }

    // Drawing the sheet

    private var bed = Lamp.LIGHT
    /** The light under the film, brightest in the middle. */
    private var lit: Paint? = null
    private fun light(): Paint = lit ?: Paint().also { p ->
        p.shader = RadialGradient(0f, 0f, 1f, bed.light.map { it.toArgb() }.toIntArray(), Lamp.STOPS, Shader.TileMode.CLAMP)
            .apply { setLocalMatrix(Matrix().apply { setScale(width * 1.2f, height * 0.9f); postTranslate(width * 0.5f, height * 0.4f) }) }
        lit = p
    }
    private val sleeve = Paint(Paint.ANTI_ALIAS_FLAG)
    private val film = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF120F0D.toInt() }
    private val hole = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFEEF4F6.toInt() }
    private val blank = Paint().apply { color = 0xFF242424.toInt() }
    private val smooth = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private val print = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply { typeface = context.lettering(500); textSize = 11 * d; letterSpacing = 0.03f; color = 0xFFF0B35C.toInt() }
    private val caption = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG or Paint.LINEAR_TEXT_FLAG).apply { typeface = context.lettering(400); textSize = 13 * d; fontFeatureSettings = "tnum" }
    private val box = RectF()

    /** The part of it between [above] and [below], measured down this view. */
    private fun drawSheet(c: Canvas, above: Float = 0f, below: Float = height.toFloat()) {
        if (roll != null) c.drawRect(0f, 0f, width.toFloat(), height.toFloat(), light())
        c.save()
        c.translate(ox, oy)
        c.scale(zoom, zoom)
        val from = (above - oy) / zoom
        val to = (below - oy) / zoom
        if (strips.isNotEmpty()) {
            val pad = SLEEVE * d
            box.set(strips.first().box.left - pad, strips.first().box.top - pad, strips.first().box.right + pad, strips.last().box.bottom + CAPTION * d + pad / 2)
            sleeve.style = Paint.Style.FILL
            sleeve.color = bed.sleeve.toArgb()
            c.drawRoundRect(box, 4 * d, 4 * d, sleeve)
            sleeve.style = Paint.Style.STROKE
            sleeve.strokeWidth = d
            sleeve.color = bed.line.toArgb()
            c.drawRoundRect(box, 4 * d, 4 * d, sleeve)
        }
        for (s in strips) if (s.box.bottom + CAPTION * d > from && s.box.top < to) drawStrip(c, s)
        for (cell in cells) if (cell.box.bottom > from && cell.box.top < to) {
            box.set(cell.at.x.toFloat(), cell.at.y.toFloat(), (cell.at.x + cell.at.width).toFloat(), (cell.at.y + cell.at.height).toFloat())
            cell.picture?.let { c.drawBitmap(it, null, box, smooth) } ?: c.drawRect(box, blank)
        }
        // Above every picture: marks can run over the next frame.
        if (roll != null) for (cell in cells) if (cell.box.bottom > from && cell.box.top < to) drawFlag(c, cell)
        if (showMarks) for (cell in cells) for (m in cell.marks) m.draw(c, cell.at)
        c.restore()
    }

    private val pencil = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND; strokeWidth = 2.6f * d; color = 0xFFE02A1F.toInt() }
    private val flagLine = Path()
    private val stretch = Matrix()

    /** Picks are ringed in red pencil and rejects crossed out, as on the computer. */
    private fun drawFlag(c: Canvas, cell: Cell) {
        val path = when (cell.frame.flag) { 1 -> RING; -1 -> CROSS; else -> return }
        val over = 6 * d
        stretch.setScale(((cell.at.width + over * 2) / 100).toFloat(), ((cell.at.height + over * 2) / 70).toFloat())
        stretch.postTranslate(cell.at.x.toFloat() - over, cell.at.y.toFloat() - over)
        path.transform(stretch, flagLine)
        c.drawPath(flagLine, pencil)
    }

    /** Where the loupe's middle is on this view, once it has been put down. */
    private var loupe: PointF? = null
    private val glass = Path()
    private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

    /** What's under its middle, larger. */
    private fun drawLoupe(c: Canvas) {
        val first = cells.firstOrNull() ?: return
        val at = loupe ?: PointF(cells.getOrElse(1) { first }.box.centerX() * zoom + ox, first.box.centerY() * zoom + oy).also { loupe = it; keepLoupeInside() }
        val r = LOUPE * d
        // Its shadow on the film.
        rim.strokeWidth = 5 * d
        for (i in 1..4) { rim.color = 0x0E1E3040; c.drawCircle(at.x, at.y + 8 * d, r + (6 + i * 4) * d, rim) }
        c.save()
        glass.rewind()
        glass.addCircle(at.x, at.y, r, Path.Direction.CW)
        c.clipPath(glass)
        c.translate(at.x, at.y)
        c.scale(LARGER, LARGER)
        c.translate(-at.x, -at.y)
        drawSheet(c, at.y - r / LARGER, at.y + r / LARGER)
        c.restore()
        rim.strokeWidth = 8 * d
        rim.color = 0xFFFDFDFD.toInt()
        c.drawCircle(at.x, at.y, r + 4 * d, rim)
        rim.strokeWidth = d
        rim.color = 0xFFCFD8DC.toInt()
        c.drawCircle(at.x, at.y, r + 8.5f * d, rim)
        rim.color = 0x40000000
        c.drawCircle(at.x, at.y, r, rim)
    }
    private fun keepLoupeInside() { loupe?.apply { x = x.coerceIn(0f, width.toFloat()); y = y.coerceIn(0f, height.toFloat()) } }
    private fun holdLoupe(x: Float, y: Float) {
        loupe = PointF(x + heldX, y + heldY)
        keepLoupeInside()
        top.invalidate()
    }
    private var heldX = 0f
    private var heldY = 0f
    /** Picks it up where it's touched, or brings it over, above the finger so that it can be seen. */
    private fun grabLoupe(e: MotionEvent, i: Int) {
        mode = Mode.LOUPE
        device = e.deviceId
        pointer = e.getPointerId(i)
        startX = e.getX(i)
        startY = e.getY(i)
        val at = loupe
        onLoupe = at != null && hypot(at.x - startX, at.y - startY) < (LOUPE + 8) * d
        still = onLoupe
        if (onLoupe) { heldX = at!!.x - startX; heldY = at.y - startY; return }
        heldX = 0f
        heldY = if (e.isPen(i) || e.getToolType(i) == MotionEvent.TOOL_TYPE_MOUSE) 0f else -LOUPE * 0.7f * d
        holdLoupe(startX, startY)
    }
    private var onLoupe = false

    /** A strip of film with its edge print, and what was logged under each frame. The film is dark in light and dark mode. */
    private fun drawStrip(c: Canvas, s: Strip) {
        val roll = roll ?: return
        val b = s.box
        c.drawRect(b, film)
        if (Strips.of(roll).hasHoles) for (y in listOf(b.top + (EDGE - 9) * d, b.bottom - (EDGE - 3) * d)) {
            var x = b.left + 6 * d
            while (x < b.right - 14 * d) { c.drawRoundRect(x, y, x + 10 * d, y + 6 * d, 1.5f * d, 1.5f * d, hole); x += 20 * d }
        }
        for (cell in s.cells) {
            val f = cell.frame
            c.drawText("${f.number}", cell.box.left, b.top + 12 * d, print)
            if (roll.format == "35mm") "${f.number}A".let { c.drawText(it, cell.box.right - print.measureText(it), b.top + 12 * d, print) }
            val line = listOf("★".repeat((f.rating ?: 0).coerceIn(0, 5)), listOfNotNull(apertureText(f.aperture), f.shutter).joinToString("  ")).filter { it.isNotEmpty() }.joinToString(" ")
            if (line.isNotEmpty()) c.drawText(TextUtils.ellipsize(line, caption, cell.box.width(), TextUtils.TruncateAt.END).toString(), cell.box.left, b.bottom + 17 * d, caption)
        }
        val step = if (s.cells.isEmpty()) return else s.cells[0].box.width() + GAP * d
        val name = roll.film.uppercase()
        val long = print.measureText(name)
        var x = b.left + GAP * d
        while (x + long < b.right) { c.drawText(name, x, b.bottom - 4.5f * d, print); x += step * max(1, ((long + 24 * d) / step).toInt() + 1).coerceAtLeast(3) }
    }

    // Touches

    private enum class Mode { NONE, IGNORE, MOVE, DRAW, LOUPE }
    private var mode = Mode.NONE
    private var device = -1
    private var pointer = -1
    private var pen = false
    private var rubbing = false
    private var penLeft = -1000L
    private var startX = 0f
    private var startY = 0f
    private var still = true
    // The middle of the fingers, and how far they are from it.
    private var midX = 0f
    private var midY = 0f
    private var spread = 0f
    private var speed: VelocityTracker? = null
    private val scroller = OverScroller(context)
    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    /** Only makes the line keep up better, so drawing goes on without it. */
    private val predictor by lazy { runCatching { MotionEventPredictor.newInstance(this) }.getOrNull() }

    private fun MotionEvent.isPen(i: Int) = getToolType(i).let { it == MotionEvent.TOOL_TYPE_STYLUS || it == MotionEvent.TOOL_TYPE_ERASER }

    @SuppressLint("ClickableViewAccessibility") // each frame can be opened through [reader]
    override fun onTouchEvent(e: MotionEvent): Boolean {
        val i = e.actionIndex
        val starts = e.actionMasked == MotionEvent.ACTION_DOWN || e.actionMasked == MotionEvent.ACTION_POINTER_DOWN
        if (starts && tool == MarkTool.Loupe && roll != null && (e.pointerCount == 1 || (e.isPen(i) && mode != Mode.LOUPE))) { cancel(); grabLoupe(e, i); return true }
        // The pen takes over from a palm or finger, and nothing takes over from the pen.
        if (starts && e.isPen(i) && tool != MarkTool.Loupe) { if (mode != Mode.DRAW || !pen) { cancel(); startDrawing(e, i) }; return true }
        if (mode == Mode.DRAW && pen && (e.deviceId != device || e.findPointerIndex(pointer) < 0)) return true
        if (mode != Mode.NONE && e.deviceId != device && e.actionMasked != MotionEvent.ACTION_DOWN) return true
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                val flinging = !scroller.isFinished
                cancel()
                device = e.deviceId
                when {
                    e.eventTime - penLeft < 500 -> mode = Mode.IGNORE // a hand that rests between two strokes
                    finger && showMarks -> startDrawing(e, 0)
                    else -> { mode = Mode.MOVE; startX = e.x; startY = e.y; still = !flinging; speed = VelocityTracker.obtain().also { it.addMovement(e) }; measure(e) }
                }
            }
            MotionEvent.ACTION_POINTER_DOWN -> if (!(mode == Mode.DRAW && pen) && mode != Mode.IGNORE) {
                // A second finger means scrolling.
                if (mode == Mode.DRAW) cancel()
                device = e.deviceId
                mode = Mode.MOVE
                still = false
                if (speed == null) speed = VelocityTracker.obtain()
                measure(e)
            }
            MotionEvent.ACTION_MOVE -> when (mode) {
                Mode.DRAW -> { addPoints(e); draw() }
                Mode.MOVE -> move(e)
                Mode.LOUPE -> e.findPointerIndex(pointer).takeIf { it >= 0 }?.let {
                    if (still && hypot(e.getX(it) - startX, e.getY(it) - startY) < slop) return@let
                    still = false
                    holdLoupe(e.getX(it), e.getY(it))
                }
                else -> {}
            }
            MotionEvent.ACTION_POINTER_UP -> when (mode) {
                Mode.DRAW -> if (e.getPointerId(i) == pointer) finish(e)
                Mode.MOVE -> { speed?.clear(); measure(e, without = i) }
                else -> {}
            }
            MotionEvent.ACTION_UP -> when (mode) {
                Mode.DRAW -> finish(e)
                Mode.LOUPE -> {
                    val tapped = still && e.eventTime - e.downTime < 500 && e.flags and MotionEvent.FLAG_CANCELED == 0
                    cancel()
                    if (tapped) loupe?.let { cellAt(it.x, it.y) }?.let { open?.invoke(it.frame) }
                }
                Mode.MOVE -> {
                    val tapped = still && e.eventTime - e.downTime < 500 && e.flags and MotionEvent.FLAG_CANCELED == 0
                    speed?.apply { addMovement(e); computeCurrentVelocity(1000, ViewConfiguration.get(context).scaledMaximumFlingVelocity.toFloat()) }
                    val vx = speed?.xVelocity ?: 0f
                    val vy = speed?.yVelocity ?: 0f
                    cancel()
                    if (tapped) cellAt(e.x, e.y)?.let { open?.invoke(it.frame) }
                    else if (!still && hypot(vx, vy) > ViewConfiguration.get(context).scaledMinimumFlingVelocity) {
                        scroller.fling(ox.roundToInt(), oy.roundToInt(), vx.roundToInt(), vy.roundToInt(), (width - width * zoom).toInt(), 0, min(0f, height - tall * zoom).toInt(), 0)
                        postInvalidateOnAnimation()
                    } else rest()
                }
                else -> cancel()
            }
            MotionEvent.ACTION_CANCEL -> cancel()
        }
        return true
    }

    /** Stops whatever is going on, and puts back what a line in progress rubbed out. */
    private fun cancel() {
        scroller.forceFinished(true)
        if (mode == Mode.DRAW) { for (c in cells) c.reset(); endLine() }
        speed?.recycle()
        speed = null
        mode = Mode.NONE
        device = -1
        pointer = -1
    }

    // Scrolling

    private fun measure(e: MotionEvent, without: Int = -1) {
        val all = (0 until e.pointerCount).filter { it != without }
        midX = all.sumOf { e.getX(it).toDouble() }.toFloat() / all.size
        midY = all.sumOf { e.getY(it).toDouble() }.toFloat() / all.size
        spread = all.sumOf { hypot(e.getX(it) - midX, e.getY(it) - midY).toDouble() }.toFloat() / all.size
    }
    private fun move(e: MotionEvent) {
        speed?.addMovement(e)
        if (still) { if (hypot(e.x - startX, e.y - startY) < slop) return; still = false; measure(e); return }
        val x = midX
        val y = midY
        val was = spread
        measure(e)
        val before = zoom
        if (e.pointerCount > 1 && was > 8 * d && spread > 0) zoom = (zoom * spread / was).coerceIn(1f, 5f)
        // What was between the fingers stays there.
        ox = midX - (x - ox) * zoom / before
        oy = midY - (y - oy) * zoom / before
        keepInside()
        sheet.invalidate()
    }
    override fun computeScroll() {
        if (!scroller.computeScrollOffset()) return
        ox = scroller.currX.toFloat()
        oy = scroller.currY.toFloat()
        keepInside()
        sheet.invalidate()
        if (scroller.isFinished) rest() else postInvalidateOnAnimation()
    }
    override fun onGenericMotionEvent(e: MotionEvent): Boolean {
        if (e.actionMasked != MotionEvent.ACTION_SCROLL) return super.onGenericMotionEvent(e)
        scrollDown(-e.getAxisValue(MotionEvent.AXIS_VSCROLL) * 64 * d)
        return true
    }
    private fun scrollDown(by: Float) { oy -= by; keepInside(); sheet.invalidate(); rest() }
    override fun canScrollVertically(direction: Int) = if (direction < 0) oy < 0 else oy > min(0f, height - tall * zoom) + 1

    // Drawing marks

    private class Dot(val x: Float, val y: Float, val pressure: Double)
    private val dots = ArrayList<Dot>()
    private var on: Cell? = null
    private val rubbed = HashSet<Cell>()
    private var live: DrawnMark? = null
    private var liveAt = Fitted(0.0, 0.0, 1.0, 1.0)

    private fun startDrawing(e: MotionEvent, i: Int) {
        mode = Mode.DRAW
        device = e.deviceId
        pointer = e.getPointerId(i)
        pen = e.isPen(i)
        rubbing = tool == MarkTool.Eraser || (pen && (e.getToolType(i) == MotionEvent.TOOL_TYPE_ERASER || e.buttonState and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_STYLUS_SECONDARY) != 0))
        if (!showMarks) { showMarks = true; sheet.invalidate(); reveal() }
        parent?.requestDisallowInterceptTouchEvent(true)
        requestUnbufferedDispatch(e) // every movement as it's measured, not once a frame
        // The sheet doesn't change under a line, so it's kept as a picture meanwhile.
        if (!rubbing) sheet.setLayerType(LAYER_TYPE_HARDWARE, null)
        dots.clear()
        predictor?.record(e)
        add(e.getX(i), e.getY(i), e.getPressure(i))
        // Where a mark belongs isn't known until the picture and its shape are here.
        on = cells.filter { it.picture != null }.minByOrNull { away(it.box, dots[0].x, dots[0].y) }
        draw()
    }

    private fun addPoints(e: MotionEvent) {
        val i = e.findPointerIndex(pointer)
        if (i < 0) return
        predictor?.record(e)
        for (h in 0 until e.historySize) add(e.getHistoricalX(i, h), e.getHistoricalY(i, h), e.getHistoricalPressure(i, h))
        add(e.getX(i), e.getY(i), e.getPressure(i))
    }
    /** An ordinary hand presses at a little under half, and that should give nearly the full line. */
    private fun thickness(pressure: Float) = if (pen) min(1.0, 0.3 + 1.2 * pressure) else 0.75
    private fun add(x: Float, y: Float, pressure: Float) {
        if (rubbing) rub(dots.lastOrNull(), x, y)
        dots += Dot(x, y, thickness(pressure))
    }

    private fun draw() {
        if (rubbing) return
        val cell = on ?: return
        liveAt = onScreen(cell)
        val soon = if (pen) predictor?.predict()?.let { p -> p.findPointerIndex(pointer).takeIf { it >= 0 }?.let { Dot(p.getX(it), p.getY(it), dots.last().pressure) } } else null
        live = mark(liveAt, if (soon == null) dots else dots + soon)?.let(::DrawnMark)
        top.invalidate()
    }

    private fun mark(at: Fitted, dots: List<Dot>): Mark? {
        // About as thick on screen however large the frame is shown.
        val width = (7 * d / at.width).coerceIn(0.004, 0.06)
        fun Dot.on() = at.point(x.toDouble(), y.toDouble(), pressure)
        return when (val t = tool) {
            is MarkTool.Pen -> Mark.line(t.colour, width, dots.map { it.on() })
            is MarkTool.Crop -> {
                val a = dots.first()
                val b = dots.last()
                if (hypot(b.x - a.x, b.y - a.y) <= 12 * d) return null
                fun inside(p: Mark.Point) = Mark.Point(p.x.coerceIn(0.0, 1.0), p.y.coerceIn(0.0, at.height / at.width))
                Mark.crop(t.colour, width * 0.6, inside(a.on()), inside(b.on()))
            }
            MarkTool.Eraser, MarkTool.Loupe -> null
        }
    }

    /** Every step along the way, so a fast swipe misses nothing. */
    private fun rub(from: Dot?, x: Float, y: Float) {
        val n = if (from == null) 1 else max(1, (hypot(x - from.x, y - from.y) / (6 * d)).toInt())
        for (k in 1..n) {
            val px = if (from == null) x else from.x + (x - from.x) * k / n
            val py = if (from == null) y else from.y + (y - from.y) * k / n
            for (cell in cells) {
                if (cell.marks.isEmpty()) continue
                val at = onScreen(cell)
                val p = at.point(px.toDouble(), py.toDouble())
                val left = cell.marks.filterNot { it.mark.isTouched(p.x, p.y, 8 * d / at.width) }
                if (left.size < cell.marks.size) { cell.marks = left; rubbed += cell; sheet.invalidate() }
            }
        }
    }

    private fun finish(e: MotionEvent) {
        // Android can tell late that it was a palm.
        if (e.flags and MotionEvent.FLAG_CANCELED != 0) { cancel(); return }
        val cell = on
        val m = if (rubbing || cell == null) null else mark(onScreen(cell), dots)
        if (m != null) cell!!.marks += DrawnMark(m)
        val done = if (m != null) setOf(cell!!) else rubbed.toSet()
        if (pen) penLeft = e.eventTime
        endLine()
        mode = Mode.NONE
        device = -1
        pointer = -1
        if (done.isNotEmpty()) changed(done.associate { c -> c.frame.id to c.marks.map { it.mark } })
    }
    private fun endLine() {
        dots.clear()
        rubbed.clear()
        on = null
        live = null
        sheet.setLayerType(LAYER_TYPE_NONE, null)
        sheet.invalidate()
        top.invalidate()
    }

    private fun onScreen(c: Cell) = Fitted(c.at.x * zoom + ox, c.at.y * zoom + oy, c.at.width * zoom, c.at.height * zoom)
    private fun away(r: RectF, x: Float, y: Float): Float {
        val cx = (x - ox) / zoom
        val cy = (y - oy) / zoom
        return hypot(max(max(r.left - cx, 0f), cx - r.right), max(max(r.top - cy, 0f), cy - r.bottom))
    }
    private fun cellAt(x: Float, y: Float) = cells.firstOrNull { away(it.box, x, y) == 0f }

    // For TalkBack, and for tests: each frame on screen, and what's on it.

    private val reader = object : ExploreByTouchHelper(this) {
        override fun getVirtualViewAt(x: Float, y: Float) = cellAt(x, y)?.let(cells::indexOf) ?: INVALID_ID
        override fun getVisibleVirtualViews(ids: MutableList<Int>) { for ((i, c) in cells.withIndex()) if (bounds(c).intersects(0, 0, width, height)) ids += i }
        private fun bounds(c: Cell) = onScreen(c).let { Rect(it.x.roundToInt(), it.y.roundToInt(), (it.x + it.width).roundToInt(), (it.y + it.height).roundToInt()) }
        @Suppress("DEPRECATION") // the helper needs it
        override fun onPopulateNodeForVirtualView(id: Int, node: AccessibilityNodeInfoCompat) {
            val cell = cells.getOrNull(id)
            node.contentDescription = cell?.frame?.let(::described) ?: ""
            node.setBoundsInParent(cell?.let(::bounds) ?: Rect(0, 0, 1, 1))
            if (cell != null && open != null) { node.className = "android.widget.Button"; node.isClickable = true; node.addAction(AccessibilityNodeInfoCompat.ACTION_CLICK) } else node.className = "android.widget.ImageView"
        }
        override fun onPerformActionForVirtualView(id: Int, action: Int, arguments: Bundle?): Boolean {
            val cell = cells.getOrNull(id)
            if (action != AccessibilityNodeInfoCompat.ACTION_CLICK || cell == null) return false
            open?.invoke(cell.frame) ?: return false
            return true
        }
    }
    init { ViewCompat.setAccessibilityDelegate(this, reader) }

    /** A mouse, or a pen held just above the glass, moves the loupe without touching. */
    override fun onHoverEvent(e: MotionEvent): Boolean {
        if (tool != MarkTool.Loupe || roll == null || mode != Mode.NONE || !(e.isPen(0) || e.getToolType(0) == MotionEvent.TOOL_TYPE_MOUSE)) return super.onHoverEvent(e)
        heldX = 0f
        heldY = 0f
        holdLoupe(e.x, e.y)
        return true
    }
    override fun dispatchHoverEvent(e: MotionEvent) = reader.dispatchHoverEvent(e) || super.dispatchHoverEvent(e)
    override fun dispatchKeyEvent(e: KeyEvent) = reader.dispatchKeyEvent(e) || super.dispatchKeyEvent(e)
    override fun onFocusChanged(gain: Boolean, direction: Int, from: Rect?) { super.onFocusChanged(gain, direction, from); reader.onFocusChanged(gain, direction, from) }
    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        info.isScrollable = canScrollVertically(1) || canScrollVertically(-1)
        if (canScrollVertically(1)) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
        if (canScrollVertically(-1)) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
    }
    override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
        val way = when (action) { AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> 1; AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> -1; else -> return super.performAccessibilityAction(action, arguments) }
        if (!canScrollVertically(way)) return false
        scrollDown(way * height * 0.8f)
        sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_SCROLLED)
        return true
    }

    private companion object {
        // In dp, as on the iPad.
        const val MARGIN = 20f
        const val GAP = 8f
        const val EDGE = 26f
        const val CAPTION = 24f
        const val BETWEEN = 12f
        /** The sleeve's edge around the strips. */
        const val SLEEVE = 10f
        /** The loupe's radius, and how much larger things are in it. */
        const val LOUPE = 105f
        const val LARGER = 2.5f

        // On a frame 100 wide and 70 high, from the design.
        val RING = Path().apply { moveTo(14f, 5f); cubicTo(40f, 1f, 78f, 2f, 95f, 6f); rCubicTo(4f, 14f, 3f, 42f, 1f, 58f); rCubicTo(-22f, 4f, -66f, 4f, -91f, 1f); cubicTo(1f, 48f, 2f, 20f, 6f, 7f); rCubicTo(14f, -4f, 38f, -4f, 58f, -2f) }
        val CROSS = Path().apply { moveTo(9f, 9f); cubicTo(36f, 28f, 66f, 47f, 92f, 62f); moveTo(91f, 8f); cubicTo(62f, 27f, 34f, 46f, 8f, 63f) }
    }
}

private fun described(f: SheetFrame) = listOfNotNull(
    "Frame ${f.number}", if (f.flag == 1) "pick" else if (f.flag == -1) "reject" else null,
    f.rating?.takeIf { it > 0 }?.let { counted(it, "star") }, f.marks.size.takeIf { it > 0 }?.let { counted(it, "mark") },
).joinToString(", ")

/** A flag or a cross, or the word on a tablet whose fonts don't have them. */
fun flagText(flag: Int?, paint: Paint): String {
    val (sign, word) = when (flag) { 1 -> "⚑" to "Pick"; -1 -> "✕" to "Reject"; else -> return "" }
    return if (paint.hasGlyph(sign)) sign else word
}
