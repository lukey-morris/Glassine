import AppIntents

/// What Siri understands without setting anything up. It also lists the action for the Action button.
struct GlassineShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: LogShotIntent(), phrases: ["Log a shot in \(.applicationName)", "Log a frame in \(.applicationName)", "Log a \(.applicationName) shot", "\(.applicationName) shot"],
                    shortTitle: "Log a shot", systemImageName: "camera.aperture")
    }
}
