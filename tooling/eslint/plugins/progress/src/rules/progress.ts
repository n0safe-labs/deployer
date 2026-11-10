import { createProgressLine, type ProgressLine } from '@deployer/bin-progress'
import type { Rule } from 'eslint'

/**
 * `file-progress` as a typed ESLint rule, rendered by `@deployer/bin-progress`.
 *
 * Renders ONE line, in the same shape `bun check` and `pkg-build` use:
 *
 *   Linting ============------------ 1,374 / 3,000 files
 *
 * The bar, spinner, width budget and glyph handling live in the shared package;
 * this rule only supplies the count. It used to carry its own copy of all of that,
 * which is how a glyph fix applied to the other copy could not reach this one.
 *
 * ── WHY THE COUNTER IS DRIVEN BY `create()` ─────────────────────────────────
 * ESLint calls a rule's `create()` once per file and gives it no "file finished"
 * hook, so the honest signal is the start of the next file. The counter therefore
 * reads "files started" — which is what `bun check` counts too.
 *
 * ── WHY THE DENOMINATOR IS ESTIMATED FROM DISK ──────────────────────────────
 * ESLint does not publish its file list to plugins — probed: no Bun global or
 * argv entry carries it — and asking the runner (`bun lint --list-files`) costs
 * a second config load, measured 2.6–4.9s, more than the whole lint of a small
 * workspace. A `Bun.Glob` scan costs 1–20ms instead, and lands within 3% on 66
 * of this repo's 67 workspaces. The exception is `apps/doc`, which narrows its
 * lint with `files: ["src/**"]` — a glob cannot see that, so the estimate there
 * is a ceiling that the run never reaches. Accepted: a bar that finishes at 17%
 * on one workspace beats the alternatives, which are a 2.6–4.9s second config
 * load (`--list-files`, measured) or a cache that a truncated run can poison
 * with a count it never actually linted.
 *
 * ── WHY THERE IS NO WORKER/PROCESS COORDINATION ANY MORE ────────────────────
 * This rule used to keep a registry in `os.tmpdir()`, elect a renderer among
 * worker threads, and print plain lines when several processes ran at once.
 * Measured on this repo, `bun lint` runs plugin rules in the main thread only
 * (1,500 files, one pid/threadId — the native rules are what parallelize), and
 * when several lint processes run in parallel (turbo) each one already owns its
 * own stderr. Both hazards were unobservable, so the machinery is gone.
 */

const SOURCE_EXTENSIONS = '{ts,tsx,js,jsx,mjs,cjs,mts,cts}'

/** Directories no workspace lints. Mirrors `bunfig.toml`'s `ignorePatterns`. */
const IGNORED_DIRS =
    /(^|\/)(node_modules|dist|\.next|\.source|coverage|build)\//

/**
 * Files `bun lint` never reports as linted: it drops configs and setups from its
 * own file list. Measured across the repo: excluding these took the estimate
 * from a mean 1.28x of the real count to a mean 1.03x.
 */
const NOT_LINTED =
    /(^|\/)(eslint\.config|[^/]*\.config|[^/]*\.setup)\.[cm]?[jt]s$/

/**
 * Auto-disable when eslint runs with `--debug`: debug output and a repainting
 * line cannot share a terminal.
 *
 * ESLint's `--debug` does not set `process.env.DEBUG` and worker threads do not
 * inherit CLI flags, so the flag is detected here. The shared package already
 * opts out on `process.env.DEBUG`, this covers ESLint's own flag.
 */
if (process.argv.includes('--debug')) {
    process.env.ESLINT_FILE_PROGRESS_DEBUG = '1'
}

const isDebugEnabled = (): boolean =>
    process.env.ESLINT_FILE_PROGRESS_DEBUG === '1' ||
    process.argv.includes('--debug') ||
    Boolean(process.env.DEBUG)

interface ProgressSettings {
    hide: boolean
}

const defaultSettings: ProgressSettings = {
    hide: false,
}

/** The sliver of Bun's glob API this rule uses, so the build needs no `@types/bun`. */
type BunGlobHost = {
    readonly Glob: new (pattern: string) => {
        scanSync(options: {
            cwd: string
            dot: boolean
            onlyFiles: boolean
        }): Iterable<string>
    }
}

let line: ProgressLine | undefined
let started = false
let totalScanned = false
let total = 0
let done = 0

/**
 * Count the files this workspace will lint, once per process.
 *
 * The scan is deliberately repo-wide rather than `src/**`: workspaces here also
 * keep sources in `modules/` (`packages/contracts/*`) and `app/`, and a
 * `src`-only scan reported 3 of `packages/contracts/fleet`'s 24 files — a bar
 * that would never have left 12%.
 *
 * The result is a ceiling, because a workspace can narrow its lint with
 * `files: ["src/**"]` and a glob cannot see that. The shared line widens its
 * total on overshoot, so the bar can still reach 100% when the estimate is low.
 */
const estimateTotal = (cwd: string): void => {
    if (totalScanned) return
    totalScanned = true

    // The glob comes from Bun's runtime, which is not a compile-time dependency here: the plugin runs in editors that
    // have no `Bun` global. Reading it off `globalThis` keeps the runtime guard the `typeof Bun === 'undefined'` check
    // used to provide — and keeps `@types/bun` out of the build.
    const bun = (globalThis as { Bun?: BunGlobHost }).Bun
    if (bun === undefined) return

    const seen = new Set<string>()
    try {
        for (const file of new bun.Glob(`**/*.${SOURCE_EXTENSIONS}`).scanSync({
            cwd,
            dot: false,
            onlyFiles: true,
        })) {
            if (IGNORED_DIRS.test(`${file}/`)) continue
            if (NOT_LINTED.test(file)) continue
            seen.add(file)
        }
    } catch {
        // Unreadable cwd: fall back to showing only the completed count.
        return
    }
    total = seen.size
}

const create: Rule.RuleModule['create'] = (context) => {
    const settings: ProgressSettings = {
        ...defaultSettings,
        ...(context.settings.progress as Partial<ProgressSettings> | undefined),
    }

    if (settings.hide || isDebugEnabled()) return {}

    estimateTotal(context.cwd)

    // One line per process: ESLint reuses the module across every file, and a line
    // per file would start a new bar each time.
    line ??= createProgressLine({ label: 'Linting', unit: 'files' })
    if (!started) {
        // The total is known from the first `create()`; later files only add.
        line.start(total)
        started = true
    }

    done += 1
    // The scan is an estimate; the shared line widens its total on overshoot
    // instead of pinning the bar at 100% while files keep arriving.
    if (done > total) total = done
    line.add(1)

    return {}
}

/** The rule itself, in the shape ESLint expects. */
export const progressRule: Rule.RuleModule = {
    meta: {
        type: 'suggestion',
        messages: {},
        schema: [],
    },
    create,
}

export default progressRule
