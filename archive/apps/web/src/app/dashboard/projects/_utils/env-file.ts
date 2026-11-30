/**
 * `.env` text ↔ the service variable map (WEB-053).
 *
 * The API stores one flat `Record<string, string>` per service and returns it in
 * clear, so this is a pure format layer: parse a pasted file, report what would
 * change, and serialise the map back. It never decides what is secret — the
 * key-name heuristic only drives a UI badge.
 */

export interface EnvEntry {
    key: string
    value: string
}

export interface ParsedEnvFile {
    entries: EnvEntry[]
    /** Lines that were not blank, a comment or a usable assignment. */
    errors: string[]
    /** Keys that appeared more than once in the paste; the last one wins. */
    duplicates: string[]
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Parse `.env` text: blank lines and `#` comments are skipped, a leading
 * `export ` is removed, and single/double quotes around the value are stripped.
 * Multiline values are not supported; they arrive as the first line and the
 * parser says so instead of silently joining them.
 */
export function parseEnvFile(text: string): ParsedEnvFile {
    const entries: EnvEntry[] = []
    const errors: string[] = []
    const duplicates: string[] = []
    const seen = new Set<string>()

    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim()
        if (line === '' || line.startsWith('#')) continue
        const assignment = line.startsWith('export ')
            ? line.slice('export '.length).trimStart()
            : line
        const eq = assignment.indexOf('=')
        if (eq <= 0) {
            errors.push(raw)
            continue
        }
        const key = assignment.slice(0, eq).trim()
        if (!KEY_RE.test(key)) {
            errors.push(raw)
            continue
        }
        let value = assignment.slice(eq + 1).trim()
        if (
            value.length >= 2 &&
            ((value.startsWith('"') && value.endsWith('"')) ||
                (value.startsWith("'") && value.endsWith("'")))
        ) {
            const quote = value[0]
            value = value.slice(1, -1)
            if (quote === '"')
                value = value.replace(/\\(["\\n])/g, (_match, code: string) =>
                    code === 'n' ? '\n' : code
                )
        }
        if (seen.has(key)) duplicates.push(key)
        seen.add(key)
        entries.push({ key, value })
    }

    return { entries, errors, duplicates }
}

export interface EnvMergeResult {
    next: EnvEntry[]
    added: number
    changed: number
    unchanged: number
}

/** Overlay parsed entries onto the current list. Last duplicate still wins. */
export function mergeEnvEntries(
    current: readonly EnvEntry[],
    incoming: readonly EnvEntry[]
): EnvMergeResult {
    const next = current.map((entry) => ({ ...entry }))
    let added = 0
    let changed = 0
    let unchanged = 0
    for (const entry of incoming) {
        const index = next.findIndex((existing) => existing.key === entry.key)
        if (index === -1) {
            next.push({ ...entry })
            added += 1
        } else if (next[index]?.value !== entry.value) {
            next[index] = { ...entry }
            changed += 1
        } else {
            unchanged += 1
        }
    }
    return { next, added, changed, unchanged }
}

/** Serialise to `.env`; quote values containing whitespace, `#`, quotes or newlines. */
export function serializeEnvFile(entries: readonly EnvEntry[]): string {
    return entries
        .filter((entry) => entry.key.trim() !== '')
        .map(({ key, value }) => `${key.trim()}=${quoteValue(value)}`)
        .join('\n')
}

function quoteValue(value: string): string {
    const needsQuotes = /[\s#"'\\]/.test(value) || value === ''
    if (!needsQuotes) return value
    return `"${value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/\n/g, '\\n')}"`
}

/**
 * A name-based hint only: the API has no `isSecret` field yet (PROJ-021), so the
 * editor cannot know. It drives a "looks like a secret" badge and the default
 * masking, never an API call.
 */
export function isLikelySecretKey(key: string): boolean {
    return /(secret|token|password|passwd|api[-_]?key|private[-_]?key|credential)/i.test(
        key
    )
}
