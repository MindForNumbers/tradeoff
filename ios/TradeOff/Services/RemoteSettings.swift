import FirebaseRemoteConfig
import Foundation
import Observation

/// The Director's dial, the same Remote Config parameters and defaults as the web app
/// (src/lib/remoteConfig.js): the cloud template, the tone, the on-device switch and the
/// Boss Mechanics cooldowns. Fetched once per launch; until then (or if it can't be reached),
/// the defaults apply.
@Observable
final class RemoteSettings {
    struct Engine: Equatable, Sendable {
        var templateId = "tradeoff-reality-check-v1-1-0"
        var tone: Tone = .direct
        var onDeviceEnabled = true
        var wrappedTemplateId = "tradeoff-wrapped-v1-1-0"
        /// The agent's cloud model (only gemini-… names are accepted).
        var agentModel = "gemini-3.5-flash-lite"
    }

    private(set) var engine = Engine()
    private(set) var boss = BossConfig.defaults
    /// ios_revisit_minutes: when "Still want it?" arrives after Wait 24 hours (1 to 10,080; 1440
    /// by default). Only the notification moves: the decision's revisitAfter stays 24 hours, as
    /// firestore.rules require.
    private(set) var revisitMinutes = RevisitReminder.defaultMinutes
    @ObservationIgnored private var loading: Task<Void, Never>?

    static let defaults: [String: NSObject] = [
        "engine_template_id": "tradeoff-reality-check-v1-1-0" as NSString,
        "engine_tone": "direct" as NSString,
        "engine_on_device_enabled": true as NSNumber,
        "wrapped_template_id": "tradeoff-wrapped-v1-1-0" as NSString,
        "agent_cloud_model": "gemini-3.5-flash-lite" as NSString,
        "boss_medium_threshold": 40 as NSNumber,
        "boss_high_threshold": 70 as NSNumber,
        "boss_medium_cooldown_seconds": 10 as NSNumber,
        "boss_high_cooldown_seconds": 30 as NSNumber,
        "boss_max_cooldown_seconds": 60 as NSNumber,
        "ios_revisit_minutes": RevisitReminder.defaultMinutes as NSNumber,
    ]

    /// Fetches and activates once; later calls wait for the same fetch. Never throws.
    func load() async {
        if loading == nil {
            loading = Task {
                let rc = RemoteConfig.remoteConfig()
                let settings = RemoteConfigSettings()
                #if DEBUG
                settings.minimumFetchInterval = 60
                #else
                settings.minimumFetchInterval = 3600
                #endif
                settings.fetchTimeout = 5
                rc.configSettings = settings
                rc.setDefaults(Self.defaults)
                do {
                    _ = try await rc.fetchAndActivate()
                } catch {
                    #if DEBUG
                    print("[TradeOff] Remote Config: using the defaults (\(error.localizedDescription))")
                    #endif
                }
                apply(rc)
            }
        }
        await loading?.value
    }

    private func apply(_ rc: RemoteConfig) {
        let template = (rc.configValue(forKey: "engine_template_id").stringValue).trimmingCharacters(in: .whitespaces)
        let tone = rc.configValue(forKey: "engine_tone").stringValue.trimmingCharacters(in: .whitespaces).lowercased()
        let wrapped = rc.configValue(forKey: "wrapped_template_id").stringValue.trimmingCharacters(in: .whitespaces)
        let agent = rc.configValue(forKey: "agent_cloud_model").stringValue.trimmingCharacters(in: .whitespaces)
        engine = Engine(
            templateId: template.isEmpty ? Engine().templateId : template,
            tone: Tone(rawValue: tone) ?? .direct,
            onDeviceEnabled: rc.configValue(forKey: "engine_on_device_enabled").boolValue,
            wrappedTemplateId: wrapped.isEmpty ? Engine().wrappedTemplateId : wrapped,
            agentModel: agent.range(of: "^gemini-[a-z0-9.-]{1,60}$", options: .regularExpression) != nil ? agent : Engine().agentModel
        )
        func int(_ key: String) -> Int? {
            let raw = rc.configValue(forKey: key).stringValue.trimmingCharacters(in: .whitespaces)
            return raw.range(of: "^-?\\d+$", options: .regularExpression) != nil ? Int(raw) : nil
        }
        revisitMinutes = RevisitReminder.clampMinutes(int("ios_revisit_minutes"))
        #if DEBUG
        // Simulator runs: -TradeOffRevisitMinutes 1 brings the reminder forward without Remote Config.
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-TradeOffRevisitMinutes"), i + 1 < args.count { revisitMinutes = RevisitReminder.clampMinutes(Int(args[i + 1])) }
        #endif
        boss = BossConfig.parse(
            medium: int("boss_medium_threshold"),
            high: int("boss_high_threshold"),
            mediumSeconds: int("boss_medium_cooldown_seconds"),
            highSeconds: int("boss_high_cooldown_seconds"),
            maxSeconds: int("boss_max_cooldown_seconds")
        )
    }
}
