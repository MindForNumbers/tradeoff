import Foundation

/// What the Check tab could read from a product page. Always shown as editable fields.
nonisolated struct ProductInfo: Equatable, Sendable {
    enum Source: String, Sendable {
        /// JSON-LD Product / Offer, or price meta tags (og:price, product:price, itemprop)
        case structuredData
        /// Apple's on-device model, from a few short snippets of the page
        case onDeviceModel
        /// Only the page title: no price was found
        case titleOnly
    }

    var name: String?
    var price: Double?
    /// ISO code when the page gave one ("USD", "EUR")
    var currency: String?
    var source: Source
}

/// Reads a product's name and price from page HTML, structured data first: JSON-LD
/// (schema.org Product with offers), then meta tags. Pure, so it's tested without a network.
nonisolated enum ProductPage {
    static func read(html: String) -> ProductInfo? {
        let meta = metaTags(html)
        let title = firstNonEmpty(meta["og:title"], meta["twitter:title"], pageTitle(html))
        if var product = jsonLDProduct(html) {
            if product.name == nil { product.name = title }
            if product.price != nil { return product }
        }
        let priceText = firstNonEmpty(meta["product:price:amount"], meta["og:price:amount"], meta["itemprop:price"], meta["price"])
        if let price = priceText.flatMap(parsePrice) {
            let currency = firstNonEmpty(meta["product:price:currency"], meta["og:price:currency"], meta["itemprop:pricecurrency"])
            return ProductInfo(name: clean(title), price: price, currency: currency?.uppercased(), source: .structuredData)
        }
        if let name = clean(title) { return ProductInfo(name: name, price: nil, currency: nil, source: .titleOnly) }
        return nil
    }

    // MARK: JSON-LD

    static func jsonLDProduct(_ html: String) -> ProductInfo? {
        let pattern = "<script[^>]*type\\s*=\\s*[\"']application/ld\\+json[\"'][^>]*>(.*?)</script>"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]) else { return nil }
        var found: ProductInfo?
        for match in regex.matches(in: html, range: NSRange(html.startIndex..., in: html)).prefix(20) {
            guard let range = Range(match.range(at: 1), in: html),
                  let data = String(html[range]).data(using: .utf8),
                  let json = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
            else { continue }
            for product in products(in: json, depth: 0) {
                let info = productInfo(product)
                if info.price != nil { return info }
                if found == nil { found = info }
            }
        }
        return found
    }

    private static func products(in json: Any, depth: Int) -> [[String: Any]] {
        guard depth < 6 else { return [] }
        if let list = json as? [Any] { return list.prefix(50).flatMap { products(in: $0, depth: depth + 1) } }
        guard let object = json as? [String: Any] else { return [] }
        var out: [[String: Any]] = []
        if isType(object["@type"], "Product") || isType(object["@type"], "ProductGroup") { out.append(object) }
        if let graph = object["@graph"] { out += products(in: graph, depth: depth + 1) }
        if let variants = object["hasVariant"] { out += products(in: variants, depth: depth + 1) }
        if let main = object["mainEntity"] { out += products(in: main, depth: depth + 1) }
        return out
    }

    private static func isType(_ value: Any?, _ type: String) -> Bool {
        if let s = value as? String { return s == type || s.hasSuffix("/\(type)") }
        if let list = value as? [Any] { return list.contains { isType($0, type) } }
        return false
    }

    private static func productInfo(_ product: [String: Any]) -> ProductInfo {
        let name = clean(product["name"] as? String)
        var price: Double?
        var currency: String?
        for offer in offers(product["offers"]) {
            let spec = (offer["priceSpecification"] as? [String: Any]) ?? ((offer["priceSpecification"] as? [Any])?.first as? [String: Any])
            let raw = offer["price"] ?? offer["lowPrice"] ?? spec?["price"]
            if let value = raw.flatMap(priceValue), value > 0 {
                price = value
                currency = ((offer["priceCurrency"] ?? spec?["priceCurrency"]) as? String)?.uppercased()
                break
            }
        }
        return ProductInfo(name: name, price: price, currency: currency, source: .structuredData)
    }

    private static func offers(_ value: Any?) -> [[String: Any]] {
        if let one = value as? [String: Any] {
            // An AggregateOffer may list its offers too.
            return [one] + offers(one["offers"])
        }
        if let list = value as? [Any] { return list.prefix(50).compactMap { $0 as? [String: Any] } }
        return []
    }

    private static func priceValue(_ raw: Any) -> Double? {
        if let n = raw as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() { return n.doubleValue.isFinite ? n.doubleValue : nil }
        if let s = raw as? String { return parsePrice(s) }
        return nil
    }

    // MARK: meta tags

    /// Meta tags by property / name / itemprop (lowercased; itemprop ones as "itemprop:x").
    static func metaTags(_ html: String) -> [String: String] {
        guard let tag = try? NSRegularExpression(pattern: "<meta\\b[^>]*>", options: [.caseInsensitive]),
              let attr = try? NSRegularExpression(pattern: "([a-zA-Z:-]+)\\s*=\\s*(\"([^\"]*)\"|'([^']*)')")
        else { return [:] }
        var out: [String: String] = [:]
        for m in tag.matches(in: html, range: NSRange(html.startIndex..., in: html)).prefix(400) {
            guard let r = Range(m.range, in: html) else { continue }
            let text = String(html[r])
            var attrs: [String: String] = [:]
            for a in attr.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let k = Range(a.range(at: 1), in: text) else { continue }
                let v = Range(a.range(at: 3), in: text) ?? Range(a.range(at: 4), in: text)
                attrs[text[k].lowercased()] = v.map { decodeEntities(String(text[$0])) } ?? ""
            }
            guard let content = attrs["content"] else { continue }
            let key = attrs["property"] ?? attrs["name"] ?? attrs["itemprop"].map { "itemprop:\($0)" }
            if let key, out[key.lowercased()] == nil { out[key.lowercased()] = content }
        }
        // <span itemprop="price" content="249.99">: microdata on any element.
        if out["itemprop:price"] == nil,
           let micro = try? NSRegularExpression(pattern: "itemprop\\s*=\\s*[\"']price[\"'][^>]*content\\s*=\\s*[\"']([^\"']+)[\"']", options: [.caseInsensitive]),
           let m = micro.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
           let r = Range(m.range(at: 1), in: html) {
            out["itemprop:price"] = String(html[r])
        }
        return out
    }

    static func pageTitle(_ html: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: "<title[^>]*>(.*?)</title>", options: [.caseInsensitive, .dotMatchesLineSeparators]),
              let m = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let r = Range(m.range(at: 1), in: html)
        else { return nil }
        // "Aurora Wireless Earbuds · Northwind Supply" → the product part.
        let title = decodeEntities(String(html[r]))
        let parts = title.components(separatedBy: [" · ", " | ", " – ", " — "].first { title.contains($0) } ?? "\u{0}")
        return parts.first
    }

    // MARK: prices and text

    /// "249.99", "$1,299.00", "1.299,00 €", "USD 45" → the amount; nil if there's no number.
    static func parsePrice(_ text: String) -> Double? {
        guard let r = text.range(of: "\\d[\\d.,\\s]*", options: .regularExpression) else { return nil }
        var digits = text[r].replacingOccurrences(of: " ", with: "").trimmingCharacters(in: CharacterSet(charactersIn: ".,"))
        let lastDot = digits.lastIndex(of: ".")
        let lastComma = digits.lastIndex(of: ",")
        if let comma = lastComma, lastDot.map({ comma > $0 }) ?? true,
           digits.distance(from: comma, to: digits.endIndex) == 3 {
            // A decimal comma ("1.299,00" or "45,00").
            digits = digits.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
        } else {
            digits = digits.replacingOccurrences(of: ",", with: "")
        }
        guard let value = Double(digits), value.isFinite, value > 0, value <= 1e9 else { return nil }
        return (value * 100).rounded() / 100
    }

    static func decodeEntities(_ text: String) -> String {
        var s = text
        for (entity, char) in [("&amp;", "&"), ("&quot;", "\""), ("&#39;", "'"), ("&#x27;", "'"), ("&apos;", "'"), ("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " ")] {
            s = s.replacingOccurrences(of: entity, with: char)
        }
        return s
    }

    private static func clean(_ text: String?) -> String? {
        let s = sanitizeText(text.map(decodeEntities), max: 200)
        return s.isEmpty ? nil : s
    }

    private static func firstNonEmpty(_ values: String?...) -> String? {
        values.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.first { !$0.isEmpty }
    }

    // MARK: snippets for the on-device model

    /// A few short pieces of the page's visible text for Apple's on-device model: the title and
    /// the lines around prices. At most 6 snippets and 1,200 characters.
    static func snippets(html: String) -> [String] {
        var text = html.replacingOccurrences(of: "<(script|style|noscript|svg)[^>]*>.*?</\\1>", with: " ", options: [.regularExpression, .caseInsensitive])
        text = text.replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
        text = decodeEntities(text).replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        var out: [String] = []
        if let title = pageTitle(html).flatMap(clean) { out.append("Title: \(title)") }
        let pattern = "[$€£]\\s?\\d|\\d[\\d.,]*\\s?(USD|EUR|GBP)"
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return out }
        let ns = text as NSString
        for m in regex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            let start = max(0, m.range.location - 80)
            let end = min(ns.length, m.range.location + 60)
            let piece = sanitizeText(ns.substring(with: NSRange(location: start, length: end - start)), max: 160)
            if !out.contains(piece) { out.append(piece) }
            if out.count >= 6 { break }
        }
        var total = 0
        return out.filter { total += $0.count; return total <= 1200 }
    }

    /// Every price-like amount in the snippets: a model's price is kept only if it's one of these.
    static func amounts(in snippets: [String]) -> Set<Int> {
        let text = snippets.joined(separator: " ")
        guard let regex = try? NSRegularExpression(pattern: "\\d[\\d.,]*") else { return [] }
        let ns = text as NSString
        return Set(regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap {
            parsePrice(ns.substring(with: $0.range)).map { Int(($0 * 100).rounded()) }
        })
    }
}
