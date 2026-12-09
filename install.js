#!/usr/bin/env node
/*
 * Wire this kit into an agent's own config.
 *
 *   node install.js                 apply (every detected config dir)
 *   node install.js --dry-run       show what would change
 *   node install.js --verify        report drift, change nothing
 *   node install.js --status        print detected dirs and their state
 *   node install.js --config-dir D  restrict to one dir (also skips the store)
 *   node install.js --include-store with --config-dir, still link ~/.agents
 *   node install.js --skills-only   skip the status line
 *   node install.js --no-skills     skip the skill links
 *
 * The repo is the single source of truth: nothing is ever copied into a config
 * dir. Skills here are LINKED out, so editing one takes effect everywhere and
 * git keeps the history.
 *
 * Two things widen the target set beyond what it first looks like:
 *
 * 1. Several Claude config dirs. A host can redirect Claude with
 *    CLAUDE_CONFIG_DIR (remote-SSH, containers, multi-identity), so this
 *    machine has ~/.claude AND a second dir. Claude loads skills only from the
 *    dir ACTIVE for the session — confirmed here: ~/.claude/skills has
 *    ego-browser, $CLAUDE_CONFIG_DIR/skills has only orchestration, and a
 *    session on the latter lists only orchestration. One dir is not enough.
 *
 * 2. A shared skill store. ~/.agents/skills is the cross-agent library this
 *    machine already uses (its .skill-lock.json names 14 agents; agent dirs
 *    hold junctions into it). It is NOT under git, so anything authored there
 *    has no history. Skills written here get linked into the store as well, so
 *    Codex and friends see them while this repo stays the versioned origin.
 *
 * Links are direct in both places — never a chain through the store — so
 * removing this repo leaves no dangling intermediate hop to untangle.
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
const SKILLS_ONLY = flag('--skills-only');
const NO_SKILLS = flag('--no-skills');
const ONLY = opt('--config-dir');
const TARGET = (argv.find((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--config-dir')
  || 'claude').toLowerCase();

const ROOT = __dirname;
const fwd = (p) => p.replace(/\\/g, '/');
const WIN = process.platform === 'win32';
const die = (msg) => { console.error('! ' + msg); process.exit(1); };

const HOME = os.homedir();
const SKILLS_SRC = path.join(ROOT, 'skills');
const AGENTS_STORE = path.join(HOME, '.agents', 'skills');
const STATUSLINE = fwd(path.join(ROOT, 'claude', 'statusline', 'statusline.js'));

if (TARGET !== 'claude') {
  die(`target "${TARGET}" is not wired up yet` +
      (TARGET === 'codex' ? ' (Codex reads config.toml; its skills come from ~/.agents/skills)' : ''));
}

function claudeConfigDirs() {
  let list = [{ dir: path.join(HOME, '.claude'), via: '~/.claude' }];
  const envDir = process.env.CLAUDE_CONFIG_DIR;
  if (envDir && path.resolve(envDir) !== path.resolve(list[0].dir)) {
    list.push({ dir: path.resolve(envDir), via: '$CLAUDE_CONFIG_DIR' });
  }
  if (ONLY) list = [{ dir: path.resolve(ONLY), via: '--config-dir' }];
  return list.filter((e) => {
    if (fs.existsSync(e.dir)) return true;
    console.log(`skip:    ${e.dir}  (${e.via} — absent)`);
    return false;
  });
}

// A skill is a directory holding SKILL.md; it may also carry scripts/,
// references/, assets/ beside it, per the format.
function discoverSkills() {
  if (!fs.existsSync(SKILLS_SRC)) return [];
  const out = [];
  for (const name of fs.readdirSync(SKILLS_SRC)) {
    if (name.startsWith('.')) continue;
    const p = path.join(SKILLS_SRC, name);
    if (!fs.statSync(p).isDirectory()) continue;
    if (fs.existsSync(path.join(p, 'SKILL.md'))) out.push({ name, dir: p });
    else console.log(`skip:    skills/${name}  (no SKILL.md)`);
  }
  return out;
}

// A junction resolves on Windows without developer mode or admin privileges,
// unlike a real symlink; POSIX uses a dir symlink. Both read transparently.
const linkType = () => (WIN ? 'junction' : 'dir');

// Classify a destination: absent, already ours, ours to re-point, or content
// the user put there themselves — which must never be deleted.
function planLink(src, dest) {
  let st = null;
  try { st = fs.lstatSync(dest); } catch { return { action: 'create', src, dest }; }

  if (st.isSymbolicLink()) {
    const cur = path.resolve(path.dirname(dest), fs.readlinkSync(dest));
    return cur === path.resolve(src)
      ? { action: 'ok', src, dest }
      : { action: 'replace', src, dest, was: cur };
  }
  if (st.isDirectory()) {
    let real = dest;
    try { real = fs.realpathSync(dest); } catch { /* unreadable target */ }
    if (real === path.resolve(src)) return { action: 'ok', src, dest };
    // realpath differing from the path itself identifies a junction.
    if (real !== dest) return { action: 'replace', src, dest, was: real };
    return { action: 'conflict', src, dest, note: 'a real directory is already there' };
  }
  return { action: 'conflict', src, dest, note: 'a plain file is already there' };
}

function applyLink(plan) {
  if (plan.action !== 'create' && plan.action !== 'replace') return plan.action;
  if (DRY) return plan.action + ' (dry-run)';
  // unlink removes the link itself, never its contents; a real directory would
  // throw here, which is the backstop to the conflict check above.
  if (plan.action === 'replace') fs.unlinkSync(plan.dest);
  fs.mkdirSync(path.dirname(plan.dest), { recursive: true });
  fs.symlinkSync(plan.src, plan.dest, linkType());
  return plan.action;
}

function syncStatusLine(dirs) {
  const wanted = { type: 'command', command: `node "${STATUSLINE}"` };
  let updated = 0, wired = 0, notWired = 0;

  for (const { dir, via } of dirs) {
    const settingsPath = path.join(dir, 'settings.json');
    // realpath so a backup lands beside the actual file rather than being
    // written through a symlink that points onto another drive.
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

    console.log(`\n[${via}] ${resolved}`);
    if (JSON.stringify(settings.statusLine) === JSON.stringify(wanted)) {
      console.log('  ok     statusLine wired'); wired++; continue;
    }
    console.log('  statusLine:');
    console.log(`    was    ${JSON.stringify(settings.statusLine)}`);
    console.log(`    now    ${JSON.stringify(wanted)}`);
    const prev = settings.statusLine;
    if (prev && typeof prev.command === 'string' && /orca/i.test(prev.command)) {
      console.log('    note   Orca is uninstalled — that status line could never render');
    }
    if (STATUS || VERIFY) { notWired++; continue; }

    if (fs.existsSync(resolved)) {
      const stamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
      if (!DRY) { fs.copyFileSync(resolved, resolved + '.backup-' + stamp); console.log('  backup ' + resolved + '.backup-' + stamp); }
    }
    settings.statusLine = wanted;
    if (!DRY) fs.writeFileSync(resolved, JSON.stringify(settings, null, 2) + '\n', 'utf8');
    console.log(DRY ? '  (dry-run: nothing written)' : '  written');
    updated++;
  }
  return { updated, wired, notWired };
}

const dirs = claudeConfigDirs();
if (!dirs.length) die('no config dir found' + (ONLY ? ' at ' + ONLY : ''));
console.log(`repo:    ${ROOT}`);

const counts = { ok: 0, changed: 0, conflict: 0 };
if (NO_SKILLS) {
  console.log('skills:  skipped (--no-skills)');
} else {
  const skills = discoverSkills();
  // --config-dir means "touch only this": a scoped run must not write into the
  // shared store, which every other agent reads. --include-store opts back in.
  const useStore = fs.existsSync(AGENTS_STORE) && (!ONLY || flag('--include-store'));
  console.log(`skills:  ${skills.length} in skills/  |  store: ` +
    (useStore ? AGENTS_STORE : ONLY ? 'skipped (--config-dir scopes it; --include-store to override)' : 'absent'));

  const want = [];
  if (useStore) for (const s of skills) want.push({ s, dest: path.join(AGENTS_STORE, s.name), label: '~/.agents/skills' });
  for (const { dir, via } of dirs) {
    for (const s of skills) want.push({ s, dest: path.join(dir, 'skills', s.name), label: via + '/skills' });
  }

  for (const { s, dest, label } of want) {
    const plan = planLink(s.dir, dest);
    const rel = `skills/${s.name} -> ${label}/${s.name}`;
    if (plan.action === 'ok') { counts.ok++; continue; }
    if (plan.action === 'conflict') {
      console.log(`CONFLICT ${rel}: ${plan.note} — left alone, resolve by hand`);
      counts.conflict++;
      continue;
    }
    console.log(`${applyLink(plan).padEnd(17)} ${rel}`);
    if (plan.was) console.log(`                   (was -> ${plan.was})`);
    counts.changed++;
  }
}

const st = SKILLS_ONLY ? { updated: 0, wired: dirs.length, notWired: 0 } : syncStatusLine(dirs);

console.log('');
console.log(`statusLine: ${st.wired} wired, ${st.notWired} not  |  skills: ` +
  `${counts.ok} linked, ${counts.changed} to change, ${counts.conflict} conflict`);
if (VERIFY) process.exit(st.notWired + counts.conflict ? 1 : 0);
if (STATUS) process.exit(0);

const n = st.updated + counts.changed;
console.log(n
  ? `${n} change(s) ${DRY ? 'pending' : 'applied'}.` +
    (DRY ? ' Re-run without --dry-run.' : ' Restart claude to pick up new skills.')
  : 'nothing to do — everything already points at this repo.');
