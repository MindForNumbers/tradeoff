import SwiftUI

/// Ask TradeOff: the dashboard's agent on iPhone. Looks things up in your own data; nothing
/// changes until you press Apply on a card.
struct AskView: View {
    @Environment(UserData.self) private var data
    @Environment(RemoteSettings.self) private var remote
    @State private var question = ""
    @State private var turns: [Turn] = []
    @State private var asking = false
    @FocusState private var focused: Bool

    struct Turn: Identifiable {
        let id = UUID()
        let question: String
        let answer: AgentAnswer
    }

    static let samples = ["Where did my money go this month?", "Why do I keep buying at night?", "Help me reach my goal sooner."]

    var body: some View {
        ZStack {
            Backdrop()
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        PageHeader(title: "Ask TradeOff", subtitle: "Looks things up in your own data. Nothing changes until you press Apply.")
                        if turns.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                ForEach(Self.samples, id: \.self) { sample in
                                    Button(sample) { ask(sample) }
                                        .buttonStyle(ChipButtonStyle(tint: Palette.accentText, fill: Palette.accentSoft))
                                        .disabled(asking)
                                }
                            }
                        }
                        ForEach(turns) { turn in
                            VStack(alignment: .leading, spacing: 8) {
                                Text(turn.question)
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(Palette.text)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 10)
                                    .background(Palette.inset, in: .rect(cornerRadius: 14))
                                    .frame(maxWidth: .infinity, alignment: .trailing)
                                AnswerCard(answer: turn.answer, busy: asking, onAsk: ask)
                            }
                            .id(turn.id)
                        }
                        if asking {
                            HStack(spacing: 10) {
                                ProgressView().tint(Palette.accent)
                                Text("Looking it up…").font(.subheadline).foregroundStyle(Palette.secondary)
                            }
                            .id("asking")
                        }
                    }
                    .padding(.horizontal, 20)
                    .padding(.bottom, 16)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: turns.count) { withAnimation { proxy.scrollTo(turns.last?.id, anchor: .top) } }
            }
        }
        .safeAreaInset(edge: .bottom) { inputBar }
        #if DEBUG
        // Screenshots: -TradeOffAsk "a question" asks it once on launch.
        .task {
            let args = ProcessInfo.processInfo.arguments
            if turns.isEmpty, let i = args.firstIndex(of: "-TradeOffAsk"), i + 1 < args.count, !args[i + 1].hasPrefix("-") { ask(args[i + 1]) }
        }
        #endif
    }

    private var inputBar: some View {
        HStack(spacing: 8) {
            TextField("Ask about your spending…", text: $question, axis: .vertical)
                .lineLimit(1...4)
                .focused($focused)
                .submitLabel(.send)
                .onSubmit { ask(question) }
                .font(.body)
                .foregroundStyle(Palette.text)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Palette.card, in: .rect(cornerRadius: 20))
                .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(Palette.border))
            Button {
                ask(question)
            } label: {
                Image(systemName: "arrow.up").font(.body.weight(.semibold)).frame(width: 40, height: 40)
            }
            .foregroundStyle(Palette.buttonText)
            .background(Palette.buttonFill.opacity(canAsk ? 1 : 0.35), in: .circle)
            .disabled(!canAsk)
            .accessibilityLabel("Ask")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
    }

    private var canAsk: Bool { !asking && !question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    private func ask(_ text: String) {
        let q = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(500))
        guard !q.isEmpty, !asking else { return }
        question = ""
        focused = false
        asking = true
        let agentData = AgentData(records: data.decisions, goals: data.goals, rules: data.rules, monthlySavings: data.monthlySavings, checkin: data.checkin, now: Date())
        let showStores = data.agentCloudStores
        Task {
            await remote.load()
            let answer = await AgentEngine.ask(q, data: agentData, settings: remote.engine, showStores: showStores)
            turns.append(Turn(question: q, answer: answer))
            asking = false
        }
    }
}

private struct AnswerCard: View {
    let answer: AgentAnswer
    let busy: Bool
    let onAsk: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                switch answer.route {
                case "on-device": Pill(text: "On-device · Apple Intelligence", foreground: Palette.accentText, background: Palette.accentSoft)
                case "cloud": Pill(text: "Cloud · Gemini with tools", foreground: Palette.indigoText, background: Palette.indigoSoft)
                default: Pill(text: "From your stats", foreground: Palette.secondary, background: Palette.track)
                }
                Pill(text: answer.validated ? "Numbers checked ✓" : "Your numbers, as they are",
                     foreground: answer.validated ? Palette.accentText : Palette.secondary,
                     background: answer.validated ? Palette.accentSoft : Palette.track)
            }
            Text(answer.text).font(.body).foregroundStyle(Palette.text).fixedSize(horizontal: false, vertical: true)
            if let note = answer.fallbackNote {
                Text(note).font(.caption).foregroundStyle(Palette.tertiary)
            }
            if !answer.choices.isEmpty {
                FlowChoices(choices: answer.choices, busy: busy, onAsk: onAsk)
            }
            ForEach(Array(answer.proposals.enumerated()), id: \.offset) { _, proposal in
                ActionCard(proposal: proposal)
            }
            DisclosureGroup {
                VStack(alignment: .leading, spacing: 6) {
                    if let sent = answer.sentToCloud {
                        ForEach(Array(sent.enumerated()), id: \.offset) { _, item in
                            Text(item.tool).font(.caption2.monospaced()).foregroundStyle(Palette.tertiary)
                            Text(item.result).font(.caption2.monospaced()).foregroundStyle(Palette.secondary).lineLimit(8)
                        }
                        Text("Kept on this iPhone: item names, dates and days\(sent.contains { $0.result.contains("\"store\"") } ? "" : ", store names").")
                            .font(.caption).foregroundStyle(Palette.tertiary)
                    } else {
                        Text("Nothing. Your question and your data stayed on this iPhone.").font(.caption).foregroundStyle(Palette.accentText)
                    }
                    Text("Answered in \(answer.latencyMs.formatted()) ms\(answer.calls.isEmpty ? "" : " · Looked up: \(Array(Set(answer.calls)).sorted().joined(separator: ", "))").")
                        .font(.caption2).foregroundStyle(Palette.tertiary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 4)
            } label: {
                Text("What left this iPhone").font(.caption).foregroundStyle(Palette.secondary)
            }
            .tint(Palette.tertiary)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}

private struct FlowChoices: View {
    let choices: [(label: String, question: String)]
    let busy: Bool
    let onAsk: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(choices.enumerated()), id: \.offset) { _, choice in
                Button(choice.label) { onAsk(choice.question) }
                    .buttonStyle(ChipButtonStyle(tint: Palette.accentText, fill: Palette.accentSoft))
                    .disabled(busy)
            }
        }
    }
}

/// A suggestion: nothing is written until Apply.
private struct ActionCard: View {
    @Environment(UserData.self) private var data
    let proposal: Proposal
    @State private var state: State = .idle

    enum State: Equatable { case idle, applying, applied, dismissed, failed(String) }

    var body: some View {
        if state != .dismissed {
            VStack(alignment: .leading, spacing: 8) {
                Text(proposal.title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
                Text(proposal.detail).font(.caption).foregroundStyle(Palette.secondary).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    switch state {
                    case .applied:
                        Text("Applied ✓").font(.caption.weight(.medium)).foregroundStyle(Palette.accentText)
                    case .applying:
                        ProgressView().controlSize(.small)
                    default:
                        Button("Apply") { apply() }.buttonStyle(ChipButtonStyle(tint: Palette.buttonText, fill: Palette.buttonFill))
                        Button("Not now") { state = .dismissed }.buttonStyle(ChipButtonStyle(tint: Palette.secondary, fill: Palette.track))
                    }
                }
                if case .failed(let message) = state {
                    Text(message).font(.caption).foregroundStyle(Palette.danger)
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.inset, in: .rect(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.border))
        }
    }

    private func apply() {
        state = .applying
        Task {
            switch await data.apply(proposal) {
            case .saved, .queued: state = .applied
            case .signedOut: state = .failed("Sign in to apply this.")
            case .failed(let message): state = .failed(message)
            }
        }
    }
}
