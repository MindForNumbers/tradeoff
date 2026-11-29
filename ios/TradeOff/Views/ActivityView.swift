import SwiftUI

/// Activity: the newest checkout decisions, from the extension and this iPhone, with the
/// dashboard's wording (src/lib/format.js): Waiting, Went ahead, Bought, Changed your mind.
struct ActivityView: View {
    @Environment(UserData.self) private var data

    var body: some View {
        ZStack {
            Backdrop()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    PageHeader(title: "Activity", subtitle: "Your checkout decisions, newest first. The same list as the dashboard.")
                    TimelineView(.periodic(from: .now, by: 60)) { context in
                        content(now: context.date)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
        }
    }

    @ViewBuilder
    private func content(now: Date) -> some View {
        if !data.decisionsLoaded {
            VStack(spacing: 0) {
                ForEach(0..<4, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 8).fill(Palette.track).frame(height: 44).padding(.vertical, 8)
                }
            }
            .padding(16)
            .card()
        } else if data.decisions.isEmpty {
            Text("No decisions yet. Check a purchase on the Check tab, or at a store with the TradeOff extension; it shows up here.")
                .font(.subheadline)
                .foregroundStyle(Palette.secondary)
                .padding(20)
                .frame(maxWidth: .infinity)
                .card()
        } else {
            LazyVStack(spacing: 0) {
                ForEach(Array(data.decisions.enumerated()), id: \.element.id) { index, decision in
                    if index > 0 { Divider().overlay(Palette.border) }
                    DecisionRow(decision: decision, now: now)
                }
            }
            .padding(.horizontal, 16)
            .card()
            if data.decisions.count >= UserData.historyLimit {
                Text("Showing your newest \(UserData.historyLimit).")
                    .font(.caption)
                    .foregroundStyle(Palette.tertiary)
            }
        }
    }
}

private struct DecisionRow: View {
    @Environment(UserData.self) private var data
    let decision: Decision
    let now: Date
    @State private var saving = false
    @State private var problem: String?

    var body: some View {
        let status = decisionStatus(decision, now: now)
        VStack(alignment: .leading, spacing: 8) {
            row(StatusStyle(status))
            // "Went ahead" (Buy anyway, no order confirmed yet): settle it here, once.
            if status == .continued, decision.confirmed == nil {
                HStack(spacing: 8) {
                    Button("I bought it") { settle(true) }
                        .buttonStyle(ChipButtonStyle(tint: Palette.amberText, fill: Palette.amberSoft))
                    Button("I didn’t buy it") { settle(false) }
                        .buttonStyle(ChipButtonStyle(tint: Palette.tealText, fill: Palette.tealSoft))
                    if saving { ProgressView().controlSize(.small) }
                }
                .disabled(saving)
                if let problem {
                    Text(problem).font(.caption).foregroundStyle(Palette.danger)
                }
            }
        }
        .padding(.vertical, 12)
    }

    private func settle(_ bought: Bool) {
        saving = true
        problem = nil
        Task {
            let outcome = await data.confirmDecision(decision, bought: bought)
            saving = false
            if case .failed(let message) = outcome { problem = "Not saved. \(message)" }
            if case .signedOut = outcome { problem = "Not saved: you’re signed out." }
        }
    }

    private func row(_ status: StatusStyle) -> some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(decision.itemName.isEmpty ? "A purchase" : decision.itemName)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.text)
                    .lineLimit(1)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(Palette.tertiary)
                    .lineLimit(1)
                HStack(spacing: 6) {
                    RouteBadge(route: decision.route)
                    Text(relativeTime(decision.createdAt, now: now)).font(.caption2).foregroundStyle(Palette.tertiary)
                }
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                Text(Money.format(decision.amount)).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(Palette.text)
                Pill(text: status.label, foreground: status.foreground, background: status.background)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint(status.hint)
    }

    private var detail: String {
        let parts = [decision.store, decision.goalName.map { "Goal: \($0)" }].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? "No goal" : parts.joined(separator: " · ")
    }
}

/// STATUS_UI: the glossary's words for each decision status.
struct StatusStyle {
    let label: String
    let hint: String
    let foreground: Color
    let background: Color

    init(_ status: DecisionStatus) {
        switch status {
        case .saved:
            (label, hint, foreground, background) = ("Waiting", "“Wait 24 hours”: held back, not bought", Palette.accentText, Palette.accentSoft)
        case .bought:
            (label, hint, foreground, background) = ("Bought", "The order was confirmed", Palette.amberText, Palette.amberSoft)
        case .continued:
            (label, hint, foreground, background) = ("Went ahead", "“Buy anyway”: waiting up to 24 hours for an order confirmation", Palette.skyText, Palette.skySoft)
        case .didntBuy:
            (label, hint, foreground, background) = ("Changed your mind", "Went ahead, but no order confirmation within 24 hours", Palette.tealText, Palette.tealSoft)
        }
    }
}

/// ROUTE_UI: which reality check the user had when they chose.
struct RouteBadge: View {
    let route: String

    var body: some View {
        let (label, color): (String, Color) = switch route {
        case "on-device": ("On-device", Palette.accentText)
        case "cloud": ("Cloud", Palette.skyText)
        case "pending": ("Before AI", Palette.secondary)
        default: ("Fallback", Palette.amberText)
        }
        Text(label)
            .font(.caption2.weight(.medium))
            .foregroundStyle(color)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .overlay(Capsule().strokeBorder(color.opacity(0.35)))
    }
}

/// A small rounded action ("I bought it").
struct ChipButtonStyle: ButtonStyle {
    let tint: Color
    let fill: Color

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.caption.weight(.semibold))
            .foregroundStyle(tint)
            .padding(.horizontal, 12)
            .frame(minHeight: 32)
            .background(fill.opacity(configuration.isPressed ? 0.6 : 1), in: .capsule)
            .contentShape(.capsule)
    }
}

struct Pill: View {
    let text: String
    let foreground: Color
    let background: Color

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(foreground)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(background, in: .capsule)
    }
}

/// A tab's title and one line about it.
struct PageHeader: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 10) {
                LogoMark(size: 30)
                Text(title).font(.title.weight(.semibold)).foregroundStyle(Palette.text)
            }
            Text(subtitle).font(.subheadline).foregroundStyle(Palette.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.top, 8)
    }
}

/// "just now", "5 minutes ago", "yesterday" (relativeTime, numeric: auto).
func relativeTime(_ date: Date?, now: Date) -> String {
    guard let date else { return "just now" }
    let seconds = date.timeIntervalSince(now)
    if abs(seconds) < 45 { return "just now" }
    let units: [(Calendar.Component, Double)] = [(.year, 365 * 86_400), (.month, 30 * 86_400), (.weekOfYear, 7 * 86_400), (.day, 86_400), (.hour, 3600), (.minute, 60)]
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = Locale(identifier: "en_US")
    formatter.dateTimeStyle = .named
    for (unit, size) in units where abs(seconds) >= size || unit == .minute {
        var parts = DateComponents()
        parts.setValue(Int((seconds / size).rounded()), for: unit)
        return formatter.localizedString(from: parts)
    }
    return "just now"
}
