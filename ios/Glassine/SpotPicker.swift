import GlassineCore
import MapKit
import SwiftUI

extension Spot {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lng) }
    init(_ c: CLLocationCoordinate2D) { self.init(lat: c.latitude, lng: c.longitude) }
}
func distance(_ metres: Double) -> String { Measurement(value: metres, unit: UnitLength.meters).formatted(.measurement(width: .abbreviated, usage: .road)) }

/// Moves a frame: the map slides under a viewfinder that stays in the middle. Nothing is saved here, only handed to `set`.
struct SpotPicker: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let frame: Frame, roll: Roll
    let set: (Spot?) -> Void
    private let start: Spot?
    @State private var camera: MapCameraPosition
    @State private var size = CGSize.zero
    /// What's in the viewfinder. Nil while the map shows too much for that to mean anything.
    @State private var at: Spot?
    @State private var here = HereFinder()
    @State private var query = ""
    @State private var found: [MKMapItem]?
    @State private var searchFailed = false
    @FocusState private var typing: Bool

    init(frame: Frame, roll: Roll, start: Spot?, set: @escaping (Spot?) -> Void) {
        self.frame = frame; self.roll = roll; self.start = start; self.set = set
        let first = start ?? roll.neighbour(of: frame)?.spot
        _at = State(initialValue: first)
        _camera = State(initialValue: first.map { .region(Self.around($0)) } ?? .automatic)
    }
    private static func around(_ s: Spot) -> MKCoordinateRegion { MKCoordinateRegion(center: s.coordinate, latitudinalMeters: 1200, longitudinalMeters: 1200) }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                map.overlay(alignment: .top) { search }
                Divider() // always, or the map runs on under the keyboard and its middle moves
                if !typing { panel } // in large text it leaves no map above the keyboard
            }
            .background(Color.paper)
            .navigationTitle("Place frame \(frame.number)").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { set(at); dismiss() }.disabled(at == nil) }
            }
        }
        .onAppear { here.onFound = { go($0) } }
        .onDisappear { here.cancel() }
        .task(id: query) { await look() }
    }

    private var map: some View {
        MapReader { reader in
            Map(position: $camera, interactionModes: [.pan, .zoom]) {
                ForEach(roll.shots.filter { $0.exactSpot != nil }) { f in
                    Annotation("Frame \(f.number)", coordinate: f.spot!.coordinate) { dot(f) }.annotationTitles(.hidden)
                }
            }
            .onMapCameraChange(frequency: .continuous) { change in
                guard camera.positionedByUser else { return } // a spot that was chosen stays exactly that
                here.cancel()
                at = Spot(reader.convert(CGPoint(x: size.width / 2, y: size.height / 2), from: .local) ?? change.region.center)
            }
        }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
        .accessibilityIdentifier("spotMap")
        .overlay {
            ZStack {
                Corners(length: 24).stroke(.primary, lineWidth: 2).frame(width: 128, height: 96)
                if at != nil { Circle().fill(Color.amber).stroke(.white, lineWidth: 3).frame(width: 15, height: 15).shadow(color: .black.opacity(0.45), radius: 2, y: 1) }
            }
            .allowsHitTesting(false).accessibilityHidden(true)
        }
    }

    private func dot(_ f: Frame) -> some View {
        let own = f.clientId == frame.clientId
        return Text("\(f.number)").font(.app(.caption, .semibold)).padding(.horizontal, 5).frame(minWidth: 26, minHeight: 26)
            .background(Color.paper, in: .capsule)
            .overlay { Capsule().stroke(Color.tick, style: StrokeStyle(lineWidth: 1.5, dash: own ? [3, 2] : [])) }
            .opacity(own ? 0.75 : 1)
    }

    // MARK: Finding a place

    private var search: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Find a place", text: $query).focused($typing).submitLabel(.search).autocorrectionDisabled().accessibilityIdentifier("findPlace")
                if !query.isEmpty { Button("Clear", systemImage: "xmark.circle.fill") { query = "" }.labelStyle(.iconOnly).foregroundStyle(.secondary) }
            }
            .padding(.horizontal, 14).frame(minHeight: 48)
            if typing, let found {
                ViewThatFits(in: .vertical) {
                    results(found)
                    ScrollView { results(found) }
                }
            }
        }
        .background(Color.paper, in: .rect(cornerRadius: 14)).shadow(color: .black.opacity(0.18), radius: 6, y: 2)
        .frame(maxWidth: 520).padding(.horizontal, 14).padding(.top, 10)
    }

    private func results(_ found: [MKMapItem]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(found.prefix(4), id: \.self) { item in
                Divider()
                Button { choose(item) } label: {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.name ?? "Unnamed place")
                        if let t = item.placemark.title, t != item.name { Text(t).font(.app(.footnote)).foregroundStyle(.secondary) }
                    }
                    .lineLimit(1).padding(.horizontal, 14).padding(.vertical, 6).frame(maxWidth: .infinity, minHeight: 46, alignment: .leading).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityIdentifier("place")
            }
            if found.isEmpty {
                Divider()
                Text(searchFailed ? "Couldn't search. Check your connection." : "Nothing found").foregroundStyle(.secondary).padding(14)
            }
        }
    }

    private func look() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard typing, q.count > 1 else { found = nil; return }
        try? await Task.sleep(for: .milliseconds(400)) // until the typing pauses
        guard !Task.isCancelled else { return }
        let ask = MKLocalSearch.Request()
        ask.naturalLanguageQuery = q
        if let at { ask.region = MKCoordinateRegion(center: at.coordinate, latitudinalMeters: 20000, longitudinalMeters: 20000) }
        do {
            let items = try await MKLocalSearch(request: ask).start().mapItems
            guard !Task.isCancelled else { return }
            (found, searchFailed) = (items, false)
        } catch {
            guard !Task.isCancelled else { return }
            (found, searchFailed) = ([], (error as? MKError)?.code != .placemarkNotFound)
        }
    }

    private func choose(_ item: MKMapItem) {
        typing = false
        found = nil
        query = item.name ?? query
        go(Spot(item.placemark.coordinate))
    }

    private func go(_ s: Spot) {
        here.cancel()
        at = s
        withAnimation(.easeOut(duration: 0.3)) { camera = .region(Self.around(s)) }
    }

    // MARK: Below the map

    private var panel: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(at?.text ?? "No spot chosen yet").font(.app(.body, .medium)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.4).accessibilityIdentifier("spot")
            Text(note).font(.app(.subheadline)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            Actions {
                if let n = roll.neighbour(of: frame), let s = n.spot { Button("Same as frame \(n.number)") { go(s) } }
                Button("Where I am now") { here.find() }.disabled(here.state == .looking)
                if start != nil { Button("Remove", role: .destructive) { set(nil); dismiss() }.accessibilityLabel("Remove the location") }
            }
            .buttonStyle(WordButton())
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.vertical, 10)
    }

    private var note: String {
        switch here.state {
        case .looking: return "Finding where you are…"
        case .denied: return "Location is off for Glassine. You can turn it on in \(device) Settings."
        case .failed: return "Couldn't find where you are. Check that Precise Location is on, or slide the map."
        case .idle: break
        }
        guard let at, let saved = frame.exactSpot else { return "Slide the map until the spot is in the viewfinder." }
        let far = saved.metres(to: at)
        return far < 1 ? "Where it was saved" : "\(distance(far)) from where it was saved"
    }
}
