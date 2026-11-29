import FirebaseAILogic
import Foundation
import FoundationModels

/// The Opportunity Cost Engine on iPhone, the same plan as the extension's:
///   1. On-device (private): Apple's Foundation Models (LanguageModelSession) writes the two
///      sentences with the full context, when Apple Intelligence is available and Remote Config
///      allows it.
///   2. Cloud (otherwise, or on failure or timeout): the Server Prompt Template
///      (Remote Config engine_template_id) via Firebase AI Logic, with only the 6 sanitized values.
/// The facts are computed in code (computeFacts). Either answer must pass the same fact check
/// (validateMessage); if it doesn't, the facts-only sentence is shown. If both routes fail, run()
/// throws and the Check tab shows the facts-only sentence (recorded as route 'fallback').
struct EngineResult: Sendable {
    enum Route: String, Sendable {
        case onDevice = "on-device"
        case cloud
    }

    var route: Route
    var message: String
    var validated: Bool
    var latencyMs: Int
    var tone: Tone
    /// What left the iPhone (cloud only), in order.
    var sentToCloud: [(key: String, value: String)]?
    var templateId: String?
    /// Why the cloud answered instead (nil on-device).
    var fallbackReason: String?
}

enum EngineError: LocalizedError {
    case cloud(String)

    var errorDescription: String? {
        switch self {
        case .cloud(let message): message
        }
    }
}

enum RealityCheckEngine {
    static let onDeviceTimeout: Duration = .seconds(8)
    static let cloudTimeout: Duration = .seconds(30)

    /// Why the on-device route can't run on this iPhone right now, or nil if it can.
    static func onDeviceUnavailableReason(enabled: Bool) -> String? {
        if !enabled { return "The on-device route is switched off in Remote Config." }
        switch SystemLanguageModel.default.availability {
        case .available: return nil
        case .unavailable(.deviceNotEligible): return "This iPhone can’t run Apple Intelligence."
        case .unavailable(.appleIntelligenceNotEnabled): return "Apple Intelligence is turned off in Settings."
        case .unavailable(.modelNotReady): return "Apple’s on-device model isn’t ready yet (still downloading)."
        case .unavailable: return "Apple’s on-device model isn’t available."
        }
    }

    static func run(facts: Facts, context: PrivateContext, settings: RemoteSettings.Engine, tone userTone: Tone?) async throws -> EngineResult {
        let clock = ContinuousClock()
        let start = clock.now
        func elapsed() -> Int {
            let d = clock.now - start
            return Int(d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000)
        }
        let tone = userTone ?? settings.tone

        var fallbackReason = onDeviceUnavailableReason(enabled: settings.onDeviceEnabled)
        if fallbackReason == nil {
            do {
                let text = try await onDevice(facts: facts, context: context, tone: tone)
                let checked = finalizeMessage(text, facts: facts)
                return EngineResult(route: .onDevice, message: checked.message, validated: checked.validated, latencyMs: elapsed(), tone: tone)
            } catch is TimeoutError {
                fallbackReason = "Apple’s on-device model took longer than \(onDeviceTimeout.components.seconds) s."
            } catch {
                #if DEBUG
                print("[TradeOff] on-device reality check failed, using the cloud:", error)
                #endif
                fallbackReason = "Apple’s on-device model failed (\(error.localizedDescription))."
            }
        }

        // Only these values leave the iPhone.
        let inputs = cloudInputs(facts, tone: tone)
        let text = try await cloud(inputs: inputs, templateId: settings.templateId)
        let checked = finalizeMessage(text, facts: facts)
        return EngineResult(route: .cloud, message: checked.message, validated: checked.validated, latencyMs: elapsed(), tone: tone,
                            sentToCloud: inputs, templateId: settings.templateId, fallbackReason: fallbackReason)
    }

    private static func onDevice(facts: Facts, context: PrivateContext, tone: Tone) async throws -> String {
        let instructions = onDeviceInstructions(facts, tone: tone)
        let prompt = onDevicePrompt(facts, context: context)
        let text = try await withTimeout(onDeviceTimeout) {
            let session = LanguageModelSession(instructions: instructions)
            return try await session.respond(to: prompt).content
        }
        let clean = cleanMessage(text)
        if clean.isEmpty { throw EngineError.cloud("Apple’s on-device model returned an empty message.") }
        return clean
    }

    private static func cloud(inputs: [(key: String, value: String)], templateId: String) async throws -> String {
        let values = Dictionary(uniqueKeysWithValues: inputs.map { ($0.key, $0.value) })
        do {
            let text = try await withTimeout(cloudTimeout) {
                let model = FirebaseAI.firebaseAI(backend: .googleAI()).templateGenerativeModel()
                return try await model.generateContent(templateID: templateId, inputs: values).text ?? ""
            }
            let clean = cleanMessage(text)
            if clean.isEmpty { throw EngineError.cloud("The cloud model returned an empty message.") }
            return clean
        } catch let error as EngineError {
            throw error
        } catch is TimeoutError {
            throw EngineError.cloud("The cloud model took longer than \(cloudTimeout.components.seconds) s.")
        } catch {
            throw EngineError.cloud(friendlyCloudError(error, templateId: templateId))
        }
    }

    private static func friendlyCloudError(_ error: Error, templateId: String) -> String {
        let text = String(describing: error)
        if text.range(of: "not.?found|404", options: [.regularExpression, .caseInsensitive]) != nil {
            return "Prompt template “\(templateId)” was not found."
        }
        if text.range(of: "app.?check|attestation|401|403", options: [.regularExpression, .caseInsensitive]) != nil {
            return "App Check rejected the cloud request. Register this device’s App Check debug token in the Firebase console."
        }
        if text.range(of: "quota|429|exhausted", options: [.regularExpression, .caseInsensitive]) != nil {
            return "The cloud model is rate limited right now. Try again in a minute."
        }
        return "The cloud request failed."
    }
}
