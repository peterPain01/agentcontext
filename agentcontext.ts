#!/usr/bin/env node
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const usage = `AgentContext 0.1.0  |  Node 24+
  agentcontext init                      set up AGENTS.md and sync
  agentcontext sync [--dry-run]          propagate shared rules
  agentcontext doctor [--json]           check drift and conflicting settings
  agentcontext handoff --from A --to B --note "Next step"
  agentcontext decision --note "Why we chose this"
  agentcontext log [--json]              show this worktree's local notes
Add --root <directory> to target a checkout. Default is the current directory.`;

const source = 'AGENTS.md';
const targets = ['CLAUDE.md', '.cursor/rules/agentcontext.mdc'];
const start = '<!-- agentcontext:begin ';
const end = '<!-- agentcontext:end -->';
const preamble = '---\ndescription: Shared repository instructions\nalwaysApply: true\n---\n\n';
type Plan = { path: string; before: string | null; after: string; status: string };
type Entry = { at: string; kind: string; note: string; from?: string; to?: string };

function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

// Only operate on ordinary files below known directories.
function read(path: string): string | null {
  const full = resolve(path);
  const parents: string[] = [];
  for (let p = dirname(full); p !== dirname(p); p = dirname(p)) parents.push(p);
  for (const p of parents.reverse()) {
    const s = stat(p);
    if (s && !s.isDirectory()) throw Error('Unsafe parent directory for ' + path);
  }
  const file = stat(full);
  if (!file) return null;
  if (!file.isFile() || file.nlink !== 1) throw Error('Refusing linked or special file: ' + path);
  if (file.size > 4 * 1024 * 1024) throw Error('File exceeds 4 MiB: ' + path);
  const content = readFileSync(full, 'utf8');
  if (content.includes('\0') || content.includes('\uFFFD')) throw Error('Expected UTF-8 text: ' + path);
  return content;
}

function save(path: string, before: string | null, after: string) {
  if (Buffer.byteLength(after) > 4 * 1024 * 1024) throw Error('Output exceeds 4 MiB: ' + path);
  if (read(path) !== before) throw Error('File changed during operation: ' + path);
  mkdirSync(dirname(path), { recursive: true });
  if (before === null) {
    writeFileSync(path, after, { flag: 'wx', mode: 0o600 });
    return;
  }
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, after, { flag: 'wx', mode: stat(path)!.mode & 0o777 });
  try {
    if (read(path) !== before) throw Error('Concurrent edit: ' + path);
    renameSync(temp, path);
  } finally {
    if (stat(temp)) unlinkSync(temp);
  }
}

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

function layout(path: string, before: string | null, shared: string) {
  const text = before ?? '';
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const block = (start + digest(shared) + ' -->\n' + shared + '\n' + end).replaceAll('\n', eol);
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (!text.includes('<!-- agentcontext:')) {
    if (text.trim() && path.endsWith('.mdc')) throw Error('Unmanaged Cursor rule: ' + path);
    const prefix = text ? text + (text.endsWith('\n') ? eol : eol + eol) :
      (path.endsWith('.mdc') ? preamble : '');
    return { after: prefix + block + eol, local: text };
  }
  const segment = text.slice(i, j).replaceAll('\r\n', '\n');
  const match = /^<!-- agentcontext:begin ([a-f0-9]{64}) -->\n([\s\S]*)\n$/.exec(segment);
  if (i < 0 || j <= i || text.split('<!-- agentcontext:').length !== 3 || !match ||
      (i > 0 && text[i-1] !== '\n') || !/^(?:\r?\n|$)/.test(text.slice(j + end.length))) {
    throw Error('Malformed managed markers in ' + path);
  }
  if (digest(match[2]) !== match[1]) throw Error('Edited managed block in ' + path + '. Reconcile with AGENTS.md first.');
  const prefix = text.slice(0, i);
  const suffix = text.slice(j + end.length);
  return { after: prefix + block + suffix, local: prefix + suffix };
}

function plan(init: boolean): Plan[] {
  const before = read(source);
  if (before === null && !init) throw Error('Missing AGENTS.md. Run agentcontext init.');
  const raw = before ?? '# Project instructions\n\nRun the project tests before reporting a change as complete.\n';
  const shared = raw.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').trimEnd();
  if (!shared.trim() || shared.includes('<!-- agentcontext:')) throw Error('Empty or reserved markers in AGENTS.md');
  const files: Plan[] = [];
  const settings = new Map<string, { value: string; path: string }>();
  function inspect(path: string, body: string) {
    if (/^(?:<{7} |>{7} )/m.test(body)) throw Error('Unresolved merge in ' + path);
    for (const m of body.matchAll(/^<!-- ac:([\w.-]+)=(.+?) -->\s*$/gm)) {
      const previous = settings.get(m[1]);
      if (previous && previous.value !== m[2]) {
        throw Error('Conflicting setting ' + m[1] + ' in ' + previous.path + ' and ' + path);
      }
      settings.set(m[1], { value: m[2], path });
    }
  }
  inspect(source, shared);
  if (before === null) files.push({ path: source, before, after: raw, status: 'create' });
  for (const path of targets) {
    const old = read(path);
    const { after, local } = layout(path, old, shared);
    inspect(path, local);
    files.push({ path, before: old, after, status: old === null ? 'create' : old === after ? 'clean' : 'update' });
  }
  return files;
}

function journal() {
  const git = (...args: string[]) => execFileSync('git', ['rev-parse', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
  let dir: string;
  try {
    if (git('--is-inside-work-tree') !== 'true') throw Error();
    dir = git('--absolute-git-dir');
  } catch { throw Error('Local notes require a Git worktree.'); }
  const path = join(dir, 'agentcontext', 'notes.jsonl');
  const raw = read(path);
  const entries: Entry[] = (raw ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { path, raw, entries };
}

function main() {
  const { values: opts, positionals } = parseArgs({ allowPositionals: true, options: {
    root: { type: 'string' }, json: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
    from: { type: 'string' }, to: { type: 'string' }, note: { type: 'string' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }
  } });
  if (opts.version) return console.log('0.1.0');
  if (opts.help || !positionals.length) return console.log(usage);
  const [command] = positionals;
  const allowed = new Map([
    ['init', []], ['sync', ['dry-run']], ['doctor', ['json']],
    ['handoff', ['from', 'to', 'note']], ['decision', ['note']], ['log', ['json']]
  ]);
  if (positionals.length !== 1 || !allowed.has(command)) throw Error('Invalid command. Try --help.');
  for (const key of Object.keys(opts)) {
    if (key !== 'root' && !allowed.get(command)!.includes(key)) throw Error('Unexpected flag --' + key);
  }
  if (opts.root) process.chdir(opts.root);
  if (['init', 'sync', 'doctor'].includes(command)) {
    const files = plan(command === 'init');
    const check = command === 'doctor';
    const changes = files.filter(f => f.status !== 'clean');
    if (!check && !opts['dry-run']) {
      for (const f of changes) save(f.path, f.before, f.after);
    }
    const report = files.map(({ path, status }) => ({ path, status }));
    if (opts.json) console.log(JSON.stringify({ ok: !changes.length, files: report }));
    else for (const f of report) console.log(f.status.padEnd(8), f.path);
    if (check && changes.length) process.exitCode = 1;
    return;
  }
  const { path, raw, entries } = journal();
  if (command === 'log') {
    if (opts.json) return console.log(JSON.stringify(entries));
    for (const e of entries) console.log(e.at, e.from ? e.from + ' -> ' + e.to : e.kind, e.note);
    if (!entries.length) console.log('No local notes yet.');
    return;
  }
  if (!opts.note?.trim()) throw Error('Supply --note with a nonempty message.');
  const entry: Entry = { at: new Date().toISOString(), kind: command, note: opts.note.trim() };
  if (command === 'handoff') {
    if (!opts.from?.trim() || !opts.to?.trim()) throw Error('Handoff requires --from and --to.');
    entry.from = opts.from.trim();
    entry.to = opts.to.trim();
  }
  save(path, raw, (raw ?? '') + JSON.stringify(entry) + '\n');
  console.log('Saved local ' + command + '. Run agentcontext log to read it.');
}

try { main(); } catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: message }));
  else console.error('agentcontext:', message);
  process.exitCode = 2;
}
