import SwiftUI
import UIKit

/// System (the default) / Light / Dark: the same setting as the dashboard and the extension
/// (users/{uid}.theme), kept on the device too so it applies before sign-in.
nonisolated enum ThemePreference: String, CaseIterable, Identifiable, Sendable {
    case system, light, dark
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

/// TradeOff's design tokens, the same values as the web app (src/theme.css): dark is zinc-950
/// with emerald accents; light is a soft off-white page with white cards and darker greens, so
/// text keeps WCAG AA contrast.
///
/// nonisolated: SwiftUI resolves these colors on its async render thread
/// (com.apple.SwiftUI.AsyncRenderer), for example while a ProgressView animates. A trait provider
/// isolated to the main actor traps there (_dispatch_assert_queue_fail), so nothing here may be.
nonisolated enum Palette {
    static let page = dynamic(light: 0xF5F6F3, dark: 0x09090B)
    static let card = dynamic(light: 0xFFFFFF, dark: 0x141417)
    static let inset = dynamic(light: 0xF1F2EF, dark: 0x0E0E11)
    static let border = dynamic(light: 0x000000, lightAlpha: 0.10, dark: 0xFFFFFF, darkAlpha: 0.10)
    static let text = dynamic(light: 0x18181B, dark: 0xFFFFFF)
    static let secondary = dynamic(light: 0x3F3F46, dark: 0xA1A1AA)
    static let tertiary = dynamic(light: 0x52525B, dark: 0x878791)
    /// Accent for fills and icons.
    static let accent = dynamic(light: 0x047857, dark: 0x34D399)
    /// Accent for text and small labels (AA on cards and chips).
    static let accentText = dynamic(light: 0x065F46, dark: 0x6EE7B7)
    static let accentSoft = dynamic(light: 0x047857, lightAlpha: 0.12, dark: 0x10B981, darkAlpha: 0.15)
    static let glow = dynamic(light: 0x047857, lightAlpha: 0.14, dark: 0x10B981, darkAlpha: 0.18)
    static let barStart = dynamic(light: 0x047857, dark: 0x34D399)
    static let barEnd = dynamic(light: 0x0D9488, dark: 0x2DD4BF)
    static let track = dynamic(light: 0x000000, lightAlpha: 0.07, dark: 0xFFFFFF, darkAlpha: 0.06)
    static let warn = dynamic(light: 0x92400E, dark: 0xFCD34D)
    /// The main button: white on dark, near-black on light (as the dashboard's sign-in button).
    static let buttonFill = dynamic(light: 0x18181B, dark: 0xFFFFFF)
    static let buttonText = dynamic(light: 0xFFFFFF, dark: 0x18181B)
    static let danger = dynamic(light: 0x9F1239, dark: 0xFDA4AF)

    // Status pills and route badges, as the dashboard's (src/lib/format.js; light values from
    // src/theme.css): Waiting emerald, Bought amber, Went ahead sky, Changed your mind teal, Cloud indigo.
    static let amberText = dynamic(light: 0x92400E, dark: 0xFCD34D)
    static let amberSoft = dynamic(light: 0xD97706, lightAlpha: 0.15, dark: 0xF59E0B, darkAlpha: 0.15)
    static let skyText = dynamic(light: 0x075985, dark: 0x7DD3FC)
    static let skySoft = dynamic(light: 0x0284C7, lightAlpha: 0.10, dark: 0x0EA5E9, darkAlpha: 0.10)
    static let tealText = dynamic(light: 0x115E59, dark: 0x99F6E4)
    static let tealSoft = dynamic(light: 0x0D9488, lightAlpha: 0.15, dark: 0x14B8A6, darkAlpha: 0.15)
    static let indigoText = dynamic(light: 0x3730A3, dark: 0xA5B4FC)
    static let indigoSoft = dynamic(light: 0x4F46E5, lightAlpha: 0.12, dark: 0x6366F1, darkAlpha: 0.15)

    private static func dynamic(light: UInt32, lightAlpha: Double = 1, dark: UInt32, darkAlpha: Double = 1) -> Color {
        let lightColor = uiColor(light, lightAlpha)
        let darkColor = uiColor(dark, darkAlpha)
        // @Sendable: called by UIKit on whichever thread is rendering.
        return Color(uiColor: UIColor { @Sendable traits in
            traits.userInterfaceStyle == .dark ? darkColor : lightColor
        })
    }

    /// Every token, for the test that resolves them off the main thread.
    static var all: [Color] {
        [page, card, inset, border, text, secondary, tertiary, accent, accentText, accentSoft, glow, barStart, barEnd, track, warn,
         buttonFill, buttonText, danger, amberText, amberSoft, skyText, skySoft, tealText, tealSoft, indigoText, indigoSoft]
    }

    private static func uiColor(_ hex: UInt32, _ alpha: Double) -> UIColor {
        UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }
}

/// A card: the dashboard's rounded panel with a subtle border (and a soft shadow in light).
struct CardStyle: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    var radius: CGFloat = 20

    func body(content: Content) -> some View {
        content
            .background(Palette.card, in: .rect(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(Palette.border))
            .shadow(color: .black.opacity(scheme == .light ? 0.05 : 0), radius: 6, y: 2)
    }
}

extension View {
    func card(radius: CGFloat = 20) -> some View { modifier(CardStyle(radius: radius)) }
}

/// The page background: off-white or near-black, with the green glow at the top.
struct Backdrop: View {
    var body: some View {
        // The glow is an overlay, so its size never widens the layout.
        Palette.page
            .overlay(alignment: .top) {
                Ellipse()
                    .fill(Palette.glow)
                    .frame(width: 520, height: 320)
                    .blur(radius: 90)
                    .offset(y: -170)
                    .allowsHitTesting(false)
            }
            .clipped()
            .ignoresSafeArea()
    }
}

/// The TradeOff mark: the green gradient tile with the rising line.
struct LogoMark: View {
    var size: CGFloat = 36

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28)
            .fill(LinearGradient(colors: [Color(red: 0.204, green: 0.827, blue: 0.6), Color(red: 0.051, green: 0.58, blue: 0.533)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay {
                TrendLine()
                    .stroke(Color(red: 0.035, green: 0.035, blue: 0.043), style: StrokeStyle(lineWidth: size * 0.07, lineCap: .round, lineJoin: .round))
                    .frame(width: size * 0.56, height: size * 0.56)
            }
            .accessibilityHidden(true)
    }
}

/// The logo's line, drawn in the web logo's 24×24 coordinates: M4 17l5-5 4 4 7-8 and M15 8h5v5.
nonisolated private struct TrendLine: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        let p = { (x: CGFloat, y: CGFloat) in CGPoint(x: rect.minX + x * s, y: rect.minY + y * s) }
        var path = Path()
        path.move(to: p(4, 17))
        path.addLine(to: p(9, 12))
        path.addLine(to: p(13, 16))
        path.addLine(to: p(20, 8))
        path.move(to: p(15, 8))
        path.addLine(to: p(20, 8))
        path.addLine(to: p(20, 13))
        return path
    }
}
