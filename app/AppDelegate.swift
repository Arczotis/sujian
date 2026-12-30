import AppKit
import UniformTypeIdentifiers

enum Prefs {
    static let d = UserDefaults.standard
    static var face: String { get { d.string(forKey: "face") ?? "sans" } set { d.set(newValue, forKey: "face") } }
    static var size: Double { get { d.object(forKey: "size") as? Double ?? 16 } set { d.set(min(26, max(12, newValue)), forKey: "size") } }
    static var look: String { get { d.string(forKey: "look") ?? "auto" } set { d.set(newValue, forKey: "look") } }
    static var outline: Bool { get { d.bool(forKey: "outline") } set { d.set(newValue, forKey: "outline") } }
    static func applyLook() {
        NSApp.appearance = look == "auto" ? nil : NSAppearance(named: look == "dark" ? .darkAqua : .aqua)
    }
}

final class DocumentController: NSDocumentController {
    override init() { super.init(); autosavingDelay = 4 }
    required init?(coder: NSCoder) { fatalError() }

    // 别的软件可能把 .mkdn 之类注册成自己的类型；认不出的一律按 Markdown 打开
    override func typeForContents(of url: URL) throws -> String {
        let t = try super.typeForContents(of: url)
        return documentClass(forType: t) == nil ? "net.daringfireball.markdown" : t
    }

    override func openDocument(withContentsOf url: URL, display: Bool, completionHandler: @escaping (NSDocument?, Bool, Error?) -> Void) {
        super.openDocument(withContentsOf: url, display: display) { doc, already, err in
            // 打开真正的文件后，收起那张没动过的白纸
            if doc != nil { self.documents.filter { $0 !== doc && $0.fileURL == nil && !$0.isDocumentEdited && (($0 as? Document)?.text.isEmpty ?? false) }.forEach { $0.close() } }
            completionHandler(doc, already, err)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSMenuItemValidation {
    private let recent = NSMenu(title: "打开最近使用")

    func applicationWillFinishLaunching(_ n: Notification) {
        UserDefaults.standard.register(defaults: ["NSQuitAlwaysKeepsWindows": false, "NSShowAppCentricOpenPanelInsteadOfUntitledFile": false])
        Prefs.applyLook()
        EditorView.warmUp()
        #if SJTEST
        TestBridge.mark("warmed")
        #endif
        NSApp.mainMenu = buildMenu()
    }
    func applicationDidFinishLaunching(_ n: Notification) {
        #if SJTEST
        TestBridge.start()
        #endif
    }
    /// 关掉最后一个窗口就彻底退出，不在程序坞和后台停留
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: 菜单
    private func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command, obj: Any? = nil, target: AnyObject? = nil) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.keyEquivalentModifierMask = mods; i.representedObject = obj; i.target = target
        return i
    }
    private func cmd(_ title: String, _ name: String, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
        item(title, #selector(Document.editorCommand(_:)), key, mods, obj: name)
    }
    private func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
        let m = NSMenu(title: title); items.forEach(m.addItem)
        let i = NSMenuItem(title: title, action: nil, keyEquivalent: ""); i.submenu = m
        return i
    }
    private func buildMenu() -> NSMenu {
        let sep = { NSMenuItem.separator() }
        let main = NSMenu()
        let services = NSMenu(title: "服务"), servicesItem = NSMenuItem(title: "服务", action: nil, keyEquivalent: "")
        servicesItem.submenu = services; NSApp.servicesMenu = services
        main.addItem(menu("素笺", [
            item("关于素笺", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), sep(),
            item("设为默认 Markdown 应用…", #selector(makeDefault), target: self), sep(),
            servicesItem, sep(),
            item("隐藏素笺", #selector(NSApplication.hide(_:)), "h"),
            item("隐藏其他", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("全部显示", #selector(NSApplication.unhideAllApplications(_:))), sep(),
            item("退出素笺", #selector(quit), "q", target: self),
        ]))
        recent.delegate = self
        let recentItem = NSMenuItem(title: "打开最近使用", action: nil, keyEquivalent: ""); recentItem.submenu = recent
        main.addItem(menu("文件", [
            item("新建", #selector(NSDocumentController.newDocument(_:)), "n"),
            item("打开…", #selector(NSDocumentController.openDocument(_:)), "o"), recentItem, sep(),
            item("关闭", #selector(NSWindow.performClose(_:)), "w"),
            item("存储", #selector(NSDocument.save(_:)), "s"),
            item("复制", #selector(NSDocument.duplicate(_:)), "s", [.command, .shift]),
            item("存储为…", #selector(NSDocument.saveAs(_:)), "s", [.command, .shift, .option]),
            item("重新命名…", #selector(NSDocument.rename(_:))),
            item("移到…", #selector(NSDocument.move(_:))),
            item("浏览所有版本…", #selector(NSDocument.browseVersions(_:))), sep(),
            item("在访达中显示", #selector(Document.reveal(_:)), "r", [.command, .shift]),
        ]))
        main.addItem(menu("编辑", [
            cmd("撤销", "undo", "z"), cmd("重做", "redo", "z", [.command, .shift]), sep(),
            item("剪切", #selector(NSText.cut(_:)), "x"), item("拷贝", #selector(NSText.copy(_:)), "c"),
            item("粘贴", #selector(NSText.paste(_:)), "v"), item("全选", #selector(NSText.selectAll(_:)), "a"), sep(),
            cmd("查找…", "find", "f"), cmd("查找与替换…", "replace", "f", [.command, .option]),
            cmd("查找下一个", "findNext", "g"), cmd("查找上一个", "findPrevious", "g", [.command, .shift]),
        ]))
        let ca: NSEvent.ModifierFlags = [.command, .option], cs: NSEvent.ModifierFlags = [.command, .shift]
        main.addItem(menu("段落", [
            cmd("一级标题", "h1", "1"), cmd("二级标题", "h2", "2"), cmd("三级标题", "h3", "3"), cmd("四级标题", "h4", "4"), cmd("五级标题", "h5", "5"), cmd("六级标题", "h6", "6"),
            cmd("正文", "paragraph", "0"), sep(),
            cmd("无序列表", "bullet", "u", ca), cmd("有序列表", "ordered", "o", ca), cmd("任务列表", "task", "x", ca), cmd("引用", "quote", "q", ca), sep(),
            cmd("表格", "table", "t", ca), cmd("代码块", "codeblock", "c", ca), cmd("公式块", "math", "b", ca), cmd("分隔线", "rule"),
        ]))
        main.addItem(menu("格式", [
            cmd("加粗", "bold", "b"), cmd("斜体", "italic", "i"), cmd("删除线", "strike", "x", cs), cmd("高亮", "highlight", "h", cs), cmd("行内代码", "code", "e"), sep(),
            cmd("链接", "link", "k"), cmd("图片", "image"),
        ]))
        main.addItem(menu("显示", [
            cmd("大纲", "outline", "l", cs), cmd("源代码模式", "source", "/"), sep(),
            menu("字体", [item("黑体", #selector(setFace(_:)), obj: "sans", target: self), item("宋体", #selector(setFace(_:)), obj: "serif", target: self)]),
            menu("外观", [item("跟随系统", #selector(setLook(_:)), obj: "auto", target: self), item("浅色", #selector(setLook(_:)), obj: "light", target: self), item("深色", #selector(setLook(_:)), obj: "dark", target: self)]), sep(),
            item("放大", #selector(zoom(_:)), "=", obj: 1.0, target: self), item("缩小", #selector(zoom(_:)), "-", obj: -1.0, target: self), item("实际大小", #selector(zoom(_:)), "0", [.command, .control], obj: 0.0, target: self), sep(),
            item("进入全屏幕", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ]))
        let win = menu("窗口", [item("最小化", #selector(NSWindow.performMiniaturize(_:)), "m"), item("缩放", #selector(NSWindow.performZoom(_:))), sep(), item("前置全部窗口", #selector(NSApplication.arrangeInFront(_:)))])
        main.addItem(win); NSApp.windowsMenu = win.submenu
        return main
    }
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        for url in NSDocumentController.shared.recentDocumentURLs {
            let i = item(url.lastPathComponent, #selector(openRecent(_:)), obj: url, target: self)
            i.toolTip = url.path; let icon = NSWorkspace.shared.icon(forFile: url.path); icon.size = NSSize(width: 16, height: 16); i.image = icon
            menu.addItem(i)
        }
        if menu.items.isEmpty { menu.addItem(withTitle: "暂无", action: nil, keyEquivalent: "") }
        else { menu.addItem(.separator()); menu.addItem(item("清除菜单", #selector(NSDocumentController.clearRecentDocuments(_:)))) }
    }
    func validateMenuItem(_ i: NSMenuItem) -> Bool {
        switch i.action {
        case #selector(setFace(_:)): i.state = i.representedObject as? String == Prefs.face ? .on : .off
        case #selector(setLook(_:)): i.state = i.representedObject as? String == Prefs.look ? .on : .off
        default: break
        }
        return true
    }
    @objc private func quit() {
        let g = DispatchGroup()
        for case let d as Document in NSDocumentController.shared.documents { g.enter(); d.flush { g.leave() } }
        g.notify(queue: .main) { NSApp.terminate(nil) }
    }
    @objc private func openRecent(_ s: NSMenuItem) {
        guard let url = s.representedObject as? URL else { return }
        NSDocumentController.shared.openDocument(withContentsOf: url, display: true) { _, _, e in if let e { NSApp.presentError(e) } }
    }
    @objc private func setFace(_ s: NSMenuItem) { Prefs.face = s.representedObject as! String; restyle() }
    @objc private func setLook(_ s: NSMenuItem) { Prefs.look = s.representedObject as! String; Prefs.applyLook() }
    @objc private func zoom(_ s: NSMenuItem) { let d = s.representedObject as! Double; Prefs.size = d == 0 ? 16 : Prefs.size + d; restyle() }
    private func restyle() { NSDocumentController.shared.documents.forEach { ($0 as? Document)?.editor?.restyle() } }

    @objc private func makeDefault() {
        guard let type = UTType("net.daringfireball.markdown") else { return }
        NSWorkspace.shared.setDefaultApplication(at: Bundle.main.bundleURL, toOpen: type) { err in
            DispatchQueue.main.async {
                let a = NSAlert()
                a.messageText = err == nil ? "素笺已是默认的 Markdown 应用" : "未能设为默认应用"
                a.informativeText = err == nil ? "以后双击 .md 文件会直接在素笺中打开。" : err!.localizedDescription
                a.runModal()
            }
        }
    }
}
