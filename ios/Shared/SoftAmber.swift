import SwiftUI

extension Color {
    /// Behind a button, with primary text on it. Amber itself is for small things: switches, markers and progress.
    static let softAmber = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0x4D / 255, green: 0x3F / 255, blue: 0x26 / 255, alpha: 1) : UIColor(red: 0xFA / 255, green: 0xEB / 255, blue: 0xCD / 255, alpha: 1) })
}
