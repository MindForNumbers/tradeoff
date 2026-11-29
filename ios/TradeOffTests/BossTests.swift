import Foundation
import Testing
@testable import TradeOff

// Buy anyway cooldowns (src/lib/impulseScore.js, src/lib/coachRules.js) and the link signals
// (extension/src/arrival.js, stores.js).

private let utc: Calendar = {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "UTC")!
    return c
}()

private func date(_ y: Int, _ m: Int, _ d: Int, _ h: Int) -> Date {
    utc.date(from: DateComponents(year: y, month: m, day: d, hour: h))!
}

struct ImpulseTests {
    @Test func baseOnlyIsLowWithNoCooldown() {
        let s = Impulse.score(ImpulseSignals(localHour: 12))
        #expect(s.score == 10 && s.reasons.isEmpty)
        #expect(Impulse.level(s.score, config: .defaults) == "low")
        #expect(Impulse.cooldownSeconds("low", config: .defaults) == 0)
    }

    @Test func signalsAddUp() {
        let socialAd = Impulse.score(ImpulseSignals(arrival: Arrival(ad: true, social: true), localHour: 12))
        #expect(socialAd.score == 40)
        #expect(Impulse.level(40, config: .defaults) == "medium")
        #expect(Impulse.cooldownSeconds("medium", config: .defaults) == 10)

        let late = Impulse.score(ImpulseSignals(arrival: Arrival(ad: true), localHour: 23, sinceSaved: 2 * 3600))
        #expect(late.score == 80) // 10 + 25 ad + 20 late night + 25 back within 24 hours
        #expect(late.reasons.map(\.label) == ["Arrived from an ad", "Back within 24 hours", "Late night"])
        #expect(Impulse.cooldownSeconds(Impulse.level(late.score, config: .defaults), config: .defaults) == 30)
    }

    @Test func waitingADayLowersItButNeverBelowZero() {
        let s = Impulse.score(ImpulseSignals(localHour: 12, sinceSaved: 3 * 86_400))
        #expect(s.score == 0)
        #expect(s.reasons.first?.label == "Waited 24 hours")
        #expect(Impulse.score(ImpulseSignals(localHour: 12, sinceSaved: 8 * 86_400)).score == 10) // over a week: no longer counts
    }

    @Test func lateNightIs11pmTo4am() {
        #expect(Impulse.score(ImpulseSignals(localHour: 3)).score == 30)
        #expect(Impulse.score(ImpulseSignals(localHour: 4)).score == 10)
        #expect(Impulse.score(ImpulseSignals(localHour: 22)).score == 10)
    }

    @Test func remoteConfigValuesAreChecked() {
        #expect(BossConfig.parse(medium: nil, high: nil, mediumSeconds: nil, highSeconds: nil, maxSeconds: nil) == .defaults)
        let swapped = BossConfig.parse(medium: 80, high: 70, mediumSeconds: 400, highSeconds: 45, maxSeconds: 0)
        #expect(swapped == BossConfig(mediumThreshold: 40, highThreshold: 70, mediumCooldownSeconds: 10, highCooldownSeconds: 45, maxCooldownSeconds: 60))
    }
}

struct CoachRuleTests {
    private let night: [String: Any] = ["id": "r1", "type": "night_pause", "enabled": true, "seconds": 30, "startHour": 23, "endHour": 4]

    @Test func parsesOnlyExactRules() {
        #expect(CoachRule.parse(night)?.kind == .nightPause(startHour: 23, endHour: 4))
        var extra = night; extra["note"] = "hi"
        #expect(CoachRule.parse(extra) == nil)
        var short = night; short["seconds"] = 5
        #expect(CoachRule.parse(short) == nil)
        var notBool = night; notBool["enabled"] = 1
        #expect(CoachRule.parse(notBool) == nil)
        var boolSeconds = night; boolSeconds["seconds"] = true
        #expect(CoachRule.parse(boolSeconds) == nil)
        #expect(CoachRule.parse(["id": "r2", "type": "daily_cap", "enabled": true, "seconds": 20, "amount": 99.999])?.kind == .dailyCap(amount: 100))
        #expect(CoachRule.parseList([night, "junk", night, night, night, night, night]).count == 4) // the first 5, junk dropped
    }

    @Test func rulesMatchTheMoment() {
        let rules = CoachRule.parseList([
            night,
            ["id": "r2", "type": "ad_pause", "enabled": true, "seconds": 20],
            ["id": "r3", "type": "site_cooldown", "enabled": true, "seconds": 15, "store": "amazon.com", "weekdaysOnly": true],
            ["id": "r4", "type": "daily_cap", "enabled": true, "seconds": 10, "amount": 100],
            ["id": "r5", "type": "ad_pause", "enabled": false, "seconds": 60],
        ])
        // Sunday 29 November 2026, 1 am, from an ad, at amazon.com, $120 confirmed today.
        let sundayNight = matchRules(rules, now: date(2026, 11, 29, 1), arrival: Arrival(ad: true), store: "amazon.com", todayConfirmedTotal: 120, calendar: utc)
        #expect(sundayNight.map(\.name) == ["Your late-night pause", "Your ad pause", "Your daily cap pause"])
        // Monday noon, direct, at amazon.com, total unknown.
        let mondayNoon = matchRules(rules, now: date(2026, 11, 30, 12), arrival: Arrival(), store: "amazon.com", todayConfirmedTotal: nil, calendar: utc)
        #expect(mondayNoon.map(\.name) == ["Your amazon.com pause"])
    }

    @Test func rulesOnlyAddUpToTheCap() {
        let two = [RuleMatch(name: "A", seconds: 20), RuleMatch(name: "B", seconds: 20)]
        let high = applyRules(baseSeconds: 30, matches: two, maxSeconds: 60)
        #expect(high.seconds == 60 && high.applied == [RuleMatch(name: "A", seconds: 20), RuleMatch(name: "B", seconds: 10)])
        #expect(applyRules(baseSeconds: 0, matches: [RuleMatch(name: "A", seconds: 20)], maxSeconds: 60).seconds == 20)
        // The cap never cuts the score's own cooldown.
        let over = applyRules(baseSeconds: 90, matches: two, maxSeconds: 60)
        #expect(over.seconds == 90 && over.applied.isEmpty)
    }
}

struct LinkSignalTests {
    private func url(_ s: String) -> URL { URL(string: s)! }

    @Test func arrivalFromTheLink() {
        #expect(ArrivalDetector.signals(for: url("https://shop.com/p?utm_source=instagram&utm_medium=paid_social")) == Arrival(ad: true, social: true))
        #expect(ArrivalDetector.signals(for: url("https://shop.com/p?fbclid=abc")) == Arrival(ad: false, social: true))
        #expect(ArrivalDetector.signals(for: url("https://shop.com/p?gclid=abc")) == Arrival(ad: true, social: false))
        #expect(ArrivalDetector.signals(for: url("https://shop.com/p?utm_medium=cpc")) == Arrival(ad: true, social: false))
        #expect(ArrivalDetector.signals(for: url("https://shop.com/p")) == Arrival())
        #expect(ArrivalDetector.label(for: url("https://shop.com/p?utm_source=newsletter")) == "a promo email")
        #expect(ArrivalDetector.label(for: url("https://shop.com/p?utm_source=tiktok")) == "social media")
        #expect(ArrivalDetector.label(for: url("https://shop.com/p?utm_campaign=x")) == "clicked an ad")
        #expect(ArrivalDetector.label(for: nil) == "browsing the store directly")
    }

    @Test func storeNamesMatchTheExtension() {
        #expect(StoreName.forURL(url("https://www.amazon.com/dp/B0")) == "amazon.com")
        #expect(StoreName.forURL(url("https://allbirds.com/products/x")) == "allbirds.com")
        #expect(StoreName.forURL(url("https://opportunity-cost-fe9d6.web.app/demo-store/product.html")) == "Northwind Supply (demo)")
        #expect(StoreName.forURL(nil) == "")
    }
}
