import test from 'node:test';
import assert from 'node:assert/strict';
import { repo } from './helpers.js';

test('reports documents that share a number and passes when none do', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-a.md': '', 'docs/adr/0002-b.md': '' });
  assert.equal(r.run('check').code, 0);
  r.commit({ 'docs/adr/0002-c.md': '' });
  const { code, out } = r.run('check');
  assert.equal(code, 1);
  assert.match(out, /docs\/adr: 0002 is used by 2 documents\n  0002-b\n  0002-c/);
});

test('sees a clash with the base branch before the merge', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-a.md': '' });
  r.git('checkout', '-q', '-b', 'feature');
  r.commit({ 'docs/adr/0002-mine.md': '' });
  r.git('checkout', '-q', 'main');
  r.commit({ 'docs/adr/0002-theirs.md': '' });
  r.git('checkout', '-q', 'feature');
  assert.equal(r.run('check').code, 0);
  const { code, out } = r.run('check', '--base', 'main');
  assert.equal(code, 1);
  assert.match(out, /0002-theirs  \(on main\)\n  0002-mine/);
});

test('a document renamed on the branch does not clash with its old name on the base', (t) => {
  const r = repo(t);
  r.commit({ 'docs/adr/0001-old.md': 'text\n' });
  r.git('checkout', '-q', '-b', 'feature');
  r.git('mv', 'docs/adr/0001-old.md', 'docs/adr/0001-new.md');
  r.commit({});
  assert.equal(r.run('check', '--base', 'main').code, 0);
});

test('translations, assets, dates, years and templates are not clashes', (t) => {
  const r = repo(t);
  r.commit({
    'docs/adr/0001-a.md': '', 'docs/adr/0001-a.zh-CN.md': '', 'docs/adr/0001-a.png': '', 'docs/adr/0001-a-flow.svg': '',
    'docs/adr/0000-template.md': '', 'docs/adr/0000-use-adrs.md': '',
    'posts/2026-01-01-x.md': '', 'posts/2026-01-01-y.md': '',
    'plans/2026-budget.md': '', 'plans/2026-goals.md': '',
    'docs/adr/0003-use-next.js.md': '',
  });
  assert.equal(r.run('check').code, 0);
});

test('numbered folders count, other numbered files do not', (t) => {
  const r = repo(t);
  r.commit({ 'specs/001-login/spec.md': '', 'specs/001-search/spec.md': '', 'db/001-a/up.sql': '', 'db/001-b/up.sql': '' });
  const { out } = r.run('check');
  assert.match(out, /specs: 001/);
  assert.doesNotMatch(out, /db/);
});

test('folder arguments limit the scan, and an unknown folder is an error', (t) => {
  const r = repo(t);
  r.commit({ 'a/adr/0001-x.md': '', 'a/adr/0001-y.md': '', 'b/adr/0001-z.md': '' });
  assert.equal(r.run('check', 'b').code, 0);
  assert.equal(r.run('check', 'a').code, 1);
  assert.throws(() => r.run('check', 'c'), /no numbered documents found in c/);
});

test('bad usage is explained', (t) => {
  const r = repo(t);
  assert.throws(() => r.run('nope'), /expected "check" or "fix"/);
  assert.throws(() => r.run('check', '--dry-run'), /only works with fix/);
  assert.throws(() => r.run('check', '--base', 'missing'), /unknown ref: missing/);
  assert.throws(() => r.run('check', '--wat'), /Unknown option/);
  assert.equal(r.run('check').code, 0);
});
