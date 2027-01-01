import { lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { isDocFile } from './docs.js';
import { padLike } from './plan.js';

const MAX_BYTES = 2_000_000;
const WORD = '[\\p{L}\\p{N}_]';
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const PREFIX = '(?:(?:adr|rfc|spec|decision)[-_])?';

// Scans the working tree for mentions of clashing numbers.
// Returns edits that are certain and mentions a person has to look at.
export function findCitations(git, { clashes, series }, moves) {
  const resolver = new Resolver(git);
  const newNumber = new Map(moves.map((move) => [move.doc.key, move.number]));
  const moving = clashes.filter((clash) => clash.docs.some((doc) => newNumber.has(doc.key)));
  const matchers = moving.map((clash) => buildMatcher(clash, series));
  const edits = [];
  const unsure = [];

  for (const path of moving.length ? git.worktree() : []) {
    const text = readText(join(git.cwd, path));
    if (text === null) continue;
    let blame;
    const lines = text.split('\n');
    const headings = findHeadings(path, lines);

    lines.forEach((line, index) => {
      const taken = [];
      for (const matcher of matchers) {
        for (const hit of matcher.hits(path, line, headings.has(index))) {
          if (taken.some(([start, end]) => hit.start < end && start < hit.end)) continue;
          taken.push([hit.start, hit.end]);
          const mention = { path, line: index + 1, start: hit.start, end: hit.end, text: line };
          let { doc, reason } = hit;
          if (!doc && !reason) {
            blame ??= git.blame(path);
            ({ doc, reason } = resolver.resolve(matcher.clash.docs, blame(index + 1)));
          }
          if (!doc) unsure.push({ ...mention, reason });
          else if (newNumber.has(doc.key)) {
            const from = line.slice(hit.start, hit.end);
            edits.push({ ...mention, from, to: padLike(from, newNumber.get(doc.key)) });
          }
        }
      }
    });
  }
  return { edits, unsure };
}

export function readText(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > MAX_BYTES) return null;
  const bytes = readFileSync(path);
  if (bytes.includes(0)) return null;
  const text = bytes.toString('utf8');
  return Buffer.from(text).equals(bytes) ? text : null;
}

// The title line and the front matter of a document always talk about the document itself.
function findHeadings(path, lines) {
  const found = new Set();
  if (!isDocFile(path)) return found;
  let index = 0;
  if (lines[0]?.trim() === '---') {
    for (index = 1; index < lines.length && lines[index].trim() !== '---'; index++) {
      if (/^(id|number|adr|adr[-_]id|title)\s*:/i.test(lines[index])) found.add(index);
    }
  }
  const title = lines.findIndex((line, i) => i >= index && /^(#|=)\s/.test(line));
  if (title !== -1) found.add(title);
  return found;
}

function buildMatcher(clash, series) {
  const { docs, number } = clash;
  const { dir, label } = clash.series;
  const digits = `0*${number}`;
  const padded = docs[0].digits;
  const bySlug = new Map(docs.map((doc) => [doc.slug.toLowerCase(), doc]));
  const slugs = [...bySlug.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  const name = new RegExp(`(?<![\\p{L}\\p{N}_-])(${PREFIX})(${digits})[-_](${slugs})(?!${WORD}|-)`, 'giu');
  const loose = label === 'spec' ? `0+${number}` : digits;
  const labelled = label && new RegExp(
    `(?<!${WORD})${escape(label)}s?(?:[\\s_#:-]{0,3})(\\d+)(?:\\s*(?:,|/|&|\\+|and|or)\\s*(?:and\\s+|or\\s+)?#?0\\d+)*(?!${WORD}|[-.]${WORD})`, 'giu');
  const linkText = new RegExp(`(?<![\\p{L}\\p{N}_./])${digits}(?!${WORD}|[.-]${WORD})`, 'gu');
  const isNumber = new RegExp(`^${loose}$`);
  const title = new RegExp(`^(?:[#=]+\\s+|[\\w-]+\\s*:\\s*["']?)(?:${escape(label ?? 'ADR')}[\\s_#:-]{0,3})?(${digits})(?!${WORD})`, 'iu');
  const bare = new RegExp(`(?<![\\p{L}\\p{N}_./:-])${padded}(?!${WORD}|[-.:]${WORD})`, 'gu');
  const sameName = (doc) => series.some((other) => other.dir !== dir
    && other.docs.some((twin) => twin.number === number && twin.slug === doc.slug));

  function* hits(path, line, isHeading) {
    if (isHeading) {
      const self = docs.find((doc) => doc.files.includes(path));
      const match = self && title.exec(line);
      if (match) {
        const start = match[0].length - match[1].length;
        yield { start, end: start + match[1].length, doc: self };
      }
    }
    const named = [...line.matchAll(name)].map((match) => {
      const start = match.index + match[1].length;
      const doc = bySlug.get(match[3].toLowerCase());
      const owner = sameName(doc) ? { reason: 'the same file name exists in another folder' } : { doc };
      return { start, end: start + match[2].length, ...owner };
    });
    yield* named;
    for (const link of line.matchAll(LINK)) {
      const textStart = link.index + 1;
      const textEnd = textStart + link[1].length;
      const target = named.find((hit) => hit.start >= textEnd && hit.end <= link.index + link[0].length);
      if (!target) continue;
      for (const match of link[1].matchAll(linkText)) {
        const start = textStart + match.index;
        yield { ...target, start, end: start + match[0].length };
      }
    }
    if (labelled) {
      for (const match of line.matchAll(labelled)) {
        for (const part of match[0].matchAll(/\d+/g)) {
          if (!isNumber.test(part[0])) continue;
          const start = match.index + part.index;
          const owner = nearestSeries(path, label, number, series);
          if (owner && owner !== clash.series) continue;
          const reason = owner ? null : `several folders have an ${label} ${padded}`;
          yield { start, end: start + part[0].length, ...(reason && { reason }) };
        }
      }
    }
    if (isDocFile(path) && padded.startsWith('0') && nearestSeries(path, label, number, series) === clash.series) {
      for (const match of line.matchAll(bare)) {
        yield { start: match.index, end: match.index + padded.length, reason: 'a bare number, which may mean something else' };
      }
    }
  }
  return { clash, hits };
}

// In a monorepo, "ADR 2" means the log that shares the deepest folder with the citing file.
function nearestSeries(path, label, number, series) {
  const rivals = series.filter((one) => one.label === label && one.docs.some((doc) => doc.number === number));
  if (rivals.length === 1) return rivals[0];
  const depth = (one) => {
    const [a, b] = [one.dir.split('/'), posix.dirname(path).split('/')];
    let shared = 0;
    while (shared < a.length && a[shared] === b[shared]) shared++;
    return shared;
  };
  const scored = rivals.map((one) => [depth(one), one]).sort((x, y) => y[0] - x[0]);
  return scored.length && scored[0][0] > scored[1][0] ? scored[0][1] : null;
}

// Decides which document a number meant by looking at what existed when the line was written.
class Resolver {
  constructor(git) {
    this.git = git;
    this.cache = new Map();
  }

  has(commit, doc) {
    const id = `${commit}:${doc.key}`;
    if (!this.cache.has(id)) {
      this.cache.set(id, [...doc.entries].some((entry) => this.git.exists(`${commit}:${entry}`)));
    }
    return this.cache.get(id);
  }

  resolve(docs, commit) {
    const present = docs.filter((doc) => (commit ? this.has(commit, doc) : doc.local));
    const parent = commit ? `${commit}^` : 'HEAD';
    const added = present.filter((doc) => !this.has(parent, doc));
    if (added.length === 1) return { doc: added[0] };
    if (present.length === 1) return { doc: present[0] };
    return {
      reason: present.length
        ? `${present.length} documents already had this number when the line was written`
        : 'no document had this number when the line was written',
    };
  }
}

function escape(text) {
  return text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
}
