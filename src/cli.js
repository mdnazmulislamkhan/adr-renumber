import { parseArgs } from 'node:util';
import { relative, resolve, sep } from 'node:path';
import { Git, UserError } from './git.js';
import { assignNumbers, findClashes } from './plan.js';
import { findCitations } from './citations.js';
import { applyPlan } from './apply.js';

const HELP = `Usage: adr-renumber <check|fix> [folder...] [options]

  check   list ADR, RFC or spec numbers used by more than one document (exit 1 if any)
  fix     renumber the newer documents and repair the citations that point at them

Options:
  --base <ref>     branch you will merge into (default: origin/HEAD, origin/main or origin/master)
  --no-base        look at the working tree only
  --keep <name>    document that keeps its number, e.g. 0002-use-postgres (repeatable)
  --label <word>   word used in citations, e.g. ADR (default: taken from the folder name)
  --dry-run        with fix: show the plan, change nothing
  -h, --help       show this help

Exit codes: 0 nothing left to do, 1 clashes or citations need attention, 2 error.`;

export function main(argv, { cwd = process.cwd(), print = console.log } = {}) {
  const { values, positionals } = parse(argv);
  if (values.help) {
    print(HELP);
    return 0;
  }
  const [command, ...folders] = positionals;
  if (!['check', 'fix'].includes(command)) throw new UserError(`expected "check" or "fix"\n\n${HELP}`);
  if (values['dry-run'] && command !== 'fix') throw new UserError('--dry-run only works with fix');

  const git = new Git(cwd);
  const base = values['no-base'] ? null : values.base ?? git.defaultBase();
  if (values.base && !git.exists(`${values.base}^{commit}`)) throw new UserError(`unknown ref: ${values.base}`);
  const dirs = folders.map((folder) => relative(git.cwd, resolve(cwd, folder)).split(sep).join('/') || '.');
  const found = findClashes(git, { base, dirs, keep: values.keep, label: values.label });

  if (!found.clashes.length) {
    print(`No duplicate numbers in ${found.series.length} numbered folder(s)${base ? `, compared with ${base}` : ''}.`);
    return 0;
  }
  return command === 'check' ? check(found, base, print) : fix(git, found, base, values['dry-run'], print);
}

function parse(argv) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        base: { type: 'string' },
        'no-base': { type: 'boolean' },
        keep: { type: 'string', multiple: true, default: [] },
        label: { type: 'string' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UserError(error.message);
  }
}

function check({ clashes }, base, print) {
  for (const clash of clashes) {
    print(`${clash.series.dir}: ${clash.docs[0].digits} is used by ${clash.docs.length} documents`);
    for (const doc of clash.docs) print(`  ${doc.name}${doc.local ? '' : `  (on ${base})`}`);
  }
  print('\nRun "adr-renumber fix --dry-run" to see how they can be renumbered.');
  return 1;
}

function fix(git, found, base, dryRun, print) {
  if (git.isShallow()) throw new UserError('fix reads the git history, and this clone is shallow; run: git fetch --unshallow');
  const moves = assignNumbers(git, found.clashes);
  const { edits, unsure } = findCitations(git, found, moves);
  const target = new Map(moves.map((move) => [move.doc.key, move.name]));

  for (const clash of found.clashes) {
    print(`${clash.series.dir}: ${clash.docs[0].digits} is used by ${clash.docs.length} documents`);
    clash.docs.forEach((doc, index) => {
      const where = doc.local ? '' : `  (on ${base})`;
      if (target.has(doc.key)) print(`  move  ${doc.name} -> ${target.get(doc.key)}`);
      else print(`  ${index === 0 ? 'keep' : 'skip'}  ${doc.name}${where}`);
    });
  }
  if (edits.length) {
    print(`\nCitations ${dryRun ? 'to update' : 'updated'}: ${edits.length}`);
    for (const edit of onePerLine(edits)) {
      print(`  ${edit.path}:${edit.line}  ${edit.from} -> ${edit.to}  ${excerpt(edit)}`);
    }
  }
  if (unsure.length) {
    print(`\nNot changed, check by hand: ${unsure.length}`);
    for (const item of onePerLine(unsure)) {
      print(`  ${item.path}:${item.line}  ${excerpt(item)}\n      ${item.reason}`);
    }
  }
  const skipped = found.clashes.some((clash) => clash.docs.slice(1).some((doc) => !target.has(doc.key)));
  if (skipped) print(`\nSkipped documents are only on ${base}. Merge it, then run fix again.`);

  if (dryRun) print('\nDry run: nothing was changed.');
  else applyPlan(git, moves, edits);
  return unsure.length || skipped ? 1 : 0;
}

function onePerLine(mentions) {
  return [...new Map(mentions.map((mention) => [`${mention.path}:${mention.line}`, mention])).values()];
}

function excerpt({ text, start, end }) {
  const from = Math.max(0, start - 40);
  const to = Math.min(text.length, end + 40);
  return `${from ? '...' : ''}${text.slice(from, to).trim()}${to < text.length ? '...' : ''}`;
}
