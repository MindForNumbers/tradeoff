import SwiftUI

/// Wrapped on Home: this week's or this month's checkouts (computeStats, the dashboard's
/// numbers) and a written summary: on-device first, else the wrapped_template_id template,
/// else built in code.
struct WrappedCard: View {
    @Environment(UserData.self) private var data
    @Environment(RemoteSettings.self) private var remote
    @State private var period: Period = .week
    @State private var summary: WrappedResult?
    @State private var summaryKey = ""

    var body: some View {
        let stats = computeStats(data.decisions, period: period, now: Date())
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Wrapped").font(.headline).foregroundStyle(Palette.text)
                Spacer()
                Picker("Wrapped period", selection: $period) {
                    Text("Week").tag(Period.week)
                    Text("Month").tag(Period.month)
                }
                .pickerStyle(.segmented)
                .frame(width: 150)
            }
            if !data.decisionsLoaded {
                RoundedRectangle(cornerRadius: 10).fill(Palette.track).frame(height: 80)
            } else if stats.decisions == 0 {
                Text("Nothing to wrap yet this \(period.rawValue). Your checkouts show up here.")
                    .font(.subheadline).foregroundStyle(Palette.secondary)
            } else {
                numbers(stats)
                details(stats)
                summarySection(stats)
            }
        }
        .padding(16)
        .card()
        .task(id: key(stats)) { await summarize(stats) }
    }

    private func numbers(_ s: WrappedStats) -> some View {
        HStack(alignment: .top, spacing: 12) {
            stat(Money.short(s.savedAmount), "held back on \(plural(s.savedCount, "wait"))", accent: true)
            stat("\(s.decisions)", s.decisions == 1 ? "checkout paused" : "checkouts paused")
            stat("\(s.streak.current)", s.streak.current == 1 ? "calm day" : "calm days")
        }
    }

    private func stat(_ value: String, _ label: String, accent: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value).font(.title3.weight(.semibold)).monospacedDigit().foregroundStyle(accent ? Palette.accentText : Palette.text)
                .lineLimit(1).minimumScaleFactor(0.7)
            Text(label).font(.caption2).foregroundStyle(Palette.tertiary).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func details(_ s: WrappedStats) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                if s.outcomes.bought > 0 { Pill(text: "Bought \(s.outcomes.bought)", foreground: Palette.amberText, background: Palette.amberSoft) }
                if s.outcomes.continued > 0 { Pill(text: "Went ahead \(s.outcomes.continued)", foreground: Palette.skyText, background: Palette.skySoft) }
                if s.outcomes.didntBuy > 0 { Pill(text: "Changed your mind \(s.outcomes.didntBuy)", foreground: Palette.tealText, background: Palette.tealSoft) }
            }
            if !s.topStores.isEmpty {
                line("Top stores", s.topStores.map { "\($0.store) (\($0.count))" }.joined(separator: ", "))
            }
            if let band = HourBand.all.first(where: { $0.id == s.riskBand }) {
                line("Closest calls", "\(band.label) (\(band.hours))\(s.riskDay.map { ", \($0)" } ?? "")")
            }
            if let top = s.topIntent { line("Tagged most", Intents.label(top)) }
            line("Average impulse", s.impulseAverage?.capitalized ?? "not enough yet")
        }
    }

    private func line(_ label: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(label).font(.caption).foregroundStyle(Palette.tertiary).frame(width: 110, alignment: .leading)
            Text(value).font(.caption.weight(.medium)).foregroundStyle(Palette.secondary).fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    private func summarySection(_ s: WrappedStats) -> some View {
        if !s.enough {
            Text("Your written summary appears after \(WrappedStats.minDecisionsForSummary) checkouts this \(s.period.rawValue) (\(s.decisions) so far).")
                .font(.caption).foregroundStyle(Palette.tertiary)
        } else if let summary, summaryKey == key(s) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    switch summary.route {
                    case "on-device": Pill(text: "On-device · Apple Intelligence", foreground: Palette.accentText, background: Palette.accentSoft)
                    case "cloud": Pill(text: "Cloud · Server Prompt Template", foreground: Palette.indigoText, background: Palette.indigoSoft)
                    default: Pill(text: "Written from your stats", foreground: Palette.secondary, background: Palette.track)
                    }
                    if summary.validated { Pill(text: "Numbers checked ✓", foreground: Palette.accentText, background: Palette.accentSoft) }
                }
                Text(summary.text).font(.subheadline).foregroundStyle(Palette.text).fixedSize(horizontal: false, vertical: true)
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 3) {
                        if let sent = summary.sentToCloud {
                            Text("Only these \(sent.count) values were sent to the cloud: totals, counts and labels.").font(.caption).foregroundStyle(Palette.secondary)
                            ForEach(sent, id: \.key) { item in
                                HStack {
                                    Text(item.key).foregroundStyle(Palette.tertiary)
                                    Spacer()
                                    Text(item.value).foregroundStyle(Palette.secondary)
                                }
                                .font(.caption2.monospaced())
                            }
                        } else {
                            Text("Nothing left this iPhone.").font(.caption).foregroundStyle(Palette.accentText)
                        }
                        if let reason = summary.reason { Text(reason).font(.caption2).foregroundStyle(Palette.tertiary) }
                        Text("Answered in \(summary.latencyMs.formatted()) ms.").font(.caption2).foregroundStyle(Palette.tertiary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 4)
                } label: {
                    Text("What left this iPhone").font(.caption).foregroundStyle(Palette.secondary)
                }
                .tint(Palette.tertiary)
            }
        } else {
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Writing your summary…").font(.caption).foregroundStyle(Palette.tertiary)
            }
        }
    }

    /// The summary is written again only when the numbers change.
    private func key(_ s: WrappedStats) -> String {
        "\(s.period.rawValue)|\(s.decisions)|\(s.savedCount)|\(s.outcomes.bought)|\(s.outcomes.didntBuy)|\(s.streak.current)"
    }

    private func summarize(_ s: WrappedStats) async {
        guard data.decisionsLoaded, s.enough, summaryKey != key(s) else { return }
        await remote.load()
        let result = await WrappedEngine.run(s, settings: remote.engine)
        guard !Task.isCancelled else { return }
        summary = result
        summaryKey = key(s)
    }
}
