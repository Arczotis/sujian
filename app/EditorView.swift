import AppKit
import WebKit
import UniformTypeIdentifiers

/// 系统 WebKit 承载的编辑器。启动时先行创建一个，与应用自身的初始化并行，缩短首屏等待。
final class EditorView: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private static var spare: EditorView?
    static func warmUp() { if spare == nil { spare = EditorView() } }
    static func take() -> EditorView {
        defer { spare = nil }
        return spare ?? EditorView()
    }

    let web: WebView
    private weak var doc: Document?
    private var ready = false

    override init() {
        let c = WKWebViewConfiguration(), h = SchemeHandler()
        c.setURLSchemeHandler(h, forURLScheme: "sujian")
        c.setURLSchemeHandler(h, forURLScheme: "mdfile")
        c.websiteDataStore = .nonPersistent()
        c.suppressesIncrementalRendering = false
        c.preferences.isTextInteractionEnabled = true
        #if SJTEST
        c.preferences.setValue(true, forKey: "developerExtrasEnabled")
        #endif
        web = WebView(frame: NSRect(x: 0, y: 0, width: 900, height: 832), configuration: c)
        super.init()
        c.userContentController.add(WeakHandler(self), name: "sj")
        web.setValue(false, forKey: "drawsBackground")
        #if SJTEST
        web.setValue(false, forKey: "windowOcclusionDetectionEnabled")   // 被别的窗口挡住时也照常绘制
        #endif
        web.navigationDelegate = self; web.uiDelegate = self
        web.allowsMagnification = false; web.allowsBackForwardNavigationGestures = false
        web.load(URLRequest(url: URL(string: "sujian://app/index.html")!))
    }

    func attach(_ d: Document) { doc = d; if ready { push() } }
    private func push() {
        guard let doc else { return }
        web.callAsyncJavaScript("SJ.load(o)", arguments: ["o": [
            "text": doc.text, "dir": doc.directory as Any? ?? NSNull(), "face": Prefs.face, "size": Prefs.size, "outline": Prefs.outline,
        ] as [String: Any]], in: nil, in: .page) { _ in }
    }
    private func call(_ js: String, _ args: [String: Any] = [:]) { if ready { web.callAsyncJavaScript(js, arguments: args, in: nil, in: .page) { _ in } } }
    func reload(_ t: String) { call("SJ.reload(t)", ["t": t]) }
    func setDir(_ p: String?) { call("SJ.setDir(p)", ["p": p as Any? ?? NSNull()]) }
    func restyle() { call("SJ.style(o)", ["o": ["face": Prefs.face, "size": Prefs.size] as [String: Any]]) }
    func command(_ n: String) { call("SJ.cmd(n)", ["n": n]) }
    func insertImage(_ p: String, alt: String) { call("SJ.insertImage(p, a)", ["p": p, "a": alt]) }

    func fetchText(_ done: @escaping (String?) -> Void) {
        guard ready else { return done(nil) }
        var finished = false
        let finish: (String?) -> Void = { if !finished { finished = true; done($0) } }
        web.evaluateJavaScript("SJ.text()") { r, _ in finish(r as? String) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { finish(nil) }   // 页面无响应时用最近一次同步的全文
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard let b = m.body as? [String: Any], let t = b["t"] as? String else { return }
        switch t {
        case "ready":
            #if SJTEST
            TestBridge.mark("ready")
            #endif
            ready = true; push()
        case "shown":
            #if SJTEST
            TestBridge.shown()
            #endif
            break
        case "change": doc?.edited(b["text"] as? String)
        case "text": if let s = b["text"] as? String { doc?.synced(s) }
        case "open": if let h = b["href"] as? String { doc?.open(link: h) }
        case "copy": if let s = b["text"] as? String { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(s, forType: .string) }
        case "outline": Prefs.outline = b["on"] as? Bool ?? false
        case "source": doc?.sourceMode = b["on"] as? Bool ?? false
        case "image": if let s = b["data"] as? String, let d = Data(base64Encoded: s) { doc?.storeImage(d, type: b["type"] as? String ?? "", name: b["name"] as? String ?? "") }
        case "tableMenu": tableMenu(header: b["header"] as? Bool ?? false, single: b["single"] as? Bool ?? false)
        default: break
        }
    }

    private func tableMenu(header: Bool, single: Bool) {
        let m = NSMenu(); m.autoenablesItems = false
        let add = { (menu: NSMenu, title: String, op: String, on: Bool) in
            let i = NSMenuItem(title: title, action: #selector(self.tableOp(_:)), keyEquivalent: ""); i.target = self; i.representedObject = op; i.isEnabled = on; menu.addItem(i)
        }
        add(m, "在上方插入行", "row-above", !header); add(m, "在下方插入行", "row-below", true)
        add(m, "在左侧插入列", "col-left", true); add(m, "在右侧插入列", "col-right", true); m.addItem(.separator())
        let a = NSMenu(); a.autoenablesItems = false
        add(a, "左对齐", "align-left", true); add(a, "居中", "align-center", true); add(a, "右对齐", "align-right", true)
        let ai = NSMenuItem(title: "此列对齐", action: nil, keyEquivalent: ""); ai.submenu = a; m.addItem(ai); m.addItem(.separator())
        add(m, "删除行", "row-delete", !header); add(m, "删除列", "col-delete", !single); add(m, "删除表格", "delete", true)
        guard let w = web.window else { return }
        m.popUp(positioning: nil, at: web.convert(w.mouseLocationOutsideOfEventStream, from: nil), in: web)
    }
    @objc private func tableOp(_ s: NSMenuItem) { call("SJ.tableMenu(o)", ["o": s.representedObject!]) }

    // 页面只允许加载自身
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(a.request.url?.scheme == "sujian" ? .allow : .cancel)
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { ready = false; w.reload() }
}

private final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var t: EditorView?
    init(_ t: EditorView) { self.t = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { t?.userContentController(c, didReceive: m) }
}

final class WebView: WKWebView {
    #if SJTEST
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    #endif
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        let keep = ["Copy", "Cut", "Paste", "LookUp", "Translate", "Search", "Share", "Speech", "Services"]
        menu.items.removeAll { i in
            guard let id = i.identifier?.rawValue, id.hasPrefix("WKMenuItemIdentifier") else { return false }
            return !keep.contains { id.contains($0) }
        }
        while menu.items.last?.isSeparatorItem == true { menu.items.removeLast() }
        super.willOpenMenu(menu, with: event)
    }
}

/// sujian://app/… 读应用内资源；mdfile://local/… 读文档引用的本地图片（仅限图片类型）
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    private var live = Set<ObjectIdentifier>()
    private static let root = Bundle.main.resourceURL!.appendingPathComponent("web")
    private static let mime = ["html": "text/html", "js": "text/javascript", "css": "text/css", "woff2": "font/woff2"]

    func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!, id = ObjectIdentifier(task)
        live.insert(id)
        if url.scheme == "sujian" {
            let f = Self.root.appendingPathComponent(url.path).standardizedFileURL
            let ok = f.path.hasPrefix(Self.root.standardizedFileURL.path)
            return finish(task, ok ? try? Data(contentsOf: f, options: .mappedIfSafe) : nil, Self.mime[f.pathExtension] ?? "application/octet-stream")
        }
        let f = URL(fileURLWithPath: url.path)
        guard let type = UTType(filenameExtension: f.pathExtension.lowercased()), type.conforms(to: .image) else { return finish(task, nil, "") }
        DispatchQueue.global(qos: .userInitiated).async {
            let d = try? Data(contentsOf: f, options: .mappedIfSafe)
            DispatchQueue.main.async { if self.live.contains(id) { self.finish(task, d, type.preferredMIMEType ?? "image/png") } }
        }
    }
    private func finish(_ t: WKURLSchemeTask, _ d: Data?, _ mime: String) {
        live.remove(ObjectIdentifier(t))
        guard let d else { return t.didFailWithError(URLError(.fileDoesNotExist)) }
        t.didReceive(HTTPURLResponse(url: t.request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": mime + (mime.hasPrefix("text") ? "; charset=utf-8" : ""), "Content-Length": "\(d.count)", "Access-Control-Allow-Origin": "*",
        ])!)
        t.didReceive(d); t.didFinish()
    }
    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) { live.remove(ObjectIdentifier(t)) }
}
