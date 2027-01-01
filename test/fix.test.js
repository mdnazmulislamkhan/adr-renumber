import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repo } from './helpers.js';
import { main } from '../src/cli.js';

// main has 0001; "first" and "second" both add 0002 and cite it, then both are merged.
function merged(t) {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-start.md': '# 1. Start\n', 'README.md': 'intro\n' });
  for (const name of ['first', 'second']) {
    r.git('checkout', '-q', '-b', name, 'main');
    r.commit({ [`docs/adr/0002-${name}.md`]: `# 2. The ${name}\n` });
    r.commit({ [`src/${name}.js`]: `// see ADR 0002 and adr-2\n` });
  }
  r.git('checkout', '-q', 'main');
  r.git('merge', '-q', '--no-ff', 'first');
  r.git('merge', '-q', '--no-ff', 'second');
  return r;
}

test('after a merge, each citation follows the document its author could see', (t) => {
  const r = merged(t);
  const { code } = r.run('fix');
  assert.equal(code, 0);
  assert.deepEqual(r.list('docs/adr'), ['0001-start.md', '0002-first.md', '0003-second.md']);
  assert.equal(r.read('docs/adr/0003-second.md'), '# 3. The second\n');
  assert.equal(r.read('src/first.js'), '// see ADR 0002 and adr-2\n');
  assert.equal(r.read('src/second.js'), '// see ADR 0003 and adr-3\n');
  assert.equal(r.run('check').code, 0);
});

test('before the merge, the branch moves out of the way of the base', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-a.md': '' });
  r.git('checkout', '-q', '-b', 'feature');
  r.commit({ 'docs/adr/0002-mine.md': '# ADR-0002: Mine\n', 'NOTES.md': 'ADR-0002\n' });
  r.git('checkout', '-q', 'main');
  r.commit({ 'docs/adr/0002-theirs.md': '' });
  r.git('checkout', '-q', 'feature');
  assert.equal(r.run('fix', '--base', 'main').code, 0);
  assert.deepEqual(r.list('docs/adr'), ['0001-a.md', '0003-mine.md']);
  assert.equal(r.read('NOTES.md'), 'ADR-0003\n');
});

test('skips numbers that are already used on other branches', (t) => {
  const r = merged(t);
  r.git('checkout', '-q', '-b', 'third');
  r.commit({ 'docs/adr/0007-third.md': '' });
  r.git('checkout', '-q', 'main');
  r.run('fix');
  assert.ok(r.list('docs/adr').includes('0008-second.md'));
});

test('--keep decides which document keeps the number', (t) => {
  const r = merged(t);
  r.run('fix', '--keep', '0002-second');
  assert.deepEqual(r.list('docs/adr'), ['0001-start.md', '0002-second.md', '0003-first.md']);
});

test('a citation written when both documents existed is left alone and reported', (t) => {
  const r = merged(t);
  r.commit({ 'later.txt': 'see ADR 0002\n' });
  const { code, out } = r.run('fix');
  assert.equal(code, 1);
  assert.match(out, /later\.txt:1 {2}see ADR 0002\n {6}2 documents already had this number/);
  assert.equal(r.read('later.txt'), 'see ADR 0002\n');
});

test('names and links are always updated, including the number in the link text', (t) => {
  const r = merged(t);
  r.commit({ 'later.md': '[ADR 2](docs/adr/0002-second.md) [0002](docs/adr/0002-second.md#x) 0002-second-draft 0002-first\n' });
  assert.equal(r.run('fix').code, 0);
  assert.equal(r.read('later.md'), '[ADR 3](docs/adr/0003-second.md) [0003](docs/adr/0003-second.md#x) 0002-second-draft 0002-first\n');
});

test('lists are followed, and numbers that only look similar are not touched', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-a.md': '' });
  r.commit({ 'docs/adr/0002-b.md': '' });
  const other = 'ADR 2 and 2 tests, ADR 0002.5, ADR-20, 10.0002, v0002x, RFC 2\n';
  r.commit({ 'docs/adr/0002-c.md': '', 'x.txt': `ADRs 0001, 0002 and 0002\n${other}` });
  r.run('fix');
  assert.equal(r.read('x.txt'), `ADRs 0001, 0003 and 0003\n${other.replace('ADR 2 ', 'ADR 3 ')}`);
});

test('bare numbers in documents are reported, never changed', (t) => {
  const r = merged(t);
  r.commit({ 'docs/adr/index.md': 'superseded by 0002\n' });
  const { code, out } = r.run('fix');
  assert.equal(code, 1);
  assert.match(out, /index\.md:1 .*\n.*bare number/);
  assert.equal(r.read('docs/adr/index.md'), 'superseded by 0002\n');
});

test('uncommitted documents are the ones that move', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-a.md': '', 'docs/adr/0002-b.md': '' });
  r.write({ 'docs/adr/0002-new.md': '# 0002: New\n', 'src/a.js': '// ADR 0002\n' });
  assert.equal(r.run('fix').code, 0);
  assert.equal(r.read('docs/adr/0003-new.md'), '# 0003: New\n');
  assert.equal(r.read('src/a.js'), '// ADR 0003\n');
});

test('works before the first commit', (t) => {
  const r = repo(t);
  r.write({ 'docs/adr/0001-a.md': '', 'docs/adr/0001-b.md': '' });
  assert.equal(r.run('fix').code, 0);
  assert.deepEqual(r.list('docs/adr'), ['0001-a.md', '0002-b.md']);
});

test('moves a spec folder with everything in it', (t) => {
  const r = repo(t);
  r.commit({ 'specs/001-login/spec.md': '# Login\n' });
  r.commit({ 'specs/001-search/spec.md': '# Search\n', 'specs/001-search/tasks/list.json': '{"dir":"specs/001-search"}\n' });
  assert.equal(r.run('fix').code, 0);
  assert.deepEqual(r.list('specs'), ['001-login', '002-search']);
  assert.equal(r.read('specs/002-search/tasks/list.json'), '{"dir":"specs/002-search"}\n');
});

test('translations and assets move together', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-a.md': '' });
  r.commit({ 'docs/adr/0001-b.md': '![](0001-b.png)\n', 'docs/adr/0001-b.fr.md': '# 1. B\n', 'docs/adr/0001-b.png': '' });
  assert.equal(r.run('fix').code, 0);
  assert.deepEqual(r.list('docs/adr'), ['0001-a.md', '0002-b.fr.md', '0002-b.md', '0002-b.png']);
  assert.equal(r.read('docs/adr/0002-b.md'), '![](0002-b.png)\n');
});

test('front matter, CRLF and adr- file name prefixes survive', (t) => {
  const r = repo(t);
  r.commit({ 'decisions/adr-001-a.md': '' });
  r.commit({ 'decisions/adr-001-b.md': '---\r\nid: 001\r\ndate: 2026-01-01\r\n---\r\n# ADR-001: B\r\n' });
  assert.equal(r.run('fix').code, 0);
  assert.equal(r.read('decisions/adr-002-b.md'), '---\r\nid: 002\r\ndate: 2026-01-01\r\n---\r\n# ADR-002: B\r\n');
});

test('in a monorepo a number means the nearest log', (t) => {
  const r = repo(t);
  r.commit({ 'a/docs/adr/0001-x.md': '', 'b/docs/adr/0001-z.md': '' });
  r.commit({ 'a/docs/adr/0001-y.md': '', 'a/src.js': 'ADR 0001\n', 'b/src.js': 'ADR 0001\n', 'top.js': 'ADR 0001\n' });
  const { code, out } = r.run('fix');
  assert.equal(code, 1);
  assert.equal(r.read('a/src.js'), 'ADR 0002\n');
  assert.equal(r.read('b/src.js'), 'ADR 0001\n');
  assert.equal(r.read('top.js'), 'ADR 0001\n');
  assert.match(out, /top\.js:1 .*\n.*several folders/);
});

test('--dry-run changes nothing', (t) => {
  const r = merged(t);
  const { out } = r.run('fix', '--dry-run');
  assert.match(out, /move {2}0002-second -> 0003-second/);
  assert.equal(r.git('status', '--porcelain'), '');
});

test('symlinked files are edited once, binary files are skipped', (t) => {
  const r = merged(t);
  r.write({ 'AGENTS.md': 'docs/adr/0002-second.md\n', 'data.bin': '\0docs/adr/0002-second.md' });
  symlinkSync('AGENTS.md', join(r.dir, 'CLAUDE.md'));
  r.commit({});
  assert.equal(r.run('fix').code, 0);
  assert.equal(r.read('CLAUDE.md'), 'docs/adr/0003-second.md\n');
  assert.equal(r.read('data.bin'), '\0docs/adr/0002-second.md');
});

test('a shallow clone is refused instead of guessed at', (t) => {
  const r = merged(t);
  const copy = mkdtempSync(join(tmpdir(), 'adr-renumber-shallow-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  execFileSync('git', ['clone', '-q', '--depth', '1', `file://${r.dir}`, copy]);
  assert.throws(() => main(['fix'], { cwd: copy, print() {} }), /shallow/);
});

test('outside a git repository the error is clear', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'adr-renumber-none-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => main(['check'], { cwd: dir, print() {} }), /not inside a git repository/);
});

test('a --keep name that is not in any clash is an error', (t) => {
  const r = merged(t);
  assert.throws(() => r.run('fix', '--keep', '0009-x'), /--keep 0009-x: no clash contains/);
});
