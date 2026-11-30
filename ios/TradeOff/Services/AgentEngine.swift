import FirebaseAILogic
import Foundation
import FoundationModels

/// Ask TradeOff on iPhone: the dashboard's agent (runAgent in src/lib/opportunityCostEngine.js).
///   0. A goal question with several goals and none named: ask which (code, no model).
///   Compose mode (money, time of day, goal and budget questions): the facts are written in code;
///   a model only picks fact IDs and writes a line of advice, which is checked.
///   Open questions: the tool loop (Agent.loop) over the same tools.
///   1. Apple's on-device model (Foundation Models) with the full tool results.
///   2. Gemini in the cloud (Remote Config agent_cloud_model) through Firebase AI Logic, with
///      function calling; each tool result is reduced to totals, counts and labels (cloudView).
///   3. Neither: this month's facts in plain words, built in code.
/// Never writes anything: proposals come back as action cards for the user to Apply.
struct AgentAnswer: Sendable {
    var route: String // "on-device" | "cloud" | "code"
    var text: String
    var validated: Bool
    var reason: String?
    var proposals: [Proposal] = []
    var choices: [(label: String, question: String)] = []
    var calls: [String] = []
    /// What left the iPhone (cloud only): the question and each (reduced) tool result.
    var sentToCloud: [(tool: String, result: String)]?
    var fallbackNote: String?
    var latencyMs: Int = 0
}

enum AgentEngine {
    static let stepTimeout: Duration = .seconds(20)
    static let cloudTimeout: Duration = .seconds(60)

    static let fallbackNotes = [
        "unavailable": "Apple Intelligence isn’t available on this iPhone, so the cloud answered.",
        "disabled": "The on-device route is switched off, so the cloud answered.",
        "format": "Apple’s on-device model couldn’t finish this one, so the cloud answered.",
        "timeout": "Apple’s on-device model couldn’t finish this one in time, so the cloud answered.",
        "error": "Apple’s on-device model couldn’t finish this one, so the cloud answered.",
    ]

    static func ask(_ question: String, data: AgentData, settings: RemoteSettings.Engine, showStores: Bool) async -> AgentAnswer {
        let clock = ContinuousClock()
        let start = clock.now
        func ms() -> Int {
            let d = clock.now - start
            return Int(d.components.seconds * 1000 + d.components.attoseconds / 1_000_000_000_000_000)
        }
        func done(_ a: AgentAnswer) -> AgentAnswer { var a = a; a.latencyMs = ms(); return a }

        if let which = Agent.clarifyGoal(question, goals: data.goals) {
            return done(AgentAnswer(route: "code", text: which.text, validated: true, choices: which.choices))
        }

        var unavailable: String? = !settings.onDeviceEnabled ? "disabled"
            : SystemLanguageModel.default.availability == .available ? nil : "unavailable"
        #if DEBUG
        // Testing the cloud route on a Mac that has Apple Intelligence: -TradeOffCloudOnly.
        if ProcessInfo.processInfo.arguments.contains("-TradeOffCloudOnly") { unavailable = "disabled" }
        #endif

        // Compose mode.
        if let plan = Agent.plan(question, data: data) {
            let stores = Agent.storeNames(data)
            func composed(_ route: String, _ reply: (factIds: [Int], advice: String)?, note: String?, sent: [(tool: String, result: String)]? = nil, reason: String? = nil) -> AgentAnswer {
                let out = Agent.finishCompose(plan, reply: reply, stores: stores)
                #if DEBUG
                print("[TradeOff] compose (\(plan.kind)) via \(route): advice \(out.adviceFromModel ? "from the model" : "from code (\(out.reason ?? ""))")")
                #endif
                return done(AgentAnswer(route: route, text: out.text, validated: true, reason: reason ?? out.reason, proposals: plan.card.map { [$0] } ?? [],
                                        calls: plan.calls, sentToCloud: sent, fallbackNote: note))
            }
            var code = unavailable
            if code == nil {
                do {
                    let prompt = Agent.composePrompt(question, plan: plan)
                    let reply = try await withTimeout(stepTimeout) {
                        let session = LanguageModelSession(instructions: Agent.composeInstructions)
                        return try await session.respond(to: prompt, generating: ComposeReply.self).content
                    }
                    return composed("on-device", (reply.factIds, reply.advice), note: nil)
                } catch is TimeoutError {
                    code = "timeout"
                } catch {
                    #if DEBUG
                    print("[TradeOff] on-device compose failed, using the cloud:", error)
                    #endif
                    code = "error"
                }
            }
            let note = fallbackNotes[code!]
            let prompt = Agent.composePrompt(question, plan: plan, forCloud: true, showStores: showStores, stores: stores)
            let factLines = prompt.split(separator: "\n").map(String.init).filter { $0.range(of: "^\\d+\\. ", options: .regularExpression) != nil }
            let sent = [(tool: "question", result: question), (tool: "facts", result: J.arr(factLines.map(J.str)).json)]
            do {
                let text = try await withTimeout(cloudTimeout) {
                    let model = FirebaseAI.firebaseAI(backend: .googleAI()).generativeModel(
                        modelName: settings.agentModel,
                        generationConfig: GenerationConfig(responseMIMEType: "application/json",
                                                           responseSchema: .object(properties: ["factIds": .array(items: .integer()), "advice": .string()]))
                    )
                    return try await model.generateContent(Agent.composeInstructions + "\n\n" + prompt).text ?? ""
                }
                return composed("cloud", Agent.parseCompose(text), note: note, sent: sent)
            } catch {
                return composed("code", nil, note: note, sent: sent, reason: friendly(error, model: settings.agentModel))
            }
        }

        // Open questions: the tool loop.
        var code = unavailable
        if code == nil {
            do {
                let out = try await Agent.loop(question: question, data: data, route: "on-device", showStores: showStores) { feedback, last in
                    try await onDeviceStep(question, history: feedback, last: last)
                }
                return done(answer("on-device", out))
            } catch is TimeoutError {
                code = "timeout"
            } catch {
                #if DEBUG
                print("[TradeOff] on-device agent failed, using the cloud:", error)
                #endif
                code = "error"
            }
        }
        let note = fallbackNotes[code!]
        var sent: [(tool: String, result: String)] = [("question", question)]
        do {
            let model = FirebaseAI.firebaseAI(backend: .googleAI()).generativeModel(
                modelName: settings.agentModel,
                tools: [.functionDeclarations(declarations)],
                systemInstruction: ModelContent(role: "system", parts: Agent.instructions)
            )
            let chat = model.startChat()
            let out = try await Agent.loop(question: question, data: data, route: "cloud", showStores: showStores) { feedback, _ in
                let response: GenerateContentResponse
                if let feedback {
                    sent += feedback.map { ($0.name, $0.result.json) }
                    let content = ModelContent(role: "user", parts: feedback.map { FunctionResponsePart(name: $0.name, response: jsonObject($0.result)) })
                    response = try await withTimeout(cloudTimeout) { try await chat.sendMessage([content]) }
                } else {
                    response = try await withTimeout(cloudTimeout) { try await chat.sendMessage(question) }
                }
                let calls = response.functionCalls
                if !calls.isEmpty { return .calls(calls.map { Agent.Call(name: $0.name, args: j(.object($0.args))) }) }
                return .answer(response.text ?? "")
            }
            var a = answer("cloud", out)
            a.sentToCloud = sent
            a.fallbackNote = note
            return done(a)
        } catch {
            #if DEBUG
            print("[TradeOff] cloud agent failed:", error)
            #endif
            let stats = AgentTools.run("get_stats", .obj([("period", .str("month"))]), data: data)
            return done(AgentAnswer(route: "code", text: Agent.plainResults([("get_stats", stats)], question: question), validated: false,
                                    reason: friendly(error, model: settings.agentModel), sentToCloud: sent, fallbackNote: note))
        }
    }

    private static func answer(_ route: String, _ out: Agent.LoopResult) -> AgentAnswer {
        #if DEBUG
        print("[TradeOff] agent via \(route): looked up \(out.calls.map(\.name)), answer \(out.validated ? "kept" : "replaced by the facts (\(out.reason ?? ""))")")
        #endif
        return AgentAnswer(route: route, text: out.text, validated: out.validated, reason: out.reason, proposals: out.proposals, calls: out.calls.map(\.name))
    }

    /// One on-device step: a fresh session each time (the history is in the prompt), with Apple's
    /// guided generation instead of the web's JSON schema. A failed step is tried once more with
    /// the simpler prompt.
    private static func onDeviceStep(_ question: String, history: [Agent.Fed]?, last: Bool) async throws -> Agent.Step? {
        var all = history ?? []
        if let history { all = history }
        for simple in [false, true] {
            let prompt = Agent.stepPrompt(question, history: all, forceAnswer: last, simple: simple)
            do {
                let step = try await withTimeout(stepTimeout) {
                    let session = LanguageModelSession(instructions: Agent.instructions)
                    return try await session.respond(to: prompt, generating: AgentStep.self).content
                }
                if let parsed = Agent.parseStep(step.json.json) { return parsed }
            } catch is TimeoutError {
                throw TimeoutError()
            } catch {
                if simple { throw error }
            }
        }
        throw AgentStepError.format
    }

    enum AgentStepError: Error { case format }

    private static func friendly(_ error: Error, model: String) -> String {
        let text = String(describing: error)
        if text.range(of: "app.?check|attestation|401|403", options: [.regularExpression, .caseInsensitive]) != nil {
            return "App Check rejected the cloud request. Register this device’s App Check debug token in the Firebase console."
        }
        if text.range(of: "quota|429|exhausted", options: [.regularExpression, .caseInsensitive]) != nil {
            return "The cloud model is rate limited right now. Try again in a minute."
        }
        if error is TimeoutError { return "The cloud model took too long." }
        return "The cloud model (\(model)) couldn’t answer."
    }

    // MARK: Gemini function declarations (agentTools.js TOOL_DECLARATIONS)

    static let declarations: [FunctionDeclaration] = [
        FunctionDeclaration(
            name: "get_stats",
            description: "The user's checkout stats for this week or this month: waits and money held back, outcomes, top stores, what was behind purchases, riskiest time, average impulse level, calm-day streak.",
            parameters: ["period": .enumeration(values: ["week", "month"])]
        ),
        FunctionDeclaration(
            name: "list_decisions",
            description: "The user's checkout decisions, newest first, filtered. decision: saved (Wait 24 hours: waiting), continued (Buy anyway: went ahead), bought, didnt-buy (went ahead, then changed their mind).",
            parameters: [
                "store": .string(description: "Only this store (as named in the stats)."),
                "intent": .enumeration(values: Intents.all),
                "decision": .enumeration(values: AgentTools.statuses),
                "hourBand": .enumeration(values: HourBand.all.map(\.id)),
                "period": .enumeration(values: ["week", "month", "all"]),
                "limit": .integer(description: "1 to 20"),
            ],
            optionalParameters: ["store", "intent", "decision", "hourBand", "period", "limit"]
        ),
        FunctionDeclaration(name: "get_goals", description: "The user's savings goals and how much they save a month.", parameters: [:]),
        FunctionDeclaration(name: "get_rules", description: "The user's TradeOff rules (extra pauses before Buy anyway) and weekly check-in reminder.", parameters: [:]),
        FunctionDeclaration(
            name: "propose_rule",
            description: "Suggest a rule; the user sees a card and decides. type night_pause {seconds 10-60, startHour, endHour 0-23}; ad_pause {seconds}; site_cooldown {seconds, store (one of their stores), weekdaysOnly}; daily_cap {seconds, amount}.",
            parameters: [
                "type": .enumeration(values: AgentTools.ruleTypes),
                "params": .object(
                    properties: ["seconds": .integer(), "startHour": .integer(), "endHour": .integer(), "store": .string(), "weekdaysOnly": .boolean(), "amount": .double()],
                    optionalProperties: ["startHour", "endHour", "store", "weekdaysOnly", "amount"]
                ),
            ]
        ),
        FunctionDeclaration(name: "propose_monthly_savings", description: "Suggest a new monthly savings amount in dollars; the user sees a card and decides.", parameters: ["amount": .double()]),
        FunctionDeclaration(
            name: "propose_goal",
            description: "Suggest a new savings goal; the user sees a card and decides.",
            parameters: ["name": .string(), "type": .enumeration(values: AgentTools.goalTypes), "target": .double()]
        ),
        FunctionDeclaration(
            name: "propose_checkin",
            description: "Suggest a weekly check-in reminder; the user sees a card and decides. time is HH:MM, 24-hour.",
            parameters: ["day": .enumeration(values: AgentTools.checkinDays), "time": .string()]
        ),
    ]

    // MARK: J <-> Firebase JSON

    static func j(_ v: JSONValue) -> J {
        switch v {
        case .null: return .null
        case .bool(let b): return .bool(b)
        case .string(let s): return .str(s)
        case .number(let d): return d == d.rounded() && abs(d) < 1e15 ? .int(Int(d)) : .num(d)
        case .array(let a): return .arr(a.map(j))
        case .object(let o): return .obj(o.keys.sorted().map { ($0, j(o[$0]!)) })
        @unknown default: return .null
        }
    }

    static func jsonValue(_ v: J) -> JSONValue {
        switch v {
        case .null: .null
        case .bool(let b): .bool(b)
        case .int(let i): .number(Double(i))
        case .num(let d): .number(d)
        case .str(let s): .string(s)
        case .arr(let a): .array(a.map(jsonValue))
        case .obj(let o): .object(Dictionary(o.map { ($0.0, jsonValue($0.1)) }, uniquingKeysWith: { a, _ in a }))
        }
    }

    static func jsonObject(_ v: J) -> JSONObject {
        if case .object(let o) = jsonValue(v) { return o }
        return ["result": jsonValue(v)]
    }
}

// MARK: - Guided generation (Apple's structured output, in place of the web's JSON schemas)

/// nonisolated: Foundation Models builds it from generated content on its own thread.
@Generable
nonisolated struct ComposeReply {
    @Guide(description: "The numbers of the facts that answer the question.")
    var factIds: [Int]
    @Guide(description: "1 or 2 short sentences of advice or encouragement. No numbers, amounts or store names.")
    var advice: String
}

@Generable
nonisolated struct AgentStep {
    @Guide(description: "tool to call a tool, answer to answer", .anyOf(["tool", "answer"]))
    var kind: String
    @Guide(description: "The tool to call, or none when answering", .anyOf(AgentTools.names + ["none"]))
    var tool: String
    @Guide(description: "The answer to the user (empty when calling a tool)")
    var answer: String
    @Guide(description: "get_stats / list_decisions period: week, month or all")
    var period: String?
    var store: String?
    var intent: String?
    var decision: String?
    var hourBand: String?
    var limit: Int?
    var ruleType: String?
    var seconds: Int?
    var startHour: Int?
    var endHour: Int?
    var weekdaysOnly: Bool?
    var amount: Double?
    var goalName: String?
    var goalType: String?
    var target: Double?
    var day: String?
    var time: String?

    /// The step as the flat JSON the web's parseStep reads.
    var json: J {
        var o: [(String, J)] = [("kind", .str(kind)), ("tool", .str(tool)), ("answer", .str(answer))]
        let strings: [(String, String?)] = [("period", period), ("store", store), ("intent", intent), ("decision", decision), ("hourBand", hourBand),
                                            ("ruleType", ruleType), ("goalName", goalName), ("goalType", goalType), ("day", day), ("time", time)]
        for (k, v) in strings { if let v { o.append((k, .str(v))) } }
        let ints: [(String, Int?)] = [("limit", limit), ("seconds", seconds), ("startHour", startHour), ("endHour", endHour)]
        for (k, v) in ints { if let v { o.append((k, .int(v))) } }
        if let weekdaysOnly { o.append(("weekdaysOnly", .bool(weekdaysOnly))) }
        if let amount { o.append(("amount", .num(amount))) }
        if let target { o.append(("target", .num(target))) }
        return .obj(o)
    }
}
