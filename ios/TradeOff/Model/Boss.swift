import Foundation

// "Buy anyway" cooldowns, ported from the web app (pure, no Firebase):
//   - impulse score, levels, cooldowns and the Remote Config settings: src/lib/impulseScore.js
//   - Coach rules (users/{uid}.rules): src/lib/coachRules.js
//   - how the visit started, and store names: extension/src/arrival.js, extension/src/stores.js
// "Wait 24 hours" is never locked. The score and its reasons stay on the iPhone.

// MARK: - Boss Mechanics settings (Remote Config)

nonisolated struct BossConfig: Equatable, Sendable {
    var mediumThreshold = 40
    var highThreshold = 70
    var mediumCooldownSeconds = 10
    var highCooldownSeconds = 30
    /// The most Coach rules can bring the wait to (boss_max_cooldown_seconds).
    var maxCooldownSeconds = 60

    static let defaults = BossConfig()
    static let maxCooldown = 300

    /// parseBossConfig: each value falls back to its default when missing or out of range; the
    /// thresholds fall back as a pair unless 1 <= medium < high <= 100.
    static func parse(medium: Int?, high: Int?, mediumSeconds: Int?, highSeconds: Int?, maxSeconds: Int?) -> BossConfig {
        let d = BossConfig.defaults
        func within(_ v: Int?, _ lo: Int, _ hi: Int) -> Int? { v.flatMap { (lo...hi).contains($0) ? $0 : nil } }
        var config = BossConfig(
            mediumThreshold: within(medium, 1, 100) ?? d.mediumThreshold,
            highThreshold: within(high, 1, 100) ?? d.highThreshold,
            mediumCooldownSeconds: within(mediumSeconds, 0, maxCooldown) ?? d.mediumCooldownSeconds,
            highCooldownSeconds: within(highSeconds, 0, maxCooldown) ?? d.highCooldownSeconds,
            maxCooldownSeconds: within(maxSeconds, 1, maxCooldown) ?? d.maxCooldownSeconds
        )
        if config.mediumThreshold >= config.highThreshold {
            config.mediumThreshold = d.mediumThreshold
            config.highThreshold = d.highThreshold
        }
        return config
    }
}

// MARK: - Impulse score

nonisolated struct Arrival: Equatable, Sendable {
    var ad = false
    var social = false
}

nonisolated struct ImpulseSignals: Sendable {
    var arrival = Arrival()
    /// 0...23, local
    var localHour: Int
    /// First product page to checkout. The extension measures it; a shared link has none.
    var secondsToCheckout: Double?
    var tabSwitches = 0
    /// Time since this same purchase was last held back with "Wait 24 hours", or nil.
    var sinceSaved: TimeInterval?
}

nonisolated struct ImpulseReason: Equatable, Sendable {
    var id: String
    var label: String
    var points: Int
}

nonisolated struct ImpulseScore: Equatable, Sendable {
    var score: Int
    /// The signals that moved the score, biggest first.
    var reasons: [ImpulseReason]
}

nonisolated enum Impulse {
    static let base = 10
    static let cooldownWindow: TimeInterval = 24 * 60 * 60
    static let waitedWindow: TimeInterval = 7 * 24 * 60 * 60

    /// "38 s", "1 min 30 s", "2 min".
    static func formatSeconds(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded()))
        if s < 60 { return "\(s) s" }
        return s % 60 == 0 ? "\(s / 60) min" : "\(s / 60) min \(s % 60) s"
    }

    /// computeImpulseScore: base 10 plus the signals' points, clamped to 0...100.
    static func score(_ signals: ImpulseSignals) -> ImpulseScore {
        var lines: [ImpulseReason] = []
        let a = signals.arrival
        if a.ad && a.social { lines.append(.init(id: "arrival", label: "Arrived from a social media ad", points: 30)) }
        else if a.ad { lines.append(.init(id: "arrival", label: "Arrived from an ad", points: 25)) }
        else if a.social { lines.append(.init(id: "arrival", label: "Came from social media", points: 15)) }

        if signals.localHour >= 23 || signals.localHour < 4 {
            lines.append(.init(id: "lateNight", label: "Late night", points: 20))
        }
        if let secs = signals.secondsToCheckout, secs.isFinite, secs >= 0 {
            if secs < 60 { lines.append(.init(id: "speed", label: "Reached checkout in \(formatSeconds(secs))", points: 30)) }
            else if secs < 120 { lines.append(.init(id: "speed", label: "Reached checkout in \(formatSeconds(secs))", points: 15)) }
        }
        let switches = max(0, signals.tabSwitches)
        if switches > 0 {
            lines.append(.init(id: "distraction", label: "Switched tabs \(switches == 1 ? "once" : "\(switches) times")", points: min(15, switches * 5)))
        }
        if let since = signals.sinceSaved, since.isFinite, since >= 0 {
            if since < cooldownWindow { lines.append(.init(id: "return", label: "Back within 24 hours", points: 25)) }
            else if since < waitedWindow { lines.append(.init(id: "return", label: "Waited 24 hours", points: -25)) }
        }
        let total = lines.reduce(base) { $0 + $1.points }
        // A stable sort, biggest first (as Array.prototype.sort).
        let reasons = lines.enumerated()
            .sorted { abs($0.element.points) != abs($1.element.points) ? abs($0.element.points) > abs($1.element.points) : $0.offset < $1.offset }
            .map(\.element)
        return ImpulseScore(score: min(100, max(0, total)), reasons: reasons)
    }

    static func level(_ score: Int, config: BossConfig) -> String {
        score >= config.highThreshold ? "high" : score >= config.mediumThreshold ? "medium" : "low"
    }

    /// Seconds "Buy anyway" stays locked for a level. Low is always 0.
    static func cooldownSeconds(_ level: String, config: BossConfig) -> Int {
        level == "high" ? config.highCooldownSeconds : level == "medium" ? config.mediumCooldownSeconds : 0
    }
}

// MARK: - Coach rules (users/{uid}.rules)

nonisolated struct CoachRule: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case nightPause(startHour: Int, endHour: Int)
        case adPause
        case siteCooldown(store: String, weekdaysOnly: Bool)
        case dailyCap(amount: Double)
    }

    var id: String
    var enabled: Bool
    var seconds: Int
    var kind: Kind

    static let maxRules = 5

    /// ruleName: as the overlay shows it.
    var name: String {
        switch kind {
        case .nightPause: "Your late-night pause"
        case .adPause: "Your ad pause"
        case .siteCooldown(let store, _): "Your \(store) pause"
        case .dailyCap: "Your daily cap pause"
        }
    }

    private static let keys: [String: Set<String>] = [
        "night_pause": ["id", "type", "enabled", "seconds", "startHour", "endHour"],
        "ad_pause": ["id", "type", "enabled", "seconds"],
        "site_cooldown": ["id", "type", "enabled", "seconds", "store", "weekdaysOnly"],
        "daily_cap": ["id", "type", "enabled", "seconds", "amount"],
    ]

    /// parseRule: a rule with exactly its type's fields, each in bounds, or nil.
    static func parse(_ raw: Any) -> CoachRule? {
        guard let r = raw as? [String: Any], let type = r["type"] as? String, let keys = keys[type],
              Set(r.keys) == keys,
              let id = r["id"] as? String, id.range(of: "^[A-Za-z0-9_-]{1,40}$", options: .regularExpression) != nil,
              let enabled = bool(r["enabled"]),
              let seconds = int(r["seconds"]), (10...60).contains(seconds)
        else { return nil }
        let kind: Kind
        switch type {
        case "night_pause":
            guard let start = int(r["startHour"]), let end = int(r["endHour"]),
                  (0...23).contains(start), (0...23).contains(end), start != end else { return nil }
            kind = .nightPause(startHour: start, endHour: end)
        case "ad_pause":
            kind = .adPause
        case "site_cooldown":
            guard let store = r["store"] as? String, !store.trimmingCharacters(in: .whitespaces).isEmpty, store.count <= 120,
                  let weekdays = bool(r["weekdaysOnly"]) else { return nil }
            kind = .siteCooldown(store: store, weekdaysOnly: weekdays)
        case "daily_cap":
            guard let amount = number(r["amount"]), amount > 0, amount <= 100_000 else { return nil }
            kind = .dailyCap(amount: (amount * 100).rounded() / 100)
        default:
            return nil
        }
        return CoachRule(id: id, enabled: enabled, seconds: seconds, kind: kind)
    }

    /// parseRules: the valid rules among the first 5 stored ones.
    static func parseList(_ raw: Any?) -> [CoachRule] {
        guard let list = raw as? [Any] else { return [] }
        return list.prefix(maxRules).compactMap(parse)
    }

    // Firestore gives numbers and booleans as NSNumber: tell them apart, as JavaScript does.
    private static func isBool(_ n: NSNumber) -> Bool { CFGetTypeID(n) == CFBooleanGetTypeID() }
    private static func bool(_ v: Any?) -> Bool? {
        guard let n = v as? NSNumber, isBool(n) else { return nil }
        return n.boolValue
    }
    private static func number(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, !isBool(n), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    private static func int(_ v: Any?) -> Int? {
        guard let d = number(v), d.rounded() == d, abs(d) < 1e9 else { return nil }
        return Int(d)
    }
}

nonisolated struct RuleMatch: Equatable, Sendable {
    var name: String
    var seconds: Int
}

/// matchRules: the enabled rules that apply to this purchase right now.
nonisolated func matchRules(_ rules: [CoachRule], now: Date, arrival: Arrival, store: String, todayConfirmedTotal: Double?, calendar: Calendar = .current) -> [RuleMatch] {
    let hour = calendar.component(.hour, from: now)
    let weekday = calendar.component(.weekday, from: now) // 1 = Sunday … 7 = Saturday
    return rules.compactMap { rule in
        guard rule.enabled else { return nil }
        let applies: Bool
        switch rule.kind {
        case .nightPause(let start, let end):
            applies = start < end ? (hour >= start && hour < end) : (hour >= start || hour < end)
        case .adPause:
            applies = arrival.ad || arrival.social
        case .siteCooldown(let ruleStore, let weekdaysOnly):
            applies = ruleStore == store && (!weekdaysOnly || (2...6).contains(weekday))
        case .dailyCap(let amount):
            applies = todayConfirmedTotal.map { $0 > amount } ?? false
        }
        return applies ? RuleMatch(name: rule.name, seconds: rule.seconds) : nil
    }
}

/// applyRules: the rules' seconds on top of the score's cooldown, capped at maxSeconds, but the
/// cap never cuts the score's own cooldown. Returns each rule's actual added seconds.
nonisolated func applyRules(baseSeconds: Int, matches: [RuleMatch], maxSeconds: Int) -> (seconds: Int, applied: [RuleMatch]) {
    let base = max(0, baseSeconds)
    let cap = max(base, maxSeconds > 0 ? min(maxSeconds, BossConfig.maxCooldown) : 60)
    var seconds = base
    var applied: [RuleMatch] = []
    for m in matches {
        let added = min(m.seconds, cap - seconds)
        if added <= 0 { continue }
        seconds += added
        applied.append(RuleMatch(name: m.name, seconds: added))
    }
    return (seconds, applied)
}

// MARK: - How the visit started (from the link)

nonisolated enum ArrivalDetector {
    // Click IDs ad platforms add to landing pages (fbclid is on every Facebook/Instagram link: social).
    private static let adOnlyClickParams = ["gclid", "gbraid", "wbraid", "dclid", "msclkid", "ttclid", "twclid", "li_fat_id"]
    private static let socialClickParams = ["fbclid", "igshid", "ttclid", "twclid", "li_fat_id"]
    private static let paidMedium = "^(cpc|ppc|cpm|cpv|paid([_-]?\\w+)?|paidsocial|paid[_-]social|ads?|display|banner|sponsored|retargeting)$"
    private static let socialSources = "facebook|instagram|tiktok|twitter|^x$|x\\.com|pinterest|reddit|snapchat|youtube"

    private static func matches(_ pattern: String, _ text: String) -> Bool {
        text.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// detectArrivalSignals for a product link (there is no referrer for a shared link).
    static func signals(for url: URL?) -> Arrival {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return Arrival() }
        let items = parts.queryItems ?? []
        let names = Set(items.map(\.name))
        func value(_ name: String) -> String { items.first { $0.name == name }?.value ?? "" }
        let medium = value("utm_medium")
        let source = value("utm_source")
        var result = Arrival()
        if matches(paidMedium, medium)
            || adOnlyClickParams.contains(where: names.contains)
            || url.path().hasPrefix("/sspa/")
            || names.contains("sp_csd")
            || matches("sspa", value("ref")) {
            result.ad = true
        }
        if matches("social", medium) || matches(socialSources, source) || socialClickParams.contains(where: names.contains) {
            result.social = true
        }
        if matches("paid[_-]?social|social[_-]?(paid|ads?|cpc)", medium) { result.ad = true }
        return result
    }

    /// "Arrived via" for the on-device prompt (detectArrival's wording).
    static func label(for url: URL?) -> String {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return "browsing the store directly" }
        let items = parts.queryItems ?? []
        func value(_ name: String) -> String { (items.first { $0.name == name }?.value ?? "").lowercased() }
        let medium = value("utm_medium")
        let source = value("utm_source")
        if matches("e-?mail|newsletter", medium) || matches("newsletter", source) { return "a promo email" }
        if matches("social", medium) || matches(socialSources, source) { return "social media" }
        let a = signals(for: url)
        if a.social { return "social media" }
        if a.ad || items.contains(where: { $0.name.hasPrefix("utm_") }) { return "clicked an ad" }
        return "browsing the store directly"
    }
}

// MARK: - Store names

nonisolated enum StoreName {
    static let demoHost = "opportunity-cost-fe9d6.web.app"

    /// storeNameFor: the store's recorded name, so Coach "store" rules match the extension's.
    static func forURL(_ url: URL?) -> String {
        guard let url, let host = url.host()?.lowercased() else { return "" }
        if host == demoHost, url.path().hasPrefix("/demo-store/") { return "Northwind Supply (demo)" }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    /// The store to show and record for a check: what the user typed, unless it's a link (then
    /// the link's domain); if nothing was typed, the product link's domain. Never a full URL.
    static func forCheck(typed: String, link: URL?) -> String {
        let text = sanitizeText(typed, max: 2_048)
        if text.isEmpty { return forURL(link) }
        if let url = linkLike(text) { return sanitizeText(forURL(url), max: 120) }
        return sanitizeText(text, max: 120)
    }

    /// "https://www.amazon.com/dp/…", "amazon.com/dp/…" or "www.amazon.com" read as a link.
    private static func linkLike(_ text: String) -> URL? {
        guard !text.contains(" ") else { return nil }
        let lower = text.lowercased()
        if lower.hasPrefix("http://") || lower.hasPrefix("https://") { return URL(string: text) }
        // A bare domain with a path or a www. prefix ("amazon.com" alone stays as typed).
        if lower.hasPrefix("www.") || (lower.contains(".") && lower.contains("/")) { return URL(string: "https://" + text) }
        return nil
    }
}
