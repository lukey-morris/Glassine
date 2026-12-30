import GlassineCore
import SwiftUI

/// Reads the light with the phone's camera, for the open roll or for no film at all.
struct LightMeterView: View {
    /// ISO speeds to choose from without a roll.
    fileprivate static let speeds = [6, 12, 25, 50, 64, 80, 100, 125, 160, 200, 250, 320, 400, 500, 640, 800, 1000, 1250, 1600, 3200, 6400]

    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    private let rollId: Int?
    /// The roll's own, so what's chosen or logged here is there too.
    @Binding private var next: [String: Value]
    @Binding private var undo: Frame?
    @State private var meter: LightMeter
    @State private var reader = LightReader()
    @State private var spot: CGPoint? // as parts of the picture
    @State private var size = CGSize.zero
    /// The reading stays as it is, which is as soon as there is one unless it's `constantly`.
    @State private var held = false
    @AppStorage(Setting.meterConstantly) private var constantly = false
    @State private var light: Double?
    @State private var orDarker = false
    @State private var adjusting = false
    @State private var timing: Double?
    @State private var logged: Frame?
    @State private var taps = 0
    @State private var wasAwake = false
    @AppStorage(Setting.vibrate) private var vibrate = true

    init(library lib: Library, roll: Roll? = nil, next: Binding<[String: Value]> = .constant([:]), undo: Binding<Frame?> = .constant(nil)) {
        rollId = roll?.id
        _next = next; _undo = undo
        let carried = roll.map { Notebook.carried($0, in: lib) }
        let lens = lib.lens(next.wrappedValue["lens_id"].map(\.int) ?? carried?.lensId)
        let iso = roll.map { $0.shotIso ?? $0.boxIso } ?? Setting.meterIso
        var m = LightMeter(iso: Double(max(1, iso)), apertures: Scales.apertures(for: lens), fastest: Setting.fastest(lib.camera(roll?.cameraId)?.name),
                           aperture: next.wrappedValue["aperture"].map(\.double) ?? carried?.aperture)
        m.match = Setting.meterMatch
        _meter = State(initialValue: m)
    }

    private var roll: Roll? { rollId.flatMap(store.roll).flatMap { $0.status == "loaded" ? $0 : nil } }
    private var ready: Bool { light != nil }

    var body: some View {
        NavigationStack {
            GeometryReader { g in
                if g.size.width > g.size.height {
                    HStack(spacing: 12) {
                        finder
                        ScrollView { panel(low: true) }.scrollBounceBehavior(.basedOnSize)
                    }
                } else { VStack(spacing: 10) { finder; panel() } }
            }
            .padding(.horizontal, 16).padding(.bottom, 8)
            .background(Color.paper)
            .navigationTitle("Light meter").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge) // everything has to fit around the picture
        .task { await reader.run() }
        .task(id: logged?.id) {
            guard logged != nil else { return }
            try? await Task.sleep(for: .seconds(LightReader.isPretend ? 40 : 6)) // a slow test machine can need longer to press Undo
            if !Task.isCancelled { withAnimation(.easeOut(duration: 0.3)) { logged = nil } }
        }
        .onChange(of: reader.light, initial: true) { take() }
        .onChange(of: constantly) { held = !constantly && ready; take() }
        .sheet(isPresented: $adjusting) { Adjustments(meter: $meter, hasRoll: roll != nil, camera: store.library.camera(roll?.cameraId)?.name) }
        .sheet(isPresented: Binding(get: { timing != nil }, set: { if !$0 { timing = nil } })) {
            if let roll { LongExposureView(roll: roll, metered: timing) { shoot(shutter: $0) } }
        }
        .sensoryFeedback(.impact, trigger: taps) { _, _ in vibrate }
        .onAppear { wasAwake = UIApplication.shared.isIdleTimerDisabled; UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = wasAwake }
    }

    /// The meter's settings over what was chosen for the next shot.
    private var chosen: [String: Value] { next.merging(meter.settings) { $1 } }

    private func shoot(shutter: String? = nil) {
        guard let rollId else { return }
        var set = chosen
        if let shutter { set["shutter"] = .string(shutter) }
        let f = store.quickShot(rollId, set: set)
        next = [:]
        undo = f
        withAnimation(.easeOut(duration: 0.3)) { logged = f }
        taps += 1
    }

    private func point(at p: CGPoint?) {
        spot = p
        if p == nil { meter.tone = .midtone }
        again()
    }

    /// Reads the light afresh, in the same place.
    private func again() {
        held = false
        light = nil
        reader.meter(at: spot.map { CGPoint(x: $0.x * size.width, y: $0.y * size.height) })
        take() // a pretend one is there already
    }

    private func take() {
        guard !held else { return }
        guard case .reads(let ev, let dark, let steady) = reader.light else { light = nil; return }
        guard constantly || steady else { return }
        let now = constantly ? LightMeter.smooth(light, ev) : ev
        light = now; orDarker = dark; meter.light = now
        held = !constantly
    }

    // MARK: What the camera sees, with the reading over it

    private var finder: some View {
        ZStack {
            Color.black
            LightPreview(reader: reader).accessibilityHidden(true)
            if case .cannot(let why, let settings) = reader.light {
                VStack(spacing: 16) {
                    Text(why).multilineTextAlignment(.center)
                    if settings { Button("Open iPhone Settings") { if let u = URL(string: UIApplication.openSettingsURLString) { openURL(u) } }.buttonStyle(.bordered).buttonBorderShape(.capsule).tint(.white) }
                }
                .padding(24)
            }
            if ready, let spot {
                Circle().stroke(.black.opacity(0.5), lineWidth: 4).overlay { Circle().stroke(.white, lineWidth: 2) }.overlay { Circle().fill(.white).frame(width: 4, height: 4) }
                    .frame(width: 56, height: 56).position(x: spot.x * size.width, y: spot.y * size.height).accessibilityHidden(true)
            }
        }
        .contentShape(.rect)
        .onTapGesture { p in if ready, reader.canSpot, size.width > 0, size.height > 0 { point(at: CGPoint(x: p.x / size.width, y: p.y / size.height)) } }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        .overlay(alignment: .top) {
            if canRead {
                HStack(spacing: 8) {
                    if let light { Text("EV\u{a0}\(tenth(light))\(orDarker ? " or darker" : "")  ·  ISO\u{a0}\(plain(meter.iso))").monospacedDigit().tag(minHeight: 44).accessibilityIdentifier("reading") }
                    Spacer(minLength: 0)
                    mode
                }
                .padding(8)
            }
        }
        .overlay(alignment: .top) {
            if let f = logged {
                HStack(spacing: 16) {
                    Text("Shot \(f.number) logged")
                    Button("Undo") {
                        if let roll { store.undo(f, in: roll, next: &next) }
                        if undo?.id == f.id { undo = nil }
                        withAnimation(.easeOut(duration: 0.3)) { logged = nil }
                    }
                    .fontWeight(.bold).frame(minHeight: 44).contentShape(.rect).accessibilityIdentifier("undoMetered")
                }
                .padding(.horizontal, 20).foregroundStyle(Color(.systemBackground)).tint(Color(.systemBackground)).background(Color(.label), in: .capsule)
                .padding(.top, 60).transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .overlay(alignment: .bottom) {
            VStack(spacing: 8) {
                if ready, let said = advice {
                    HStack(spacing: 8) {
                        Text(said).foregroundStyle(meter.problem == nil ? .white : Color(red: 1, green: 0.76, blue: 0.73)).frame(maxWidth: .infinity, alignment: .leading)
                        if roll != nil, let t = meter.long, meter.problem == nil {
                            Button { timing = t } label: { Text("Timer").fontWeight(.semibold).padding(.horizontal, 16).frame(minHeight: 44).background(.white, in: .capsule).foregroundStyle(.black).contentShape(.capsule) }.buttonStyle(PressButton())
                        }
                    }
                    .font(.app(.callout)).padding(.leading, 14).padding(.trailing, 4).padding(.vertical, 4).frame(minHeight: 48).background(.black.opacity(0.72), in: .rect(cornerRadius: 14))
                } else if ready, constantly, spot == nil, reader.canSpot { Text("Tap to meter a spot").tag().allowsHitTesting(false) }
                if !constantly, canRead { Button(action: again) { Text(ready ? "Meter again" : "Metering…").fontWeight(.semibold).tag(minHeight: 44).contentShape(.capsule) }.buttonStyle(PressButton()).disabled(!ready) }
            }
            .padding(10)
        }
        .foregroundStyle(.white)
        .clipShape(.rect(cornerRadius: 20))
        .frame(minHeight: 120).frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var canRead: Bool { if case .cannot = reader.light { false } else { true } }

    private var mode: some View {
        HStack(spacing: 0) {
            ForEach([(false, "Once"), (true, "Live")], id: \.1) { on, name in
                Button { constantly = on } label: {
                    Text(name).font(.app(.callout, .semibold)).padding(.horizontal, 14).frame(minWidth: 44, maxHeight: .infinity)
                        .background { if constantly == on { Capsule().fill(.white) } }.foregroundStyle(constantly == on ? .black : .white)
                        .padding(3).contentShape(.rect)
                }
                .buttonStyle(PressButton()).accessibilityAddTraits(constantly == on ? .isSelected : [])
            }
        }
        .frame(height: 44).fixedSize().background(.black.opacity(0.72), in: .capsule)
        .accessibilityElement(children: .contain).accessibilityLabel("Meter the light")
    }

    /// One line about the settings that are chosen, when there's something to say.
    private var advice: String? {
        switch meter.problem {
        case .tooBrightForShutter(let n): return "Too bright by \(counted(n, "stop")). Use a smaller aperture."
        case .tooBrightForAperture(let n): return "Too bright by \(counted(n, "stop")). Use a faster shutter."
        case .tooDark(let n): return "Too dark by \(counted(n, "stop")). Use a slower shutter."
        case .tooLong: return "This needs longer than 4 minutes. Use a wider aperture."
        case nil: break
        }
        guard let t = Reciprocity.seconds(meter.shutter) else { return nil }
        if t >= 1, let roll { return longOffer(roll.film, metered: t) }
        return t >= 1.0 / 30 ? "Slow to hold by hand. Try a tripod." : nil
    }

    // MARK: Under it

    /// `low` fits it beside the picture on the smallest iPhone.
    private func panel(low: Bool = false) -> some View {
        VStack(spacing: low ? 8 : 10) {
            HStack(spacing: 8) {
                HStack(spacing: 0) {
                    if spot == nil {
                        segment("Whole scene", true) {}
                        if reader.canSpot { segment("Spot", false) { point(at: CGPoint(x: 0.5, y: 0.5)) } }
                    } else {
                        segment("Whole", false) { point(at: nil) }
                        ForEach([(LightMeter.Tone.shadow, "Shadow"), (.midtone, "Mid-tone"), (.highlight, "Highlight")], id: \.1) { tone, name in segment(name, meter.tone == tone) { meter.tone = tone } }
                    }
                }
                .padding(3).background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 12))
                Button { adjusting = true } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "slider.horizontal.3")
                        if meter.compensation != 0 { Text(halves(meter.compensation)).font(.app(.callout)) }
                    }
                    .padding(.horizontal, 14).frame(minHeight: 50).background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 12)).contentShape(.rect)
                }
                .buttonStyle(PressButton()).accessibilityLabel("Adjustments").accessibilityValue(meter.compensation == 0 ? "" : halves(meter.compensation))
            }
            Dial(meter: $meter, ready: ready, low: low)
            if let roll {
                HStack(spacing: 8) {
                    Button { next = chosen; dismiss() } label: {
                        Text("Use settings").font(.app(.callout, .semibold)).lineLimit(1).padding(.horizontal, 16).frame(minHeight: 64).background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 20)).contentShape(.rect)
                    }
                    .buttonStyle(PressButton())
                    Button { shoot() } label: { Text("Log shot \(roll.nextNumber)").font(.app(.title3, .semibold)).lineLimit(1).minimumScaleFactor(0.7).padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 64).background(Color.softAmber, in: .rect(cornerRadius: 20)).contentShape(.rect) }
                        .buttonStyle(PressButton())
                        .accessibilityIdentifier("logMetered")
                }
                .disabled(!ready || !meter.canShoot)
            }
        }
    }

    private func segment(_ name: String, _ on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(name).font(.app(.callout, on ? .semibold : .regular)).lineLimit(1).minimumScaleFactor(0.7).padding(.horizontal, 2).frame(maxWidth: .infinity, minHeight: 44)
                .background(on ? Color.softAmber : .clear, in: .rect(cornerRadius: 9)).contentShape(.rect)
        }
        .buttonStyle(PressButton()).disabled(!ready).accessibilityAddTraits(on ? .isSelected : [])
    }
}

private extension View {
    func tag(minHeight: CGFloat = 0) -> some View { font(.app(.callout)).padding(.horizontal, 14).padding(.vertical, 6).frame(minHeight: minHeight).background(.black.opacity(0.72), in: .rect(cornerRadius: 22)).foregroundStyle(.white) }
}

/// The aperture and shutter, and under them every other pair that gives the same exposure, on a scale of stops that moves under a line.
private struct Dial: View {
    @Binding var meter: LightMeter
    let ready: Bool, low: Bool
    /// Where a drag began, and the slip then: the rows keep their places until it ends.
    @State private var from: (stops: Double, slip: Double)?
    @State private var width: CGFloat = 0
    @AppStorage(Setting.vibrate) private var vibrate = true
    private let stop: CGFloat = 70

    var body: some View {
        let chosen = meter.settled, slip = from?.slip ?? meter.slip
        VStack(spacing: 6) {
            HStack(spacing: 0) {
                big(ready ? apertureText(chosen.aperture)! : "–", "aperture", .aperture)
                big(ready ? shutterText(chosen.shutter) : "–", "shutter", .shutter)
            }
            ZStack {
                ForEach(meter.apertures, id: \.self) { a in
                    let off = meter.offset(aperture: a) - (meter.keep == .shutter ? slip : 0)
                    mark(plain(a), off, chosen: a == chosen.aperture, hidden: abs(LightMeter.stops(aperture: a) - LightMeter.stops(aperture: chosen.aperture)) < 0.4).geometryGroup().offset(x: off * stop, y: low ? -30 : -37)
                }
                ForEach(LightMeter.shutters, id: \.self) { s in
                    let off = meter.offset(shutter: s) - (meter.keep == .aperture ? slip : 0)
                    mark(shutterText(s), off, chosen: s == chosen.shutter, hidden: false).strikethrough(!meter.canUse(shutter: s)).opacity(meter.canUse(shutter: s) ? 1 : 0.4).geometryGroup().offset(x: off * stop, y: low ? 30 : 37)
                    // The scale of stops goes with the shutters, with the thirds after each.
                    ForEach(0..<(s == LightMeter.shutters.last ? 1 : 3), id: \.self) { i in
                        Rectangle().fill(.secondary).opacity(0.55).frame(width: 2, height: i == 0 ? 20 : 10).offset(x: (off + Double(i) / 3) * stop)
                    }
                }
            }
            .frame(maxWidth: .infinity).frame(height: low ? 86 : 104).contentShape(.rect).clipped()
            .mask { LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.16), .init(color: .black, location: 0.84), .init(color: .clear, location: 1)], startPoint: .leading, endPoint: .trailing) }
            .overlay { Capsule().fill(Color.amberLine).frame(width: 4, height: 30) }
            .opacity(ready ? 1 : 0.3)
            .animation(from == nil ? .spring(duration: 0.3) : nil, value: meter)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .gesture(DragGesture(minimumDistance: 6).onChanged { d in
                let start = from ?? (meter.apertureStops, meter.slip)
                from = start
                meter.slide(to: start.stops - d.translation.width / stop)
            }.onEnded { _ in from = nil; meter.settle() })
            .onTapGesture { p in meter.slide(to: meter.apertureStops + ((p.x - width / 2) / stop).rounded()); meter.settle() }
            .allowsHitTesting(ready)
            .sensoryFeedback(.selection, trigger: from == nil ? 0 : chosen.aperture) { _, new in vibrate && new != 0 }
            .accessibilityElement(children: .ignore).accessibilityIdentifier("dial").accessibilityLabel("Aperture and shutter pairs")
            .accessibilityValue(ready ? "\(apertureText(meter.aperture)!) at \(shutterText(meter.shutter))" : "")
            .accessibilityAdjustableAction { d in if ready { meter.step(smaller: d == .increment) } }
        }
        .padding(.top, 10).padding(.bottom, low ? 2 : 6).background(Color(.secondarySystemGroupedBackground), in: .rect(cornerRadius: 20))
    }

    /// Tapping one keeps it there when the light changes.
    private func big(_ text: String, _ name: String, _ keep: LightMeter.Keep) -> some View {
        let kept = meter.keep == keep
        return Button { meter.keep(keep) } label: {
            HStack(spacing: 8) {
                Text(text).font(.custom("Barlow-SemiBold", size: 34, relativeTo: .largeTitle)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6)
                Image(systemName: kept ? "lock.fill" : "lock").font(.app(.footnote)).opacity(kept ? 1 : 0.3)
            }
            .padding(.horizontal, 8).frame(maxWidth: .infinity, minHeight: 50).contentShape(.rect)
        }
        .buttonStyle(PressButton()).disabled(!ready).accessibilityLabel(kept ? "\(text), this \(name) stays when the light changes" : "\(text), keep this \(name)").accessibilityAddTraits(kept ? .isSelected : [])
    }

    /// Needs a geometryGroup, or one that becomes the chosen one, and larger, slides ahead of its row.
    /// One that crowds the chosen one isn't shown.
    private func mark(_ text: String, _ off: Double, chosen: Bool, hidden: Bool) -> some View {
        Text(text).font(chosen ? .app(.title3, .semibold) : .app(.callout)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7).frame(width: stop - 4)
            .foregroundStyle(chosen ? .primary : .secondary).opacity(abs(off) > 6 || (hidden && !chosen) ? 0 : 1)
    }
}

private struct Adjustments: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var meter: LightMeter
    let hasRoll: Bool, camera: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if hasRoll { LabeledContent("ISO, from this roll", value: plain(meter.iso)) } else {
                        Picker("ISO", selection: Binding(get: { Int(meter.iso) }, set: { meter.iso = Double($0); Setting.meterIso = $0 })) { ForEach(LightMeterView.speeds, id: \.self) { Text(String($0)).tag($0) } }
                    }
                    // Half stops, as a frame keeps them.
                    Stepper(value: $meter.compensation, in: -3...3, step: 0.5) {
                        LabeledContent { Text(halves(meter.compensation)) } label: {
                            Text("Compensation")
                            if hasRoll { Text("Saved with the shot") }
                        }
                    }
                    .accessibilityIdentifier("compensation")
                    Picker(camera.map { "Fastest shutter of the \($0)" } ?? "Fastest shutter", selection: Binding(get: { meter.fastest }, set: { meter.fastest = $0; meter.settle(); Setting.setFastest($0, camera) })) {
                        ForEach(LightMeter.fastestShutters, id: \.self) { Text($0).tag($0) }
                    }
                }
                Section {
                    Stepper(value: Binding(get: { Int((meter.match * 3).rounded()) }, set: { meter.match = Double($0) / 3; Setting.meterMatch = meter.match }), in: -9...9) {
                        LabeledContent("Match another meter", value: thirds(meter.match))
                    }
                } footer: { Text("If a meter you trust gives the film more light than this one, add the difference here. It applies to every reading.") }
            }
            .paperForm()
            .navigationTitle("Adjustments").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large]).presentationBackground(Color.paper) // the picture is dark behind it
    }
}

private func plain(_ n: Double) -> String { n.formatted(.number.precision(.fractionLength(0...1)).grouping(.never).locale(Locale(identifier: "en_US_POSIX"))) }
private func tenth(_ n: Double) -> String { String(format: "%.1f", abs(n) < 0.05 ? 0 : n).replacingOccurrences(of: "-", with: "\u{2212}") }
/// Parts of a stop as people write them.
private func parts(_ n: Double, of each: Int, _ names: [String]) -> String {
    let all = Int((n * Double(each)).rounded()), whole = abs(all) / each, part = abs(all) % each
    return all == 0 ? "0" : (all < 0 ? "\u{2212}" : "+") + (whole > 0 ? "\(whole)" : "") + names[part]
}
private func halves(_ n: Double) -> String { parts(n, of: 2, ["", "½"]) }
private func thirds(_ n: Double) -> String { parts(n, of: 3, ["", "⅓", "⅔"]) }
