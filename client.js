// Client side of dsh-shot-picker.
//
// WeChat-style snip:
//   1. click the scissors -> the foreground window is captured and shown full-screen
//   2. drag to select a region; 8 handles resize it, dragging inside moves it
//   3. press 完成 -> the region is cropped and handed to the composer, where it
//      becomes a normal image attachment (the model sees it like any pasted picture).
//
// Two host facts drive this file:
//   * The overlay must NEVER call setPointerCapture on its root. Capturing the
//     pointer on the root redirects every later pointer event to the root, so the
//     buttons never get a click - that is why an earlier build drew all buttons
//     but none of them worked. The action bar is therefore a separate portal
//     layer, and its buttons stop pointer propagation.
//   * The host routes a file paste that happens OUTSIDE an editable control
//     (input/textarea/select/contenteditable) to the composer: it reads
//     event.clipboardData.files and calls preventDefault() only when it really
//     accepted the file. So dispatching a paste on document.body with the PNG in
//     a DataTransfer is the official insertion path, and defaultPrevented is the
//     deterministic "the composer took it" signal.

window.__ModuleLoader__.load({
  id: 'dsh-shot-picker',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useLayoutEffect } = React
    const { createPortal } = require('react-dom')

    const name = 'shot-picker'
    const inject = ['slots']

    const OVERLAY_Z = 2147483000
    const CAPTURE_URL = '/dsh-shot-picker/capture'
    const HANDLE = 12
    const HANDLES = ['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e']

    // Windows-only: the host side drives the capture through Windows
    // PowerShell. On other platforms the composer buttons are not injected
    // at all, so the user never sees a button that cannot work.
    const IS_WINDOWS = (() => {
      const hint = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || navigator.userAgent || ''
      return /win/i.test(hint)
    })()

    const ScissorsIcon = () => h('svg', {
      width: 17, height: 17, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
    },
      h('circle', { cx: 6, cy: 6, r: 3 }),
      h('circle', { cx: 6, cy: 18, r: 3 }),
      h('line', { x1: 20, y1: 4, x2: 8.12, y2: 15.88 }),
      h('line', { x1: 14.47, y1: 14.48, x2: 20, y2: 20 }),
      h('line', { x1: 8.12, y2: 8.12, x2: 12, y2: 12 }),
    )

    function loadImage(src) {
      return new Promise((resolve, reject) => {
        const image = new Image()
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('image decode failed'))
        image.src = src
      })
    }

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

    /* ------------------------------------------------------------------ */
    /* insertion into the composer                                          */
    /* ------------------------------------------------------------------ */

    function attachmentFingerprint() {
      const seat = document.querySelector('[data-composer-seat]') ?? document.body
      return [
        seat.querySelectorAll('img').length,
        seat.querySelectorAll('[class*="attachment" i], [data-attachment-id], [data-draft-attachment]').length,
        document.querySelectorAll('img[src^="blob:"]').length,
      ].join(':')
    }

    function pasteEvent(file) {
      const transfer = new DataTransfer()
      try { transfer.items.add(file) } catch { /* ignore */ }
      return new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })
    }

    /**
     * Hand the PNG to the composer.
     * 1. the composer's own addFiles API when the slot exposes it
     * 2. a paste outside any editable control - the host document route
     * 3. a paste on the composer editor itself (Lexical PASTE_COMMAND)
     * @returns {{ok: boolean, via: string}}
     */
    async function insertIntoComposer(blob, slotProps) {
      const file = new File([blob], 'screenshot.png', { type: 'image/png' })
      const before = attachmentFingerprint()

      const addFiles = slotProps && slotProps.addFiles
      if (typeof addFiles === 'function') {
        try {
          const rejection = addFiles([file])
          if (rejection === null || rejection === undefined) {
            await sleep(350)
            if (attachmentFingerprint() !== before) return { ok: true, via: 'addFiles' }
          }
        } catch { /* fall through */ }
      }

      // The host document route: paste outside an editable control.
      const bodyEvent = pasteEvent(file)
      document.body.dispatchEvent(bodyEvent)
      await sleep(350)
      if (bodyEvent.defaultPrevented || attachmentFingerprint() !== before) return { ok: true, via: 'paste-body' }

      // The composer editor route: Lexical PASTE_COMMAND -> intakeFiles.
      const editor = document.querySelector('[data-composer-input]')
      if (editor) {
        try { editor.focus?.() } catch { /* ignore */ }
        const editorEvent = pasteEvent(file)
        editor.dispatchEvent(editorEvent)
        await sleep(350)
        if (editorEvent.defaultPrevented || attachmentFingerprint() !== before) return { ok: true, via: 'paste-editor' }
      }

      return { ok: false }
    }

    /* ------------------------------------------------------------------ */
    /* annotation tools                                                    */
    /* ------------------------------------------------------------------ */

    const TOOL_COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#1c1c1e', '#ffffff']
    const TOOL_WIDTHS = [2, 4, 6, 10]
    const TEXT_SIZES = [14, 18, 24, 32]
    const TOOLS = [
      { id: 'select', label: '框选' },
      { id: 'rect', label: '方框' },
      { id: 'ellipse', label: '椭圆' },
      { id: 'arrow', label: '箭头' },
      { id: 'pen', label: '画笔' },
      { id: 'text', label: '文字' },
    ]

    const ICON_PATHS = {
      select: [h('path', { key: 1, d: 'M5 3l14 9-6.5 1.2L9.5 20z' })],
      rect: [h('rect', { key: 1, x: 3.5, y: 4.5, width: 17, height: 15, rx: 1.5 })],
      ellipse: [h('ellipse', { key: 1, cx: 12, cy: 12, rx: 9, ry: 7 })],
      arrow: [h('line', { key: 1, x1: 5, y1: 19, x2: 19, y2: 5 }), h('polyline', { key: 2, points: '9,5 19,5 19,15' })],
      pen: [h('path', { key: 1, d: 'M12 20h9' }), h('path', { key: 2, d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z' })],
      text: [h('path', { key: 1, d: 'M5 7V4h14v3' }), h('line', { key: 2, x1: 12, y1: 4, x2: 12, y2: 20 }), h('line', { key: 3, x1: 8, y1: 20, x2: 16, y2: 20 })],
      undo: [h('path', { key: 1, d: 'M3 7v6h6' }), h('path', { key: 2, d: 'M3.5 13a9 9 0 1 0 2.2-6.2L3 9' })],
      trash: [h('polyline', { key: 1, points: '3 6 5 6 21 6' }), h('path', { key: 2, d: 'M8 6V4h8v2M6 6l1 14h10l1-14' })],
      clear: [h('path', { key: 1, d: 'M16 3l5 5-10.5 10.5H5V13.5L16 3z' }), h('line', { key: 2, x1: '12', y1: '7', x2: '17', y2: '12' }), h('line', { key: 3, x1: '11', y1: '20', x2: '21', y2: '20' })],
      close: [h('line', { key: 1, x1: 6, y1: 6, x2: 18, y2: 18 }), h('line', { key: 2, x1: 18, y1: 6, x2: 6, y2: 18 })],
      check: [h('polyline', { key: 1, points: '20 6 9 17 4 12', strokeWidth: 2.2 })],
      deleteItem: [h('line', { key: 1, x1: 5, y1: 12, x2: 19, y2: 12, strokeWidth: 2.2 })],
    }

    const ToolIcon = (name, size) => h('svg', {
      width: size || 19, height: size || 19, viewBox: '0 0 24 24', fill: 'none',
      stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      style: { display: 'block', pointerEvents: 'none' },
    }, ICON_PATHS[name] || ICON_PATHS.rect)

    const GRIP_ICON = h('svg', {
      width: 12, height: 22, viewBox: '0 0 12 22', fill: 'currentColor',
      style: { display: 'block', pointerEvents: 'none' },
    },
      [[4, 4], [8, 4], [4, 11], [8, 11], [4, 18], [8, 18]].map(([cx, cy], i) => h('circle', { key: i, cx, cy, r: 1.35 })),
    )

    function ensureWechatStyles() {
      if (typeof document === 'undefined' || document.getElementById('dsh-shot-picker-wechat-css')) return
      const el = document.createElement('style')
      el.id = 'dsh-shot-picker-wechat-css'
      el.textContent = [
        '.dsh-wx-btn{width:34px;height:34px;padding:0;border:none;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;background:transparent;color:#1f2329;transition:background .12s ease}',
        '.dsh-wx-btn[data-active="1"]{background:#e6f7ec;color:#07c160}',
        '.dsh-wx-btn:not(:disabled):not([data-active="1"]):hover{background:#f2f3f5}',
        '.dsh-wx-btn[data-danger="1"]:not(:disabled):hover{background:#fff1f0;color:#e5484d}',
        '.dsh-wx-btn:disabled{opacity:.32;cursor:default}',
        '.dsh-wx-subbtn{height:28px;min-width:28px;padding:0 6px;border:none;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;background:transparent;color:#1f2329;font-family:inherit;font-size:12px}',
        '.dsh-wx-subbtn[data-active="1"]{background:#e6f7ec;color:#07c160}',
        '.dsh-wx-subbtn:not([data-active="1"]):hover{background:#f2f3f5}',
      ].join('\n')
      document.head.appendChild(el)
    }

    const DEFAULT_COLOR = TOOL_COLORS[0]
    const DEFAULT_WIDTH = TOOL_WIDTHS[1]
    const DEFAULT_FONT = TEXT_SIZES[1]

    // WeChat-style "tadpole" arrow: one filled polygon whose tail is a sharp
    // point, the body widens toward the head, and a wide triangular head caps it.
    // Sizes scale with the stroke width so a 2px arrow still reads as an arrow.
    const ARROW_HEAD_RATIO = 7.4
    const ARROW_HEAD_MIN = 22
    const ARROW_HEAD_TAN = 0.62
    const ARROW_SHAFT_TAN = 0.27

    function arrowHeadLength(width) {
      return Math.max(ARROW_HEAD_MIN, (width || DEFAULT_WIDTH) * ARROW_HEAD_RATIO)
    }

    function arrowHeadHalf(width) {
      return arrowHeadLength(width) * ARROW_HEAD_TAN
    }

    function drawArrow(ctx, x1, y1, x2, y2, color, width) {
      const dx = x2 - x1
      const dy = y2 - y1
      const len = Math.hypot(dx, dy)
      if (len < 0.5) return
      const angle = Math.atan2(dy, dx)
      const head = Math.min(len * 0.62, arrowHeadLength(width))
      const headHalf = head * ARROW_HEAD_TAN
      const shaftHalf = head * ARROW_SHAFT_TAN
      const bx = x2 - head * Math.cos(angle)
      const by = y2 - head * Math.sin(angle)
      const nx = -Math.sin(angle)
      const ny = Math.cos(angle)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(bx + nx * shaftHalf, by + ny * shaftHalf)
      ctx.lineTo(bx + nx * headHalf, by + ny * headHalf)
      ctx.lineTo(x2, y2)
      ctx.lineTo(bx - nx * headHalf, by - ny * headHalf)
      ctx.lineTo(bx - nx * shaftHalf, by - ny * shaftHalf)
      ctx.closePath()
      ctx.fill()
    }
    // Text width is measured with the same font the painter uses, so the hit
    // box of a text annotation matches the glyphs instead of a character guess.
    let measureCtx = null
    function measureTextWidth(text, size) {
      if (!measureCtx) {
        const probe = document.createElement('canvas')
        measureCtx = probe.getContext('2d')
      }
      measureCtx.font = '600 ' + size + 'px system-ui, "Microsoft YaHei", sans-serif'
      return Math.max(8, measureCtx.measureText(String(text)).width)
    }

    // Shapes live in image pixel coordinates; offsetX/offsetY shift them into
    // the cropped canvas when the selection is committed.
    function paintShapes(ctx, shapes, offsetX, offsetY) {
      for (const shape of shapes) {
        const color = shape.color || DEFAULT_COLOR
        const width = shape.width || DEFAULT_WIDTH
        if (shape.type === 'rect') {
          ctx.strokeStyle = color
          ctx.lineWidth = width
          ctx.strokeRect(shape.x - offsetX, shape.y - offsetY, shape.w, shape.h)
        } else if (shape.type === 'ellipse') {
          ctx.strokeStyle = color
          ctx.lineWidth = width
          ctx.beginPath()
          ctx.ellipse(
            shape.x - offsetX + shape.w / 2, shape.y - offsetY + shape.h / 2,
            Math.max(0.5, Math.abs(shape.w) / 2), Math.max(0.5, Math.abs(shape.h) / 2),
            0, 0, Math.PI * 2,
          )
          ctx.stroke()
        } else if (shape.type === 'arrow') {
          drawArrow(ctx, shape.x - offsetX, shape.y - offsetY, shape.x2 - offsetX, shape.y2 - offsetY, color, width)
        } else if (shape.type === 'pen') {
          ctx.strokeStyle = color
          ctx.lineWidth = width
          ctx.lineJoin = 'round'
          ctx.lineCap = 'round'
          ctx.beginPath()
          shape.points.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px - offsetX, py - offsetY)
            else ctx.lineTo(px - offsetX, py - offsetY)
          })
          ctx.stroke()
        } else if (shape.type === 'text') {
          const size = shape.fontSize || DEFAULT_FONT
          ctx.fillStyle = color
          ctx.font = '600 ' + size + 'px system-ui, "Microsoft YaHei", sans-serif'
          ctx.textBaseline = 'top'
          String(shape.text).split('\n').forEach((line, i) => {
            ctx.fillText(line, shape.x - offsetX, shape.y - offsetY + i * size * 1.25)
          })
        }
      }
    }

    function makeShape(tool, start, last, points, color, width) {
      if (tool === 'rect' || tool === 'ellipse') {
        return {
          type: tool,
          x: Math.min(start.x, last.x), y: Math.min(start.y, last.y),
          w: Math.abs(last.x - start.x), h: Math.abs(last.y - start.y),
          color, width,
        }
      }
      if (tool === 'arrow') return { type: 'arrow', x: start.x, y: start.y, x2: last.x, y2: last.y, color, width }
      if (tool === 'pen') return { type: 'pen', points: points.slice(), color, width }
      return null
    }

    // Shapes stay editable until the screenshot is committed: click one to
    // select it, then change color / width / font size, drag to move it, or
    // press Delete to remove it. Selection is tracked by array index, which is
    // stable because shapes are only appended / filtered, never reordered.
    function shapeBBox(shape) {
      if (shape.type === 'rect' || shape.type === 'ellipse') {
        return { x: shape.x, y: shape.y, w: shape.w, h: shape.h }
      }
      if (shape.type === 'arrow') {
        return {
          x: Math.min(shape.x, shape.x2), y: Math.min(shape.y, shape.y2),
          w: Math.abs(shape.x2 - shape.x), h: Math.abs(shape.y2 - shape.y),
        }
      }
      if (shape.type === 'pen') {
        let x1 = Infinity
        let y1 = Infinity
        let x2 = -Infinity
        let y2 = -Infinity
        for (const [px, py] of shape.points) {
          if (px < x1) x1 = px
          if (py < y1) y1 = py
          if (px > x2) x2 = px
          if (py > y2) y2 = py
        }
        if (!Number.isFinite(x1)) return { x: 0, y: 0, w: 0, h: 0 }
        return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
      }
      // text is painted with textBaseline 'top', so (x, y) is the glyph-box origin.
      const size = shape.fontSize || DEFAULT_FONT
      const lines = String(shape.text == null ? '' : shape.text).split('\n')
      const longest = lines.reduce((m, line) => Math.max(m, measureTextWidth(line, size)), 1)
      return { x: shape.x, y: shape.y, w: longest, h: lines.length * size * 1.25 }
    }

    function distanceToSegment(px, py, x1, y1, x2, y2) {
      const dx = x2 - x1
      const dy = y2 - y1
      if (dx === 0 && dy === 0) return Math.hypot(px - x1, py - y1)
      let t = ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)
      t = Math.max(0, Math.min(1, t))
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
    }

    // Hit test from the topmost annotation down. Rect / ellipse / text use their
    // bounding box; freehand pen and arrows test the real segments, so a long
    // diagonal stroke does not swallow clicks in the empty corners of its bbox.
    function hitShape(shapes, point, tolerance) {
      for (let i = shapes.length - 1; i >= 0; i -= 1) {
        const shape = shapes[i]
        const pad = Math.max(tolerance, (shape.width || DEFAULT_WIDTH) / 2 + 2)
        if (shape.type === 'pen') {
          const pts = shape.points || []
          if (pts.length === 1 && Math.hypot(point.x - pts[0][0], point.y - pts[0][1]) <= pad) return i
          for (let k = 1; k < pts.length; k += 1) {
            if (distanceToSegment(point.x, point.y, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]) <= pad) return i
          }
          continue
        }
        if (shape.type === 'arrow') {
          const shaftPad = Math.max(pad, arrowHeadHalf(shape.width) * 0.55)
          if (distanceToSegment(point.x, point.y, shape.x, shape.y, shape.x2, shape.y2) <= shaftPad) return i
          if (Math.hypot(point.x - shape.x2, point.y - shape.y2) <= arrowHeadLength(shape.width)) return i
          continue
        }
        const b = shapeBBox(shape)
        if (point.x >= b.x - pad && point.x <= b.x + b.w + pad && point.y >= b.y - pad && point.y <= b.y + b.h + pad) return i
      }
      return -1
    }

    // Grips for the selected annotation: the same eight points as the capture
    // box for rect / ellipse / text / pen, and the two endpoints for an arrow,
    // so dragging re-aims the arrow instead of only scaling a box.
    function shapeHandlePoints(shape) {
      if (shape.type === "arrow") return [["a", shape.x, shape.y], ["b", shape.x2, shape.y2]]
      const b = shapeBBox(shape)
      return [
        ["nw", b.x, b.y], ["ne", b.x + b.w, b.y],
        ["sw", b.x, b.y + b.h], ["se", b.x + b.w, b.y + b.h],
        ["n", b.x + b.w / 2, b.y], ["s", b.x + b.w / 2, b.y + b.h],
        ["w", b.x, b.y + b.h / 2], ["e", b.x + b.w, b.y + b.h / 2],
      ]
    }

    function resizeShape(shape, mode, dx, dy) {
      if (shape.type === "arrow") {
        if (mode === "a") return { ...shape, x: shape.x + dx, y: shape.y + dy }
        return { ...shape, x2: shape.x2 + dx, y2: shape.y2 + dy }
      }
      const o = shapeBBox(shape)
      let b = { x: o.x, y: o.y, w: o.w, h: o.h }
      if (mode === "nw") b = { x: o.x + dx, y: o.y + dy, w: o.w - dx, h: o.h - dy }
      else if (mode === "ne") b = { x: o.x, y: o.y + dy, w: o.w + dx, h: o.h - dy }
      else if (mode === "sw") b = { x: o.x + dx, y: o.y, w: o.w - dx, h: o.h + dy }
      else if (mode === "se") b = { x: o.x, y: o.y, w: o.w + dx, h: o.h + dy }
      else if (mode === "n") b = { x: o.x, y: o.y + dy, w: o.w, h: o.h - dy }
      else if (mode === "s") b = { x: o.x, y: o.y, w: o.w, h: o.h + dy }
      else if (mode === "w") b = { x: o.x + dx, y: o.y, w: o.w - dx, h: o.h }
      else if (mode === "e") b = { x: o.x, y: o.y, w: o.w + dx, h: o.h }
      if (b.w < 0) { b.x += b.w; b.w = -b.w }
      if (b.h < 0) { b.y += b.h; b.h = -b.h }
      b.w = Math.max(2, b.w)
      b.h = Math.max(2, b.h)
      if (shape.type === "rect" || shape.type === "ellipse") {
        return { ...shape, x: b.x, y: b.y, w: b.w, h: b.h }
      }
      if (shape.type === "text") {
        const ratio = b.h / Math.max(1, o.h)
        const size = Math.max(8, Math.min(160, Math.round((shape.fontSize || DEFAULT_FONT) * ratio)))
        return { ...shape, x: b.x, y: b.y, fontSize: size }
      }
      if (shape.type === "pen") {
        const sx = o.w > 0.0001 ? b.w / o.w : 1
        const sy = o.h > 0.0001 ? b.h / o.h : 1
        return { ...shape, points: shape.points.map(([px, py]) => [b.x + (px - o.x) * sx, b.y + (py - o.y) * sy]) }
      }
      return shape
    }

    function translateShape(shape, dx, dy) {
      if (shape.type === 'arrow') {
        return { ...shape, x: shape.x + dx, y: shape.y + dy, x2: shape.x2 + dx, y2: shape.y2 + dy }
      }
      if (shape.type === 'pen') {
        return { ...shape, points: shape.points.map(([px, py]) => [px + dx, py + dy]) }
      }
      return { ...shape, x: shape.x + dx, y: shape.y + dy }
    }

    /* ------------------------------------------------------------------ */
    /* the snip overlay                                                    */
    /* ------------------------------------------------------------------ */

    function SnipOverlay(props) {
      const { dataUrl, slotProps, onCancel, onInsert } = props
      const rootRef = useRef(null)
      const imgRef = useRef(null)
      const [image, setImage] = useState(null)
      const [scale, setScale] = useState(1)
      const [box, setBox] = useState(null)
      const [draft, setDraft] = useState(null)
      const dragRef = useRef(null)
      const canvasRef = useRef(null)
      const drawRef = useRef(null)
      const textActiveRef = useRef(false)
      const [tool, setTool] = useState('select')
      const [color, setColor] = useState(DEFAULT_COLOR)
      const [width, setWidth] = useState(DEFAULT_WIDTH)
      const [fontSize, setFontSize] = useState(DEFAULT_FONT)
      const [shapes, setShapes] = useState([])
      const [live, setLive] = useState(null)
      const [textAt, setTextAt] = useState(null)
      const [textValue, setTextValue] = useState('')
      const [selected, setSelected] = useState(-1)
      const [editingIndex, setEditingIndex] = useState(-1)
      const barRef = useRef(null)
      const barDragRef = useRef(null)
      const barMovedRef = useRef(false)
      const barTapRef = useRef({ t: 0, x: 0, y: 0 })
      const [barPos, setBarPos] = useState(() => ({
        x: Math.max(8, Math.round(window.innerWidth / 2 - 220)),
        y: Math.max(8, Math.round(window.innerHeight - 96)),
      }))
      const shapeDragRef = useRef(null)
      const shapeResizeRef = useRef(null)
      // Mirror of the shape list so pointer handlers can know the index of a
      // shape they are about to append without calling setState inside an updater.
      const shapesRef = useRef(shapes)
      useEffect(() => { shapesRef.current = shapes }, [shapes])

      useEffect(() => {
        let alive = true
        loadImage(dataUrl).then((img) => { if (alive) setImage(img) }).catch(() => {})
        return () => { alive = false }
      }, [dataUrl])

      const fit = useCallback(() => {
        const root = rootRef.current
        const img = imgRef.current
        if (!root || !img) return
        const s = Math.min((root.clientWidth - 24) / img.naturalWidth, (root.clientHeight - 24) / img.naturalHeight, 1)
        setScale(s > 0 ? s : 1)
      }, [])

      useLayoutEffect(() => {
        fit()
        window.addEventListener('resize', fit)
        return () => window.removeEventListener('resize', fit)
      }, [fit, image])

      const viewW = image ? image.naturalWidth * scale : 0
      const viewH = image ? image.naturalHeight * scale : 0
      const viewX = image ? Math.max(0, (window.innerWidth - viewW) / 2) : 0
      const viewY = image ? Math.max(0, (window.innerHeight - viewH) / 2) : 0

      const toImage = useCallback((event) => {
        const rect = imgRef.current.getBoundingClientRect()
        return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale }
      }, [scale])

      const clamp = useCallback((b) => {
        if (!image) return b
        const x = Math.max(0, Math.min(b.x, image.naturalWidth))
        const y = Math.max(0, Math.min(b.y, image.naturalHeight))
        return {
          x, y,
          w: Math.max(0, Math.min(b.w, image.naturalWidth - x)),
          h: Math.max(0, Math.min(b.h, image.naturalHeight - y)),
        }
      }, [image])

      const handlePoints = useCallback((b) => ([
        ['nw', b.x, b.y], ['ne', b.x + b.w, b.y],
        ['sw', b.x, b.y + b.h], ['se', b.x + b.w, b.y + b.h],
        ['n', b.x + b.w / 2, b.y], ['s', b.x + b.w / 2, b.y + b.h],
        ['w', b.x, b.y + b.h / 2], ['e', b.x + b.w, b.y + b.h / 2],
      ]), [])

      useEffect(() => {
        const onMove = (event) => {
          const rs = shapeResizeRef.current
          if (rs) {
            const rp = toImage(event)
            setShapes((current) => current.map((s, i) => (i === rs.index ? resizeShape(rs.origin, rs.mode, rp.x - rs.start.x, rp.y - rs.start.y) : s)))
            return
          }
          const sdrag = shapeDragRef.current
          if (sdrag) {
            const p = toImage(event)
            const dx = p.x - sdrag.start.x
            const dy = p.y - sdrag.start.y
            setShapes((current) => current.map((s, i) => (i === sdrag.index ? translateShape(sdrag.origin, dx, dy) : s)))
            return
          }
          const drag = dragRef.current
          if (!drag) return
          const p = toImage(event)
          if (drag.mode === 'new') {
            setDraft(clamp({
              x: Math.min(drag.start.x, p.x),
              y: Math.min(drag.start.y, p.y),
              w: Math.abs(p.x - drag.start.x),
              h: Math.abs(p.y - drag.start.y),
            }))
            return
          }
          const o = drag.origin
          if (!o) return
          const dx = p.x - drag.start.x
          const dy = p.y - drag.start.y
          let next = { ...o }
          if (drag.mode === 'move') next = { x: o.x + dx, y: o.y + dy, w: o.w, h: o.h }
          else if (drag.mode === 'nw') next = { x: o.x + dx, y: o.y + dy, w: o.w - dx, h: o.h - dy }
          else if (drag.mode === 'ne') next = { x: o.x, y: o.y + dy, w: o.w + dx, h: o.h - dy }
          else if (drag.mode === 'sw') next = { x: o.x + dx, y: o.y, w: o.w - dx, h: o.h + dy }
          else if (drag.mode === 'se') next = { x: o.x, y: o.y, w: o.w + dx, h: o.h + dy }
          else if (drag.mode === 'n') next = { x: o.x, y: o.y + dy, w: o.w, h: o.h - dy }
          else if (drag.mode === 's') next = { x: o.x, y: o.y, w: o.w, h: o.h + dy }
          else if (drag.mode === 'w') next = { x: o.x + dx, y: o.y, w: o.w - dx, h: o.h }
          else if (drag.mode === 'e') next = { x: o.x, y: o.y, w: o.w + dx, h: o.h }
          if (next.w < 0) { next.x += next.w; next.w = -next.w }
          if (next.h < 0) { next.y += next.h; next.h = -next.h }
          setBox(clamp(next))
        }
        const onUp = () => {
          shapeResizeRef.current = null
          shapeDragRef.current = null
          const drag = dragRef.current
          dragRef.current = null
          if (!drag || drag.mode !== 'new') return
          setDraft((current) => {
            if (current && current.w > 4 && current.h > 4) setBox(current)
            return null
          })
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        return () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
        }
      }, [toImage, clamp])

      // ---- annotation drawing -------------------------------------------
      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas || !image) return
        const ctx = canvas.getContext('2d')
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        paintShapes(ctx, live ? shapes.concat([live]) : shapes, 0, 0)
        const picked = selected >= 0 ? shapes[selected] : null
        if (picked) {
          const b = shapeBBox(picked)
          ctx.save()
          ctx.strokeStyle = '#07c160'
          ctx.lineWidth = 1
          ctx.setLineDash([5, 4])
          ctx.strokeRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6)
          ctx.restore()
        }
      }, [shapes, live, image, selected])

      const onCanvasPointerDown = useCallback((event) => {
        if (tool === 'select') return
        event.stopPropagation()
        event.preventDefault()
        const p = toImage(event)
        if (tool === 'text') {
          textActiveRef.current = true
          setEditingIndex(-1)
          setTextAt({ x: p.x, y: p.y })
          setTextValue('')
          return
        }
        drawRef.current = { tool, start: p, color, width, points: [[p.x, p.y]], shape: null }
      }, [tool, color, width, toImage])

      useEffect(() => {
        const onMove = (event) => {
          const draw = drawRef.current
          if (!draw) return
          const p = toImage(event)
          if (draw.tool === 'pen') {
            draw.points.push([p.x, p.y])
            draw.shape = { type: 'pen', points: draw.points.slice(), color: draw.color, width: draw.width }
          } else {
            draw.shape = makeShape(draw.tool, draw.start, p, draw.points, draw.color, draw.width)
          }
          setLive(draw.shape)
        }
        const onUp = () => {
          const draw = drawRef.current
          if (!draw) return
          drawRef.current = null
          const shape = draw.shape
          setLive(null)
          if (!shape) return
          if (shape.type === 'rect' || shape.type === 'ellipse') {
            if (shape.w < 3 || shape.h < 3) return
          } else if (shape.type === 'arrow') {
            if (Math.abs(shape.x2 - shape.x) < 3 && Math.abs(shape.y2 - shape.y) < 3) return
          } else if (shape.type === 'pen') {
            if (shape.points.length < 3) return
          }
          const index = shapesRef.current.length
          shapesRef.current = shapesRef.current.concat([shape])
          setShapes((current) => current.concat([shape]))
          // WeChat style: once a shape is drawn the tool falls back to the
          // selection arrow and the new shape stays selected, so the next click
          // grabs it for colour / thickness / position changes instead of
          // starting yet another shape.
          setSelected(index)
          setTool('select')
        }
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onUp)
        return () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', onUp)
        }
      }, [toImage])

      // Changing a style while a shape is selected edits that shape instead of
      // only setting the defaults for the next one.
      const patchSelected = useCallback((patch) => {
        setShapes((current) => current.map((s, i) => (i === selected ? { ...s, ...patch } : s)))
      }, [selected])

      const commitText = useCallback(() => {
        if (!textActiveRef.current) return
        textActiveRef.current = false
        const at = textAt
        const value = textValue
        const target = editingIndex
        setTextAt(null)
        setTextValue('')
        setEditingIndex(-1)
        if (!at) return
        if (target >= 0) {
          // Re-editing an existing label: empty text removes it, otherwise the
          // text, colour and font size are replaced in place.
          if (!value.trim()) {
            setShapes((current) => current.filter((s, i) => i !== target))
            setSelected(-1)
            return
          }
          setShapes((current) => current.map((s, i) => (i === target ? { ...s, text: value.trim(), color, fontSize } : s)))
          setSelected(target)
          return
        }
        if (!value.trim()) return
        const index = shapesRef.current.length
        const shape = { type: 'text', x: at.x, y: at.y, text: value.trim(), color, fontSize }
        shapesRef.current = shapesRef.current.concat([shape])
        setShapes((current) => current.concat([shape]))
        setSelected(index)
        setTool('select')
      }, [textAt, textValue, color, fontSize, editingIndex])

      const onSurfacePointerDown = (event) => {
        if (tool !== 'select') return
        const role = event.target && event.target.dataset ? event.target.dataset.role : undefined
        if (role) return
        const p = toImage(event)
        // Selecting an existing annotation takes priority over starting a new
        // selection, so a click on a drawn shape grabs it instead of resetting.
        const hit = hitShape(shapes, p, (HANDLE + 6) / scale)
        if (hit >= 0) {
          setSelected(hit)
          shapeDragRef.current = { index: hit, start: p, origin: shapes[hit] }
          return
        }
        setSelected(-1)
        let mode = 'new'
        if (box) {
          const tol = (HANDLE + 6) / scale
          for (const [id, hx, hy] of handlePoints(box)) {
            if (Math.abs(p.x - hx) <= tol && Math.abs(p.y - hy) <= tol) { mode = id; break }
          }
          if (mode === 'new' && p.x > box.x && p.x < box.x + box.w && p.y > box.y && p.y < box.y + box.h) mode = 'move'
        }
        dragRef.current = { mode, start: p, origin: box }
        if (mode === 'new') setDraft({ x: p.x, y: p.y, w: 0, h: 0 })
      }

      // Double-clicking a text label reopens the inline editor with its current
      // content, so a typo or a badly placed caption can be fixed at any time.
      const onSurfaceDoubleClick = (event) => {
        if (tool !== 'select') return
        const role = event.target && event.target.dataset ? event.target.dataset.role : undefined
        if (role) return
        const p = toImage(event)
        const hit = hitShape(shapes, p, (HANDLE + 6) / scale)
        if (hit < 0) {
          if (box && p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h) {
            event.preventDefault()
            onInsert(box, shapes)
          }
          return
        }
        const shape = shapes[hit]
        if (shape.type !== 'text') return
        event.preventDefault()
        setSelected(hit)
        setEditingIndex(hit)
        setColor(shape.color || DEFAULT_COLOR)
        setFontSize(shape.fontSize || DEFAULT_FONT)
        setTextAt({ x: shape.x, y: shape.y })
        setTextValue(shape.text || '')
        textActiveRef.current = true
      }

      const onShapeHandlePointerDown = (event, mode) => {
        event.stopPropagation()
        event.preventDefault()
        if (selected < 0) return
        const shape = shapes[selected]
        if (!shape) return
        shapeResizeRef.current = { index: selected, mode, start: toImage(event), origin: shape }
      }

      const onHandlePointerDown = (event, mode) => {
        event.stopPropagation()
        event.preventDefault()
        dragRef.current = { mode, start: toImage(event), origin: box }
      }

      useEffect(() => { ensureWechatStyles() }, [])

      const barPosRef = useRef(barPos)
      useEffect(() => { barPosRef.current = barPos }, [barPos])

      const showSubBar = tool !== 'select' || (selected >= 0 && !!shapes[selected])

      const placeBarDefault = useCallback((force) => {
        if (!force && barMovedRef.current) return
        const el = barRef.current
        const bw = el ? el.offsetWidth : 440
        const bh = el ? el.offsetHeight : 44
        const cx = box ? viewX + (box.x + box.w / 2) * scale : window.innerWidth / 2
        let left = Math.round(cx - bw / 2)
        left = Math.max(8, Math.min(left, window.innerWidth - bw - 8))
        let top
        // Reserve room between selection edge and main bar so the sub-bar
        // (which floats 8px above/below the main bar, ~40px tall) never overlaps
        // the green selection border or handles.
        const stackGap = showSubBar ? 58 : 12
        if (box) {
          const selBottom = viewY + (box.y + box.h) * scale
          const selTop = viewY + box.y * scale
          const below = selBottom + stackGap
          top = below + bh <= window.innerHeight - 8
            ? below
            : Math.max(8, selTop - bh - stackGap)
        } else {
          top = Math.max(8, window.innerHeight - bh - 40)
        }
        setBarPos({ x: left, y: Math.round(top) })
      }, [box, viewX, viewY, scale, showSubBar])

      useLayoutEffect(() => { placeBarDefault(false) }, [placeBarDefault])

      useEffect(() => {
        const onResize = () => {
          const el = barRef.current
          const bw = el ? el.offsetWidth : 440
          const bh = el ? el.offsetHeight : 44
          setBarPos((p) => ({
            x: Math.max(8, Math.min(p.x, window.innerWidth - bw - 8)),
            y: Math.max(8, Math.min(p.y, window.innerHeight - bh - 8)),
          }))
        }
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [])

      const onBarPointerDown = (event) => {
        if (event.button !== 0) return
        // Do not preventDefault on pointerdown: Chromium suppresses dblclick when
        // the primary pointer press is default-prevented. userSelect:'none' on
        // the dock already keeps labels from being selected while dragging.
        event.stopPropagation()
        if (event.target && event.target.closest && event.target.closest('button, input')) return
        // Manual double-tap detection on the non-button bar area (grip handle):
        // works regardless of pointer capture or native dblclick suppression.
        const now = Date.now()
        const last = barTapRef.current
        if (now - last.t < 350 && Math.hypot(event.clientX - last.x, event.clientY - last.y) < 14) {
          barDragRef.current = null
          barMovedRef.current = false
          barTapRef.current = { t: 0, x: 0, y: 0 }
          placeBarDefault(true)
          return
        }
        barTapRef.current = { t: now, x: event.clientX, y: event.clientY }
        const p = barPosRef.current
        barDragRef.current = { startX: event.clientX, startY: event.clientY, originX: p.x, originY: p.y }
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch {}
      }
      const onBarPointerMove = (event) => {
        const d = barDragRef.current
        if (!d) return
        event.stopPropagation()
        if (Math.abs(event.clientX - d.startX) < 3 && Math.abs(event.clientY - d.startY) < 3) return
        barMovedRef.current = true
        const el = barRef.current
        const bw = el ? el.offsetWidth : 440
        const bh = el ? el.offsetHeight : 44
        const x = Math.max(8, Math.min(d.originX + (event.clientX - d.startX), window.innerWidth - bw - 8))
        const y = Math.max(8, Math.min(d.originY + (event.clientY - d.startY), window.innerHeight - bh - 8))
        setBarPos({ x: Math.round(x), y: Math.round(y) })
      }
      const onBarPointerUp = (event) => {
        if (!barDragRef.current) return
        barDragRef.current = null
        try { event.currentTarget.releasePointerCapture(event.pointerId) } catch {}
      }

      useEffect(() => {
        const onKey = (event) => {
          if (textActiveRef.current) return
          if (event.key === 'Escape') { event.preventDefault(); onCancel() }
          if ((event.key === 'Delete' || event.key === 'Backspace') && selected >= 0) {
            event.preventDefault()
            setShapes((current) => current.filter((s, i) => i !== selected))
            setSelected(-1)
            return
          }
          if (event.key === 'Enter' && box && tool === 'select') { event.preventDefault(); onInsert(box, shapes) }
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [box, onCancel, onInsert, tool, shapes, selected])

      const selectedShape = selected >= 0 ? shapes[selected] : null
      const active = box ?? draft
      const view = active ? {
        left: viewX + active.x * scale,
        top: viewY + active.y * scale,
        width: active.w * scale,
        height: active.h * scale,
      } : null

      const S = surfaceVars()
      const ghostStyle = {
        padding: '9px 20px', borderRadius: 8, cursor: 'pointer', fontFamily: 'inherit',
        fontSize: 14, lineHeight: '20px', color: S.text,
        background: S.subtle, border: '1px solid ' + S.border,
      }

      const activeColor = selectedShape ? (selectedShape.color || color) : color
      const activeWidth = selectedShape ? (selectedShape.width || width) : width
      const activeFont = selectedShape && selectedShape.type === 'text' ? (selectedShape.fontSize || DEFAULT_FONT) : fontSize
      const subBarAbove = barPos.y > 104

      const vSep = h('span', {
        style: { width: 1, height: 20, background: '#e5e7eb', margin: '0 5px', flex: '0 0 auto', pointerEvents: 'none' },
      })

      const stopBtn = (props) => ({
        type: 'button',
        ...props,
        onPointerDown: (event) => { event.stopPropagation(); event.preventDefault() },
      })

      const subBarStyle = {
        position: 'absolute', left: 0,
        ...(subBarAbove ? { bottom: 'calc(100% + 8px)' } : { top: 'calc(100% + 8px)' }),
        display: 'flex', alignItems: 'center', gap: 6,
        padding: '6px 10px', borderRadius: 10, background: '#ffffff', color: '#1f2329',
        boxShadow: '0 4px 18px rgba(0,0,0,.18)', border: '1px solid rgba(0,0,0,.06)',
        whiteSpace: 'nowrap',
      }

      return h('div', {
        ref: rootRef,
        style: {
          position: 'fixed', inset: 0, zIndex: OVERLAY_Z,
          background: 'rgba(0,0,0,0.45)', cursor: 'crosshair',
          userSelect: 'none', touchAction: 'none',
        },
        onPointerDown: onSurfacePointerDown,
        onDoubleClick: onSurfaceDoubleClick,
        onContextMenu: (event) => { event.preventDefault(); onCancel() },
      },
        h('img', {
          ref: imgRef, src: dataUrl, alt: 'screenshot', draggable: false,
          style: {
            position: 'absolute', left: viewX, top: viewY, width: viewW, height: viewH,
            boxShadow: '0 10px 40px rgba(0,0,0,.5)', pointerEvents: 'none',
          },
        }),
        image && h('canvas', {
          ref: canvasRef,
          width: image.naturalWidth,
          height: image.naturalHeight,
          'data-role': 'annotation-canvas',
          onPointerDown: onCanvasPointerDown,
          style: {
            position: 'absolute', left: viewX, top: viewY, width: viewW, height: viewH,
            pointerEvents: tool === 'select' ? 'none' : 'auto',
            cursor: tool === 'text' ? 'text' : 'crosshair',
          },
        }),
        view && h('div', {
          style: {
            position: 'absolute', left: view.left, top: view.top, width: view.width, height: view.height,
            outline: '2px solid #07c160', boxShadow: '0 0 0 1px rgba(0,0,0,.35)', pointerEvents: 'none',
          },
        }),
        view && active && h('div', {
          'data-role': 'size-badge',
          style: {
            position: 'absolute', left: view.left, top: Math.max(6, view.top - 29),
            padding: '2px 8px', borderRadius: 4, background: 'rgba(20,20,20,.78)', color: '#ffffff',
            fontSize: 12, lineHeight: '20px', pointerEvents: 'none', whiteSpace: 'nowrap',
          },
        }, Math.round(active.w) + ' × ' + Math.round(active.h)),
        !view && h('div', {
          style: {
            position: 'fixed', top: 20, left: '50%', transform: 'translateX(-50%)',
            zIndex: OVERLAY_Z + 1, padding: '6px 14px', borderRadius: 6,
            background: 'rgba(20,20,20,.74)', color: '#ffffff', fontSize: 13, lineHeight: '18px',
            pointerEvents: 'none', whiteSpace: 'nowrap',
          },
        }, '拖动鼠标框选区域 · Enter 或双击选区完成 · Esc / 右键取消'),
        box && handlePoints(box).map(([id, hx, hy]) => h('div', {
          key: id,
          'data-role': 'handle',
          onPointerDown: (event) => onHandlePointerDown(event, id),
          style: {
            position: 'absolute', left: viewX + hx * scale - HANDLE / 2, top: viewY + hy * scale - HANDLE / 2,
            width: HANDLE, height: HANDLE, background: '#ffffff', border: '1.5px solid #07c160',
            borderRadius: 2, pointerEvents: 'auto', cursor: 'pointer',
          },
        })),
        tool === 'select' && selectedShape && shapeHandlePoints(selectedShape).map(([id, hx, hy]) => h('div', {
          key: 'sh-' + id,
          'data-role': 'shape-handle',
          'data-hs': id,
          onPointerDown: (event) => onShapeHandlePointerDown(event, id),
          style: {
            position: 'absolute', left: viewX + hx * scale - HANDLE / 2, top: viewY + hy * scale - HANDLE / 2,
            width: HANDLE, height: HANDLE, background: '#07c160', border: '1.5px solid #ffffff',
            borderRadius: '50%', pointerEvents: 'auto', cursor: 'pointer',
          },
        })),
        createPortal(h('div', {
          'data-role': 'bar-dock',
          style: {
            position: 'fixed', left: barPos.x, top: barPos.y, zIndex: OVERLAY_Z + 2,
            userSelect: 'none', touchAction: 'none', fontFamily: 'inherit',
          },
          onPointerDown: onBarPointerDown,
          onPointerMove: onBarPointerMove,
          onPointerUp: onBarPointerUp,
          onPointerCancel: onBarPointerUp,
          onContextMenu: (event) => { event.preventDefault(); event.stopPropagation() },
        },
          showSubBar && h('div', { 'data-role': 'style-bar', style: subBarStyle },
            TOOL_COLORS.map((c) => h('button', {
              key: c,
              ...stopBtn({
                'data-role': 'color-' + c.replace('#', ''),
                className: 'dsh-wx-subbtn',
                title: '颜色 ' + c,
                style: {
                  width: 28, minWidth: 28, padding: 0,
                },
                onClick: (event) => { event.stopPropagation(); setColor(c); if (selected >= 0) patchSelected({ color: c }) },
              })},
              h('span', {
                style: {
                  width: 16, height: 16, borderRadius: '50%', background: c,
                  border: activeColor === c ? '2px solid #07c160' : '1px solid rgba(0,0,0,.22)',
                  boxSizing: 'border-box',
                  boxShadow: activeColor === c ? '0 0 0 2px #e6f7ec' : 'none',
                  pointerEvents: 'none',
                },
              }),
            )),
            h('span', { style: { width: 1, height: 18, background: '#e5e7eb', margin: '0 2px' } }),
            TOOL_WIDTHS.map((w) => h('button', {
              key: 'w' + w,
              ...stopBtn({
                'data-role': 'width-' + w,
                className: 'dsh-wx-subbtn',
                'data-active': activeWidth === w ? '1' : '0',
                title: '粗细 ' + w + 'px',
                onClick: (event) => { event.stopPropagation(); setWidth(w); if (selected >= 0) patchSelected({ width: w }) },
              })},
              h('span', {
                style: { display: 'inline-block', width: 16, height: Math.min(10, w), borderRadius: 10, background: 'currentColor', pointerEvents: 'none' },
              }),
            )),
            (tool === 'text' || (selectedShape && selectedShape.type === 'text')) ? [
              h('span', { key: 'fsep', style: { width: 1, height: 18, background: '#e5e7eb', margin: '0 2px' } }),
              ...TEXT_SIZES.map((s) => h('button', {
                key: 'f' + s,
                ...stopBtn({
                  'data-role': 'font-' + s,
                  className: 'dsh-wx-subbtn',
                  'data-active': activeFont === s ? '1' : '0',
                  title: '字号 ' + s,
                  onClick: (event) => { event.stopPropagation(); setFontSize(s); if (selected >= 0) patchSelected({ fontSize: s }) },
                })},
                String(s),
              )),
            ] : null,
            selected >= 0 ? [
              h('span', { key: 'dsep', style: { width: 1, height: 18, background: '#e5e7eb', margin: '0 2px' } }),
              h('button', {
                key: 'del',
                ...stopBtn({
                  'data-role': 'delete-shape',
                  className: 'dsh-wx-btn',
                  'data-danger': '1',
                  title: '删除选中标注 (Delete)',
                  style: { width: 28, height: 28 },
                  onClick: (event) => {
                    event.stopPropagation()
                    setShapes((cur) => cur.filter((s, i) => i !== selected))
                    setSelected(-1)
                  },
                })},
                ToolIcon('trash', 16),
              ),
            ] : null,
          ),
          h('div', {
            ref: barRef,
            'data-role': 'toolbar',
            'data-style': 'wechat',
            style: {
              position: 'relative', display: 'flex', alignItems: 'center', gap: 2,
              height: 44, padding: '4px 8px 4px 4px', boxSizing: 'border-box',
              borderRadius: 12, background: '#ffffff', color: '#1f2329',
              boxShadow: '0 6px 24px rgba(0,0,0,.22)', border: '1px solid rgba(0,0,0,.06)',
            },
          },
            h('div', {
              'data-role': 'bar-drag-handle',
              title: '按住拖动工具栏 · 双击复位到选区旁',
              style: {
                width: 24, height: 36, flex: '0 0 auto', cursor: 'grab', borderRadius: 6,
                display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8a9199',
              },
              onDoubleClick: (event) => {
                event.stopPropagation()
                barMovedRef.current = false
                placeBarDefault(true)
              },
            }, GRIP_ICON),
            TOOLS.map((t) => h('button', {
              key: t.id,
              ...stopBtn({
                'data-role': 'tool-' + t.id,
                className: 'dsh-wx-btn',
                'data-active': tool === t.id ? '1' : '0',
                title: (t.id === 'select' ? '选择 / 调整选区' : t.label) + (tool === t.id ? '（当前）' : ''),
                onClick: (event) => {
                  event.stopPropagation()
                  if (tool === 'text' && t.id !== 'text') commitText()
                  setTool(t.id)
                  if (t.id !== 'select') setSelected(-1)
                },
              })},
              ToolIcon(t.id),
            )),
            vSep,
            h('button', {
              ...stopBtn({
                'data-role': 'undo',
                className: 'dsh-wx-btn',
                disabled: shapes.length === 0,
                title: '撤销上一步标注',
                onClick: (event) => { event.stopPropagation(); setShapes((cur) => cur.slice(0, -1)); setSelected(-1) },
              })},
              ToolIcon('undo'),
            ),
            h('button', {
              ...stopBtn({
                'data-role': 'clear',
                className: 'dsh-wx-btn',
                disabled: shapes.length === 0,
                title: '清空全部标注',
                onClick: (event) => { event.stopPropagation(); setShapes([]); setSelected(-1) },
              })},
              ToolIcon('clear'),
            ),
            vSep,
            h('button', {
              ...stopBtn({
                'data-role': 'cancel',
                className: 'dsh-wx-btn',
                'data-danger': '1',
                title: '取消截图 (Esc)',
                onClick: (event) => { event.stopPropagation(); onCancel() },
              })},
              h('span', { style: { color: '#4b5563', display: 'inline-flex', pointerEvents: 'none' } }, ToolIcon('close')),
            ),
            h('button', {
              ...stopBtn({
                'data-role': 'done',
                className: 'dsh-wx-btn',
                disabled: !box,
                title: box ? '完成并插入截图 (Enter)' : '请先框选区域',
                onClick: (event) => { event.stopPropagation(); if (box) onInsert(box, shapes) },
              })},
              h('span', { style: { color: '#07c160', display: 'inline-flex', pointerEvents: 'none' } }, ToolIcon('check')),
            ),
          ),
        ), document.body),
                textAt && createPortal(h('div', {
            style: {
              position: 'fixed', zIndex: OVERLAY_Z + 5, left: viewX + textAt.x * scale, top: viewY + textAt.y * scale,
              display: 'flex', gap: 6, alignItems: 'center', padding: '6px 8px', borderRadius: 8,
              background: S.bg, border: '1px solid ' + S.border,
            },
          },
            h('input', {
              autoFocus: true,
              'data-role': 'text-input',
              value: textValue,
              placeholder: '输入文字…',
              onChange: (event) => setTextValue(event.target.value),
              onKeyDown: (event) => {
                event.stopPropagation()
                if (event.key === 'Enter') { event.preventDefault(); commitText() }
                if (event.key === 'Escape') { event.preventDefault(); textActiveRef.current = false; setTextAt(null); setTextValue(''); setEditingIndex(-1) }
              },
              style: {
                width: 180, padding: '5px 8px', borderRadius: 6, fontSize, fontFamily: 'inherit',
                border: '1px solid ' + S.border, background: 'var(--dsw-alias-bg-base, rgba(0,0,0,.4))', color: S.text, outline: 'none',
              },
            }),
            h('button', {
              type: 'button', 'data-role': 'text-ok', style: ghostStyle,
              onPointerDown: (event) => { event.stopPropagation(); event.preventDefault() },
              onClick: (event) => { event.stopPropagation(); commitText() },
            }, '确定'),
          ), document.body),
        )
    }


    /* ------------------------------------------------------------------ */
    /* composer button                                                     */
    /* ------------------------------------------------------------------ */

    const MODES = [
      { id: 'dsh', label: '截取 DSH 窗口', hint: '只截当前这个 DSH 窗口' },
      { id: 'screen', label: '隐藏 DSH 窗口，截取其他', hint: '先把 DSH 隐藏，再抓整屏' },
    ]

    const CaretIcon = () => h('svg', {
      width: 10, height: 10, viewBox: '0 0 10 10', fill: 'currentColor', 'aria-hidden': 'true',
    }, h('path', { d: 'M1 3 L5 7.5 L9 3 Z' }))

    /* DSH projects its resolved palette onto <body> as --dsw-alias-* custom
       properties and toggles body[data-ds-dark-theme]. Floating surfaces below
       consume those tokens, so 浅色 / 深色 / 跟随系统 is followed live with no
       theme switch inside this plugin. Fallbacks keep the classic dark shell
       when the script runs outside DSH. */
    const surfaceVars = () => ({
      bg: 'var(--dsw-alias-bg-base, rgba(28,28,32,.98))',
      subtle: 'var(--dsw-alias-bg-subtle, rgba(255,255,255,.10))',
      text: 'var(--dsw-alias-label-primary, #ffffff)',
      hint: 'var(--dsw-alias-label-tertiary, rgba(255,255,255,.62))',
      border: 'var(--dsw-alias-border-l2, rgba(255,255,255,.24))',
      shadow: '0 12px 32px rgba(0,0,0,.32)',
    })

    function ModeMenu(props) {
      const { anchor, onPick, onClose, onMouseEnter, onMouseLeave } = props
      const menuRef = useRef(null)
      const S = surfaceVars()

      useEffect(() => {
        const onPointerDown = (event) => {
          const el = menuRef.current
          if (el && el.contains(event.target)) return
          onClose()
        }
        const onKey = (event) => { if (event.key === 'Escape') onClose() }
        document.addEventListener('pointerdown', onPointerDown, true)
        window.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          window.removeEventListener('keydown', onKey, true)
        }
      }, [onClose])

      const item = (mode) => h('button', {
        key: mode.id,
        type: 'button',
        'data-role': 'mode-' + mode.id,
        style: {
          display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px',
          borderRadius: 8, border: 'none', background: 'transparent', color: S.text,
          fontFamily: 'inherit', fontSize: 13, lineHeight: '18px', cursor: 'pointer',
        },
        onPointerDown: (event) => { event.stopPropagation(); event.preventDefault() },
        onClick: (event) => { event.stopPropagation(); onPick(mode.id) },
      },
        h('div', { style: { fontSize: 13 } }, mode.label),
        h('div', { style: { fontSize: 11, color: S.hint, marginTop: 2 } }, mode.hint),
      )

      return createPortal(h('div', {
        ref: menuRef,
        'data-shot-picker-menu': 'shot-picker',
        onMouseEnter,
        onMouseLeave,
        style: {
          position: 'fixed', left: anchor.left, top: anchor.top, zIndex: OVERLAY_Z + 4,
          minWidth: 228, padding: 6, borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 2,
          background: S.bg, border: '1px solid ' + S.border,
          boxShadow: S.shadow, fontFamily: 'inherit',
        },
      }, MODES.map(item)), document.body)
    }

    function ScreenshotButton(props) {
      const [busy, setBusy] = useState(false)
      const [snip, setSnip] = useState(null)
      const [menu, setMenu] = useState(null)
      const toastRef = useRef(null)
      const iconRef = useRef(null)
      const openTimerRef = useRef(null)
      const closeTimerRef = useRef(null)

      const clearTimers = useCallback(() => {
        clearTimeout(openTimerRef.current)
        clearTimeout(closeTimerRef.current)
        openTimerRef.current = null
        closeTimerRef.current = null
      }, [])
      useEffect(() => () => clearTimers(), [clearTimers])

      const showToast = useCallback((message) => {
        const S = surfaceVars()
        if (toastRef.current) toastRef.current.remove()
        const node = document.createElement('div')
        node.textContent = message
        node.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:' + (OVERLAY_Z + 3) +
          ';padding:9px 16px;border-radius:8px;font-size:13px;background:' + S.bg + ';color:' + S.text + ';' +
          'border:1px solid ' + S.border + ';box-shadow:0 6px 20px rgba(0,0,0,.28);pointer-events:none;'
        document.body.appendChild(node)
        toastRef.current = node
        setTimeout(() => { node.remove(); if (toastRef.current === node) toastRef.current = null }, 2600)
      }, [])

      const start = useCallback(async (mode) => {
        clearTimers()
        setMenu(null)
        setBusy(true)
        try {
          const response = await fetch(CAPTURE_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode }),
          })
          const data = await response.json().catch(() => ({}))
          if (!response.ok || !data?.ok) throw new Error(data?.error || ('http ' + response.status))
          try { window.focus() } catch { /* the host restores the window after a screen-mode capture */ }
          setSnip({ dataUrl: 'data:image/png;base64,' + data.pngBase64 })
        } catch (e) {
          showToast('截图失败：' + String(e?.message ?? e))
        } finally {
          setBusy(false)
        }
      }, [clearTimers, showToast])

      const insert = useCallback(async (box, shapes) => {
        if (!snip) return
        let img
        try { img = await loadImage(snip.dataUrl) } catch { showToast('图片解码失败'); return }
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(box.w))
        canvas.height = Math.max(1, Math.round(box.h))
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, Math.round(box.x), Math.round(box.y), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height)
        if (shapes && shapes.length) paintShapes(ctx, shapes, Math.round(box.x), Math.round(box.y))
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
        if (!blob) { showToast('裁剪失败'); return }
        const result = await insertIntoComposer(blob, props)
        setSnip(null)
        showToast(result.ok ? '截图已插入会话' : '插入失败，请重试')
      }, [snip, props, showToast])

      useEffect(() => {
        const sweep = () => {
          // Drop the buttons left over by older builds of this plugin (v13 / v14 /
          // v15 and their 'shot-picker-*' ids) so a stale install can never
          // shadow the current one. Only this plugin's own namespace is
          // touched - other plugins are left alone.
          const LEGACY_OWNERS = ['v13', 'v14', 'v15', 'shot-picker-v14', 'shot-picker-v15']
          document.querySelectorAll('[data-shot-picker]').forEach((el) => {
            const owner = el.getAttribute('data-shot-picker')
            if (owner !== 'shot-picker' && LEGACY_OWNERS.indexOf(owner) !== -1) el.remove()
          })
          document.querySelectorAll('button[aria-label="截图"]').forEach((el) => {
            if (!el.getAttribute('data-shot-picker')) el.remove()
          })
        }
        sweep()
        const observer = new MutationObserver(sweep)
        observer.observe(document.body, { childList: true, subtree: true })
        return () => observer.disconnect()
      }, [])

      const openMenu = useCallback(() => {
        const el = iconRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const width = 236
        const menuHeight = 120
        const left = Math.max(8, Math.min(rect.left - width + 28, window.innerWidth - width - 8))
        const below = rect.bottom + 6
        const top = below + menuHeight > window.innerHeight
          ? Math.max(8, rect.top - menuHeight - 6)
          : below
        setMenu({ left, top })
      }, [])

      const scheduleOpen = useCallback(() => {
        clearTimeout(closeTimerRef.current)
        clearTimeout(openTimerRef.current)
        openTimerRef.current = setTimeout(() => {
          openTimerRef.current = null
          openMenu()
        }, 120)
      }, [openMenu])

      const scheduleClose = useCallback(() => {
        clearTimeout(openTimerRef.current)
        clearTimeout(closeTimerRef.current)
        closeTimerRef.current = setTimeout(() => {
          closeTimerRef.current = null
          setMenu(null)
        }, 280)
      }, [])

      return h(React.Fragment, null,
        h('button', {
          ref: iconRef,
          type: 'button',
          title: '截图（悬停选择模式，点击直接截 DSH 窗口）',
          'aria-label': '截图 DSH 窗口',
          'data-shot-picker': 'shot-picker',
          disabled: busy,
          style: {
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 28, height: 28, borderRadius: 8, border: 'none', background: 'transparent',
            color: 'inherit', cursor: busy ? 'progress' : 'pointer', padding: 0,
          },
          onPointerDown: (event) => { event.stopPropagation() },
          onMouseEnter: scheduleOpen,
          onMouseLeave: scheduleClose,
          onContextMenu: (event) => {
            event.preventDefault()
            event.stopPropagation()
            clearTimers()
            if (menu) setMenu(null); else openMenu()
          },
          onClick: (event) => { event.stopPropagation(); start('dsh') },
        }, h(ScissorsIcon)),
        menu && h(ModeMenu, {
          anchor: menu,
          onPick: (mode) => start(mode),
          onClose: () => { clearTimers(); setMenu(null) },
          onMouseEnter: () => clearTimeout(closeTimerRef.current),
          onMouseLeave: scheduleClose,
        }),
        snip && createPortal(h(SnipOverlay, {
          dataUrl: snip.dataUrl,
          slotProps: props,
          onCancel: () => setSnip(null),
          onInsert: insert,
        }), document.body),
      )
    }

    function apply(ctx) {
      if (!IS_WINDOWS) {
        ctx.logger?.warn?.('dsh-shot-picker: not injected - the capture helper needs Windows PowerShell')
        return
      }
      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'shot-picker',
        order: 70,
        inject: (sessionId) => ({ sessionId }),
      }, ScreenshotButton))
    }

    return { apply, inject, name }
  },
})
