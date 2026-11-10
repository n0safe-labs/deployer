# bin-progress — one progress line for every CLI

The single implementation of the repainting progress bar used by `pkg-build` and
the ESLint `file-progress` plugin.

```
Linting ============------------ 1,374 / 3,000 files
@deployer/ui =========----------- 42 / 96 files
```

Same shape as `bun check`: 24-cell bar, 10-frame braille spinner, cyan filled /
dim empty, counts on the right.

## Why this is its own package

It existed twice — 236 lines in `tooling/bin-pkg-build` and 231 in
`tooling/eslint/plugins/progress` — with the same bar, spinner, erase protocol
and TUI gate. Duplication is the smaller problem. The real one is that a fix
reached one copy and not the other: the `@bun`-marker defect below was corrected
in the builder and stayed latent in the plugin, because the plugin's bundle
happens not to carry the marker.

Two consumers of identical rendering logic is exactly what a shared module is
for. What is shared is the _rendering_; what is not shared is the _count_ — only
the caller knows its units (`onLoad` hits, linted files, emitted declarations).

## Usage

```ts
import { createProgressLine } from '@deployer/bin-progress'

const line = createProgressLine({ label: '@deployer/ui', unit: 'files' })
line.start(96)
line.add(1, 'table.tsx') // ticks and repaints
line.log('warn: something') // permanent line above the bar
line.finish('ok @deployer/ui 96 files -> dist')
```

`enabled: false` suppresses everything, including the final summary — for a child
process that shares its parent's stderr, where two writers erase each other.

`unit` exists so the line cannot lie: `pkg-build` counts files, but a caller
counting workspaces or steps passes its own noun.

## Three behaviours, each from a measured defect

**Glyphs are code points, never literals.** `bun build` stamps output with the
`@bun` marker, and under that marker bun 1.4.4 mis-decodes non-ASCII literals: a
literal bar glyph printed as `c3 a2 c2 94 c2 81`. The same source run from `src/`
(no marker) is correct, so the corruption is in the emitted bundle — not the
terminal, turbo or the locale. A `'\u2501'` escape does not help either; the
bundler re-emits it as a literal character. `String.fromCharCode` is the only form
that keeps a consumer's bundle ASCII. This is why the package builds with **no
build step** (see below): the raw source is what gets bundled, so the code points
survive.

**Only a repaintable terminal paints.** `TURBO_HASH` is set in BOTH turbo UIs, so
it cannot answer the question; `TURBO_IS_TUI` is the discriminator — `"true"`
under the TUI, absent under `--ui=stream` and outside turbo. Under
`--ui=stream` every `\r` would become a new line, so the caller prints its summary
only, which keeps CI logs greppable. `process.env.DEBUG` also opts out.

**Frames are width-bounded.** A wrapped line turns one repaint into two rows and
the next `\r\x1b[2K` clears only the second, leaving a fragment above the bar.
Under turbo's TUI the terminal width is not the budget — turbo splits the screen
and does not expose the pane width — so TUI output is capped at 52 columns.
Allocation priority: the counts and a minimum-width bar always survive, then the
label, then the trailing detail.

## Why it is exported as raw TypeScript

`exports["."]` points at `./src/index.ts`, with no `pkg-build.config.ts` and no
`dist/`. The reason is a bootstrap cycle, not preference: `pkg-build` depends on
this package, and a built dependency would need `pkg-build` to build it first.
Raw source is already the pattern in this repo — `@deployer/pkg-build/config`
exports `./src/config.ts` and is used by 54 packages.

The consequence is that this package must stay dependency-free: it is bundled
into its consumers, so anything it imported would be duplicated into each of
them. It depends on nothing at runtime. `@deployer/config-vitest` was also
removed from its devDependencies for the same bootstrap reason — it is built by
`pkg-build`, so depending on it closed the cycle.

## Tests

`src/line.spec.ts` covers the contracts that were defects: no frame exceeds the
terminal width, counts survive truncation, the unit noun belongs to the caller, a
disabled line prints nothing, `--ui=stream` does not repaint, and the source holds
no literal glyphs.
