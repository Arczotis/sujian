import AppKit
import UniformTypeIdentifiers

@objc(Document)
final class Document: NSDocument {
    private(set) var text = ""
    private var encoding = String.Encoding.utf8
    private var bom = false, crlf = false
    weak var editor: EditorView?
    var sourceMode = false

    override init() { super.init(); hasUndoManager = false }
    override class var autosavesInPlace: Bool { true }
    override class var preservesVersions: Bool { true }

    // MARK: 读
    override func read(from data: Data, ofType typeName: String) throws {
        let (s, enc, b) = try Self.decode(data)
        encoding = enc; bom = b
        crlf = s.utf8.withContiguousStorageIfAvailable { p in
            guard let i = p.firstIndex(of: 10) else { return false }
            return i > 0 && p[i - 1] == 13
        } ?? s.contains("\r\n")
        text = s
        editor?.reload(s)          // 复原版本 / 外部改动时，窗口已经在了
    }
    static func decode(_ d: Data) throws -> (String, String.Encoding, Bool) {
        if d.starts(with: [0xEF, 0xBB, 0xBF]), let s = String(data: d.dropFirst(3), encoding: .utf8) { return (s, .utf8, true) }
        if d.starts(with: [0xFF, 0xFE]) || d.starts(with: [0xFE, 0xFF]), let s = String(data: d, encoding: .utf16) {
            return (s, d.first == 0xFF ? .utf16LittleEndian : .utf16BigEndian, true)
        }
        if let s = String(data: d, encoding: .utf8) { return (s, .utf8, false) }
        let gb = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
        if let s = String(data: d, encoding: gb) { return (s, gb, false) }
        throw NSError(domain: NSCocoaErrorDomain, code: NSFileReadUnknownStringEncodingError)
    }

    // MARK: 写
    override func data(ofType typeName: String) throws -> Data {
        let s = crlf ? text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\n", with: "\r\n") : text
        guard let body = s.data(using: encoding) else {   // 旧编码装不下新字符（如 emoji）→ 改存 UTF-8
            encoding = .utf8; bom = false
            return Data(s.utf8)
        }
        guard bom else { return body }
        let mark: [UInt8] = encoding == .utf8 ? [0xEF, 0xBB, 0xBF] : encoding == .utf16LittleEndian ? [0xFF, 0xFE] : [0xFE, 0xFF]
        return Data(mark) + body
    }
    // 编辑器每次改动都会把全文推过来（超大文档略有延迟），所以落盘时绝不能再等网页回应：
    // NSDocument 的存储是串行活动，在活动内等待主线程回调会死锁。要补齐延迟，只能在活动开始之前。
    override func save(_ sender: Any?) { flush { super.save(sender) } }
    override func canClose(withDelegate d: Any, shouldClose sel: Selector?, contextInfo: UnsafeMutableRawPointer?) {
        flush { super.canClose(withDelegate: d, shouldClose: sel, contextInfo: contextInfo) }
    }
    func flush(_ then: @escaping () -> Void) {
        guard let editor, stale else { return then() }
        editor.fetchText { if let t = $0 { self.text = t; self.stale = false }; then() }
    }
    private var stale = false
    override func save(to url: URL, ofType type: String, for op: NSDocument.SaveOperationType, completionHandler done: @escaping (Error?) -> Void) {
        super.save(to: url, ofType: type, for: op) { err in
            self.editor?.setDir(self.fileURL?.deletingLastPathComponent().path)
            done(err)
        }
    }
    override func prepareSavePanel(_ p: NSSavePanel) -> Bool {
        p.allowsOtherFileTypes = true; p.isExtensionHidden = false; p.canSelectHiddenExtension = true
        if fileURL == nil, let line = text.split(separator: "\n").first(where: { $0.hasPrefix("#") }) {
            let name = line.drop { $0 == "#" || $0 == " " }.prefix(60).map { "/:*`[]".contains($0) ? " " : String($0) }.joined().trimmingCharacters(in: .whitespaces)
            if !name.isEmpty { p.nameFieldStringValue = name + ".md" }
        }
        return true
    }
    override func fileNameExtension(forType typeName: String, saveOperation: NSDocument.SaveOperationType) -> String? { "md" }

    func edited(_ t: String?) { stale = t == nil; if let t { text = t }; updateChangeCount(.changeDone) }
    func synced(_ t: String) { text = t; stale = false }

    // MARK: 外部改动
    override func presentedItemDidChange() {
        super.presentedItemDidChange()
        DispatchQueue.main.async { self.syncFromDisk() }
    }
    func syncFromDisk() {
        guard let url = fileURL, !isDocumentEdited,
              let m = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date,
              m != fileModificationDate, let d = try? Data(contentsOf: url) else { return }
        try? read(from: d, ofType: fileType ?? "")
        fileModificationDate = m
    }

    // MARK: 窗口
    override func makeWindowControllers() {
        let e = EditorView.take()
        editor = e
        let wc = WindowController(editor: e)
        addWindowController(wc)
        e.attach(self)
    }
    var directory: String? { fileURL?.deletingLastPathComponent().path }

    // MARK: 命令
    @objc func editorCommand(_ s: NSMenuItem) { if let n = s.representedObject as? String { editor?.command(n) } }
    @objc func reveal(_ s: Any?) { if let u = fileURL { NSWorkspace.shared.activateFileViewerSelecting([u]) } }
    override func validateMenuItem(_ i: NSMenuItem) -> Bool {
        if i.action == #selector(reveal(_:)) { return fileURL != nil }
        if i.action == #selector(editorCommand(_:)) {
            let n = i.representedObject as? String
            i.state = (n == "source" && sourceMode) || (n == "outline" && Prefs.outline) ? .on : .off
            return true
        }
        return super.validateMenuItem(i)
    }

    /// 粘贴 / 拖入的图片存到文档旁的 assets 文件夹
    func storeImage(_ data: Data, type: String, name: String) {
        guard let dir = fileURL?.deletingLastPathComponent() else {
            let a = NSAlert(); a.messageText = "请先存储文档"; a.informativeText = "图片会放进文档旁边的 assets 文件夹，需要先知道文档在哪里。"
            if let w = windowForSheet { a.beginSheetModal(for: w) } ; return
        }
        let ext = UTType(mimeType: type)?.preferredFilenameExtension ?? "png"
        let f = DateFormatter(); f.dateFormat = "yyyyMMdd-HHmmss"
        var stem = (name as NSString).deletingPathExtension
        if stem.isEmpty || stem == "image" { stem = "图片-" + f.string(from: Date()) }
        stem = stem.replacingOccurrences(of: "/", with: "-")
        let assets = dir.appendingPathComponent("assets")
        do {
            try FileManager.default.createDirectory(at: assets, withIntermediateDirectories: true)
            var url = assets.appendingPathComponent("\(stem).\(ext)"), n = 2
            while FileManager.default.fileExists(atPath: url.path) { url = assets.appendingPathComponent("\(stem)-\(n).\(ext)"); n += 1 }
            try data.write(to: url, options: .withoutOverwriting)
            editor?.insertImage("assets/" + url.lastPathComponent, alt: name.isEmpty || name.hasPrefix("image.") ? "" : stem)
        } catch { presentError(error) }
    }
    func open(link: String) {
        if let u = URL(string: link), let s = u.scheme?.lowercased(), ["http", "https", "mailto"].contains(s) { NSWorkspace.shared.open(u); return }
        var p = link.components(separatedBy: "#")[0]; p = p.removingPercentEncoding ?? p
        if p.hasPrefix("file://") { p = String(p.dropFirst(7)) }
        guard !p.isEmpty else { return }
        let url = p.hasPrefix("/") ? URL(fileURLWithPath: p) : URL(fileURLWithPath: p, relativeTo: fileURL?.deletingLastPathComponent()).standardizedFileURL
        guard FileManager.default.fileExists(atPath: url.path) else { NSSound.beep(); return }
        if ["md", "markdown", "mdown", "mkd", "txt"].contains(url.pathExtension.lowercased()) {
            NSDocumentController.shared.openDocument(withContentsOf: url, display: true) { _, _, _ in }
        } else { NSWorkspace.shared.activateFileViewerSelecting([url]) }   // 不直接运行文档里链接的本地文件
    }
}

final class WindowController: NSWindowController, NSWindowDelegate {
    static let paper = NSColor(name: nil) { a in
        a.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(srgbRed: 0x17 / 255, green: 0x19 / 255, blue: 0x1a / 255, alpha: 1)
            : NSColor(srgbRed: 0xfb / 255, green: 0xfc / 255, blue: 0xfc / 255, alpha: 1)
    }
    private let editor: EditorView      // 窗口持有编辑器，文档只弱引用
    init(editor: EditorView) {
        self.editor = editor
        let saved = NSSizeFromString(Prefs.d.string(forKey: "windowSize") ?? "")
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
        let size = saved.width > 300 ? NSSize(width: min(saved.width, screen.width), height: min(saved.height, screen.height)) : NSSize(width: min(900, screen.width), height: min(860, screen.height * 0.92))
        let w = AppWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init(window: w)
        w.titlebarAppearsTransparent = true
        w.titlebarSeparatorStyle = .none
        w.backgroundColor = Self.paper
        w.minSize = NSSize(width: 420, height: 320)
        w.isRestorable = false
        w.delegate = self
        w.contentView = editor.web
        w.initialFirstResponder = editor.web
        shouldCascadeWindows = false
        if let k = NSApp.orderedWindows.first(where: { $0.windowController is WindowController }) {
            w.setFrameTopLeftPoint(NSPoint(x: k.frame.minX + 26, y: k.frame.maxY - 26))
        } else { w.center() }

        let b = NSButton(image: NSImage(systemSymbolName: "list.bullet.indent", accessibilityDescription: "大纲")!.withSymbolConfiguration(.init(pointSize: 12, weight: .regular))!, target: self, action: #selector(toggleOutline))
        b.isBordered = false; b.contentTintColor = .tertiaryLabelColor; b.toolTip = "大纲 ⇧⌘L"
        b.frame = NSRect(x: 0, y: 0, width: 34, height: 28)
        let acc = NSTitlebarAccessoryViewController(); acc.view = b; acc.layoutAttribute = .trailing
        w.addTitlebarAccessoryViewController(acc)
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func toggleOutline() { (document as? Document)?.editor?.command("outline") }
    func windowDidEndLiveResize(_ n: Notification) { if let s = window?.contentView?.frame.size, window?.styleMask.contains(.fullScreen) == false { Prefs.d.set(NSStringFromSize(s), forKey: "windowSize") } }
    func windowDidBecomeKey(_ n: Notification) { (document as? Document)?.syncFromDisk() }
}

#if SJTEST
/// 测试时不抢用户的前台：让窗口自认为是活动窗口
final class AppWindow: NSWindow { override var isKeyWindow: Bool { true }; override var isMainWindow: Bool { true } }
#else
typealias AppWindow = NSWindow
#endif
