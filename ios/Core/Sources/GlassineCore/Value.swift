import Foundation

/// A JSON value. Changes are kept as plain fields, so "cleared" (null) and "not changed" (absent) stay different.
public enum Value: Codable, Equatable, Sendable {
    case int(Int), double(Double), string(String), null

    /// 2 and 2.0 are the same number in JSON.
    public static func == (a: Value, b: Value) -> Bool {
        if let x = a.double, let y = b.double { return x == y }
        return a.string == b.string && (a.string != nil || (a.double == nil && b.double == nil))
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Int.self) { self = .int(v) }
        else if let v = try? c.decode(Double.self) { self = .double(v) }
        else { self = .string(try c.decode(String.self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .int(let v): try c.encode(v)
        case .double(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }

    public init(_ v: Int?) { self = v.map(Value.int) ?? .null }
    public init(_ v: Double?) { self = v.map(Value.double) ?? .null }
    public init(_ v: String?) { self = v.flatMap { $0.isEmpty ? nil : .string($0) } ?? .null }

    public var int: Int? {
        switch self {
        case .int(let v): v
        case .double(let v): Int(exactly: v)
        default: nil
        }
    }
    public var double: Double? {
        switch self {
        case .int(let v): Double(v)
        case .double(let v): v
        default: nil
        }
    }
    public var string: String? { if case .string(let v) = self { v } else { nil } }
}
