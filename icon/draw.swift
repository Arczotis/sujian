// 图标：一页信笺，朱丝栏，一笔墨。用法：swift draw.swift 输出.png 尺寸
import AppKit
let out = CommandLine.arguments[1], px = Int(CommandLine.arguments[2])!
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
let c = NSGraphicsContext(bitmapImageRep: rep)!; NSGraphicsContext.current = c
let g = c.cgContext; g.scaleBy(x: CGFloat(px) / 1024, y: CGFloat(px) / 1024)
func rgb(_ h: Int, _ a: CGFloat = 1) -> CGColor { CGColor(srgbRed: CGFloat(h >> 16 & 255) / 255, green: CGFloat(h >> 8 & 255) / 255, blue: CGFloat(h & 255) / 255, alpha: a) }
let small = px <= 64
let body = CGRect(x: 100, y: 100, width: 824, height: 824), shape = CGPath(roundedRect: body, cornerWidth: 186, cornerHeight: 186, transform: nil)
g.saveGState(); g.setShadow(offset: CGSize(width: 0, height: -10 * CGFloat(px) / 1024), blur: 24 * CGFloat(px) / 1024, color: rgb(0x1b2b30, 0.28)); g.addPath(shape); g.setFillColor(rgb(0xf6f9f8)); g.fillPath(); g.restoreGState()
g.saveGState(); g.addPath(shape); g.clip()
g.drawLinearGradient(CGGradient(colorsSpace: nil, colors: [rgb(0xffffff), rgb(0xe9f0ef)] as CFArray, locations: [0, 1])!, start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 100), options: [])
g.restoreGState()
g.addPath(CGPath(roundedRect: body.insetBy(dx: 1.5, dy: 1.5), cornerWidth: 184.5, cornerHeight: 184.5, transform: nil)); g.setStrokeColor(rgb(0xffffff, 0.9)); g.setLineWidth(3); g.strokePath()
// 朱丝栏
let cols = small ? 3 : 5, l: CGFloat = 262, r: CGFloat = 762, t: CGFloat = 772, b: CGFloat = 252, w = (r - l) / CGFloat(cols)
g.setStrokeColor(rgb(0xc03f2c, small ? 0.55 : 0.46)); g.setLineWidth(small ? 26 : 7); g.setLineCap(.butt)
for i in 0...cols { let x = l + CGFloat(i) * w; g.move(to: CGPoint(x: x, y: t)); g.addLine(to: CGPoint(x: x, y: b)) }
g.strokePath()
// 墨：自右起第二栏，一竖，起笔重、收笔轻
let x = l + w * (small ? 1.5 : 3.5), hw: CGFloat = small ? 32 : 17, top = t - 6, bot: CGFloat = 350
let p = CGMutablePath()
p.move(to: CGPoint(x: x - hw * 0.86, y: top - 14))
p.addCurve(to: CGPoint(x: x + hw * 1.12, y: top - 8), control1: CGPoint(x: x - hw * 0.5, y: top + 18), control2: CGPoint(x: x + hw * 0.7, y: top + 14))
p.addCurve(to: CGPoint(x: x + hw * 0.72, y: 560), control1: CGPoint(x: x + hw * 1.2, y: top - 70), control2: CGPoint(x: x + hw * 0.7, y: 640))
p.addCurve(to: CGPoint(x: x - hw * 0.1, y: bot), control1: CGPoint(x: x + hw * 0.72, y: 500), control2: CGPoint(x: x + hw * 0.42, y: 430))
p.addCurve(to: CGPoint(x: x - hw * 0.72, y: 570), control1: CGPoint(x: x - hw * 0.52, y: 440), control2: CGPoint(x: x - hw * 0.72, y: 500))
p.addCurve(to: CGPoint(x: x - hw * 0.86, y: top - 14), control1: CGPoint(x: x - hw * 0.74, y: 640), control2: CGPoint(x: x - hw * 1.12, y: top - 60))
g.addPath(p); g.setFillColor(rgb(0x1f2629)); g.fillPath()
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
