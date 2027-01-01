import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '../src/cli.js';

let clock = 1_700_000_000;

export function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'adr-renumber-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    clock += 60;
    return execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_AUTHOR_DATE: `${clock} +0000`, GIT_COMMITTER_DATE: `${clock} +0000` },
    });
  };
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'T'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) {
    git('config', key, value);
  }
  const write = (files) => {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
  };
  return {
    dir,
    git,
    write,
    commit(files) {
      write(files);
      git('add', '-A');
      git('commit', '-q', '-m', 'change');
    },
    read: (path) => readFileSync(join(dir, path), 'utf8'),
    list: (path) => readdirSync(join(dir, path)).sort(),
    run(...args) {
      const lines = [];
      const code = main(args, { cwd: dir, print: (line) => lines.push(line) });
      return { code, out: lines.join('\n') };
    },
  };
}
