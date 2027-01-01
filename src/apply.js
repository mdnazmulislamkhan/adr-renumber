import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readText } from './citations.js';
import { renumber } from './plan.js';
import { UserError } from './git.js';

export function applyPlan(git, moves, edits) {
  const renames = moves.flatMap(({ doc, number }) => [...doc.entries].map((from) => ({
    from,
    to: posix.join(posix.dirname(from), renumber(posix.basename(from), number)),
  })));
  for (const { to } of renames) {
    if (existsSync(join(git.cwd, to))) throw new UserError(`${to} already exists; nothing was changed`);
  }

  const byFile = new Map();
  for (const edit of edits) byFile.set(edit.path, [...(byFile.get(edit.path) ?? []), edit]);
  for (const [path, fileEdits] of byFile) {
    const lines = readText(join(git.cwd, path)).split('\n');
    for (const edit of fileEdits.sort((a, b) => b.start - a.start)) {
      const line = lines[edit.line - 1];
      lines[edit.line - 1] = line.slice(0, edit.start) + edit.to + line.slice(edit.end);
    }
    writeFileSync(join(git.cwd, path), lines.join('\n'));
  }

  for (const { from, to } of renames) {
    if (git.try('mv', '--', from, to) === null) renameSync(join(git.cwd, from), join(git.cwd, to));
  }
}
