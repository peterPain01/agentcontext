import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, linkSync, mkdirSync, symlinkSync } from 'node:fs';

const cli = fileURLToPath(new URL('./agentcontext.ts', import.meta.url));
const cursor = '.cursor/rules/agentcontext.mdc';
function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'context test '));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, 'checkout');
  mkdirSync(root);
  const file = name => join(root, name);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  function run(...args) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
    if (r.error) throw r.error;
    return { code: r.status, out: r.stdout, err: r.stderr };
  }
  const ok = (...args) => {
    const r = run(...args);
    assert.equal(r.code, 0, r.err + r.out);
    return r.out;
  };
  return { root, base, git, run, ok, file, read: n => readFileSync(file(n), 'utf8'),
    write: (n, v) => writeFileSync(file(n), v) };
}

test('init creates portable rules and repeated sync is stable', t => {
  const {ok, read} = fixture(t);
  ok('init');
  assert.match(read(cursor), /^---\ndescription: .+\nalwaysApply: true\n---/);
  assert.ok(read('CLAUDE.md').includes(read('AGENTS.md')));
  const first = read(cursor);
  ok('init');
  assert.equal(read(cursor), first);
  assert.equal(JSON.parse(ok('doctor','--json')).ok, true);
});
test('preview and doctor report drift without editing anything', t => {
  const {ok, run, read, write} = fixture(t);
  ok('init');
  const initial = read(cursor);
  write('AGENTS.md', 'Use pnpm');
  assert.match(ok('sync', '--dry-run'), /update/);
  const r = run('doctor','--json');
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.out).files.length, 2);
  assert.equal(read(cursor), initial);
  ok('sync');
  assert.match(read(cursor), /Use pnpm/);
});
test('respects local instructions before and after a CRLF block', t => {
  const {ok, read, write} = fixture(t);
  write('AGENTS.md', 'Chạy kiểm thử.\r\n');
  write('CLAUDE.md', 'Local\r\n');
  ok('init');
  write('CLAUDE.md', read('CLAUDE.md') + 'Tail');
  write('AGENTS.md', 'Chào\nđội');
  ok('sync');
  assert.match(read('CLAUDE.md'), /^Local\r\n[\s\S]*Chào\r\nđội[\s\S]*\r\nTail$/);
  ok('doctor');
});
test('manual edits block the whole plan, including the other output', t => {
  const {ok, run, read, write} = fixture(t);
  ok('init');
  const initial = read('CLAUDE.md');
  write(cursor, read(cursor).replace('Run the', 'Skip the'));
  write('AGENTS.md','Updated');
  assert.match(run('sync').err, /Edited managed block/);
  assert.equal(read('CLAUDE.md'), initial);
});
test('refuses unmanaged Cursor file before creating any source', t => {
  const {run, file, write} = fixture(t);
  mkdirSync(file('.cursor/rules'), {recursive:true});
  write(cursor, 'custom rules');
  assert.equal(run('init').code, 2);
  assert.equal(existsSync(file('AGENTS.md')), false);
});
test('conflicting explicit settings identify the key', t => {
  const {run, write} = fixture(t);
  write('AGENTS.md','<!-- ac:package-manager=pnpm -->');
  write('CLAUDE.md','<!-- ac:package-manager=npm -->');
  assert.match(run('sync').err, /Conflicting setting package-manager/);
});
test('rejects broken boundaries and merge markers', t => {
  const {run, write} = fixture(t);
  write('AGENTS.md', '<<<<<<< HEAD');
  assert.match(run('sync').err, /Unresolved merge/);
  write('AGENTS.md', 'Safe');
  write('CLAUDE.md','<!-- agentcontext:end -->');
  assert.match(run('sync').err, /Malformed/);
});
test('rejects hard-linked targets', t => {
  const {run, write, file} = fixture(t);
  write('AGENTS.md','safe');
  try { linkSync(file('AGENTS.md'), file('CLAUDE.md')); }
  catch (e) {
    if (e.code === 'EPERM') return t.skip('OS prohibits creating hard links');
    throw e;
  }
  assert.match(run('sync').err, /linked or special file/);
});
test('rejects linked parent directories', t => {
  const {run, file, base} = fixture(t);
  try { symlinkSync(base, file('.cursor'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (e) {
    if (e.code === 'EPERM') return t.skip('OS prohibits creating symlinks');
    throw e;
  }
  assert.match(run('init').err, /Unsafe parent/);
});
test('rejects non-directory parents and special target paths', t => {
  const {run, write, file} = fixture(t);
  write('.cursor', 'occupied');
  assert.match(run('init').err, /Unsafe parent/);
  mkdirSync(file('CLAUDE.md'));
  assert.match(run('init').err, /linked or special/);
});
test('the built package runs the same sync and doctor workflow', t => {
  const {root,read} = fixture(t);
  const build = fileURLToPath(new URL('./build.mjs', import.meta.url));
  const bin = fileURLToPath(new URL('./agentcontext.mjs', import.meta.url));
  execFileSync(process.execPath, [build], {cwd:root});
  execFileSync(process.execPath, [bin,'init'], {cwd:root});
  assert.match(read(cursor), /alwaysApply/);
  const check = execFileSync(process.execPath, [bin,'doctor','--json'], {cwd:root});
  assert.equal(JSON.parse(check).ok, true);
});
test('missing source gives a structured error', t => {
  const {run} = fixture(t);
  const r = run('doctor','--json');
  assert.equal(r.code, 2);
  assert.match(JSON.parse(r.out).error, /Missing/);
});
test('invalid or mistyped switches cannot trigger writes', t => {
  const {run, file} = fixture(t);
  assert.equal(run('init','--dry-run').code, 2);
  assert.equal(run('sync','--dryrun').code, 2);
  assert.equal(existsSync(file('AGENTS.md')), false);
});
test('journal rejects non-repositories and missing note fields', t => {
  const {run, git} = fixture(t);
  assert.equal(run('log').code, 2);
  git('init', '-q');
  assert.equal(run('handoff','--from','a','--note','task').code, 2);
  assert.equal(run('decision','--note','  ').code, 2);
});
test('handoffs and decisions are isolated per linked Git worktree', t => {
  const {base, git, ok} = fixture(t);
  git('init', '-q');
  git('-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgsign=false','commit','--allow-empty','-qm','base');
  const second = join(base, 'sibling');
  git('worktree','add','--detach',second,'HEAD');
  ok('handoff','--from','claude','--to','codex','--note','Finish tests\nCheck CLI');
  ok('decision','--note','Use Node');
  const list = JSON.parse(ok('log','--json'));
  assert.equal(list[0].to,'codex');
  assert.equal(list[1].note,'Use Node');
  assert.equal(git('status','--porcelain'),'');
  assert.deepEqual(JSON.parse(ok('log','--json','--root',second)), []);
  ok('decision','--note','isolated','--root',second);
  assert.doesNotMatch(ok('log'), /isolated/);
});
