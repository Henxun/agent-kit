#!/usr/bin/env node
/*
 * Wire this kit into an agent's own config.
 *
 *   node install.js                 apply (every detected config dir)
 *   node install.js --dry-run       show what would change
 *   node install.js --verify        check it is wired up correctly
 *   node install.js --status        print detected dirs and their state
 *   node install.js --config-dir D  restrict to one dir
 *
 * Design: the repo is the single source of truth. install.js rewrites only the
 * keys it owns, pointing them at files in this repo — nothing is copied into
 * the config dir, so editing a file here takes effect on the next render with
 * no reinstall. Every other key (env, permissions, unrelated hooks) is left
 * byte-for-byte alone.
 *
 * Why several dirs: a host can point Claude at a non-default config dir via
 * CLAUDE_CONFIG_DIR (remote-SSH and container setups do this), so one machine
 * can have ~/.claude AND a second dir, each governing different sessions.
 * Neither is "the real one", so the default is to wire up all of them.
 */

'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };

const DRY = flag('--dry-run');
const VERIFY = flag('--verify');
const STATUS = flag('--status');
const ONLY = opt('--config-dir');
const TARGET = (argv.find((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--config-dir')
  || 'claude').toLowerCase();

const ROOT = __dirname;
const fwd = (p) => p.replace(/\\/g, '/');
const die = (msg) => { console.error('! ' + msg); process.exit(1); };

const STATUSLINE = fwd(path.join(ROOT, 'claude', 'statusline', 'statusline.js'));

// Per-target: which settings keys this repo owns, and the files they need.
const TARGETS = {
  claude: {
    wanted: () => ({ statusLine: { type: 'command', command: `node "${STATUSLINE}"` } }),
    files: () => ({ 'claude/statusline/statusline.js': STATUSLINE }),
  },
  // codex: reads config.toml, not JSON — needs its own writer. See README todo.
};

const target = TARGETS[TARGET];
if (!target) {
  die('unknown target "' + TARGET + '". known: ' + Object.keys(TARGETS).join(', ') +
      (TARGET === 'codex' ? ' (codex uses config.toml — not wired up yet)' : ''));
}

for (const [label, p] of Object.entries(target.files())) {
  if (!fs.existsSync(p)) die(`${label} is not in this repo — nothing to install.`);
}

function detectDirs() {
  let list = [{ dir: path.join(os.homedir(), '.claude'), via: '~/.claude' }];
  const envDir = process.env.CLAUDE_CONFIG_DIR;
  if (envDir && path.resolve(envDir) !== path.resolve(list[0].dir)) {
    list.push({ dir: path.resolve(envDir), via: '$CLAUDE_CONFIG_DIR' });
  }
  if (ONLY) list = [{ dir: path.resolve(ONLY), via: '--config-dir' }];
  return list.filter((e) => {
    if (fs.existsSync(e.dir)) return true;
    console.log(`skip:    ${e.dir}  (${e.via} — directory does not exist)`);
    return false;
  });
}

const dirs = detectDirs();
if (!dirs.length) die('no config dir found' + (ONLY ? ' at ' + ONLY : ''));

const wanted = target.wanted();
let updated = 0, wired = 0, notWired = 0;

for (const { dir, via } of dirs) {
  const settingsPath = path.join(dir, 'settings.json');
  // realpath so the backup lands beside the actual file. Here ~/.claude is a
  // symlink to another drive: reporting the link path would send you looking
  // in the wrong place.
  let resolved = settingsPath;
  try { resolved = fs.realpathSync(settingsPath); } catch { /* not created yet */ }

  let settings = {};
  if (fs.existsSync(resolved)) {
    const raw = fs.readFileSync(resolved, 'utf8');
    try { settings = JSON.parse(raw.replace(/^/, '')); }
    catch (e) {
      die(`${resolved} is not valid JSON: ${e.message}\n  fix it by hand; this script will not touch it.`);
    }
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
      die(`${resolved} is not a JSON object; refusing to rewrite it.`);
    }
  }

  const stale = Object.keys(wanted).filter((k) => JSON.stringify(settings[k]) !== JSON.stringify(wanted[k]));
  console.log(`\n[${via}] ${resolved}`);
  if (!stale.length) { console.log('  ok     already wired'); wired++; continue; }

  for (const k of stale) {
    const prev = settings[k];
    console.log(`  ${k}:`);
    console.log(`    was    ${JSON.stringify(prev)}`);
    console.log(`    now    ${JSON.stringify(wanted[k])}`);
    if (prev && typeof prev.command === 'string' && /orca/i.test(prev.command)) {
      console.log('    note   Orca is uninstalled — that status line could never render');
    }
  }

  if (STATUS) { notWired++; continue; }
  if (VERIFY) { notWired++; continue; }
  if (DRY) { console.log('  (dry-run: nothing written)'); updated++; continue; }

  if (fs.existsSync(resolved)) {
    const stamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
    const backup = resolved + '.backup-' + stamp;
    fs.copyFileSync(resolved, backup);
    console.log('  backup ' + backup);
  }
  for (const k of stale) settings[k] = wanted[k];
  fs.writeFileSync(resolved, JSON.stringify(settings, null, 2) + '\n', 'utf8');
  console.log('  written');
  updated++;
}

if (STATUS) process.exit(0);
if (VERIFY) {
  console.log(`\n${wired} wired, ${notWired} not wired`);
  process.exit(notWired ? 1 : 0);
}
console.log(`\n${updated} config dir(s) ${DRY ? 'would change' : 'updated'}. ` +
            (DRY ? 'Re-run without --dry-run to apply.'
                  : 'Restart claude, or just type a character — the status line re-renders on the next paint.'));
