import SwiftUI

/// Check: the checkout check on iPhone. Paste or share a product link (read on this iPhone), or
/// type the item, store and price; then the reality check and Wait 24 hours / Buy anyway.
struct CheckView: View {
    @Environment(UserData.self) private var data
    @Environment(AppRouter.self) private var router
    @Environment(RemoteSettings.self) private var remote

    @State private var linkText = ""
    @State private var item = ""
    @State private var store = ""
    @State private var priceText = ""
    @State private var goalId: String?
    @State private var reading = false
    @State private var readNote: ReadNote?
    @State private var readTask: Task<Void, Never>?
    @State private var run: CheckRun?
    @State private var fromReminder = false
    @State private var backFailed: String?
    @FocusState private var focus: Field?

    enum Field { case link, item, store, price }

    struct ReadNote: Equatable {
        enum Kind { case found, check, missing }
        var kind: Kind
        var text: String
    }

    private var goals: [Goal] { goalsToCompare(data.goals) }
    private var selectedGoal: Goal? { goals.first { $0.id == goalId } ?? goals.first }
    private var price: Double? { ProductPage.parsePrice(priceText).flatMap { $0 >= 0.01 ? $0 : nil } }
    private var link: URL? { URL(string: linkText.trimmingCharacters(in: .whitespacesAndNewlines)).flatMap(CheckLink.productLink) }

    var body: some View {
        ZStack {
            Backdrop()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    backToApp
                    if let run {
                        CheckRunView(run: run, onDone: reset)
                    } else {
                        PageHeader(title: "Check", subtitle: "Thinking of buying something? See what it costs your goals first.")
                        if fromReminder {
                            Label("You waited. Still want it? Check it again with today’s numbers.", systemImage: "bell")
                                .font(.footnote)
                                .foregroundStyle(Palette.accentText)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        linkCard
                        detailsCard
                        goalCard
                        checkButton
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .onAppear {
            takeIncomingLink()
            takePrefill()
        }
        .onChange(of: router.incomingLink) { takeIncomingLink() }
        .onChange(of: router.prefill) { takePrefill() }
    }

    // MARK: back to the shopping app

    /// "Back to Amazon" after "Check a purchase" on the always-on card. Opening the app gives it
    /// a launch pass, so the trigger that causes doesn't show the card again.
    @ViewBuilder
    private var backToApp: some View {
        if let app = router.cameFrom, let name = app.name, let url = app.openURL {
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    AlwaysOnStore().grantPass(app.rawValue)
                    Task {
                        // The async UIApplication.open answers on the main actor.
                        if await UIApplication.shared.open(url) { router.cameFrom = nil } else { backFailed = "Couldn’t open \(name). Swipe back to it from the bottom of the screen." }
                    }
                } label: {
                    Label("Back to \(name)", systemImage: "arrow.uturn.backward")
                        .font(.subheadline.weight(.medium))
                }
                .foregroundStyle(Palette.accentText)
                .accessibilityIdentifier("check.backToApp")
                if let backFailed {
                    Text(backFailed).font(.caption).foregroundStyle(Palette.tertiary)
                }
            }
            .padding(.top, 8)
        }
    }

    // MARK: link

    private var linkCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Product link").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
            HStack(spacing: 8) {
                TextField("https://…", text: $linkText)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .focused($focus, equals: .link)
                    .accessibilityIdentifier("check.link")
                    .onSubmit { readLink() }
                    .fieldStyle()
                PasteButton(payloadType: String.self, onPaste: onPaste)
                .labelStyle(.iconOnly)
                .buttonBorderShape(.roundedRectangle(radius: 10))
                .tint(Palette.accent)
            }
            Button {
                readLink()
            } label: {
                HStack(spacing: 8) {
                    if reading { ProgressView().tint(Palette.text) }
                    Text(reading ? "Reading the page on this iPhone…" : "Read the page")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(link == nil || reading)
            if let readNote {
                Label(readNote.text, systemImage: readNote.kind == .found ? "checkmark.circle" : readNote.kind == .check ? "sparkles" : "exclamationmark.circle")
                    .font(.footnote)
                    .foregroundStyle(readNote.kind == .missing ? Palette.warn : Palette.accentText)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text("Or share a product from Safari, Instagram or TikTok: tap Share, then TradeOff. The page is read on this iPhone and never sent to the cloud.")
                .font(.caption)
                .foregroundStyle(Palette.tertiary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .card()
    }

    // MARK: details

    private var detailsCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("What you’re buying").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
            labeled("Item") {
                TextField("For example, wireless earbuds", text: $item)
                    .focused($focus, equals: .item)
                    .accessibilityIdentifier("check.item")
                    .submitLabel(.next)
                    .onSubmit { focus = .store }
                    .fieldStyle()
            }
            labeled("Store") {
                TextField("For example, amazon.com", text: $store)
                    .textInputAutocapitalization(.never)
                    .focused($focus, equals: .store)
                    .submitLabel(.next)
                    .onSubmit { focus = .price }
                    .fieldStyle()
            }
            labeled("Price (US dollars)") {
                TextField("0.00", text: $priceText)
                    .keyboardType(.decimalPad)
                    .focused($focus, equals: .price)
                    .accessibilityIdentifier("check.price")
                    .fieldStyle()
            }
        }
        .padding(16)
        .card()
    }

    private func labeled(_ label: String, @ViewBuilder field: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption.weight(.medium)).foregroundStyle(Palette.secondary)
            field()
        }
    }

    // MARK: goal

    private var goalCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Compare with").font(.subheadline.weight(.semibold)).foregroundStyle(Palette.text)
            if !data.goalsLoaded {
                Text("Loading your goals…").font(.subheadline).foregroundStyle(Palette.secondary)
            } else if goals.isEmpty {
                Text("No unfinished goal yet. Add one in the TradeOff dashboard to see what a purchase costs it.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Picker("Goal", selection: Binding(get: { selectedGoal?.id }, set: { goalId = $0 })) {
                    ForEach(goals) { Text($0.name).tag(Optional($0.id)) }
                }
                .pickerStyle(.menu)
                .tint(Palette.accentText)
                .labelsHidden()
                let monthly = (data.monthlySavings ?? 0) > 0 ? data.monthlySavings! : Money.defaultMonthlySavings
                Text("At \(Money.short(monthly)) a month\(data.monthlySavings == nil ? " (the default until you set yours)" : "").")
                    .font(.caption)
                    .foregroundStyle(Palette.tertiary)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    private var checkButton: some View {
        Button("Check this purchase") { startCheck() }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(price == nil || reading)
            .accessibilityHint(price == nil ? "Enter the price first" : "")
    }

    // MARK: actions

    /// The paste button's action. SwiftUI calls it on whichever thread loaded the pasted text, so it
    /// is @Sendable: it only reads the text, then hops to the main actor (PasteInput).
    private var onPaste: @Sendable ([String]) -> Void {
        PasteInput.handler { text in
            linkText = text
            readLink()
        }
    }

    /// "Still want it" on a reminder: the same item, store, price and goal, ready to check again.
    private func takePrefill() {
        guard let prefill = router.prefill else { return }
        router.prefill = nil
        reset()
        item = prefill.itemName
        store = prefill.store
        priceText = String(format: "%.2f", prefill.amount)
        linkText = prefill.link?.absoluteString ?? ""
        if let goalId = prefill.goalId, goals.contains(where: { $0.id == goalId }) { self.goalId = goalId }
        fromReminder = true
    }

    private func takeIncomingLink() {
        guard let incoming = router.incomingLink else { return }
        router.incomingLink = nil
        reset()
        linkText = incoming.absoluteString
        readLink()
    }

    private func readLink() {
        guard let link, !reading else { return }
        focus = nil
        readNote = nil
        reading = true
        store = StoreName.forURL(link) // the recorded store name, as the extension names it
        readTask?.cancel()
        readTask = Task {
            defer { reading = false }
            let info: ProductInfo?
            do {
                info = try await ProductReader.read(link)
            } catch {
                readNote = ReadNote(kind: .missing, text: "Couldn’t open this page. Enter the item and price below.")
                focus = item.isEmpty ? .item : .price
                return
            }
            guard !Task.isCancelled else { return }
            apply(info)
            #if DEBUG
            // Screenshots: -TradeOffAutoCheck goes straight on to the check after reading.
            if ProcessInfo.processInfo.arguments.contains("-TradeOffAutoCheck") { startCheck() }
            #endif
        }
    }

    private func apply(_ info: ProductInfo?) {
        if let name = info?.name { item = name }
        if let value = info?.price { priceText = String(format: "%.2f", value) }
        switch (info?.source, info?.price) {
        case (.structuredData?, _?):
            if let currency = info?.currency, currency != "USD" {
                readNote = ReadNote(kind: .missing, text: "The page shows the price in \(currency). Enter it in US dollars.")
                priceText = ""
                focus = .price
            } else {
                readNote = ReadNote(kind: .found, text: "Found on the page. Check it and change anything that’s off.")
            }
        case (.onDeviceModel?, _?):
            readNote = ReadNote(kind: .check, text: "Read on this iPhone by Apple Intelligence. Check the price before you go on.")
        default:
            readNote = ReadNote(kind: .missing, text: "Couldn’t find the price on this page. What does it cost?")
            focus = .price
        }
    }

    private func startCheck() {
        guard let price else { return }
        focus = nil
        // The store as the extension names it: what was typed, or the link's domain; never a URL.
        let shownStore = StoreName.forCheck(typed: store, link: link)
        store = shownStore
        let next = CheckRun(amount: price, item: sanitizeText(item, max: 200), store: shownStore, link: link, goal: selectedGoal, data: data, boss: remote.boss)
        next.start(remote: remote, tone: data.tone)
        run = next
    }

    private func reset() {
        readTask?.cancel()
        run = nil
        linkText = ""
        item = ""
        store = ""
        priceText = ""
        readNote = nil
        reading = false
        fromReminder = false
        backFailed = nil
    }
}

// MARK: - Styles

private struct FieldStyle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.body)
            .foregroundStyle(Palette.text)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(Palette.inset, in: .rect(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.border))
    }
}

extension View {
    fileprivate func fieldStyle() -> some View { modifier(FieldStyle()) }
}

struct PrimaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(Palette.buttonText)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Palette.buttonFill.opacity(enabled ? (configuration.isPressed ? 0.85 : 1) : 0.35), in: .rect(cornerRadius: 14))
    }
}

struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Palette.text.opacity(enabled ? 1 : 0.4))
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Palette.inset.opacity(configuration.isPressed ? 0.6 : 1), in: .rect(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.border))
    }
}

#Preview("Check") {
    CheckView()
        .environment(UserData())
        .environment(AppRouter())
        .environment(RemoteSettings())
}
