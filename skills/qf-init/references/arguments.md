# Qualflare skill arguments

How `/qf-run`, `/qf-fix` and `/qf-update` read the text the user typed after the
skill name. Each of them has built a queue with one item per row of
`## Frameworks in use` in `<project-root>/.qualflare/test-state.md`, each item
holding that row's `package` and `slug`. Split the arguments on whitespace into
tokens, then check these rules in order and use the first that matches:

1. The arguments are empty: no filter; keep the whole queue.
2. The first token exactly equals a `Slug` in `## Frameworks in use`: slug filter; keep only items whose `slug` is that token. Check this before any path: `cypress` is a slug even when a `cypress/` directory exists.
3. The first token is a `Path` in `## Packages`, or a prefix of one (this includes `(root)` and one-segment paths such as `api`): package filter; keep only items whose `package` is that path or starts with that prefix. An optional second token is a slug: also keep only items whose `slug` is that token.
4. Otherwise there is no match: tell the user that nothing matches the arguments, list the available slugs (the `Slug` column of `## Frameworks in use`) and package paths (the `Path` column of `## Packages`), and stop.

A skill with an argument mode of its own (`/qf-run` uploads a report path)
checks that mode after rule 3 and before rule 4. `/qf-fix` takes a launch number
out of the tokens before rule 1.
