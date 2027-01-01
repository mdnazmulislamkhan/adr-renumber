import { posix } from 'node:path';
import { UserError } from './git.js';
import { findDocs, isTemplate, seriesDirs, seriesLabel } from './docs.js';

// Finds numbers that are, or will be after merging `base`, shared by several documents.
export function findClashes(git, { base, dirs = [], keep = [], label }) {
  const mine = findDocs(git.worktree());
  const theirs = base ? findDocs(git.tree(base)) : new Map();
  const mergeBase = base && git.hasHead ? git.try('merge-base', 'HEAD', base)?.trim() : null;
  if (base && git.hasHead && !mergeBase) {
    throw new UserError(`no common history between HEAD and ${base}; in a shallow clone run: git fetch --unshallow`);
  }
  const before = mergeBase ? findDocs(git.tree(mergeBase)) : new Map();

  const merged = new Map();
  for (const [key, doc] of mine) {
    const deletedInBase = before.has(key) && !theirs.has(key);
    if (!deletedInBase) merged.set(key, { ...doc, local: true, inBase: theirs.has(key) });
  }
  for (const [key, doc] of theirs) {
    if (!mine.has(key) && !before.has(key)) merged.set(key, { ...doc, local: false, inBase: true });
  }

  const wanted = seriesDirs(merged);
  const scope = dirs.map((dir) => posix.normalize(dir).replace(/\/$/, ''));
  for (const dir of scope) {
    if (![...merged.values()].some((doc) => inScope(doc.dir, [dir]))) {
      throw new UserError(`no numbered documents found in ${dir}`);
    }
  }

  const series = new Map();
  for (const doc of merged.values()) {
    if (!wanted.has(doc.dir) || isTemplate(doc)) continue;
    if (!series.has(doc.dir)) series.set(doc.dir, { dir: doc.dir, docs: [] });
    series.get(doc.dir).docs.push(doc);
  }

  const clashes = [];
  for (const one of series.values()) {
    one.label = label ?? seriesLabel(one.dir, one.docs);
    if (scope.length && !inScope(one.dir, scope)) continue;
    const byNumber = Map.groupBy ? Map.groupBy(one.docs, (doc) => doc.number) : groupBy(one.docs);
    for (const [number, docs] of [...byNumber].sort(([a], [b]) => a - b)) {
      if (docs.length > 1) clashes.push({ series: one, number, docs: rank(git, docs, base, keep) });
    }
  }
  for (const name of keep) {
    if (!clashes.some((clash) => clash.docs.some((doc) => doc.name === name))) {
      throw new UserError(`--keep ${name}: no clash contains a document with that name`);
    }
  }
  return { clashes, series: [...series.values()] };
}

function inScope(dir, scope) {
  return scope.some((wanted) => wanted === '.' || dir === wanted || dir.startsWith(`${wanted}/`));
}

function groupBy(docs) {
  const groups = new Map();
  for (const doc of docs) groups.set(doc.number, [...(groups.get(doc.number) ?? []), doc]);
  return groups;
}

// The first document keeps the number: an explicit --keep, then what the base already has, then what landed first.
function rank(git, docs, base, keep) {
  const order = new Map(docs.map((doc) => {
    const ref = doc.inBase ? base : git.hasHead && 'HEAD';
    const landed = ref ? Math.min(...[...doc.entries].map((entry) => git.landedAt(ref, entry))) : Infinity;
    return [doc, [keep.includes(doc.name) ? 0 : 1, doc.inBase ? 0 : 1, landed]];
  }));
  return [...docs].sort((a, b) => {
    const [x, y] = [order.get(a), order.get(b)];
    const index = x.findIndex((value, i) => value !== y[i]);
    return index === -1 ? (a.slug < b.slug ? -1 : 1) : x[index] - y[index];
  });
}

// Gives every document except the first of each clash the next number no branch uses.
export function assignNumbers(git, clashes) {
  const highest = new Map();
  const moves = [];
  for (const clash of clashes) {
    const { dir, docs } = clash.series;
    if (!highest.has(dir)) {
      const numbers = docs.map((doc) => doc.number);
      highest.set(dir, Math.max(...numbers, ...numbersOnBranches(git, dir)));
    }
    for (const doc of clash.docs.slice(1)) {
      if (!doc.local) continue;
      const number = highest.get(dir) + 1;
      highest.set(dir, number);
      moves.push({ doc, number, name: renumber(doc.name, number) });
    }
  }
  return moves;
}

function numbersOnBranches(git, dir) {
  const numbers = [];
  for (const branch of git.branches()) {
    const listed = git.try('ls-tree', '-r', '-z', '--name-only', '--full-tree', branch, '--', dir === '.' ? '.' : `${dir}/`);
    for (const doc of findDocs((listed ?? '').split('\0').filter(Boolean)).values()) {
      if (doc.dir === dir && !isTemplate(doc)) numbers.push(doc.number);
    }
  }
  return numbers;
}

export function renumber(text, number) {
  return text.replace(/\d+/, (old) => padLike(old, number));
}

export function padLike(old, number) {
  return old.startsWith('0') ? String(number).padStart(old.length, '0') : String(number);
}
