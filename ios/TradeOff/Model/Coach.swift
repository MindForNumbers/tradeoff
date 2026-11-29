import Foundation

// TradeOff Coach's rule suggestions, ported from src/lib/coach.js (coachSuggestions) and the rule
// wording from src/lib/coachRules.js (describeRule). Pure.

extension CoachRule {
    nonisolated var typeName: String {
        switch kind {
        case .nightPause: "night_pause"
        case .adPause: "ad_pause"
        case .siteCooldown: "site_cooldown"
        case .dailyCap: "daily_cap"
        }
    }

    /// describeRule: "+30 s on Buy anyway from 11 pm to 4 am".
    nonisolated var describe: String {
        func hour(_ h: Int) -> String { h == 0 ? "12 am" : h < 12 ? "\(h) am" : h == 12 ? "12 pm" : "\(h - 12) pm" }
        switch kind {
        case .nightPause(let start, let end): return "+\(seconds) s on Buy anyway from \(hour(start)) to \(hour(end))"
        case .adPause: return "+\(seconds) s on Buy anyway when you arrive from an ad or social media"
        case .siteCooldown(let store, let weekdays): return "+\(seconds) s on Buy anyway at \(store)\(weekdays ? " on weekdays" : "")"
        case .dailyCap(let amount): return "+\(seconds) s on Buy anyway once today's confirmed purchases pass \(Money.format(amount))"
        }
    }

    /// The rule as Firestore stores it (users/{uid}.rules[]): exactly its type's fields.
    nonisolated var firestoreData: [String: Any] {
        var d: [String: Any] = ["id": id, "type": typeName, "enabled": enabled, "seconds": seconds]
        switch kind {
        case .nightPause(let s, let e): d["startHour"] = s; d["endHour"] = e
        case .adPause: break
        case .siteCooldown(let store, let weekdays): d["store"] = store; d["weekdaysOnly"] = weekdays
        case .dailyCap(let amount): d["amount"] = amount
        }
        return d
    }

    /// A new rule's id (short, random), as newRuleId.
    nonisolated static func newId() -> String {
        let chars = Array("abcdefghijklmnopqrstuvwxyz0123456789")
        return "r" + String((0..<8).map { _ in chars.randomElement()! })
    }
}

nonisolated enum Coach {
    static let windowDays = 30
    static let minDecisions = 5
    static let maxSuggestions = 3

    /// The suggestions for these decisions (strongest first), as rules to propose. A type (or a
    /// store) the user already has isn't suggested.
    static func suggestions(_ records: [Decision], rules: [CoachRule], now: Date, calendar: Calendar = .current) -> [CoachRule] {
        let since = now.addingTimeInterval(-Double(windowDays) * 86_400)
        let recent = records.map(\.normalized).filter { $0.createdAt.map { $0 >= since && $0 <= now } ?? false }
        guard recent.count >= minDecisions else { return [] }
        let wentAhead = { (r: Decision) in r.decision != "saved" }
        let hour = { (d: Date) in calendar.component(.hour, from: d) }
        let weekday = { (d: Date) in calendar.component(.weekday, from: d) - 1 } // 0 = Sunday

        var found: [(rule: CoachRule, strength: Double)] = []
        let late = recent.filter { hour($0.createdAt!) >= 23 || hour($0.createdAt!) < 4 }
        let lateAhead = late.filter(wentAhead).count
        if late.count >= 2, lateAhead >= 2, Double(lateAhead) / Double(late.count) >= 0.5 {
            found.append((CoachRule(id: "proposal", enabled: true, seconds: 30, kind: .nightPause(startHour: 23, endHour: 4)), Double(lateAhead) + Double(lateAhead) / Double(late.count)))
        }

        var byStore: [String: [Decision]] = [:]
        for r in recent where !r.store.isEmpty { byStore[r.store, default: []].append(r) }
        struct StoreRun { let name: String; let list: [Decision]; let ahead: Int }
        var candidates: [StoreRun] = []
        for (name, list) in byStore {
            let ahead = list.filter(wentAhead).count
            if list.count >= 3, ahead >= 2, Double(ahead) / Double(list.count) >= 0.5 { candidates.append(StoreRun(name: name, list: list, ahead: ahead)) }
        }
        candidates.sort { (a: StoreRun, b: StoreRun) -> Bool in
            if a.ahead != b.ahead { return a.ahead > b.ahead }
            if a.list.count != b.list.count { return a.list.count > b.list.count }
            return a.name < b.name
        }
        if let store = candidates.first {
            let weekdayCount = store.list.filter { (r: Decision) -> Bool in (1...5).contains(weekday(r.createdAt!)) }.count
            let weekdays = Double(weekdayCount) / Double(store.list.count) >= 0.75
            let strength = Double(store.ahead) + Double(store.ahead) / Double(store.list.count)
            found.append((CoachRule(id: "proposal", enabled: true, seconds: 20, kind: .siteCooldown(store: store.name, weekdaysOnly: weekdays)), strength))
        }

        let high = recent.filter { $0.impulseLevel == "high" }
        let highAhead = high.filter(wentAhead).count
        if high.count >= 2, highAhead >= 2 {
            found.append((CoachRule(id: "proposal", enabled: true, seconds: 20, kind: .adPause), Double(highAhead) + Double(highAhead) / Double(high.count) - 0.5))
        }

        var days: [Int: Int] = [:]
        for r in recent where r.decision == "continued" && r.confirmed == true && decisionStatus(r, now: now) == .bought {
            days[dayNumber(r.createdAt!, calendar: calendar), default: 0] += Int((r.amount * 100).rounded())
        }
        if days.count >= 2 {
            let average = (Double(days.values.reduce(0, +)) / Double(days.count)).rounded() / 100
            let cap = min(100_000, max(10, (average / 10).rounded(.up) * 10))
            found.append((CoachRule(id: "proposal", enabled: true, seconds: 20, kind: .dailyCap(amount: cap)), Double(days.count) / 2))
        }

        let key = { (r: CoachRule) -> String in
            if case .siteCooldown(let store, _) = r.kind { return "site_cooldown:\(store)" }
            return r.typeName
        }
        let taken = Set(rules.map(key))
        let typesTaken = Set(rules.filter { $0.typeName != "site_cooldown" }.map(\.typeName))
        let order = ["night_pause", "ad_pause", "site_cooldown", "daily_cap"]
        return found
            .filter { !taken.contains(key($0.rule)) && !typesTaken.contains($0.rule.typeName) }
            .sorted { $0.strength != $1.strength ? $0.strength > $1.strength : order.firstIndex(of: $0.rule.typeName)! < order.firstIndex(of: $1.rule.typeName)! }
            .prefix(maxSuggestions)
            .map(\.rule)
    }
}
