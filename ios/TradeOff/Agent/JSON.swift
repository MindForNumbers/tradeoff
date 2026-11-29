import Foundation

/// A JSON value with ordered object keys: the agent's tool results, built like the web app's plain
/// objects (src/lib/agentTools.js), so prompts and checks read the same as JSON.stringify there.
nonisolated indirect enum J: Equatable, Sendable {
    case null
    case bool(Bool)
    case int(Int)
    case num(Double)
    case str(String)
    case arr([J])
    case obj([(String, J)])

    static func == (a: J, b: J) -> Bool { a.json == b.json }

    /// JSON.stringify's output (keys in order, whole numbers without ".0").
    var json: String {
        switch self {
        case .null: "null"
        case .bool(let b): b ? "true" : "false"
        case .int(let i): String(i)
        case .num(let d): J.number(d)
        case .str(let s): J.quote(s)
        case .arr(let a): "[" + a.map(\.json).joined(separator: ",") + "]"
        case .obj(let o): "{" + o.map { J.quote($0.0) + ":" + $0.1.json }.joined(separator: ",") + "}"
        }
    }

    static func number(_ d: Double) -> String {
        guard d.isFinite else { return "null" }
        if d == d.rounded(), abs(d) < 1e15 { return String(Int(d)) }
        return String(d)
    }

    static func quote(_ s: String) -> String {
        var out = "\""
        for u in s.unicodeScalars {
            switch u {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if u.value < 0x20 { out += String(format: "\\u%04x", u.value) } else { out.unicodeScalars.append(u) }
            }
        }
        return out + "\""
    }

    // MARK: reading

    subscript(key: String) -> J? {
        if case .obj(let o) = self { return o.first { $0.0 == key }?.1 }
        return nil
    }

    var string: String? { if case .str(let s) = self { s } else { nil } }
    var int: Int? {
        switch self {
        case .int(let i): i
        case .num(let d) where d == d.rounded() && abs(d) < 1e15: Int(d)
        default: nil
        }
    }
    var double: Double? {
        switch self {
        case .int(let i): Double(i)
        case .num(let d): d
        default: nil
        }
    }
    var array: [J]? { if case .arr(let a) = self { a } else { nil } }
    var object: [(String, J)]? { if case .obj(let o) = self { o } else { nil } }
    var isObject: Bool { object != nil }

    /// A copy without these keys.
    func removing(_ keys: Set<String>) -> J {
        guard case .obj(let o) = self else { return self }
        return .obj(o.filter { !keys.contains($0.0) })
    }

    /// A copy with this key set (replaced in place, or added at the end).
    func setting(_ key: String, _ value: J) -> J {
        guard case .obj(var o) = self else { return self }
        if let i = o.firstIndex(where: { $0.0 == key }) { o[i].1 = value } else { o.append((key, value)) }
        return .obj(o)
    }

    // MARK: Foundation JSON in and out

    /// From JSONSerialization output (object keys sorted, as Foundation dictionaries have no order).
    static func from(_ any: Any?) -> J {
        switch any {
        case nil, is NSNull: return .null
        case let n as NSNumber:
            if CFGetTypeID(n) == CFBooleanGetTypeID() { return .bool(n.boolValue) }
            let d = n.doubleValue
            return d == d.rounded() && abs(d) < 1e15 && !String(describing: n).contains(".") ? .int(Int(d)) : .num(d)
        case let s as String: return .str(s)
        case let a as [Any]: return .arr(a.map { from($0) })
        case let o as [String: Any]: return .obj(o.keys.sorted().map { ($0, from(o[$0])) })
        default: return .null
        }
    }

    static func parse(_ text: String) -> J? {
        guard let data = text.data(using: .utf8),
              let any = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        else { return nil }
        return from(any)
    }
}
