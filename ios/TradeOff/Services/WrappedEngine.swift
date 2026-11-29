import FirebaseAILogic
import Foundation
import FoundationModels

/// Wrapped's written summary (runWrappedSummary in the web engine):
///   1. Apple's on-device model with the full stats (store names included; they stay here).
///   2. The cloud template (Remote Config wrapped_template_id) with only cloudVariables():
///      totals, counts and labels.
///   3. The summary built in code, when neither answers or the text has a number not in the stats.
struct WrappedResult: Sendable {
    var route: String // "on-device" | "cloud" | "code"
    var text: String
    var validated: Bool
    var sentToCloud: [(key: String, value: String)]?
    var reason: String?
    var latencyMs: Int
}

enum WrappedEngine {
    static let onDeviceTimeout: Duration = .seconds(15)
    static let cloudTimeout: Duration = .seconds(30)

    static func run(_ stats: WrappedStats, settings: RemoteSettings.Engine) async -> WrappedResult {
        let clock = ContinuousClock()
        let start = clock.now
        func ms() -> Int {
            let d = clock.now - start
            return Int(d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000)
        }

        var reason = RealityCheckEngine.onDeviceUnavailableReason(enabled: settings.onDeviceEnabled)
        if reason == nil {
            let prompt = WrappedSummary.prompt(stats)
            do {
                let raw = try await withTimeout(onDeviceTimeout) {
                    let session = LanguageModelSession(instructions: WrappedSummary.instructions)
                    return try await session.respond(to: prompt).content
                }
                let text = WrappedSummary.clean(raw)
                if let problem = WrappedSummary.validate(text, stats: stats) {
                    reason = "Apple’s on-device text had \(problem)."
                } else {
                    return WrappedResult(route: "on-device", text: text, validated: true, latencyMs: ms())
                }
            } catch is TimeoutError {
                reason = "Apple’s on-device model was too slow."
            } catch {
                reason = "Apple’s on-device model failed."
            }
        }

        // Only these values leave the iPhone.
        let sent = WrappedSummary.cloudVariables(stats)
        let inputs = Dictionary(uniqueKeysWithValues: sent.map { ($0.key, $0.value) })
        do {
            let raw = try await withTimeout(cloudTimeout) {
                try await FirebaseAI.firebaseAI(backend: .googleAI()).templateGenerativeModel()
                    .generateContent(templateID: settings.wrappedTemplateId, inputs: inputs).text ?? ""
            }
            let text = WrappedSummary.clean(raw)
            if let problem = WrappedSummary.validate(text, stats: stats) {
                return WrappedResult(route: "code", text: WrappedSummary.fallback(stats), validated: false, sentToCloud: sent, reason: "The cloud text had \(problem).", latencyMs: ms())
            }
            return WrappedResult(route: "cloud", text: text, validated: true, sentToCloud: sent, reason: reason, latencyMs: ms())
        } catch {
            return WrappedResult(route: "code", text: WrappedSummary.fallback(stats), validated: false, sentToCloud: sent, reason: "The cloud summary didn’t answer.", latencyMs: ms())
        }
    }
}
