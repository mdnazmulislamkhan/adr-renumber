# adr-renumber

Two branches are open at the same time. Each one looks in `docs/adr/`, sees `0001`, and adds its own `0002`. Git merges both without a conflict because the file names differ, and from then on "see ADR 0002" points at two documents.

`adr-renumber` finds these duplicates, gives the newer document the next free number, and updates the citations that meant it. It works on ADRs, RFCs and numbered spec folders such as `specs/001-login/`.

People describe the problem in [mattpocock/skills#799](https://github.com/mattpocock/skills/issues/799), where four ADRs ended up as 0002, and for spec folders in [github/spec-kit#935](https://github.com/github/spec-kit/issues/935).

## Install

Run it without installing (Node.js 18 or newer, and git):

```
npx github:mdnazmulislamkhan/adr-renumber check
```

Or install the command:

```
npm install -g github:mdnazmulislamkhan/adr-renumber
```

It has no dependencies.

## Use

On a feature branch, with a base branch that has gained its own `0002` in the meantime:

```
$ adr-renumber check --base main
docs/adr: 0002 is used by 2 documents
  0002-use-oauth  (on main)
  0002-use-postgres

Run "adr-renumber fix --dry-run" to see how they can be renumbered.

$ adr-renumber fix --base main
docs/adr: 0002 is used by 2 documents
  keep  0002-use-oauth  (on main)
  move  0002-use-postgres -> 0003-use-postgres

Citations updated: 2
  docs/adr/0002-use-postgres.md:1  2 -> 3  # 2. Use Postgres
  src/db.js:1  0002 -> 0003  // Pool size: see ADR 0002
```

Commit the result, then merge. Without `--base`, the tool compares with `origin/HEAD`, `origin/main` or `origin/master`. It also works after the merge, when both documents are already on `main`.

`--keep 0002-use-postgres` picks the document that keeps its number. `--label` sets the word used in citations when the folder name does not show it. `--help` lists the rest.

`check` exits with 1 when there is a duplicate, so it can run in CI:

```yaml
- uses: actions/checkout@v4
- run: npx --yes github:mdnazmulislamkhan/adr-renumber check --no-base
```

On a GitHub pull request, the checkout is already merged with the base branch, so `--no-base` is enough there.

## How it decides what a citation meant

File names and links say which document they mean, so they are always updated. For a plain "ADR 0002", the tool uses `git blame` to find the commit that wrote the line, and looks at the documents that commit had:

1. If the same commit added one of the duplicates, the line means that one.
2. If only one of the duplicates existed at that commit, the line means that one.
3. Otherwise the line stays as it is and is listed under "Not changed, check by hand". The exit code is then 1.

Rule 1 can be wrong if one commit adds a new `0002` and also cites the older `0002`. Read the diff before you commit it.

I ran `fix` on clones of six public repositories that have duplicate ADR numbers. In [Session-Zero](https://github.com/RLinV1/Session-Zero) it moved 8 documents, updated 123 citations and left 202 for a person. In [HHS/Head-Start-TTADP](https://github.com/HHS/Head-Start-TTADP) it moved one and updated 3. None of the six had more broken links to numbered files afterwards.

## Other tools

- [speckit-global-numbering](https://github.com/prosellen/speckit-global-numbering) reports duplicates and tells you the next free number across all branches. It does not rename files or update citations.
- [adrlint](https://github.com/polylint/adrlint) checks ADR structure, style and numbering.
- Date-based names such as `20261126-use-postgres.md` avoid the problem. If you can switch, you do not need this tool.

## Limits

- It does not change commit messages, pull requests, issues or wikis.
- `fix` needs the full git history and refuses to run in a shallow clone.
- It ignores numbered database migrations. Renaming a migration that has already run is not safe.
- A number used in two different folders, such as `specs/` and `specs/archive/`, is not reported.
- A bare `0002` in a document, without "ADR" or a link, is listed but never changed.
- The word before a number must be ADR, RFC or spec, or the one you pass with `--label`.

## Tests

```
npm test
```

## License

MIT
