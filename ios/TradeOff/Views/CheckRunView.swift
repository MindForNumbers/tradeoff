import SwiftUI

/// The check: the facts, the reality check (with its route, latency, "Facts verified" and what
/// left the iPhone), the impulse level and cooldown, and Wait 24 hours / Buy anyway.
struct CheckRunView: View {
    @Environment(UserData.self) private var data
    @Environment(RemoteSettings.self) private var remote
    @Environment(\.openURL) private var openURL
    let run: CheckRun
    let onDone: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Button("Back", systemImage: "chevron.left", action: onDone)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.secondary)
                Spacer()
            }
            .padding(.top, 8)
            summary
            if run.choice == nil {
                factsCard
                realityCard
                if run.level != "low" || !run.rules.isEmpty { impulseCard }
                buttons
            } else {
                doneCard
            }
        }
    }

    // MARK: summary

    private var summary: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(run.item.isEmpty ? "This purchase" : run.item)
                .font(.title2.weight(.semibold))
                .foregroundStyle(Palette.text)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                Text(Money.format(run.amount)).monospacedDigit().fontWeight(.semibold).foregroundStyle(Palette.text)
                if !run.store.isEmpty { Text("· \(run.store)").foregroundStyle(Palette.secondary).lineLimit(1) }
            }
            .font(.subheadline)
        }
    }

    // MARK: facts (computed in code)

    @ViewBuilder
    private var factsCard: some View {
        if let facts = run.facts {
            HStack(spacing: 12) {
                fact(value: "\(facts.daysDelayed) \(facts.daysDelayed == 1 ? "day" : "days")", label: "later for your \(facts.goalName) goal")
                fact(value: "\(facts.percentOfRemaining)%", label: "of the \(Money.format(facts.remaining)) still needed")
            }
        } else {
            Text("No goal to compare with yet, so there’s no reality check. Add a goal in the dashboard.")
                .font(.subheadline)
                .foregroundStyle(Palette.secondary)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .card()
        }
    }

    private func fact(value: String, label: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(value).font(.title2.weight(.semibold)).monospacedDigit().foregroundStyle(Palette.text)
            Text(label).font(.caption).foregroundStyle(Palette.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 80, alignment: .topLeading)
        .padding(14)
        .card(radius: 18)
        .accessibilityElement(children: .combine)
    }

    // MARK: reality check

    @ViewBuilder
    private var realityCard: some View {
        switch run.engine {
        case .none:
            EmptyView()
        case .loading:
            VStack(alignment: .leading, spacing: 10) {
                RoundedRectangle(cornerRadius: 6).fill(Palette.track).frame(height: 12)
                RoundedRectangle(cornerRadius: 6).fill(Palette.track).frame(width: 200, height: 12)
                Text("Calculating your reality check…").font(.footnote).foregroundStyle(Palette.tertiary)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .card()
        case .done(let result):
            EngineResultCard(result: result)
        case .failed(let reason):
            if let facts = run.facts {
                VStack(alignment: .leading, spacing: 10) {
                    Pill(text: "Sentence from the facts", foreground: Palette.amberText, background: Palette.amberSoft)
                    Text(fallbackMessage(facts)).font(.body).foregroundStyle(Palette.text).fixedSize(horizontal: false, vertical: true)
                    Text("No AI answer this time: \(reason) This sentence was written on this iPhone from the facts.")
                        .font(.caption)
                        .foregroundStyle(Palette.tertiary)
                        .fixedSize(horizontal: false, vertical: true)
                    Button("Try again") { run.start(remote: remote, tone: data.tone) }
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.accentText)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .card()
            }
        }
    }

    // MARK: impulse and cooldown

    private var impulseCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(run.level == "high" ? "High impulse" : run.level == "medium" ? "Some impulse signals" : "Your rules")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.text)
                Spacer()
                if run.cooldownSeconds > 0 {
                    Text("Buy anyway in \(run.cooldownSeconds) s").font(.caption).foregroundStyle(Palette.tertiary)
                }
            }
            ForEach(run.impulse.reasons.filter { $0.points > 0 }.prefix(4), id: \.label) { reason in
                Label(reason.label, systemImage: "bolt").font(.footnote).foregroundStyle(Palette.secondary)
            }
            ForEach(run.rules, id: \.name) { rule in
                Label("\(rule.name): +\(rule.seconds) s", systemImage: "hand.raised").font(.footnote).foregroundStyle(Palette.secondary)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    // MARK: decide

    private var buttons: some View {
        VStack(spacing: 10) {
            Button("Wait 24 hours") { Task { await run.decide(.wait, data: data, revisitMinutes: remote.revisitMinutes) } }
                .buttonStyle(PrimaryButtonStyle())
            TimelineView(.periodic(from: .now, by: 0.5)) { context in
                let left = max(0, Int(run.cooldownEndsAt.timeIntervalSince(context.date).rounded(.up)))
                Button {
                    Task { await run.decide(.buy, data: data, revisitMinutes: remote.revisitMinutes) }
                } label: {
                    Text(left > 0 ? "Buy anyway (\(left) s)" : "Buy anyway").monospacedDigit()
                }
                .buttonStyle(SecondaryButtonStyle())
                .disabled(left > 0)
                .accessibilityHint(left > 0 ? "Available in \(left) seconds" : "")
            }
        }
    }

    // MARK: after deciding

    private var doneCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            if run.choice == .wait {
                Label(run.facts.map { "Held back \(Money.format(run.amount)) for \($0.goalName)" } ?? "Held back \(Money.format(run.amount))", systemImage: "leaf")
                    .font(.headline)
                    .foregroundStyle(Palette.accentText)
                Text("It’s in Activity as Waiting. If you still want it tomorrow, it’ll still be there.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.secondary)
                reminderStatus
            } else {
                Label("Went ahead", systemImage: "arrow.up.right")
                    .font(.headline)
                    .foregroundStyle(Palette.skyText)
                Text("It’s in Activity as Went ahead.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.secondary)
                if let link = run.link {
                    Button("Open the store") { openURL(link) }.buttonStyle(SecondaryButtonStyle())
                }
            }
            saveStatus
            Button("Check another purchase", action: onDone).buttonStyle(PrimaryButtonStyle())
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    @ViewBuilder
    private var reminderStatus: some View {
        switch run.reminder {
        case .scheduled(let date)?:
            Label("TradeOff will ask “Still want it?” \(date.formatted(.relative(presentation: .named))) (\(date.formatted(date: .omitted, time: .shortened))).", systemImage: "bell")
                .font(.footnote)
                .foregroundStyle(Palette.secondary)
                .fixedSize(horizontal: false, vertical: true)
        case .notAllowed?:
            Label("Turn on notifications for TradeOff in Settings to get a “Still want it?” reminder.", systemImage: "bell.slash")
                .font(.footnote)
                .foregroundStyle(Palette.tertiary)
                .fixedSize(horizontal: false, vertical: true)
        case nil:
            EmptyView()
        }
    }

    @ViewBuilder
    private var saveStatus: some View {
        switch run.saving {
        case .idle, .saving:
            Label("Saving…", systemImage: "arrow.triangle.2.circlepath").font(.footnote).foregroundStyle(Palette.tertiary)
        case .finished(.saved):
            Label("Saved. It shows on the dashboard too.", systemImage: "checkmark.circle").font(.footnote).foregroundStyle(Palette.accentText)
        case .finished(.queued):
            Label("Saved on this iPhone. It syncs when you’re back online.", systemImage: "icloud.and.arrow.up").font(.footnote).foregroundStyle(Palette.secondary)
        case .finished(.signedOut):
            Label("Not saved: you’re signed out.", systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.warn)
        case .finished(.failed(let message)):
            VStack(alignment: .leading, spacing: 6) {
                Label("Not saved. \(message)", systemImage: "exclamationmark.circle").font(.footnote).foregroundStyle(Palette.danger)
                Button("Try again") { Task { await run.save(data: data, revisitMinutes: remote.revisitMinutes) } }.font(.footnote.weight(.semibold)).foregroundStyle(Palette.accentText)
            }
        }
    }
}

/// The AI's two sentences, with the route badge, "Facts verified", latency and privacy note.
struct EngineResultCard: View {
    let result: EngineResult
    @State private var showDetails = false

    var body: some View {
        let onDevice = result.route == .onDevice
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Pill(text: onDevice ? "On-device · Apple Intelligence" : "Cloud · Server Prompt Template",
                     foreground: onDevice ? Palette.accentText : Palette.indigoText,
                     background: onDevice ? Palette.accentSoft : Palette.indigoSoft)
                Pill(text: result.validated ? "Facts verified ✓" : "Sentence from the facts",
                     foreground: result.validated ? Palette.accentText : Palette.amberText,
                     background: result.validated ? Palette.accentSoft : Palette.amberSoft)
            }
            Text(result.message).font(.body).foregroundStyle(Palette.text).fixedSize(horizontal: false, vertical: true)
            if onDevice {
                Label("Nothing left this iPhone.", systemImage: "lock").font(.caption).foregroundStyle(Palette.accentText)
            } else if let sent = result.sentToCloud {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(sent, id: \.key) { entry in
                            HStack(alignment: .firstTextBaseline) {
                                Text(entry.key).foregroundStyle(Palette.tertiary)
                                Spacer()
                                Text(entry.value).foregroundStyle(Palette.secondary).multilineTextAlignment(.trailing)
                            }
                            .font(.caption.monospaced())
                        }
                    }
                    .padding(.top, 6)
                } label: {
                    Text("Only these \(sent.count) values were sent to the cloud, including your goal’s name.")
                        .font(.caption)
                        .foregroundStyle(Palette.secondary)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .tint(Palette.tertiary)
            }
            DisclosureGroup(isExpanded: $showDetails) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Answered in \(result.latencyMs.formatted()) ms.").monospacedDigit()
                    if !result.validated {
                        Text("The AI’s wording didn’t match the numbers, so TradeOff wrote this from the facts.")
                    }
                    if let reason = result.fallbackReason { Text("Why the cloud: \(reason)") }
                    if let template = result.templateId { Text("Template: \(template)") }
                }
                .font(.caption)
                .foregroundStyle(Palette.tertiary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 4)
            } label: {
                Text("Details · \(result.latencyMs.formatted()) ms").font(.caption).foregroundStyle(Palette.tertiary)
            }
            .tint(Palette.tertiary)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}
