<p align="center"><img src="docs/icon.png" width="112" alt="素笺图标"></p>

# 素笺

轻量的 macOS Markdown 编辑器：双击文件，看到的就是排好版的样子；光标落到哪里，哪里的标记才浮现出来。

*Sujian is a small, native macOS Markdown editor with live, in-place rendering. The interface is in Simplified Chinese.*

![浅色，黑体](docs/light.png)

![深色，宋体](docs/dark.png)

## 特点

- **轻**：Swift 外壳加系统自带的 WebKit，应用约 6 MB。关掉最后一个窗口就完全退出，不驻留后台。
- **快**：在 M1 Pro 上，冷启动到文字显示约 0.5 秒。
- **不动你的文件**：直接在源文本上渲染，不会重排没有编辑过的内容；换行符和原有编码（UTF-8、UTF-16、GB18030）保持不变。
- **为中文排版**：中英文之间自动留隙，标点不落行首，列表悬挂缩进；黑体、宋体两套字面，深浅色跟随系统。
- **表格就地编辑**：点进单元格直接改，Tab 换格，右键增删行列、设置对齐。
- 代码高亮、KaTeX 公式、Mermaid 图表、任务列表、脚注、提示块、front matter
- 大纲与字数、查找替换、源代码模式、自动保存与系统版本历史；文件被其他程序改动时自动刷新

目前没有 PDF / Word 导出，也没有文件夹侧栏。

## 安装

在 [Releases](https://github.com/Arczotis/sujian/releases/latest) 下载 `.dmg`，打开后把「素笺」拖进「应用程序」。需要 macOS 15 或更新版本。

安装包没有苹果开发者签名，**第一次打开会被系统拦下**：先双击一次，在提示框里点「完成」，再到「系统设置 → 隐私与安全性」底部点「仍要打开」。只需一次。

### 自行构建

需要 Xcode 命令行工具（`xcode-select --install`）和 Node.js。自己构建的版本不会被拦。

```bash
git clone https://github.com/Arczotis/sujian.git
cd sujian
./build.sh
ditto dist/素笺.app /Applications/素笺.app
```

`./build.sh dmg` 生成安装包。

想让 `.md` 默认用它打开：菜单栏「素笺 → 设为默认 Markdown 应用…」。

## 快捷键

| 操作 | 按键 | 操作 | 按键 |
| --- | --- | --- | --- |
| 一至六级标题 / 正文 | ⌘1–6 / ⌘0 | 大纲 | ⇧⌘L |
| 加粗 / 斜体 / 行内代码 | ⌘B / ⌘I / ⌘E | 源代码模式 | ⌘/ |
| 删除线 / 高亮 | ⇧⌘X / ⇧⌘H | 查找 / 替换 | ⌘F / ⌥⌘F |
| 链接 | ⌘K | 打开链接 | ⌘ 点按 |
| 表格 / 代码块 / 公式 | ⌥⌘T / ⌥⌘C / ⌥⌘B | 放大 / 缩小 | ⌘= / ⌘- |

正文里回车是新段落，⇧回车是段内换行。

## 结构

| 目录 | 内容 |
| --- | --- |
| `app/` | Swift 外壳：窗口、菜单、读写文件、本地图片 |
| `editor/` | 编辑内核：基于 CodeMirror 6 的实时渲染、表格、排版样式 |
| `icon/` | 图标及其绘制程序 |
| `test/` | 样张，以及用真实按键和输入法事件驱动窗口的测试脚本 |

`./build.sh test` 会生成带测试桥的版本，用法见 `test/run.sh`。

## 致谢

编辑内核建立在 [CodeMirror](https://codemirror.net)、[Lezer](https://lezer.codemirror.net)、[KaTeX](https://katex.org)、[Mermaid](https://mermaid.js.org) 与 [DOMPurify](https://github.com/cure53/DOMPurify) 之上，各自遵循其许可证；完整清单随应用附在 `Contents/Resources/THIRD-PARTY-LICENSES.txt`。

## 许可证

[MIT](LICENSE)
