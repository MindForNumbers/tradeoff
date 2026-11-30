import AppIntents
import SwiftUI

/// "Make TradeOff always on": why a Shortcuts automation is needed, and the 4 steps to make one.
/// Reachable from Home and the account menu.
struct AlwaysOnView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(UserData.self) private var data

    var body: some View {
        NavigationStack {
            ZStack {
                Backdrop()
                ScrollView {
                    VStack(alignment: .leading, spacing: 20) {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Make TradeOff always on")
                                .font(.title.weight(.bold))
                                .foregroundStyle(Palette.text)
                            Text("When you open a shopping app, TradeOff shows your goal for a moment, right over the app. One tap checks a purchase; one tap lets you browse.")
                                .font(.subheadline)
                                .foregroundStyle(Palette.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        preview
                        why
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Set it up once (about a minute)").font(.headline).foregroundStyle(Palette.text)
                            ForEach(Array(Self.steps.enumerated()), id: \.offset) { index, step in
                                StepCard(number: index + 1, step: step)
                            }
                        }
                        Button {
                            openURL(URL(string: "shortcuts://")!)
                        } label: {
                            Label("Open Shortcuts", systemImage: "square.stack.3d.up")
                        }
                        .buttonStyle(PrimaryButtonStyle())
                        .accessibilityIdentifier("alwaysOn.openShortcuts")
                        Text("TradeOff shows the card at most once per app every 30 minutes, and never when it’s TradeOff sending you back. The card’s text is made on this iPhone; opening an app sends nothing anywhere.")
                            .font(.caption)
                            .foregroundStyle(Palette.tertiary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(20)
                }
            }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("What you’ll see").font(.caption.weight(.semibold)).foregroundStyle(Palette.tertiary)
            RunwayCard(runway: RunwaySnapshot.make(goals: data.goals, monthlySavings: data.monthlySavings), app: .amazon, browsing: false)
                .allowsHitTesting(false)
                .background(Palette.card, in: .rect(cornerRadius: 22))
                .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(Palette.border))
        }
    }

    private var why: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "lock.shield").font(.title3).foregroundStyle(Palette.accent)
            VStack(alignment: .leading, spacing: 4) {
                Text("Why a shortcut?").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
                Text("iPhone doesn’t let apps watch which other apps you open, and that’s good for your privacy. A Shortcuts automation is your own rule: iPhone runs TradeOff Check when the app opens, and you can turn it off anytime.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(16)
        .card()
    }

    struct Step {
        var title: String
        var detail: String
        /// The little illustration: what the step's screen shows.
        var rows: [(symbol: String, text: String, highlighted: Bool)]
    }

    static let steps: [Step] = [
        Step(title: "Start a new automation",
             detail: "In Shortcuts, tap Automation at the bottom, then New Automation (or + at the top).",
             rows: [("square.stack.3d.up", "Shortcuts", false), ("clock.arrow.2.circlepath", "Automation", true), ("plus.circle.fill", "New Automation", true)]),
        Step(title: "Choose App",
             detail: "Scroll to App. Tap Choose, pick Amazon, Instagram, TikTok and Shop, and keep Is Opened ticked. Select Run Immediately, turn off Notify When Run, then tap Next.",
             rows: [("app.badge", "App", true), ("cart", "Amazon, Instagram, TikTok, Shop", false), ("bolt.fill", "Run Immediately", true)]),
        Step(title: "Add TradeOff Check",
             detail: "Tap New Blank Automation, then Add Action. Search for TradeOff and tap TradeOff Check.",
             rows: [("magnifyingglass", "TradeOff", false), ("checkmark.shield.fill", "TradeOff Check", true)]),
        Step(title: "Done, then try it",
             detail: "Tap Done. Open Amazon: your goal appears over it. Tip: one automation per app, with the app chosen in the action, lets TradeOff name it and keep a separate 30-minute pause for each.",
             rows: [("checkmark.circle.fill", "Done", true), ("cart", "Open Amazon", false)]),
    ]
}

private struct StepCard: View {
    let number: Int
    let step: AlwaysOnView.Step

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Text("\(number)")
                .font(.headline.monospacedDigit())
                .foregroundStyle(Palette.buttonText)
                .frame(width: 30, height: 30)
                .background(Palette.buttonFill, in: .circle)
            VStack(alignment: .leading, spacing: 8) {
                Text(step.title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
                Text(step.detail).font(.footnote).foregroundStyle(Palette.secondary).fixedSize(horizontal: false, vertical: true)
                // A sketch of the screen, so the step is easy to find.
                VStack(spacing: 0) {
                    ForEach(Array(step.rows.enumerated()), id: \.offset) { index, row in
                        HStack(spacing: 10) {
                            Image(systemName: row.symbol)
                                .frame(width: 20)
                                .foregroundStyle(row.highlighted ? Palette.accent : Palette.tertiary)
                            Text(row.text)
                                .font(.caption.weight(row.highlighted ? .semibold : .regular))
                                .foregroundStyle(row.highlighted ? Palette.text : Palette.secondary)
                                .lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(row.highlighted ? Palette.accentSoft : .clear)
                        if index < step.rows.count - 1 { Divider().overlay(Palette.border) }
                    }
                }
                .background(Palette.inset, in: .rect(cornerRadius: 10))
                .clipShape(.rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border))
                .accessibilityHidden(true)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }
}

#Preview("Always on") {
    AlwaysOnView().environment(UserData())
}
