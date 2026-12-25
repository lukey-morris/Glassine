import GlassineCore
import SwiftUI

enum MarkTool: Equatable { case pen(Mark.Colour), crop(Mark.Colour), eraser }

/// A contact sheet to draw on: strips of film as on the computer, with the marks on top.
/// The Pencil draws while fingers scroll and pinch. With `finger` on, one finger draws and two scroll.
struct MarkCanvas: UIViewRepresentable {
    let sheet: Sheet
    let picture: (SheetFrame) -> UIImage?
    @Binding var tool: MarkTool
    var finger = false
    var showMarks = true
    /// A frame's marks after a line is finished or rubbed out.
    let changed: (Int, [Mark]) -> Void
    /// A frame was tapped. While fingers draw, a tap makes a dot instead.
    var open: (SheetFrame) -> Void = { _ in }

    func makeUIView(context: Context) -> MarkScroller { MarkScroller() }
    func updateUIView(_ v: MarkScroller, context: Context) {
        v.changed = changed; v.open = open; v.picked = { tool = $0 }
        v.show(roll: sheet.roll, frames: sheet.frames, picture: picture, tool: tool, finger: finger, showMarks: showMarks)
    }
}

/// One frame, large, with the same marks and tools.
struct FrameCanvas: UIViewRepresentable {
    let frame: SheetFrame
    let picture: UIImage?
    @Binding var tool: MarkTool
    var finger = false
    var showMarks = true
    let changed: (Int, [Mark]) -> Void

    func makeUIView(context: Context) -> MarkScroller { MarkScroller() }
    func updateUIView(_ v: MarkScroller, context: Context) {
        v.changed = changed; v.picked = { tool = $0 }
        v.show(roll: nil, frames: [frame], picture: { _ in picture }, tool: tool, finger: finger, showMarks: showMarks)
    }
}

final class MarkScroller: UIView, UIScrollViewDelegate, UIGestureRecognizerDelegate, UIPencilInteractionDelegate {
    var changed: (Int, [Mark]) -> Void = { _, _ in }
    var open: (SheetFrame) -> Void = { _ in }
    /// The Pencil was double-tapped, which switches between the eraser and the last tool.
    var picked: (MarkTool) -> Void = { _ in }

    private let scroll = UIScrollView(), content = UIView(), live = LiveLine()
    private let pencil = DrawGesture(), tap = UITapGestureRecognizer()
    private var strips: [StripView] = [], frames: [FrameView] = []
    private var roll: SheetRoll?, wanted: [SheetFrame] = [], started = false
    private var picture: (SheetFrame) -> UIImage? = { _ in nil }
    private var tool = MarkTool.pen(.red) { didSet { if oldValue != tool, oldValue != .eraser { before = oldValue } } }
    private var before = MarkTool.pen(.red), showMarks = true
    private var laidOut = CGSize.zero, stale = true
    // The line being drawn
    private var on: FrameView?, rubbed: Set<Int> = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        scroll.delegate = self
        scroll.maximumZoomScale = 5
        scroll.alwaysBounceVertical = true
        scroll.delaysContentTouches = false
        scroll.accessibilityIdentifier = "markCanvas"
        scroll.addSubview(content)
        addSubview(scroll)
        live.isUserInteractionEnabled = false
        addSubview(live)

        pencil.delegate = self
        pencil.moved = { [weak self] in self?.draw() }
        pencil.takenOver = { [weak self] in self?.undoLine() }
        scroll.addGestureRecognizer(pencil)
        tap.addTarget(self, action: #selector(tapped))
        scroll.addGestureRecognizer(tap)
        let fingers = [NSNumber(value: UITouch.TouchType.direct.rawValue), NSNumber(value: UITouch.TouchType.indirectPointer.rawValue)]
        tap.allowedTouchTypes = fingers
        scroll.panGestureRecognizer.allowedTouchTypes = fingers
        scroll.pinchGestureRecognizer?.allowedTouchTypes = fingers
        let taps = UIPencilInteraction()
        taps.delegate = self
        addInteraction(taps)
    }
    required init?(coder: NSCoder) { fatalError() }

    // MARK: Showing

    /// Without a roll, the one frame is shown large.
    func show(roll r: SheetRoll?, frames f: [SheetFrame], picture p: @escaping (SheetFrame) -> UIImage?, tool t: MarkTool, finger: Bool, showMarks m: Bool) {
        if roll != r || wanted.map(\.id) != f.map(\.id) { stale = true; setNeedsLayout() }
        started = true
        roll = r; wanted = f; picture = p; tool = t; showMarks = m
        pencil.finger = finger
        pencil.isEnabled = m
        tap.isEnabled = !(finger && m) && r != nil
        scroll.panGestureRecognizer.minimumNumberOfTouches = finger && m ? 2 : 1
        if !stale { fill() }
    }

    /// New marks, pictures and captions, without laying the sheet out again.
    private func fill() {
        guard frames.count == wanted.count else { return }
        for (v, f) in zip(frames, wanted) {
            v.show(f, picture(f))
            // A line in progress isn't lost if a sync arrives meanwhile.
            if on == nil && rubbed.isEmpty { v.marks.marks = f.marks }
            v.marks.isHidden = !showMarks
        }
        for s in strips { s.frames = wanted.filter { f in s.frames.contains { $0.id == f.id } } }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        scroll.frame = bounds
        live.frame = bounds
        guard started, bounds.width > 1, bounds.height > 1, stale || bounds.size != laidOut else { return }
        let keep = laidOut.height > 0 && !stale ? scroll.contentOffset.y / max(scroll.contentSize.height, 1) : 0
        pencil.cancel()
        stale = false
        laidOut = bounds.size
        scroll.zoomScale = 1
        content.subviews.forEach { $0.removeFromSuperview() }
        strips = []; frames = []
        guard let roll else {
            // A little room around it, for marks that run past the edges.
            frames = wanted.map { FrameView(cell: bounds.insetBy(dx: bounds.width * 0.04, dy: bounds.height * 0.03), id: $0.id) }
            return place(height: bounds.height, from: keep)
        }
        let film = Strips(roll), margin = 20.0, gap = 8.0, edge = 26.0, caption = 24.0, between = 12.0, bar = bounds.width < 500 ? 134.0 : 90.0 // for the floating tools, on two rows in a narrow window
        let inner = max(bounds.width - margin * 2, 1), cols = film.columns(in: inner)
        let w = (inner - gap * Double(cols + 1)) / Double(cols), h = w / film.ratio
        var y = margin
        for start in stride(from: 0, to: wanted.count, by: cols) {
            let row = Array(wanted[start..<min(start + cols, wanted.count)])
            let s = StripView(film: roll.film.uppercased(), holes: film.hasHoles, step: w + gap, gap: gap, edge: edge, picture: h, sideways: roll.format == "35mm")
            s.frame = CGRect(x: margin, y: y, width: inner, height: edge * 2 + h + caption)
            s.frames = row
            strips.append(s)
            for (i, f) in row.enumerated() { frames.append(FrameView(cell: CGRect(x: margin + gap + Double(i) * (w + gap), y: y + edge, width: w, height: h), id: f.id)) }
            y += edge * 2 + h + caption + between
        }
        place(height: max(y - between + bar, 1), from: keep)
    }

    private func place(height: Double, from keep: Double) {
        strips.forEach(content.addSubview)
        frames.forEach { $0.opened = { [weak self] f in self?.open(f) }; content.addSubview($0) }
        frames.forEach { content.addSubview($0.marks) } // above every picture: marks can run over the next frame
        content.frame = CGRect(x: 0, y: 0, width: bounds.width, height: height)
        scroll.contentSize = content.bounds.size
        fill()
        scroll.contentOffset.y = min(max(keep * height, 0), max(height - bounds.height, 0))
        sharpen()
    }

    func viewForZooming(in s: UIScrollView) -> UIView? { content }
    func scrollViewDidEndZooming(_ s: UIScrollView, with v: UIView?, atScale: CGFloat) { sharpen() }
    func scrollViewDidEndDecelerating(_ s: UIScrollView) { sharpen() }
    func scrollViewDidEndDragging(_ s: UIScrollView, willDecelerate: Bool) { if !willDecelerate { sharpen() } }

    /// Lines and lettering are drawn again at the size they're seen, but only on screen: large copies of everything would use too much memory.
    private func sharpen() {
        let base = max(traitCollection.displayScale, 1), seen = scroll.convert(scroll.bounds, to: content)
        for v in strips as [UIView] + frames.map(\.marks) {
            let s = v.frame.intersects(seen) ? base * min(scroll.zoomScale, 3) : base
            if abs(v.contentScaleFactor - s) > 0.01 { v.contentScaleFactor = s; v.setNeedsDisplay() }
        }
    }

    // MARK: Drawing

    /// The Pencil's line so far, called for every movement.
    private func draw() {
        switch pencil.state {
        case .began, .changed: tool == .eraser ? rub() : line()
        case .ended:
            if tool == .eraser { rub() } else { line(); finish() }
            let gone = rubbed
            clear()
            for v in frames where gone.contains(v.id) { changed(v.id, v.marks.marks) }
        default: undoLine()
        }
    }
    /// Puts back what was rubbed out, too.
    private func undoLine() {
        for (v, f) in zip(frames, wanted) where rubbed.contains(v.id) { v.marks.marks = f.marks }
        clear()
    }
    private func clear() { on = nil; rubbed = []; live.show(nil, at: nil) }

    private func line() {
        guard let first = pencil.points.first else { return }
        if on == nil { on = frames.min { distance($0.cell, content(first.at)) < distance($1.cell, content(first.at)) } }
        guard let on else { return }
        let at = onScreen(on)
        live.show(mark(on, at, pencil.points + pencil.predicted), at: at)
    }

    private func mark(_ v: FrameView, _ at: Fitted, _ points: [DrawGesture.Point]) -> Mark? {
        // About as thick on screen however large the frame is shown.
        let width = min(max(7 / at.width, 0.004), 0.06)
        switch tool {
        case .pen(let c): return Mark(c, width: width, line: points.map { at.point($0.at.x, $0.at.y, pressure: $0.pressure) })
        case .crop(let c):
            guard let a = points.first, let b = points.last, hypot(b.at.x - a.at.x, b.at.y - a.at.y) > 12 else { return nil }
            let tall = at.height / at.width
            let inside = { (p: Mark.Point) in Mark.Point(min(max(p.x, 0), 1), min(max(p.y, 0), tall)) }
            return Mark(c, width: width * 0.6, crop: inside(at.point(a.at.x, a.at.y)), inside(at.point(b.at.x, b.at.y)))
        case .eraser: return nil
        }
    }

    private func finish() {
        guard let v = on, let m = mark(v, onScreen(v), pencil.points) else { return }
        v.marks.marks.append(m)
        sharpen()
        changed(v.id, v.marks.marks)
    }

    private func rub() {
        // Every point since the last call, so a fast swipe misses nothing.
        for p in pencil.fresh {
            for v in frames {
                let at = onScreen(v), q = at.point(p.at.x, p.at.y)
                let left = v.marks.marks.filter { !$0.isTouched(x: q.x, y: q.y, radius: 8 / at.width) }
                if left.count < v.marks.marks.count { v.marks.marks = left; rubbed.insert(v.id) }
            }
        }
    }

    private func content(_ p: CGPoint) -> CGPoint { convert(p, to: content) }
    private func onScreen(_ v: FrameView) -> Fitted {
        let r = content.convert(CGRect(x: v.fitted.x, y: v.fitted.y, width: v.fitted.width, height: v.fitted.height), to: self)
        return Fitted(ratio: r.width / r.height, x: r.minX, y: r.minY, width: r.width, height: r.height)
    }
    private func distance(_ r: CGRect, _ p: CGPoint) -> CGFloat { hypot(max(r.minX - p.x, 0, p.x - r.maxX), max(r.minY - p.y, 0, p.y - r.maxY)) }

    // MARK: Touches

    @objc private func tapped() {
        let p = tap.location(in: content)
        if let i = frames.firstIndex(where: { $0.cell.contains(p) }) { open(wanted[i]) }
    }
    func pencilInteractionDidTap(_ i: UIPencilInteraction) { if UIPencilInteraction.preferredTapAction != .ignore { picked(tool == .eraser ? before : .eraser) } }

    /// Two fingers scroll while one draws, so both are let through until a second finger lands.
    /// Nothing outside the sheet is: a line to the right would also swipe back to the list in a narrow window.
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { other.view === scroll }
}

/// Follows one touch from the moment it lands, with everything the Pencil measured in between.
final class DrawGesture: UIGestureRecognizer {
    struct Point { var at: CGPoint, pressure: Double }
    var finger = false
    var moved: () -> Void = {}
    /// The Pencil landed while a palm or finger was drawing, so that line goes.
    var takenOver: () -> Void = {}
    private(set) var points: [Point] = [], predicted: [Point] = [], fresh: [Point] = []
    private var touch: UITouch?
    private var awaited: [NSNumber: Int] = [:] // points whose pressure is still an estimate

    init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
    }

    func cancel() { if touch != nil { finish(.cancelled) } }

    override func touchesBegan(_ new: Set<UITouch>, with e: UIEvent) {
        for t in new {
            let isPencil = t.type == .pencil
            if let now = touch {
                // The Pencil takes over from a palm. A second finger means scrolling.
                guard isPencil && now.type != .pencil else {
                    if now.type != .pencil { finish(.cancelled) }
                    ignore(t, for: e)
                    continue
                }
                ignore(now, for: e)
                takenOver()
            }
            guard touch != nil || state == .possible, isPencil || (finger && t.majorRadius < 45 && (e.allTouches?.count ?? 1) == 1) else { ignore(t, for: e); continue }
            touch = t
            points = []; predicted = []; fresh = []; awaited = [:]
            if isPencil { scrolling(false) }
            add(e)
            state = state == .possible ? .began : .changed
            moved()
        }
    }
    override func touchesMoved(_ all: Set<UITouch>, with e: UIEvent) {
        guard let touch, all.contains(touch) else { return }
        add(e)
        state = .changed
        moved()
    }
    override func touchesEnded(_ all: Set<UITouch>, with e: UIEvent) {
        guard let touch, all.contains(touch) else { return }
        // A touch can end with a position far from where it was, which would ruin the mark.
        if let last = points.last, let v = view?.superview, case let p = touch.preciseLocation(in: v), hypot(p.x - last.at.x, p.y - last.at.y) < 100 { add(e) } else { fresh = [] }
        predicted = []
        finish(.ended)
    }
    override func touchesCancelled(_ all: Set<UITouch>, with e: UIEvent) { if let touch, all.contains(touch) { finish(.cancelled) } }

    override func touchesEstimatedPropertiesUpdated(_ all: Set<UITouch>) {
        for t in all {
            guard let k = t.estimationUpdateIndex, let i = awaited[k], points.indices.contains(i) else { continue }
            points[i].pressure = pressure(t)
            if !t.estimatedPropertiesExpectingUpdates.contains(.force) { awaited[k] = nil }
        }
    }

    private func finish(_ s: UIGestureRecognizer.State) {
        guard touch != nil else { return }
        touch = nil
        scrolling(true)
        state = s
        moved()
    }
    /// A palm can't scroll the sheet while the Pencil draws.
    private func scrolling(_ on: Bool) {
        guard let v = view as? UIScrollView else { return }
        v.panGestureRecognizer.isEnabled = on
        v.pinchGestureRecognizer?.isEnabled = on
    }

    private func add(_ e: UIEvent) {
        guard let touch, let v = view?.superview else { return }
        let from = points.count
        for t in e.coalescedTouches(for: touch) ?? [touch] {
            if let k = t.estimationUpdateIndex, t.estimatedPropertiesExpectingUpdates.contains(.force) { awaited[k] = points.count }
            points.append(Point(at: t.preciseLocation(in: v), pressure: pressure(t)))
        }
        fresh = Array(points[max(from - 1, 0)...])
        predicted = (e.predictedTouches(for: touch) ?? []).map { Point(at: $0.preciseLocation(in: v), pressure: points.last?.pressure ?? 1) }
        if fresh.count > 1 { fresh = zip(fresh, fresh.dropFirst()).flatMap(between) }
    }
    /// Steps of a few points, for the eraser.
    private func between(_ a: Point, _ b: Point) -> [Point] {
        let n = max(1, Int(hypot(b.at.x - a.at.x, b.at.y - a.at.y) / 6))
        return (1...n).map { i in let k = CGFloat(i) / CGFloat(n); return Point(at: CGPoint(x: a.at.x + (b.at.x - a.at.x) * k, y: a.at.y + (b.at.y - a.at.y) * k), pressure: b.pressure) }
    }
    /// An ordinary hand presses with a force of about 1, and that should give nearly the full line.
    private func pressure(_ t: UITouch) -> Double { t.type == .pencil ? min(1, 0.3 + 0.55 * Double(t.force)) : 0.75 }
}

/// The line being drawn, over the visible part only, so it keeps up with the Pencil.
private final class LiveLine: UIView {
    private var mark: Mark?, at: Fitted?, dirty = CGRect.null
    override init(frame: CGRect) { super.init(frame: frame); isOpaque = false; backgroundColor = .clear; contentMode = .redraw }
    required init?(coder: NSCoder) { fatalError() }

    func show(_ m: Mark?, at a: Fitted?) {
        // Only the end of a pen line changes. A crop changes everywhere.
        let before = area(mark, at), after = area(m, a)
        let changedArea = before.isNull ? area(m, a, tail: false) : m == nil || m?.kind == .crop ? area(mark, at, tail: false).union(area(m, a, tail: false)) : before.union(after)
        mark = m; at = a
        if !changedArea.isNull { setNeedsDisplay(changedArea) }
    }
    private func area(_ m: Mark?, _ a: Fitted?, tail: Bool = true) -> CGRect {
        guard let m, let a else { return .null }
        let p = tail && m.kind == .pen ? Array(m.path.suffix(24)) : m.path
        return p.reduce(CGRect.null) { r, q in let o = a.place(q); return r.union(CGRect(x: o.x, y: o.y, width: 0.1, height: 0.1)) }.insetBy(dx: -m.width * a.width - 4, dy: -m.width * a.width - 4)
    }
    override func draw(_ rect: CGRect) { if let mark, let at, let c = UIGraphicsGetCurrentContext() { mark.draw(in: c, at: at) } }
}

/// A frame's finished marks. It's as large as the marks need, as they can run past the picture.
private final class MarksView: UIView {
    var home = Fitted(ratio: 1, x: 0, y: 0, width: 1, height: 1) { didSet { fit() } }
    var marks: [Mark] = [] { didSet { if marks != oldValue { fit() } } }
    override init(frame: CGRect) { super.init(frame: frame); isOpaque = false; backgroundColor = .clear; isUserInteractionEnabled = false }
    required init?(coder: NSCoder) { fatalError() }

    private func fit() {
        let r = marks.reduce(CGRect.null) { r, m in
            m.path.reduce(r) { r, q in let o = home.place(q), w = m.width * home.width; return r.union(CGRect(x: o.x - w, y: o.y - w, width: w * 2, height: w * 2)) }
        }
        frame = r.isNull ? CGRect(x: home.x, y: home.y, width: 1, height: 1) : r.integral
        setNeedsDisplay()
    }
    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext() else { return }
        c.translateBy(x: -frame.minX, y: -frame.minY)
        for m in marks { m.draw(in: c, at: home) }
    }
}

/// One picture. Its marks are in a view of their own, above every picture.
private final class FrameView: UIImageView {
    let cell: CGRect, id: Int, marks = MarksView()
    private(set) var fitted: Fitted
    var opened: (SheetFrame) -> Void = { _ in }
    private var shown: SheetFrame?

    init(cell: CGRect, id: Int) {
        self.cell = cell; self.id = id
        fitted = Fitted(ratio: cell.width / cell.height, x: cell.minX, y: cell.minY, width: cell.width, height: cell.height)
        super.init(frame: cell)
        backgroundColor = UIColor(white: 0.14, alpha: 1)
        isAccessibilityElement = true
        accessibilityTraits = [.image, .button]
        marks.home = fitted
    }
    required init?(coder: NSCoder) { fatalError() }

    func show(_ f: SheetFrame, _ p: UIImage?) {
        if image !== p {
            image = p
            if let p, p.size.height > 0 {
                fitted = Fitted(ratio: p.size.width / p.size.height, x: cell.minX, y: cell.minY, width: cell.width, height: cell.height)
                frame = CGRect(x: fitted.x, y: fitted.y, width: fitted.width, height: fitted.height)
                marks.home = fitted
            }
        }
        guard shown != f else { return }
        shown = f
        accessibilityLabel = ["Frame \(f.number)", f.flag == 1 ? "pick" : f.flag == -1 ? "reject" : nil, (f.rating ?? 0) > 0 ? counted(f.rating!, "star") : nil, f.marks.isEmpty ? nil : counted(f.marks.count, "mark")].compactMap { $0 }.joined(separator: ", ")
    }
    override func accessibilityActivate() -> Bool { if let shown { opened(shown) }; return shown != nil }
}

/// A strip of film with its edge print, and what was logged under each frame. The film is dark in light and dark mode.
private final class StripView: UIView {
    let film: String, holes: Bool, step: Double, gap: Double, edge: Double, picture: Double, sideways: Bool
    var frames: [SheetFrame] = [] { didSet { if frames != oldValue { setNeedsDisplay() } } }

    init(film: String, holes: Bool, step: Double, gap: Double, edge: Double, picture: Double, sideways: Bool) {
        self.film = film; self.holes = holes; self.step = step; self.gap = gap; self.edge = edge; self.picture = picture; self.sideways = sideways
        super.init(frame: .zero)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .redraw
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (v: StripView, _) in v.setNeedsDisplay() }
    }
    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ rect: CGRect) {
        guard let c = UIGraphicsGetCurrentContext() else { return }
        let strip = CGRect(x: 0, y: 0, width: bounds.width, height: edge * 2 + picture)
        UIColor(red: 0.06, green: 0.055, blue: 0.05, alpha: 1).setFill()
        UIBezierPath(roundedRect: strip, cornerRadius: 4).fill()
        if holes {
            c.setBlendMode(.clear)
            for y in [edge - 9, strip.maxY - edge + 3] { for x in stride(from: 6.0, to: bounds.width - 14, by: 20) { UIBezierPath(roundedRect: CGRect(x: x, y: y, width: 10, height: 6), cornerRadius: 1.5).fill() } }
            c.setBlendMode(.normal)
        }
        let print: [NSAttributedString.Key: Any] = [.font: UIFont.monospacedSystemFont(ofSize: 10, weight: .regular), .foregroundColor: UIColor(red: 0.95, green: 0.72, blue: 0.29, alpha: 1)]
        let small = UIFont.monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        for (i, f) in frames.enumerated() {
            let x = gap + Double(i) * step, w = step - gap
            ("\(f.number)" as NSString).draw(at: CGPoint(x: x, y: 2), withAttributes: print)
            if sideways { let a = "\(f.number)A" as NSString; a.draw(at: CGPoint(x: x + w - a.size(withAttributes: print).width, y: 2), withAttributes: print) }
            let stars = String(repeating: "★", count: max(0, min(5, f.rating ?? 0))), flag = f.flag == 1 ? "⚑" : f.flag == -1 ? "✕" : ""
            let logged = [apertureText(f.aperture), f.shutter].compactMap { $0 }.joined(separator: "  ")
            let line = [flag, stars, logged].filter { !$0.isEmpty }.joined(separator: " ")
            (line as NSString).draw(with: CGRect(x: x, y: strip.maxY + 5, width: w, height: 16), options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], attributes: [.font: small, .foregroundColor: UIColor.secondaryLabel], context: nil)
        }
        for x in stride(from: gap, to: bounds.width - 60, by: step * 3) { (film as NSString).draw(at: CGPoint(x: x, y: strip.maxY - 15), withAttributes: print) }
    }
}
