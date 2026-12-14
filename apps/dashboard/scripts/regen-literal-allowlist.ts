#!/usr/bin/env -S bun --bun
/**
 * Temporary regeneration of `literal-allowlist.ts` (D10's ratchet), after the
 * D01–D09 screens landed new copy. Mirrors the documented construction: scan,
 * dedupe on (file, literal), sort by file then literal, reason by path.
 *
 * Run: bun --bun apps/dashboard/scripts/regen-literal-allowlist.ts
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
    readLiteralScanSources,
    repoRoot,
    scanLiterals,
} from '../src/i18n/literal-scan'

const RESIDUAL =
    'Residual English copy not yet extracted to the en/de catalogue; extract it, do not add new entries.'
const SETUP =
    'The setup app has no i18n mechanism at this base; its copy stays English until the setup app gains one.'
const OG =
    'Build-time social-card text; the image format cannot read the catalogue at render time.'

function reason(file: string): string {
    if (file.startsWith('apps/setup/')) return SETUP
    if (/opengraph-image|twitter-image|social-card/i.test(file)) return OG
    return RESIDUAL
}

const root = repoRoot()
const findings = scanLiterals(readLiteralScanSources(root))
const seen = new Map<string, { file: string; literal: string }>()
for (const finding of findings) {
    const key = `${finding.file}\u0000${finding.literal}`
    if (!seen.has(key)) {
        seen.set(key, { file: finding.file, literal: finding.literal })
    }
}
const entries = [...seen.values()].sort(
    (a, b) =>
        (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
        (a.literal < b.literal ? -1 : a.literal > b.literal ? 1 : 0)
)

const header = `/**
 * Allowlist for the literal-copy scan (\`./literal-scan\`), consumed by \`coverage.spec.ts\`.
 *
 * ── WHAT THIS IS ──────────────────────────────────────────────────────────
 * Every entry names one exact residual literal in one exact file, with the
 * reason it is still English. There are no wildcards: a new literal in a
 * listed file still fails the gate, and an entry whose literal has been
 * extracted (or renamed) fails as stale until it is deleted. The list may
 * only shrink — extraction deletes entries; it never adds them.
 *
 * ── HOW IT WAS BUILT ──────────────────────────────────────────────────────
 * Generated from \`scanLiterals(readLiteralScanSources())\` by deduplicating
 * findings on (file, literal), sorted by file then literal, with the reason
 * chosen by path: setup-app files cite the missing mechanism, build-time
 * OG-card files cite the format, everything else is residual dashboard copy
 * awaiting extraction. Regenerate the same way after other work lands new
 * screens, then delete every entry the regeneration makes stale by hand —
 * never paste a regenerated list over this one without reading the diff.
 *
 * One entry per line is deliberate: \`// prettier-ignore\` below keeps this
 * generated ratchet diffable instead of letting the formatter explode every
 * entry across five lines.
 *
 * Extracted surfaces (zero entries): the shell/Board/preferences copy that
 * was already catalogued, plus sign-in, the route-error boundary, the PWA
 * runtime, the password field labels and the chart empty state (D10).
 */
export interface LiteralAllowlistEntry {
    /** Repo-relative file the literal lives in. */
    readonly file: string
    /** The exact literal the scan reports (whitespace-collapsed). */
    readonly literal: string
    /** Why this literal is still allowed to be English. */
    readonly reason: string
}

// prettier-ignore
export const LITERAL_ALLOWLIST: readonly LiteralAllowlistEntry[] = [
`

const escape = (text: string): string =>
    text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')

const body = entries
    .map(
        (entry) =>
            `    { file: "${escape(entry.file)}", literal: "${escape(entry.literal)}", reason: "${reason(entry.file)}" },`
    )
    .join('\n')

const output = `${header}${body}\n]\n`
writeFileSync(
    join(root, 'apps/dashboard/src/i18n/messages/literal-allowlist.ts'),
    output
)
console.log(
    `literal-allowlist: ${entries.length} entries from ${findings.length} findings in ${new Set(entries.map((e) => e.file)).size} files`
)
