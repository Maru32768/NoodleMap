# jev-lint

[jev-lint](https://github.com/mizchi/jev-lint) asks a model whether code contradicts its own names, comments, and tests (`.jev-lint.yaml`; the Kotlin rules are ported in `.jev-lint/rules/kotlin/`).

It sends the judged code to the TypeSafe API, so run it only when the user asks.

## Setup

`.mise.toml` pins `jev-lint` (`mise install`). Put the API key in `mise.local.toml` (ignored by Git):

```toml
[env]
TYPESAFE_API_KEY = "..."
```

## Commands

Run through mise from the repository root, since a non-interactive shell may not have mise activated:

- `mise run jev-review [base]`: judge the lines changed since `base` (`origin/master` by default).
- `mise exec -- jev-lint check`: judge every configured file; `--dry-run` lists the subjects and the price without a request.

Treat findings as candidates to judge, not errors.

## Refitting Kotlin rules

After changing a Kotlin rule or its fixtures, refit with:

```sh
mise exec -- jev-lint eval .jev-lint/rules/kotlin/<rule> --repeat 3
```

Accept the new baseline with `--accept`; the reasoning behind each cutoff is in its `rule.yml`.

On Windows, `eval --replay` and `--accept-last` mis-score these suites because jev-lint compares a baseline's `/` paths with the `\` paths of the labels; run a fresh `eval` instead.
