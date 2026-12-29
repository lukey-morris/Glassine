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
    @State private var forward = true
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
                                .modifier(Slide(turned: Double(turns), turns: turns, role: p == page ? .arriving : p == leaving ? .leaving : .away, way: forward ? 1 : -1, width: still ? 0 : width))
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
        forward = all.firstIndex(of: to)! > all.firstIndex(of: page)!
        leaving = page
        page = to
        withAnimation(.slide) { turns += 1 }
    }
}

/// A page on its way in or out. With Reduce Motion on, `width` is 0 and it only fades.
private struct Slide: ViewModifier, Animatable {
    enum Role { case arriving, leaving, away }
    /// Follows `turns` while the pages move.
    var turned: Double
    let turns: Int, role: Role, way: CGFloat, width: CGFloat
    nonisolated var animatableData: Double { get { turned } set { turned = newValue } }
    func body(content: Content) -> some View {
        let left = min(max(Double(turns) - turned, 0), 1)
        content
            .offset(x: role == .arriving ? way * left * width : role == .leaving ? way * (left - 1) * width : 0)
            .opacity(role == .arriving ? (width == 0 ? 1 - left : 1) : role == .leaving && left > 0 ? (width == 0 ? left : 1) : 0)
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

/// Where a tab's own navigation controller is, to keep the tab from VoiceOver while another one is open:
/// `accessibilityHidden` doesn't reach what's inside a NavigationStack.
@MainActor final class TabPlace {
    weak var view: UIView? { didSet { apply() } }
    var open = true { didSet { apply() } }
    private func apply() { view?.accessibilityElementsHidden = !open }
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
            .refreshable { store.syncSoon() }
            .background { TabFinder() }
            .toolbar {
                if store.computer != nil { ToolbarItem(placement: .topBarLeading) { SyncButton { showing = true } } }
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
