'use strict';

/**
 * Windows remote mouse/keyboard input via a persistent PowerShell worker.
 * No native npm dependency is required: the worker P/Invokes user32.dll.
 * Non-Windows nodes keep remote control disabled.
 */
const { spawn } = require('child_process');

const CODE_TO_VK = {
  Backspace: 0x08,
  Tab: 0x09,
  Enter: 0x0D,
  NumpadEnter: 0x0D,
  ShiftLeft: 0x10,
  ShiftRight: 0x10,
  ControlLeft: 0x11,
  ControlRight: 0x11,
  AltLeft: 0x12,
  AltRight: 0x12,
  Pause: 0x13,
  CapsLock: 0x14,
  Escape: 0x1B,
  Space: 0x20,
  PageUp: 0x21,
  PageDown: 0x22,
  End: 0x23,
  Home: 0x24,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  Insert: 0x2D,
  Delete: 0x2E,
  MetaLeft: 0x5B,
  MetaRight: 0x5C,
  ContextMenu: 0x5D,
  NumpadMultiply: 0x6A,
  NumpadAdd: 0x6B,
  NumpadSubtract: 0x6D,
  NumpadDecimal: 0x6E,
  NumpadDivide: 0x6F,
  Semicolon: 0xBA,
  Equal: 0xBB,
  Comma: 0xBC,
  Minus: 0xBD,
  Period: 0xBE,
  Slash: 0xBF,
  Backquote: 0xC0,
  BracketLeft: 0xDB,
  Backslash: 0xDC,
  BracketRight: 0xDD,
  Quote: 0xDE,
};

const KEY_TO_VK = {
  Enter: 0x0D,
  Tab: 0x09,
  Escape: 0x1B,
  Esc: 0x1B,
  Backspace: 0x08,
  Delete: 0x2E,
  Insert: 0x2D,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  ' ': 0x20,
  Spacebar: 0x20,
};

for (let i = 0; i < 26; i++) {
  CODE_TO_VK['Key' + String.fromCharCode(65 + i)] = 0x41 + i;
  CODE_TO_VK['Numpad' + i] = 0x60 + i;
}
for (let i = 0; i < 10; i++) {
  CODE_TO_VK['Digit' + i] = 0x30 + i;
}
for (let i = 1; i <= 24; i++) {
  CODE_TO_VK['F' + i] = 0x6F + i;
}

const MODIFIER_KEYS = new Set([
  'Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph', 'CapsLock', 'Dead', 'Process', 'Unidentified',
]);

const WORKER_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}',
  'Add-Type @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class EitssRemoteInput {',
  '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
  '  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);',
  '  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);',
  '  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern short VkKeyScan(char ch);',
  '}',
  '"@',
  'function Move-Cursor([double]$nx, [double]$ny) {',
  '  $w = [EitssRemoteInput]::GetSystemMetrics(0)',
  '  $h = [EitssRemoteInput]::GetSystemMetrics(1)',
  '  if ($w -lt 2 -or $h -lt 2) { return }',
  '  $px = [int][Math]::Max(0, [Math]::Min($w - 1, [Math]::Round($nx * ($w - 1))))',
  '  $py = [int][Math]::Max(0, [Math]::Min($h - 1, [Math]::Round($ny * ($h - 1))))',
  '  [EitssRemoteInput]::SetCursorPos($px, $py) | Out-Null',
  '}',
  '$zero = [UIntPtr]::Zero',
  "[Console]::Out.WriteLine('READY')",
  "[Console]::Out.Flush()",
  'while ($null -ne ($line = [Console]::In.ReadLine())) {',
  '  if ([string]::IsNullOrWhiteSpace($line)) { continue }',
  '  try {',
  '    $cmd = $line | ConvertFrom-Json',
  "    if ($cmd.type -eq 'quit') { break }",
  "    if ($cmd.type -eq 'move') { Move-Cursor ([double]$cmd.x) ([double]$cmd.y) }",
  "    elseif ($cmd.type -eq 'button') {",
  '      Move-Cursor ([double]$cmd.x) ([double]$cmd.y)',
  "      $down = ($cmd.action -eq 'down')",
  "      $btn = [string]$cmd.button",
  "      $flag = if ($btn -eq 'right') { if ($down) { 0x0008 } else { 0x0010 } }",
  "              elseif ($btn -eq 'middle') { if ($down) { 0x0020 } else { 0x0040 } }",
  "              else { if ($down) { 0x0002 } else { 0x0004 } }",
  '      [EitssRemoteInput]::mouse_event([uint32]$flag, 0, 0, 0, $zero)',
  '    }',
  "    elseif ($cmd.type -eq 'scroll') {",
  '      Move-Cursor ([double]$cmd.x) ([double]$cmd.y)',
  '      $delta = [int]$cmd.delta',
  '      [EitssRemoteInput]::mouse_event([uint32]0x0800, 0, 0, $delta, $zero)',
  '    }',
  "    elseif ($cmd.type -eq 'key') {",
  '      $vk = [int]$cmd.vk',
  "      if (($vk -le 0) -and ($null -ne $cmd.key) -and ($cmd.key.Length -eq 1)) {",
  '        $scan = [EitssRemoteInput]::VkKeyScan([char]$cmd.key[0])',
  '        if ($scan -ne -1) { $vk = $scan -band 0xFF }',
  '      }',
  '      if ($vk -gt 0) {',
  '        $mods = @()',
  "        if ($cmd.ctrl) { $mods += 0x11 }",
  "        if ($cmd.alt) { $mods += 0x12 }",
  "        if ($cmd.shift) { $mods += 0x10 }",
  "        if ($cmd.meta) { $mods += 0x5B }",
  '        foreach ($m in $mods) { [EitssRemoteInput]::keybd_event([byte]$m, 0, 0, $zero) }',
  '        [EitssRemoteInput]::keybd_event([byte]$vk, 0, 0, $zero)',
  '        [EitssRemoteInput]::keybd_event([byte]$vk, 0, 2, $zero)',
  '        for ($i = $mods.Count - 1; $i -ge 0; $i--) { [EitssRemoteInput]::keybd_event([byte]$mods[$i], 0, 2, $zero) }',
  '      }',
  '    }',
  '  } catch {',
  "    [Console]::Error.WriteLine($_.Exception.Message)",
  '  }',
  '}',
].join('\n');

let child = null;
let ready = false;
let pending = [];
let lastStartAt = 0;
let stderrLogged = false;

function isSupported() {
  return process.platform === 'win32';
}

function virtualKeyFor(command) {
  const code = command && command.code ? String(command.code) : '';
  if (code && CODE_TO_VK[code]) return CODE_TO_VK[code];
  const key = command && command.key != null ? String(command.key) : '';
  if (!key) return 0;
  if (KEY_TO_VK[key]) return KEY_TO_VK[key];
  if (key.length === 1) {
    const ch = key.toUpperCase();
    if (ch >= 'A' && ch <= 'Z') return ch.charCodeAt(0);
    if (ch >= '0' && ch <= '9') return ch.charCodeAt(0);
    const charMap = {
      '/': 0xBF, '.': 0xBE, ',': 0xBC, '-': 0xBD, '=': 0xBB, ';': 0xBA,
      "'": 0xDE, '`': 0xC0, '[': 0xDB, '\\': 0xDC, ']': 0xDD,
    };
    if (charMap[key]) return charMap[key];
  }
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) {
    return 0x6F + Number(key.slice(1));
  }
  return 0;
}

function writeToWorker(payload) {
  if (!child || !child.stdin || child.stdin.destroyed) return false;
  try {
    child.stdin.write(JSON.stringify(payload) + '\n');
    return true;
  } catch (err) {
    return false;
  }
}

function flushPending() {
  if (!ready) return;
  while (pending.length) {
    const next = pending.shift();
    if (!writeToWorker(next)) {
      pending.unshift(next);
      break;
    }
  }
}

function ensureWorker() {
  if (!isSupported()) return false;
  if (child && !child.killed) return true;
  const now = Date.now();
  if (now - lastStartAt < 1500) return false;
  lastStartAt = now;
  ready = false;
  stderrLogged = false;

  try {
    const encoded = Buffer.from(WORKER_SCRIPT, 'utf16le').toString('base64');
    child = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-EncodedCommand', encoded,
    ], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (err) {
    console.warn('[RemoteInput] gagal menjalankan PowerShell:', err.message);
    child = null;
    return false;
  }

  let stdoutBuffer = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString('utf8');
    let idx;
    while ((idx = stdoutBuffer.indexOf('\n')) >= 0) {
      const line = stdoutBuffer.slice(0, idx).trim();
      stdoutBuffer = stdoutBuffer.slice(idx + 1);
      if (line === 'READY') {
        ready = true;
        flushPending();
      }
    }
  });
  child.stderr.on('data', (chunk) => {
    if (stderrLogged) return;
    stderrLogged = true;
    const text = chunk.toString('utf8').trim();
    if (text) console.warn('[RemoteInput] worker:', text.slice(0, 240));
  });
  child.on('error', (err) => {
    console.warn('[RemoteInput] worker error:', err.message);
    child = null;
    ready = false;
  });
  child.on('exit', () => {
    child = null;
    ready = false;
  });
  return true;
}

function start() {
  return ensureWorker();
}

function executeRemoteCommand(command) {
  if (!command || !isSupported()) return false;
  if (!ensureWorker()) {
    if (!child) return false;
  }

  const action = String(command.action || '');
  let payload = null;
  if (action === 'mouse_move') {
    payload = { type: 'move', x: Number(command.x), y: Number(command.y) };
  } else if (action === 'mouse_down' || action === 'mouse_up') {
    payload = {
      type: 'button',
      action: action === 'mouse_down' ? 'down' : 'up',
      button: command.button || 'left',
      x: Number(command.x),
      y: Number(command.y),
    };
  } else if (action === 'scroll') {
    payload = {
      type: 'scroll',
      x: Number(command.x),
      y: Number(command.y),
      delta: Number(command.delta) || 0,
    };
  } else if (action === 'key') {
    const key = command.key == null ? '' : String(command.key);
    if (MODIFIER_KEYS.has(key)) return false;
    const vk = virtualKeyFor(command);
    if (!vk && key.length !== 1) return false;
    payload = {
      type: 'key',
      vk,
      key,
      code: command.code ? String(command.code) : '',
      ctrl: command.ctrl === true,
      alt: command.alt === true,
      shift: command.shift === true,
      meta: command.meta === true,
    };
  }
  if (!payload) return false;

  if (!ready) {
    pending.push(payload);
    if (pending.length > 80) {
      pending = pending.slice(-60);
    }
    return true;
  }
  if (!writeToWorker(payload)) {
    return false;
  }
  return true;
}

function shutdown() {
  pending = [];
  if (child && child.stdin) {
    writeToWorker({ type: 'quit' });
    try { child.stdin.end(); } catch (err) {}
  }
  ready = false;
}

module.exports = {
  isSupported,
  isReady: function () { return ready; },
  start,
  executeRemoteCommand,
  shutdown,
};
