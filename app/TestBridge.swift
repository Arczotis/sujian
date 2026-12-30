#if SJTEST
// 仅测试构建包含：用真实 NSEvent 驱动窗口，并抓取画面
import AppKit
import WebKit

enum TestBridge {
    static let dir = ProcessInfo.processInfo.environment["SJ_TEST"] ?? ""
    static func note(_ s: String) {
        let u = URL(fileURLWithPath: dir + "/log"); let h = (try? FileHandle(forWritingTo: u)) ?? { FileManager.default.createFile(atPath: u.path, contents: nil); return try! FileHandle(forWritingTo: u) }()
        h.seekToEndOfFile(); h.write(Data((s + "\n").utf8)); try? h.close()
    }
    static func age() -> Double {
        var i = kinfo_proc(), n = MemoryLayout<kinfo_proc>.stride, mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        sysctl(&mib, 4, &i, &n, nil, 0); let t = i.kp_proc.p_starttime
        return Date().timeIntervalSince1970 - Double(t.tv_sec) - Double(t.tv_usec) / 1e6
    }
    static func mark(_ n: String) { if !dir.isEmpty { note(String(format: "%@ %.0fms", n, age() * 1000)) } }
    static func shown() { if !dir.isEmpty { note(String(format: "shown %.0fms", age() * 1000)) } }
    static func start() { if !dir.isEmpty { note(String(format: "launched %.0fms", age() * 1000)); poll() } }
    static func poll() {
        let f = dir + "/cmd"
        if let s = try? String(contentsOfFile: f, encoding: .utf8) { try? FileManager.default.removeItem(atPath: f); run(s.split(separator: "\n").map(String.init)[...]) }
        else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { poll() } }
    }
    static var doc: Document? { NSDocumentController.shared.documents.last as? Document }
    static func run(_ lines: ArraySlice<String>) {
        guard let l = lines.first else { note("done"); return poll() }
        let next = { (d: Double) in DispatchQueue.main.asyncAfter(deadline: .now() + d) { run(lines.dropFirst()) } }
        let p = l.split(separator: " ", maxSplits: 1).map(String.init), arg = p.count > 1 ? p[1] : ""
        guard let e = doc?.editor, let w = e.web.window else { note("no window"); return next(0.1) }
        switch p[0] {
        case "keywin": NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: w); w.makeFirstResponder(nil); w.makeFirstResponder(e.web); next(0.3)
        case "js": e.web.evaluateJavaScript(arg) { r, err in note("js> " + (err.map { "ERR \($0)" } ?? "\(r ?? "nil")")); next(0.06) }
        case "type": for c in arg { key(w, String(c), 0, []) }; next(0.15)
        case "key":
            var parts = arg.components(separatedBy: "+"); let k = parts.removeLast(); var m: NSEvent.ModifierFlags = []
            for x in parts { m.insert(["cmd": .command, "shift": .shift, "alt": .option, "ctrl": .control][x]!) }
            let special: [String: (String, UInt16)] = ["enter": ("\r", 36), "tab": (m.contains(.shift) ? "\u{19}" : "\t", 48), "bs": ("\u{7f}", 51), "esc": ("\u{1b}", 53), "left": ("\u{f702}", 123), "right": ("\u{f703}", 124), "down": ("\u{f701}", 125), "up": ("\u{f700}", 126), "space": (" ", 49)]
            let (ch, code) = special[k] ?? (k, 0); if ["left", "right", "up", "down"].contains(k) { m.insert([.function, .numericPad]) }
            key(w, ch, code, m); next(0.12)
        case "click":
            let a = arg.split(separator: " ").compactMap { Double($0) }; let pt = NSPoint(x: a[0], y: e.web.frame.height - a[1])
            for t in [NSEvent.EventType.leftMouseDown, .leftMouseUp] { w.sendEvent(NSEvent.mouseEvent(with: t, location: pt, modifierFlags: a.count > 2 ? .command : [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!) }
            next(0.2)
        case "size": let a = arg.split(separator: " ").compactMap { Double($0) }; w.setContentSize(NSSize(width: a[0], height: a[1])); next(0.3)
        case "look": NSApp.appearance = NSAppearance(named: arg == "dark" ? .darkAqua : .aqua); next(0.4)
        case "face": Prefs.face = arg; e.restyle(); next(0.3)
        case "pid": note("pid \(getpid())"); next(0)
        case "mark": (e.web as! NSTextInputClient).setMarkedText(arg, selectedRange: NSRange(location: arg.utf16.count, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0)); next(0.15)
        case "commit": (e.web as! NSTextInputClient).insertText(arg, replacementRange: NSRange(location: NSNotFound, length: 0)); next(0.15)
        case "quit": NSApp.mainMenu!.item(at: 0)!.submenu!.items.last!.target!.perform(NSSelectorFromString("quit"))
        case "close": w.performClose(nil); next(0.3)
        case "wait": next(Double(arg) ?? 0.5)
        case "save": doc?.save(nil); next(0.6)
        case "wid": note("wid \(w.windowNumber) title=\(w.title) edited=\(doc!.isDocumentEdited) docs=\(NSDocumentController.shared.documents.count)"); next(0)
        case "snap": e.web.takeSnapshot(with: nil) { img, err in
            if let t = img?.tiffRepresentation, let r = NSBitmapImageRep(data: t) { try? r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: arg)) } else { note("snap fail \(String(describing: err))") }
            next(0) }
        default: note("? " + l); next(0)
        }
    }
    static func key(_ w: NSWindow, _ s: String, _ code: UInt16, _ m: NSEvent.ModifierFlags) {
        for t in [NSEvent.EventType.keyDown, .keyUp] {
            let ev = NSEvent.keyEvent(with: t, location: .zero, modifierFlags: m, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: w.windowNumber, context: nil, characters: s, charactersIgnoringModifiers: s, isARepeat: false, keyCode: code)!
            if t == .keyDown, m.contains(.command), w.performKeyEquivalent(with: ev) || NSApp.mainMenu!.performKeyEquivalent(with: ev) { continue }
            w.sendEvent(ev)
        }
    }
}
#endif
