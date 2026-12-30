import SwiftUI

struct MainView: View {
    enum Page: String, CaseIterable {
        case cameras, stock, lab, sheets, stats
        var name: String { self == .sheets ? "Contact sheets" : rawValue.capitalized }
        /// Apple's symbol for it, shown large while the tab is held with large text.
        var symbol: String { switch self { case .cameras: "camera"; case .stock: "film.stack"; case .lab: "testtube.2"; case .sheets: "rectangle.split.3x3"; case .stats: "chart.bar" } }
        /// Contact sheets are only on the iPad.
        @MainActor static var shown: [Page] { allCases.filter { $0 != .sheets || Store.hasSheets } }
    }
    @Environment(Store.self) private var store
    @Environment(\.horizontalSizeClass) private var size
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var page = Page(rawValue: UserDefaults.standard.string(forKey: Setting.startPage) ?? "").flatMap { Page.shown.contains($0) ? $0 : nil } ?? .cameras
    @State private var leaving: Page?
    @State private var turns = 0
    @State private var again = 0
    @State private var width: CGFloat = 0
    /// Every tab stays as it was left. The others are made once the first is on screen, so they're ready to slide in.
    @State private var ready = false
    @State private var places = Dictionary(uniqueKeysWithValues: Page.allCases.map { ($0, TabPlace()) })

    var body: some View {
        let wide = size == .regular && UIDevice.current.userInterfaceIdiom == .pad
        // Room for the roll's big button, or the contact sheet's tools.
        let away = !wide && (page == .cameras && !store.path.isEmpty || page == .sheets && store.sheetOpen)
        ZStack {
            VStack(spacing: 0) {
                ZStack {
                    ForEach(Page.shown, id: \.self) { p in
                        if ready || p == page {
                            tab(p)
                                .environment(\.tabIsOpen, p == page).environment(\.tabTapped, p == page ? again : 0).environment(\.tabPlace, places[p])
                                .opacity(p == page || p == leaving ? 1 : 0)
                                .allowsHitTesting(p == page).accessibilityHidden(p != page)
                        }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                if !away { Color.clear.frame(height: TabBar.height) }
            }
            // Behind the keyboard, not on top of it.
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                if !away { TabBar(page: page) { if $0 == page { again += 1 } else { go($0) } }.transition(.move(edge: .bottom).combined(with: .opacity)) }
            }
            .ignoresSafeArea(.keyboard)
            .animation(still ? nil : .slide, value: away)
        }
        .background(Color.paper)
        .environment(\.isWide, wide)
        .task { ready = true }
        .onChange(of: page, initial: true) { _, now in for (p, place) in places { place.open = p == now } }
        .onChange(of: store.showedSheet) { go(.sheets) } // from the Lab tab
        .onChange(of: store.opened, initial: true) { _, n in if n > 0 { go(.cameras) } }
    }

    @ViewBuilder
    private func tab(_ p: Page) -> some View {
        switch p {
        case .cameras: CamerasView()
        case .stock: StockView()
        case .lab: LabView()
        case .sheets: SheetsView()
        case .stats: StatsView()
        }
    }

    private func go(_ to: Page) {
        guard to != page else { return }
        let all = Page.shown
        let way: CGFloat = all.firstIndex(of: to)! > all.firstIndex(of: page)! ? 1 : -1
        places[to]?.arrive(from: still ? nil : way * width, midway: to == leaving)
        places[page]?.leave(to: still ? nil : -way * width)
        leaving = page
        page = to
        turns += 1
        let turn = turns
        Task {
            try? await Task.sleep(for: .seconds(TabPlace.duration + 0.02))
            if turns == turn { leaving = nil }
        }
    }
}

/// The tabs along the bottom: a thin line, line icons with their names, and an amber line over where you are.
private struct TabBar: View {
    static let height: CGFloat = 54
    let page: MainView.Page
    let choose: (MainView.Page) -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        let all = MainView.Page.shown
        HStack(spacing: 0) {
            ForEach(all, id: \.self) { p in
                let on = p == page
                Button { choose(p) } label: {
                    VStack(spacing: 3) {
                        TabIcon(page: p, on: on)
                        // As on Apple's own tab bar, the names stay small and holding one shows it large.
                        Text(p.name).font(.custom(on ? "Barlow-SemiBold" : "Barlow-Medium", fixedSize: 12)).lineLimit(1).minimumScaleFactor(0.75)
                    }
                    .foregroundStyle(on ? Color.primary : Color.quiet)
                    .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.top, 4).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityShowsLargeContentViewer { Label(p.name, systemImage: p.symbol) }
            }
        }
        .overlay(alignment: .topLeading) {
            GeometryReader { g in
                let one = g.size.width / CGFloat(all.count)
                Rectangle().fill(Color.amberLine).frame(width: 30, height: 2.5).offset(x: one * (CGFloat(all.firstIndex(of: page) ?? 0) + 0.5) - 15)
                    .animation(still ? nil : .slide, value: page)
            }
            .allowsHitTesting(false)
        }
        .frame(maxWidth: 640).frame(maxWidth: .infinity).frame(height: Self.height)
        .background(alignment: .top) { Color.hairline.frame(height: 1) }
        .background(Color.paper)
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isTabBar).accessibilityIdentifier("tabs")
    }
}

extension Animation {
    /// How the app moves something itself. The same as `glide` on Android.
    static let slide = Animation.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.3)
}

/// Whether this tab is the one on screen. The others are still there, behind it.
private struct TabIsOpen: EnvironmentKey { static let defaultValue = true }
/// Goes up when the open tab is tapped again, which goes back to its first screen.
private struct TabTapped: EnvironmentKey { static let defaultValue = 0 }
extension EnvironmentValues {
    var tabIsOpen: Bool { get { self[TabIsOpen.self] } set { self[TabIsOpen.self] = newValue } }
    var tabTapped: Int { get { self[TabTapped.self] } set { self[TabTapped.self] = newValue } }
}

/// The view a tab's own navigation controller is in. The page is moved on its layer, because an animated SwiftUI
/// offset jumped straight to the end here. With Reduce Motion on, there's no distance and it only fades.
@MainActor final class TabPlace {
    static let duration = 0.3
    weak var view: UIView? { didSet { apply() } }
    var open = true { didSet { apply() } }
    /// A closed tab isn't there for VoiceOver.
    private func apply() { view?.accessibilityElementsHidden = !open }

    /// `midway` is for a page that's called back while it's still on its way out.
    func arrive(from x: CGFloat?, midway: Bool) {
        if let x { move("transform.translation.x", from: midway ? now("transform.translation.x") ?? x : x, to: 0) }
        else { move("opacity", from: midway ? now("opacity") ?? 0 : 0, to: 1) }
    }
    func leave(to x: CGFloat?) {
        if let x { move("transform.translation.x", from: now("transform.translation.x") ?? 0, to: x, stay: true) }
        else { move("opacity", from: now("opacity") ?? 1, to: 0, stay: true) }
    }

    private func now(_ path: String) -> CGFloat? { (view?.layer.presentation()?.value(forKeyPath: path) as? NSNumber).map { CGFloat($0.doubleValue) } }
    /// Only changes what's drawn, so SwiftUI's own layout is left alone. `stay` holds the page away until it's hidden; the next move replaces it.
    private func move(_ path: String, from: CGFloat, to: CGFloat, stay: Bool = false) {
        let a = CABasicAnimation(keyPath: path)
        a.fromValue = from
        a.toValue = to
        a.duration = Self.duration
        a.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1) // as Animation.slide
        if stay { a.fillMode = .forwards; a.isRemovedOnCompletion = false }
        view?.layer.add(a, forKey: "tab")
    }
}
private struct TabPlaceKey: EnvironmentKey { static let defaultValue: TabPlace? = nil }
extension EnvironmentValues {
    var tabPlace: TabPlace? { get { self[TabPlaceKey.self] } set { self[TabPlaceKey.self] = newValue } }
}

/// Goes inside a tab's navigation, and tells its `TabPlace` which view that navigation is in.
struct TabFinder: UIViewControllerRepresentable {
    final class Finder: UIViewController {
        var place: TabPlace?
        override func viewIsAppearing(_ animated: Bool) {
            super.viewIsAppearing(animated)
            // The outermost controller below the app's own.
            var top: UIViewController = self
            while let parent = top.parent, parent.parent != nil { top = parent }
            if top !== self { place?.view = top.view }
        }
    }
    func makeUIViewController(context: Context) -> Finder {
        let finder = Finder()
        finder.view.isUserInteractionEnabled = false
        finder.view.backgroundColor = .clear
        finder.place = context.environment.tabPlace
        return finder
    }
    func updateUIViewController(_ finder: Finder, context: Context) { finder.place = context.environment.tabPlace }
}

/// The sync and Settings buttons at the top left, and pulling down to sync. The same on every tab.
private struct Syncing: ViewModifier {
    @Environment(Store.self) private var store
    @State private var showing = false
    @State private var settings = false
    func body(content: Content) -> some View {
        content
            .refreshable { store.syncSoon(); await store.groupNow() }
            .background { TabFinder() }
            .toolbar {
                if store.computer != nil || store.isSharing { ToolbarItem(placement: .topBarLeading) { SyncButton { showing = true } } }
                ToolbarItem(placement: .topBarLeading) { Button("Settings", systemImage: "gearshape") { settings = true } }
            }
            .sheet(isPresented: $showing) { SyncView() }
            .sheet(isPresented: $settings) { SettingsView() }
    }
}
extension View { func syncing() -> some View { modifier(Syncing()) } }

/// Shown where a computer on an older version can't send what this screen needs.
struct UpdateNote: View {
    let what: String
    var version = "0.5.0 or later"
    var body: some View { Label("To \(what), update Glassine on your computer to \(version), then sync.", systemImage: "arrow.down.circle").font(.app(.callout)).foregroundStyle(.secondary) }
}
