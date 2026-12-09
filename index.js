// Host side of dsh-shot-picker.
//
// Loopback-only routes behind the composer's scissors button and its caret menu:
//   POST /dsh-shot-picker/capture  { mode: 'dsh' | 'screen' | 'window' | 'active', hwnd?: number }
//   GET  /dsh-shot-picker/windows
//
// WHY inject = ['webServer']: the plugin is applied while the loader tree is
// still booting. Without the declared dependency, ctx.get('webServer') is
// undefined at apply time and the routes are never registered - the client
// bundle still loads, so the buttons appear but every request 404s.
//
// WHY the capture runs in a child powershell.exe: the DSH window is
// per-monitor DPI aware (150% on this machine). A DPI-unaware capture process
// gets virtualised window coordinates while PrintWindow paints at physical
// scale, which is what made the picture look magnified and cropped. The
// script switches itself to PER_MONITOR_AWARE_V2 before touching any window.

import { execFile } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const scriptsDir = path.join(here, '..', 'scripts')

const name = 'shot-picker'
const inject = ['webServer']

function isLoopbackHost(host) {
  if (typeof host !== 'string' || host === '') return false
  const trimmed = host.trim()
  const hostname = trimmed.startsWith('[')
    ? trimmed.slice(1, trimmed.indexOf(']'))
    : trimmed.split(':')[0]
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '0.0.0.0'
}

// Windows PowerShell 5.1 ships with Windows; PowerShell 7 (pwsh) is used
// as a fallback when the classic host is not available.
const SHELLS = ['powershell.exe', 'pwsh.exe']

function runScript(scriptName, args) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(scriptsDir, scriptName)
    const attempt = (index) => {
      if (index >= SHELLS.length) {
        reject(new Error('no PowerShell executable found (tried: ' + SHELLS.join(', ') + ')'))
        return
      }
      execFile(
        SHELLS[index],
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args],
        { timeout: 60000, windowsHide: true, maxBuffer: 96 * 1024 * 1024, encoding: 'utf8' },
        (error, stdout, stderr) => {
          if (error && error.code === 'ENOENT') { attempt(index + 1); return }
          if (error) { reject(new Error(String(stderr || '').trim() || error.message)); return }
          try { resolve(JSON.parse(stdout)) } catch { reject(new Error('helper returned non-JSON output: ' + String(stdout).slice(0, 200))) }
        },
      )
    }
    attempt(0)
  })
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function apply(ctx) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) {
    ctx.logger?.warn?.('dsh-shot-picker: webServer service unavailable at apply time')
    return undefined
  }

  const respond = (res, status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  }

  const disposers = []

  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-shot-picker/capture',
    handler: async (req, res) => {
      try {
        if (req.method !== 'POST') { respond(res, 405, { ok: false, error: 'method not allowed' }); return }
        if (!isLoopbackHost(req.headers?.host)) { respond(res, 403, { ok: false, error: 'forbidden' }); return }
        if (process.platform !== 'win32') { respond(res, 501, { ok: false, error: 'dsh-shot-picker needs Windows (Windows PowerShell) on this machine' }); return }
        const raw = await readBody(req)
        let parsed = {}
        try { parsed = raw === '' ? {} : JSON.parse(raw) } catch { respond(res, 400, { ok: false, error: 'invalid json' }); return }
        const requested = String(parsed?.mode ?? 'dsh')
        const mode = ['dsh', 'screen', 'window', 'active'].includes(requested) ? requested : 'dsh'
        const hwnd = Number(parsed?.hwnd ?? 0)
        const args = mode === 'screen' ? ['-Mode', 'screen']
          : mode === 'window' ? ['-Mode', 'window', '-Hwnd', String(hwnd || 0)]
            : ['-Mode', mode]
        const result = await runScript('capture.ps1', args)
        if (!result?.ok) { respond(res, 500, { ok: false, error: result?.error ?? 'capture failed' }); return }
        respond(res, 200, {
          ok: true,
          pngBase64: result.pngBase64,
          width: result.width,
          height: result.height,
          x: result.x ?? 0,
          y: result.y ?? 0,
          source: result.source ?? mode,
          note: result.note ?? '',
        })
      } catch (error) {
        ctx.logger?.warn?.('dsh-shot-picker: capture failed: ' + String(error))
        if (!res.headersSent) respond(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }))

  disposers.push(webServer.register({
    kind: 'exact',
    path: '/dsh-shot-picker/windows',
    handler: async (req, res) => {
      try {
        if (req.method !== 'GET') { respond(res, 405, { ok: false, error: 'method not allowed' }); return }
        if (!isLoopbackHost(req.headers?.host)) { respond(res, 403, { ok: false, error: 'forbidden' }); return }
        if (process.platform !== 'win32') { respond(res, 501, { ok: false, error: 'dsh-shot-picker needs Windows (Windows PowerShell) on this machine' }); return }
        const result = await runScript('windows.ps1', [])
        if (!result?.ok) { respond(res, 500, { ok: false, error: result?.error ?? 'enumeration failed' }); return }
        const windows = (result.windows ?? []).map((w) => ({
          hwnd: Number(w.hwnd ?? w.Hwnd ?? 0),
          title: String(w.title ?? w.Title ?? ''),
          pid: Number(w.pid ?? w.Pid ?? 0),
          foreground: Boolean(w.foreground ?? w.Foreground),
          x: Number(w.x ?? w.X ?? 0),
          y: Number(w.y ?? w.Y ?? 0),
          width: Number(w.width ?? w.Width ?? 0),
          height: Number(w.height ?? w.Height ?? 0),
        }))
        respond(res, 200, { ok: true, windows })
      } catch (error) {
        ctx.logger?.warn?.('dsh-shot-picker: window list failed: ' + String(error))
        if (!res.headersSent) respond(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  }))

  ctx.logger?.info?.('dsh-shot-picker: capture routes mounted')
  return () => { for (const dispose of disposers) dispose() }
}

export { apply, inject, name }