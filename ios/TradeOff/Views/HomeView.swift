import SwiftUI

/// Home: the greeting and goal-runway line, the numbers (monthly savings, calm streak, goal
/// progress) and your goals, live from Firestore. Matches the dashboard's Home.
struct HomeView: View {
    @Environment(Session.self) private var session
    @Environment(UserData.self) private var data
    @Environment(AppRouter.self) private var router
    @AppStorage("theme") private var storedTheme = ThemePreference.system.rawValue
    let name: String?
    let onTheme: (ThemePreference) -> Void

    var body: some View {
        ZStack {
            Backdrop()
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    header
                    greeting
                    if let message = data.errorMessage {
                        Text(message)
                            .font(.footnote)
                            .foregroundStyle(Palette.danger)
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .card(radius: 14)
                    }
                    alwaysOnCard
                    numbers
                    WrappedCard()
                    goalsSection
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
        }
    }

    // MARK: header

    private var header: some View {
        HStack(spacing: 10) {
            LogoMark(size: 34)
            Text("TradeOff").font(.headline).foregroundStyle(Palette.text)
            Spacer()
            if data.decisionsLoaded, data.streak.started {
                Label(data.streak.title, systemImage: "leaf")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(Palette.accentText)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(Palette.accentSoft, in: .capsule)
                    .lineLimit(1)
            }
            accountMenu
        }
        .padding(.top, 8)
    }

    private var accountMenu: some View {
        Menu {
            if let name { Text(name) }
            Picker("Appearance", selection: Binding(get: { ThemePreference(rawValue: storedTheme) ?? .system }, set: onTheme)) {
                ForEach(ThemePreference.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.menu)
            Button("Make TradeOff always on", systemImage: "bolt.shield") { router.showAlwaysOn = true }
            Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) { session.signOut() }
        } label: {
            Text(initials)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Palette.secondary)
                .frame(width: 36, height: 36)
                .background(Palette.inset, in: .circle)
                .overlay(Circle().strokeBorder(Palette.border, lineWidth: 2))
        }
        .accessibilityLabel("Account menu")
    }

    private var initials: String {
        let parts = (name ?? "?").split(separator: " ").prefix(2)
        return parts.compactMap { $0.first.map(String.init) }.joined().uppercased()
    }

    // MARK: always on

    private var alwaysOnCard: some View {
        Button {
            router.showAlwaysOn = true
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "bolt.shield.fill").font(.title2).foregroundStyle(Palette.accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Make TradeOff always on").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
                    Text("See your goal when you open Amazon, Instagram, TikTok or Shop.")
                        .font(.caption)
                        .foregroundStyle(Palette.secondary)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.tertiary)
            }
            .padding(14)
            .card(radius: 16)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("home.alwaysOn")
    }

    // MARK: greeting

    private var greeting: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(greetingText).font(.subheadline).foregroundStyle(Palette.secondary)
            Group {
                if data.goalsLoaded {
                    Text(goalRunway(goals: data.goals, monthlySavings: data.monthlySavings))
                } else {
                    Text("Loading your goals…").redacted(reason: .placeholder)
                }
            }
            .font(.title2.weight(.semibold))
            .foregroundStyle(Palette.text)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var greetingText: String {
        let hour = Calendar.current.component(.hour, from: Date())
        let part = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
        let first = name?.split(separator: " ").first.map(String.init)
        return first.map { "\(part), \($0)." } ?? "\(part)."
    }

    // MARK: numbers

    private var numbers: some View {
        let totalTarget = data.goals.reduce(0) { $0 + max(0, $1.target) }
        let totalSaved = data.goals.reduce(0) { $0 + max(0, $1.current) }
        let pct = totalTarget > 0 ? min(100, totalSaved / totalTarget * 100) : 0
        return LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible(), spacing: 12)], spacing: 12) {
            Tile(
                label: "Monthly savings",
                value: Money.short(data.monthlySavings ?? Money.defaultMonthlySavings),
                note: data.monthlySavings == nil ? "The default until you set yours" : "Set in the dashboard",
                accent: true
            )
            Tile(
                label: "Calm streak",
                value: data.decisionsLoaded ? "\(data.streak.current) \(data.streak.current == 1 ? "day" : "days")" : "–",
                note: data.decisionsLoaded ? (data.streak.started ? (data.streak.bestText.isEmpty ? "No high-impulse purchases" : data.streak.bestText) : "Starts with your first checkout") : " "
            )
            Tile(label: "Goal progress", value: "\(Int(pct.rounded()))%", note: totalTarget > 0 ? "\(Money.format(totalSaved)) of \(Money.format(totalTarget))" : "No goals yet")
            Tile(label: "Goals", value: "\(data.goals.count)", note: data.goals.isEmpty ? "Add one in the dashboard" : "Synced with the dashboard")
        }
    }

    // MARK: goals

    private var goalsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your goals").font(.headline).foregroundStyle(Palette.text)
            if !data.goalsLoaded {
                ForEach(0..<2, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 20).fill(Palette.track).frame(height: 96)
                }
            } else if data.goals.isEmpty {
                Text("No goals yet. Add what you’re saving for in the TradeOff dashboard; it shows up here.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.secondary)
                    .padding(20)
                    .frame(maxWidth: .infinity)
                    .card()
            } else {
                ForEach(data.goals) { GoalCard(goal: $0, monthlySavings: data.monthlySavings) }
            }
        }
    }
}

private struct Tile: View {
    let label: String
    let value: String
    let note: String
    var accent = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption.weight(.medium)).foregroundStyle(Palette.secondary)
            Text(value).font(.title2.weight(.semibold)).monospacedDigit().foregroundStyle(Palette.text).lineLimit(1).minimumScaleFactor(0.7)
            Text(note).font(.caption2).foregroundStyle(Palette.tertiary).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 92, alignment: .topLeading)
        .padding(14)
        .background {
            if accent {
                RoundedRectangle(cornerRadius: 18).fill(LinearGradient(colors: [Palette.accentSoft, .clear], startPoint: .topLeading, endPoint: .bottomTrailing))
            }
        }
        .card(radius: 18)
        .accessibilityElement(children: .combine)
    }
}

private struct GoalCard: View {
    let goal: Goal
    let monthlySavings: Double?

    private var typeLabel: String {
        ["savings": "Savings", "trip": "Trip", "investment": "Investment"][goal.type] ?? "Goal"
    }

    private var timeLeft: String {
        guard goal.needed > 0 else { return "Fully funded" }
        let monthly = (monthlySavings ?? 0) > 0 ? monthlySavings! : Money.defaultMonthlySavings
        return "\(formatDuration(days: goal.needed / monthly * Money.daysPerMonth).capitalizedFirst) at \(Money.short(monthly)) a month"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(goal.name).font(.body.weight(.medium)).foregroundStyle(Palette.text).lineLimit(2)
                Spacer()
                Text(typeLabel)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(Palette.accentText)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Palette.accentSoft, in: .capsule)
            }
            ProgressBar(value: goal.progress)
                .accessibilityLabel("\(goal.name) progress")
                .accessibilityValue("\(Int((goal.progress * 100).rounded())) percent")
            HStack {
                Text("\(Money.format(goal.current)) of \(Money.format(goal.target))").monospacedDigit()
                Spacer()
                Text("\(Int((goal.progress * 100).rounded()))%").monospacedDigit()
            }
            .font(.caption)
            .foregroundStyle(Palette.secondary)
            Text(goal.needed > 0 ? "Still needs \(Money.format(goal.needed)) · \(timeLeft)" : timeLeft)
                .font(.caption)
                .foregroundStyle(Palette.tertiary)
        }
        .padding(16)
        .card()
    }
}

private struct ProgressBar: View {
    let value: Double

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.track)
                Capsule()
                    .fill(LinearGradient(colors: [Palette.barStart, Palette.barEnd], startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(0, geo.size.width * value))
            }
        }
        .frame(height: 8)
    }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

#Preview("Home") {
    HomeView(name: "Ana Rivera", onTheme: { _ in })
        .environment(PreviewSupport.session)
        .environment(UserData())
        .environment(AppRouter())
}
