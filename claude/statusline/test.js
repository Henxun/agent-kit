#!/usr/bin/env node
/*
 * Preview the status line without Claude Code running.
 *
 *   node claude/statusline/test.js
 *
 * Builds fake payloads over a real transcript so the bar reflects live numbers,
 * which is the only way to see the color thresholds and the no-data case.
 * Claude Code invokes statusline.js with the same JSON shape on stdin.
 */

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const SCRIPT = path.join(__dirname, 'statusline.js');
const home = os.homedir();

function realTranscript() {
  const roots = [
    process.env.CLAUDE_CONFIG_DIR && path.join(process.env.CLAUDE_CONFIG_DIR, 'projects'),
    path.join(home, '.claude', 'projects'),
  ].filter(Boolean);
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const files = [];
    for (const d of fs.readdirSync(root)) {
      for (const f of fs.readdirSync(path.join(root, d))) {
        if (f.endsWith('.jsonl')) files.push(path.join(root, d, f));
      }
    }
    files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (files.length) return files[0];
  }
  return null;
}

const transcript = realTranscript();
console.log('transcript: ' + (transcript || '(none — bars will show "—")'));
console.log('');

const cases = [
  ['low usage', { model: { display_name: 'Opus 5.5' }, cwd: home }],
  ['mid usage', { model: { display_name: 'Opus 5.5' }, cwd: path.join(home, '.claude') }],
  ['over 200k flag', {
    model: { display_name: 'Opus 5.5' }, cwd: process.cwd(), exceeds_200k_tokens: true,
  }],
  ['1M window via env', { model: { display_name: 'Sonnet 5.5 [1m]' }, cwd: home }],
  ['no transcript', { model: { display_name: 'Haiku 5.5' }, cwd: home, transcript_path: null }],
];

let failed = 0;
for (const [label, base] of cases) {
  const payload = {
    session_id: 'preview',
    transcript_path: transcript,
    ...base,
    workspace: { current_dir: base.cwd, project_dir: base.cwd },
    version: '2.1.340',
    cost: { total_cost_usd: 1.234, total_duration_ms: 940000, total_api_duration_ms: 412000 },
  };
  const env = { ...process.env };
  if (label.startsWith('1M')) delete env.CLAUDE_CTX_WINDOW;
  try {
    const out = cp.execFileSync(process.execPath, [SCRIPT], {
      input: JSON.stringify(payload), env, encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
    if (!out.trim()) { console.log('FAIL  ' + label + ' — empty output'); failed++; continue; }
    console.log(label.padEnd(18) + ' ' + out);
  } catch (e) {
    console.log('FAIL  ' + label + ' — ' + e.message);
    failed++;
  }
}

// The script must survive garbage on stdin rather than blanking the status line.
try {
  const out = cp.execFileSync(process.execPath, [SCRIPT], {
    input: 'not json at all', encoding: 'utf8', timeout: 5000, windowsHide: true,
});
  console.log('garbage input     ' + out + (out.trim() ? '' : '  <- FAIL, rendered nothing'));
  if (!out.trim()) failed++;
} catch (e) {
  console.log('FAIL  garbage input — ' + e.message);
  failed++;
}

console.log('');
console.log(failed ? failed + ' case(s) failed' : 'all cases rendered');
process.exit(failed ? 1 : 0);
