import { posix } from 'node:path';

const DOC_EXTENSION = /\.(md|mdx|markdown|adoc|asciidoc|rst)$/i;
const NUMBERED = /^((?:adr|rfc|spec|decision)[-_])?(\d{3,5})([-_])(.+)$/i;
const DATED = /^\d{4}[-_]\d{2}[-_]\d{2}(?!\d)/;
const LANGUAGE = /\.[a-z]{2}(?:[-_][a-z]{2,4})?$/i;

export const isDocFile = (path) => DOC_EXTENSION.test(path);

// Groups paths into numbered documents, keyed by "<dir>/<number>-<slug>".
// A document is one file with its translations and same-named assets, or one numbered folder.
export function findDocs(paths) {
  const docs = new Map();
  const assets = [];

  const add = (dir, parsed, slug, path, folder) => {
    const key = `${dir}/${Number(parsed[2])}-${slug}`;
    if (!docs.has(key)) {
      docs.set(key, {
        key, dir, slug, folder,
        number: Number(parsed[2]),
        digits: parsed[2],
        name: `${parsed[1] ?? ''}${parsed[2]}${parsed[3]}${slug}`,
        entries: new Set(),
        files: [],
      });
    }
    const doc = docs.get(key);
    doc.entries.add(folder ? posix.join(dir, folder) : path);
    doc.files.push(path);
  };

  for (const path of paths) {
    const parts = path.split('/');
    const index = parts.findIndex((part) => NUMBERED.test(part) && !DATED.test(part));
    if (index === -1) continue;
    const dir = parts.slice(0, index).join('/') || '.';
    const parsed = NUMBERED.exec(parts[index]);
    if (index < parts.length - 1) add(dir, parsed, parsed[4], path, parts[index]);
    else if (isDocFile(path)) add(dir, parsed, parsed[4].replace(DOC_EXTENSION, ''), path, null);
    else assets.push({ dir, parsed, path });
  }

  for (const [key, doc] of docs) {
    if (doc.folder && !doc.files.some(isDocFile)) docs.delete(key);
  }
  for (const [key, doc] of docs) {
    const original = docs.get(key.replace(LANGUAGE, ''));
    if (original && original !== doc) absorb(docs, original, key);
  }
  for (const { dir, parsed, path } of assets) {
    const slug = parsed[4].replace(/\.[^.]+$/, '');
    const doc = docs.get(`${dir}/${Number(parsed[2])}-${slug}`);
    if (doc) {
      doc.entries.add(path);
      doc.files.push(path);
    }
  }
  return docs;
}

function absorb(docs, original, key) {
  const translation = docs.get(key);
  for (const entry of translation.entries) original.entries.add(entry);
  original.files.push(...translation.files);
  docs.delete(key);
}

export const isTemplate = (doc) => /^(adr-)?template$/i.test(doc.slug);

// "0001-" style numbering is what marks a series; "2024-budget.md" alone is not one.
export function seriesDirs(docs) {
  return new Set([...docs.values()].filter((doc) => doc.digits.startsWith('0')).map((doc) => doc.dir));
}

export function seriesLabel(dir, docs) {
  const prefix = docs.map((doc) => /^[a-z]+/i.exec(doc.name)?.[0]).find(Boolean);
  const folder = posix.basename(dir);
  for (const text of [prefix, folder]) {
    if (!text) continue;
    if (/^(adrs?|adl|(?:architecture[-_])?decisions?|decision[-_]?(?:log|records?))$/i.test(text)) return 'ADR';
    if (/^rfcs?$/i.test(text)) return 'RFC';
    if (/^specs?$/i.test(text)) return 'spec';
  }
  return null;
}
