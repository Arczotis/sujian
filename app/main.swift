import AppKit

#if SJTEST
TestBridge.mark("main")
#endif
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
_ = DocumentController()          // 第一个创建的实例即为 shared
app.run()
