import Foundation

/// A filter, flash, extension tube or anything else that goes on the camera. The list is this phone's own.
public struct Extra: Codable, Identifiable, Equatable, Sendable {
    public var name: String
    public var accessory: Bool
    /// Comes off after one shot. Otherwise it stays on for the roll.
    public var once: Bool
    /// The flash power typed last, like "1/4".
    public var power: String?
    public var id: String { name.lowercased() }
    public var hasPower: Bool { id == "flash" }
    /// As it's written on a frame.
    public var text: String { [name, hasPower ? Extras.clean(power ?? "") : ""].filter { !$0.isEmpty }.joined(separator: " ") }

    public init(_ name: String, accessory: Bool = false, once: Bool = false, power: String? = nil) { self.name = name; self.accessory = accessory; self.once = once; self.power = power }

    func matches(_ entry: String) -> Bool { entry.lowercased() == id || (hasPower && entry.lowercased().hasPrefix(id + " ")) }
}

/// What was on the camera is kept in a frame's filter field, like "Yellow, Flash 1/4", so every version of the desktop app can read it.
public enum Extras {
    public static let starter = [
        Extra("Yellow"), Extra("Orange"), Extra("Red"), Extra("Green"), Extra("Polariser", once: true), Extra("ND", once: true), Extra("ND grad", once: true),
        Extra("Infrared R72", once: true), Extra("Close-up", once: true), Extra("Flash", accessory: true, once: true), Extra("Extension tube", accessory: true, once: true),
    ]

    /// One name: commas would split it.
    public static func clean(_ s: String) -> String { s.replacingOccurrences(of: ",", with: " ").split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    public static func entries(_ text: String?) -> [String] { (text ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } }
    private static func joined(_ all: [String]) -> String? { all.isEmpty ? nil : all.joined(separator: ", ") }

    public static func isOn(_ e: Extra, in text: String?) -> Bool { entries(text).contains(where: e.matches) }
    /// Typed before there was a list, or taken off it since.
    public static func others(in text: String?, list: [Extra]) -> [String] { entries(text).filter { t in !list.contains { $0.matches(t) } } }
    public static func power(in text: String?, of e: Extra) -> String { entries(text).first(where: e.matches).map { String($0.dropFirst(e.name.count + 1)) } ?? "" }

    public static func adding(_ e: Extra, to text: String?) -> String? { joined(entries(removing(e, from: text)) + [e.text]) }
    public static func removing(_ e: Extra, from text: String?) -> String? { joined(entries(text).filter { !e.matches($0) }) }
    public static func removing(_ entry: String, from text: String?) -> String? { joined(entries(text).filter { $0 != entry }) }
    /// Changes the power where it stands in the list.
    public static func setting(_ e: Extra, in text: String?) -> String? { joined(entries(text).map { e.matches($0) ? e.text : $0 }) }

    /// What's still on after a shot.
    public static func staying(_ text: String?, list: [Extra]) -> String? { joined(entries(text).filter { t in list.contains { $0.matches(t) && !$0.once } }) }
    /// What's only on for one shot.
    public static func once(_ text: String?, list: [Extra]) -> [String] { entries(text).filter { t in list.contains { $0.matches(t) && $0.once } } }
}

extension Notebook {
    /// The filters and accessories to choose from.
    public var extras: [Extra] { ownExtras ?? Extras.starter }

    /// What's on the camera for the next shot. Like the lens, it follows the camera from one film back to another.
    public func extrasOn(_ roll: Roll, in lib: Library) -> String? {
        let camera = lib.camera(roll.cameraId)
        let other = camera?.takesBacks == true ? lib.rolls(in: camera!).filter { $0.id != roll.id && !$0.shots.isEmpty }.max { $0.used < $1.used } : nil
        let last = other.flatMap { roll.shots.isEmpty || $0.used > roll.used ? $0.shots.last : nil } ?? roll.shots.last
        return Extras.staying(last?.filter, list: extras)
    }

    /// False when there's one with that name.
    @discardableResult
    public mutating func add(_ e: Extra) -> Bool {
        let name = Extras.clean(e.name)
        guard !name.isEmpty, !extras.contains(where: { $0.matches(name) }) else { return false }
        ownExtras = extras + [Extra(name, accessory: e.accessory, once: e.once)]
        return true
    }
    public mutating func change(_ e: Extra) { ownExtras = extras.map { $0.id == e.id ? e : $0 } }
    public mutating func remove(_ e: Extra) { ownExtras = extras.filter { $0.id != e.id } }
}
