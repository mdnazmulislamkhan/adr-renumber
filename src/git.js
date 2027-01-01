import { execFileSync } from 'node:child_process';

export class UserError extends Error {}

export class Git {
  constructor(cwd) {
    this.cwd = cwd;
    const root = this.try('rev-parse', '--show-toplevel');
    if (root === null) throw new UserError(`${cwd} is not inside a git repository`);
    this.cwd = root.replace(/\r?\n$/, '');
    this.hasHead = this.exists('HEAD');
  }

  run(...args) {
    return execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
      cwd: this.cwd,
      encoding: 'utf8',
      maxBuffer: 1 << 30,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  try(...args) {
    try {
      return this.run(...args);
    } catch (error) {
      if (error.code === 'ENOENT') throw new UserError('git was not found on PATH');
      return null;
    }
  }

  exists(object) {
    return this.try('cat-file', '-e', object) !== null;
  }

  tree(ref) {
    return splitZ(this.run('ls-tree', '-r', '-z', '--name-only', '--full-tree', ref));
  }

  worktree() {
    const listed = this.run('ls-files', '-z', '--cached', '--others', '--exclude-standard');
    return [...new Set(splitZ(listed))];
  }

  defaultBase() {
    return ['origin/HEAD', 'origin/main', 'origin/master'].find((ref) => this.exists(`${ref}^{commit}`)) ?? null;
  }

  branches() {
    return this.run('for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes').split('\n').filter(Boolean);
  }

  isShallow() {
    return this.run('rev-parse', '--is-shallow-repository').trim() === 'true';
  }

  // Time at which a path first reached `ref`, counting a merged branch as one step.
  landedAt(ref, path) {
    const log = this.run('log', '--first-parent', '-m', '--diff-filter=A', '--format=%ct', ref, '--', path);
    const times = log.split('\n').filter(Boolean).map(Number);
    return times.length ? Math.min(...times) : Infinity;
  }

  // Commit id for every line of a file; null where the line is not committed yet.
  blame(path) {
    const output = this.hasHead ? this.try('blame', '--porcelain', '--', path) : null;
    if (output === null) return () => null;
    const commits = [];
    for (const line of output.split('\n')) {
      const header = /^([0-9a-f]{40,64}) \d+ (\d+)/.exec(line);
      if (header) commits[Number(header[2])] = /^0+$/.test(header[1]) ? null : header[1];
    }
    return (lineNumber) => commits[lineNumber] ?? null;
  }
}

function splitZ(text) {
  return text.split('\0').filter(Boolean);
}
