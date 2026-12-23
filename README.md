# dsh-shot-picker

- [中文说明](#中文说明)
- [English](#english)

## 中文说明

DSH 会话输入框里的微信式截图插件：点剪刀（或旁边倒三角选模式）→ 拖拽框选 → 点「✓」，截图会作为图片附件直接进入会话。带微信式白色胶囊浮动工具栏（可拖动位置）、画完自动选中与随时回改、DPI 1:1 抓图修正。

### 效果图

> 微信式浮动工具栏：选区下方白色胶囊图标条，参数子条在上方，按住左侧把手可拖到任意位置：

![微信式浮动工具栏](docs/wechat-toolbar.png)

> 微信式浮动工具栏：选区下方白色胶囊图标条，参数子条在上方，按住左侧把手可拖到任意位置：

![微信式浮动工具栏](docs/wechat-toolbar.png)

> 四档线宽的蝌蚪箭头，整体随线宽放大：

![蝌蚪箭头四档线宽](docs/arrow-tadpole.png)

> 真机遮罩上的箭头标注效果：

![真机遮罩箭头](docs/arrow-real-proof.png)

> 方框、椭圆、箭头、画笔四种标注形状：

![四种标注形状](docs/sel2-4-shapes.png)

### 功能

- **剪刀按钮**：截取 DSH 窗口本身。
- **剪刀右侧倒三角**：下拉选择「截取 DSH 窗口」或「隐藏 DSH 窗口，截取其他」；菜单背景与文字颜色跟随 DSH 当前主题（浅色主题显示浅色菜单，深色主题显示深色菜单）。
- **遮罩上框选**：拖拽拉出选区，绿色边框＋8 个方手柄可调边角，框内可整体拖动；按 **✓ 完成**（或 Enter，或双击选区内部）截图自动进入会话附件，按 **Esc**（或右键）取消。
- **微信式可拖动浮动工具栏**：白底圆角胶囊图标条默认出现在选区下方（贴近屏幕底部时自动翻到上方），**按住最左侧 ⋮⋮ 把手或工具条空白处可拖到任意位置**（双击把手或空白处复位到选区旁），颜色/线宽/字号参数子条与主条同步跟随。
- **画完即选中、随时可回改**：画完自动切回「选择」并保持选中（绿色虚线＋圆点手柄），子条直接改颜色 / 线宽 / 字号；垃圾桶图标只删除选中图形，主条橡皮擦图标才清空全部，避免误删。
- **可缩放、可改箭头指向**：选中后出现绿色圆点——矩形/椭圆/文字/画笔 8 个点（角点等比、边中点单向），箭头 2 个点（拖箭头尖重新指向、拖尾端移动起点）。
- **文字可再编辑**：双击已写的文字标注，输入框会带着原文字重新打开，改完回车即替换；清空后确定等于删掉这条文字。
- **DPI 感知抓图**：抓图进程先切到 `PER_MONITOR_AWARE_V2`，截图 1:1 呈现，不会被放大 1.5 倍再裁掉一角。

### 标注编辑

框选完成后，选区下方会出现可拖动的微信式工具栏（次级参数在上方子条调节）：

| 工具 | 说明 |
| --- | --- |
| 选择（光标图标） | 默认状态，只做选区 / 移动 / 8 手柄缩放，不在图上画东西 |
| 方框 | 拖拽画矩形描边 |
| 椭圆 | 拖拽画椭圆描边 |
| 箭头 | 拖拽画带箭头的直线（蝌蚪形：尾部收成尖、向箭头逐渐变粗、末端宽底实心大三角，整体随线宽放大） |
| 画笔 | 按住拖动自由绘制 |
| 文字 | 在图上点一下，弹出输入框打字，回车落到图上 |

- 颜色：7 个圆点（红 / 橙 / 黄 / 绿 / 蓝 / 黑 / 白）。
- 线宽：2 / 4 / 6 / 10 像素四档。
- 字号：14 / 18 / 24 / 32 四档，在文字工具下或选中文字标注时显示。
- 撤销 / 清空：主条回勾图标撤销最后一笔；橡皮擦图标清空全部标注（不影响选区）。
- 回改已有标注：切到「选择」（光标图标）后点一下任意已画标注即可选中，此时改颜色 / 线宽 / 字号直接作用在该条上；按住拖动可整体移位；按 Delete 或点子条垃圾桶可删除。
- 命中判定：方框 / 椭圆 / 文字按外框命中，画笔与箭头按实际线条命中（箭头额外允许点箭头尖）。
- 标注画在图像像素坐标上，导出时按选区原图坐标合成，缩放窗口不会让标注偏移。

### 运行环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11（64 位）。macOS / Linux 上插件不会显示截图按钮，属预期行为 |
| 抓图脚本 | Windows PowerShell 5.1（系统自带）或 PowerShell 7（pwsh） |
| 宿主 | DeepSeek Harness 桌面端 / 网页端，需要客户端槽位与宿主 webServer 服务 |

### 安装

从 [Releases](https://github.com/changtianfeiyun/dsh-shot-picker/releases) 下载最新版 `dsh-shot-picker.zip` 或 `dsh-shot-picker.tgz`（也可直接下载仓库根目录的同名文件）。

1. **插件管理器导入（推荐）**：DSH 插件页 → 添加 / 导入插件 → 选择 `dsh-shot-picker.zip`。
2. **命令行安装**：`dsh plugin --profile <profile> add <本包目录或 tgz/zip 路径>`（桌面端 profile 一般为 `desktop`）。
3. **手动安装**：
   - 把 `dsh-shot-picker` 目录放到 `<DSH_HOME>/profiles/<profile>/node_modules/dsh-shot-picker`。
   - 在 `<DSH_HOME>/profiles/<profile>/package.json` 的 `dependencies` 里加一行：`"dsh-shot-picker": "link:./node_modules/dsh-shot-picker"`。
   - 在同文件 `dsh.profile.bundles` 里加一条 id / name 均为 `dsh-shot-picker` 的记录。

安装后重启 DSH（或至少重新加载界面），客户端 bundle 才会生效。

### 使用

1. 在任意会话输入框右侧找到剪刀图标。
2. 直接点剪刀 = 截 DSH 窗口；点倒三角可改用「隐藏 DSH 窗口，截取其他」。
3. 在遮罩上拖拽框选；需要标注就点下方浮动工具栏的工具（方框 / 椭圆 / 箭头 / 画笔 / 文字）在图上画，上方子条可调颜色、线宽、字号。工具栏位置不合适时，按住左侧把手拖到顺手的地方即可。
4. 点 **✓**（或 Enter）完成，标注随选区合成进图片并出现在输入框附件区，直接发送即可。

### 排错

| 现象 | 原因 / 处理 |
| --- | --- |
| 输入框没有剪刀按钮 | 插件未装到当前 profile，或客户端 bundle 未重新加载；重启 DSH 再看 |
| 提示「截图失败：no PowerShell executable found」 | 系统里既没有 `powershell.exe` 也没有 `pwsh.exe`；安装 PowerShell 7+ |
| 截图里的界面被放大 | 旧版本问题；本版本抓图脚本强制 DPI 感知 |
| 抓到的窗口标题是乱码 | 旧版本问题；本版本脚本已强制 UTF-8 控制台输出 |
| 标注画不上去 | 先点一下方框 / 椭圆 / 箭头 / 画笔 / 文字工具再在图上画 |
| 文字打完没出现 | 输入框里按 Enter；按 Esc 会放弃这次文字 |
| 拖绿点没反应 | 绿点只在选中标注时出现；先切「选择」点一下该标注，再拖点 |
| 点标注没反应 | 先切到「选择」（光标图标）；细线 / 箭头请点线条本身，文字请点字上 |

### 卸载

- 插件页选中 `dsh-shot-picker` → 卸载。
- 命令行：`dsh plugin --profile <profile> remove dsh-shot-picker`。

### 宿主契约（给二次开发者）

- `const inject = ['webServer']` 必须保留，否则 apply 时 `ctx.get('webServer')` 为 `undefined`，路由不注册（按钮在、请求全 404）。
- 路由：`POST /dsh-shot-picker/capture`、`GET /dsh-shot-picker/windows`，只接受回环 Host。
- 抓图在子进程 `powershell.exe` / `pwsh.exe` 里跑；脚本必须自己先声明 DPI 感知，否则在缩放机器上会放大并裁切。

---

## English

A WeChat-style screenshot plugin for the DeepSeek Harness (DSH) composer. Click the scissors button (or the caret next to it to choose a capture mode) → drag to select a region → click **✓**, and the screenshot lands directly in your message as an image attachment. It features a WeChat-like white pill floating toolbar that you can drag anywhere, auto-selection and in-place editing of annotations, and DPI-aware 1:1 capture.

### Screenshots

> WeChat-style floating toolbar: white rounded icon bar below the selection, style sub-bar above it, drag by the left grip handle to move it anywhere:

![WeChat-style floating toolbar](docs/wechat-toolbar.png)

> Tadpole arrows in four stroke widths (scaling as a whole with stroke width):

![Tadpole arrows](docs/arrow-tadpole.png)

> Real on-screen annotation arrows over the dimmed overlay:

![On-screen arrow proof](docs/arrow-real-proof.png)

> Four annotation shapes: rectangle, ellipse, arrow and freehand pen:

![Four annotation shapes](docs/sel2-4-shapes.png)

### Features

- **Scissors button**: captures the DSH window itself.
- **Caret next to scissors**: dropdown to choose between "Capture DSH window" and "Hide DSH window and capture other apps". Menu colors follow DSH's current light/dark theme.
- **Region selection on overlay**: drag to draw a selection with a green border and 8 square resize handles, plus drag-inside to move. Press **✓ Done** (or Enter, or double-click inside the selection) to insert the screenshot into the composer attachments; press **Esc** (or right-click) to cancel.
- **Movable WeChat-style floating toolbar**: a white rounded icon pill appears centered below the selection by default (flipping above it when the selection is near the bottom of the screen). **Hold the left ⋮⋮ grip handle or any blank area of the bar to drag it anywhere**; double-click the handle or blank area to snap it back next to the selection. The color/width/font-size sub-bar moves with it.
- **Draw, select & edit anytime**: drawing a shape switches back to Select and keeps it selected (dashed outline + green handles) so the sub-bar edits its color/width/font size immediately. The trash icon in the sub-bar deletes only the selected shape, while the eraser icon on the main bar clears all annotations — preventing accidental deletion.
- **Resize & re-aim arrows**: selected shapes show green handles — 8 handles for rect/ellipse/text/pen (corner = proportional, edge midpoint = single-axis) and 2 handles for arrows (tip = re-aim, tail = move start point).
- **Re-editable text**: double-click a text annotation to reopen it with its text pre-filled; press Enter to update, or clear it to delete.
- **DPI-aware capture**: the capture helper switches to `PER_MONITOR_AWARE_V2` so screenshots render at exact 1:1 pixel scale instead of being scaled up (e.g. 1.5×) and cropped.

### Annotation tools

Once a region is selected, the floating toolbar appears below it (style parameters in the sub-bar above it):

| Tool | Description |
| --- | --- |
| Select (cursor icon) | Default mode; move/resize selection and shapes, no drawing |
| Rectangle | Drag to draw a rectangle outline |
| Ellipse | Drag to draw an ellipse outline |
| Arrow | Drag to draw a line with an arrow head (tadpole style: pointed tail tapering into a bold triangular head, scaling with stroke width) |
| Pen | Freehand drawing while holding the mouse button |
| Text | Click on the image, type into the popup input, press Enter to place |

- **Colors**: 7 color dots (red / orange / yellow / green / blue / black / white).
- **Stroke widths**: 2 / 4 / 6 / 10 px (4 presets).
- **Font sizes**: 14 / 18 / 24 / 32 px (4 presets, shown in Text tool or when a text shape is selected).
- **Undo / Clear all**: undo button on the main bar removes the last stroke; the eraser icon clears all annotations without touching the selection.
- **Edit existing shapes**: switch to **Select** and click any drawn shape to select it; changing color/width/font applies immediately, drag to move, press Delete or use the sub-bar trash button to delete.
- **Hit testing**: rectangles/ellipses/text hit by bounding box; pen and arrow shapes hit along their actual strokes.
- Annotations are drawn in image pixel coordinates and composited into the original crop on export, so window zoom/DPI scaling never offsets them.

### Requirements

| Item | Requirement |
| --- | --- |
| OS | Windows 10 / 11 (64-bit). On macOS/Linux the screenshot button is hidden by design |
| Script runtime | Windows PowerShell 5.1 (built-in) or PowerShell 7 (`pwsh`) |
| Host | DeepSeek Harness desktop or web host with client slot and `webServer` service |

### Installation

Download the latest `dsh-shot-picker.zip` or `dsh-shot-picker.tgz` from [Releases](https://github.com/changtianfeiyun/dsh-shot-picker/releases) (copies are also stored at the repository root).

1. **Plugin manager (recommended)**: open the DSH Plugins page → Add / Import plugin → select `dsh-shot-picker.zip`.
2. **CLI**: run `dsh plugin --profile <profile> add <package-dir-or-tgz-zip-path>` (the desktop profile is usually `desktop`).
3. **Manual install**:
   - Place the `dsh-shot-picker` folder into `<DSH_HOME>/profiles/<profile>/node_modules/dsh-shot-picker`.
   - Add `"dsh-shot-picker": "link:./node_modules/dsh-shot-picker"` to `dependencies` in `<DSH_HOME>/profiles/<profile>/package.json`.
   - Add an entry with `id` and `name` both set to `dsh-shot-picker` under `dsh.profile.bundles` in that same file.

Restart DSH (or reload the UI) after installing so the client bundle is loaded.

### Usage

1. Find the scissors icon on the right side of any chat composer.
2. Click the scissors directly to capture the DSH window, or click the caret to capture other apps while hiding DSH.
3. Drag on the overlay to select a region. To annotate, pick a tool from the floating toolbar below the selection and draw on the image; adjust color, width and font size in the sub-bar above it. Drag the toolbar by its grip handle if it sits in your way.
4. Click **✓** (or press Enter). Annotations are composited with the selected crop and attached to your message, ready to send.

### Troubleshooting

| Symptom | Cause / Fix |
| --- | --- |
| No scissors button in composer | Plugin is not installed for the active profile, or client bundle was not reloaded — restart DSH |
| "截图失败：no PowerShell executable found" | Neither `powershell.exe` nor `pwsh.exe` is on PATH — install PowerShell 7+ |
| UI in screenshot looks magnified/cropped | Issue from older versions; current script forces DPI awareness |
| Garbled window titles in capture | Fixed in current version (UTF-8 console output enforced) |
| Shapes not drawing | Click one of Rectangle / Ellipse / Arrow / Pen / Text first |
| Typed text doesn't appear | Press Enter inside the input box; Esc discards the current text edit |
| Handles not responding | Handles only appear on a selected shape — switch to Select and click the shape first |
| Clicking a shape doesn't select it | Switch to **Select** (cursor icon) first; click thin lines directly, and click directly on text |

### Uninstall

- On the Plugins page, select `dsh-shot-picker` → Uninstall.
- CLI: `dsh plugin --profile <profile> remove dsh-shot-picker`.

### Host contract (for developers)

- Keep `const inject = ['webServer']`; otherwise `ctx.get('webServer')` is `undefined` at `apply` time and routes are never registered (button renders but all requests 404).
- Routes: `POST /dsh-shot-picker/capture` and `GET /dsh-shot-picker/windows`, loopback `Host` only.
- Capture runs in a child `powershell.exe` / `pwsh.exe` process; scripts must declare DPI awareness themselves to avoid scaling and cropping on high-DPI displays.

## 许可证 / License

MIT
