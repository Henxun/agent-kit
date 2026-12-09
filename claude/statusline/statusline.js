#!/usr/bin/env node
/*
 * Claude Code status line: model · context usage · dir · git branch · cost
 *
 * Claude Code pipes a JSON payload to this script on stdin on every render.
 * Verified against Claude Code 2.1.340: that payload carries model / workspace /
 * cost / transcript_path / exceeds_200k_tokens, but NO token counts. So the
 * context size is recovered from the transcript itself — see contextTokens().
 *
 * Preview without Claude Code:  node test.js
 */

'use strict';
const fs = require('fs');
const cp = require('child_process');

// Claude Code assumes a 200k window. Behind a gateway/proxy that serves a
// non-Claude model it cannot know better, so override with CLAUDE_CTX_WINDOW.
const WINDOW_ENV = Number(process.env.CLAUDE_CTX_WINDOW) || 0;
const FALLBACK_WINDOW = 200000;
const BAR = 12;

const esc = (n) => '\x1b[' + n + 'm';
const DIM = esc(2), RESET = esc(0);
const C = { green: esc(32), yellow: esc(33), red: esc(31), cyan: esc(36), magenta: esc(35) };

// Read only the tail: transcripts grow to tens of MB and we need the last few lines.
function readTail(file, bytes) {
  const stat = fs.statSync(file);
  const len = Math.min(bytes, stat.size);
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, len, stat.size - len); } finally { fs.closeSync(fd); }
  const lines = buf.toString('utf8').split('\n');
  if (len < stat.size) lines.shift(); // first line is a partial read
  return lines;
}

// The most recent real API call's usage is what the next turn starts from.
// Skip sidechains (subagent turns) — they have their own context, not ours.
function contextTokens(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  let lines;
  try { lines = readTail(transcriptPath, 512 * 1024); } catch { return null; }
  for (let i = lines.length - 1; i >= 0; i--) {
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; }
    if (!d || d.type !== 'assistant' || d.isSidechain) continue;
    const m = d.message || {};
    if (m.model === '<synthetic>' || !m.usage) continue;
    const u = m.usage;
    const used = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) +
                 (u.cache_creation_input_tokens || 0);
    if (used > 0) return used;
  }
  return null;
}

function windowFor(model) {
  if (WINDOW_ENV > 0) return WINDOW_ENV;
  if (/\[\s*1\s*m\]|1m\b|1,000,000|1000000/i.test(String(model || ''))) return 1000000;
  return FALLBACK_WINDOW;
}

const kfmt = (n) => n >= 1e6
  ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0).replace(/\.0$/, '') + 'M'
  : n >= 1000
    ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k'
    : String(n);

function bar(pct) {
  const filled = Math.max(0, Math.min(BAR, Math.round(pct / 100 * BAR)));
  return '■'.repeat(filled) + '·'.repeat(BAR - filled);
}

function shortDir(p) {
  if (!p) return '';
  const home = process.env.USERPROFILE || process.env.HOME || '';
  let s = p.replace(/\\/g, '/');
  if (home) {
    const h = home.replace(/\\/g, '/');
    if (s.toLowerCase().startsWith(h.toLowerCase())) s = '~' + s.slice(h.length);
  }
  const parts = s.split('/').filter(Boolean);
  return parts.length > 2 ? parts.slice(-2).join('/') : s;
}

// --no-optional-locks + a short timeout: a hung repo must not freeze the UI.
function gitBranch(dir) {
  if (!dir) return '';
  try {
    const out = cp.execSync(
      'git -C "' + dir + '" --no-optional-locks rev-parse --abbrev-ref HEAD',
      { stdio: ['ignore', 'pipe', 'ignore'], timeout: 400, windowsHide: true, encoding: 'utf8' });
    const b = (out || '').trim();
    return b && b !== 'HEAD' ? b : '';
  } catch { return ''; }
}

function render(payload) {
  const model = (payload.model && (payload.model.display_name || payload.model.id)) ||
                process.env.ANTHROPIC_MODEL || 'claude';
  const dir = (payload.workspace && payload.workspace.current_dir) || payload.cwd || process.cwd();
  const used = contextTokens(payload.transcript_path);
  const win = windowFor(model);
  const pct = used == null ? 0 : Math.min(100, (used / win) * 100);
  const tone = pct >= 90 ? C.red : pct >= 75 ? C.yellow : C.green;
  const sep = DIM + ' │ ' + RESET;

  const bits = [DIM + model + RESET];

  if (used == null) {
    bits.push(DIM + 'ctx ' + '·'.repeat(BAR) + ' —' + RESET);
  } else {
    bits.push(tone + 'ctx ' + bar(pct) + ' ' + String(Math.round(pct)).padStart(3) + '% ' +
      DIM + kfmt(used) + '/' + kfmt(win) + RESET +
      (payload.exceeds_200k_tokens ? tone + ' >200k' : ''));
    const left = win - used;
    if (left > 0) bits.push(DIM + 'left ' + kfmt(left) + RESET);
  }

  const br = gitBranch(dir);
  bits.push(C.cyan + shortDir(dir) + (br ? DIM + ' ' + br + RESET : ''));

  const cost = payload.cost && payload.cost.total_cost_usd;
  if (cost) bits.push(C.magenta + '$' + cost.toFixed(cost < 1 ? 3 : 2) + RESET);

  const ms = payload.cost && payload.cost.total_duration_ms;
  if (ms) {
    const mm = Math.floor(ms / 60000), ss = Math.floor(ms / 1000) % 60;
    bits.push(DIM + (mm ? mm + 'm' : '') + ss + 's' + RESET);
  }

  return bits.join(sep);
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let payload = {};
  try { payload = JSON.parse(raw.replace(/^/, '')); } catch { /* render defaults */ }
  try {
    process.stdout.write(render(payload));
  } catch (e) {
    process.stdout.write(DIM + 'statusline: ' + e.message + RESET);
  }
});
