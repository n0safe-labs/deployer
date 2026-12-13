/**
 * Node labels are edited as text, one `key=value` per line, and sent as a PATCH: a key set to a
 * value is written, `null` removes it, and a key left out is untouched. So a removed line must
 * become an explicit `null`, and an unchanged line must not be sent at all.
 */

export function labelsToText(labels: Readonly<Record<string, string>>): string {
    return Object.entries(labels)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
}

export type LabelPatchResult =
    | { ok: true; patch: Record<string, string | null> }
    | { ok: false; error: string }

export function labelsPatch(
    before: Readonly<Record<string, string>>,
    text: string
): LabelPatchResult {
    const next = new Map<string, string>()
    for (const [index, raw] of text.split('\n').entries()) {
        const line = raw.trim()
        if (line === '') continue
        const at = line.indexOf('=')
        if (at <= 0) {
            return {
                ok: false,
                error: `Line ${String(index + 1)} needs a key and a value, like zone=eu`,
            }
        }
        const key = line.slice(0, at).trim()
        if (key === '' || key.length > 253) {
            return {
                ok: false,
                error: `Line ${String(index + 1)} has an empty or too long key`,
            }
        }
        next.set(key, line.slice(at + 1).trim())
    }
    const patch: Record<string, string | null> = {}
    for (const [key, value] of next) {
        if (before[key] !== value) patch[key] = value
    }
    for (const key of Object.keys(before)) {
        if (!next.has(key)) patch[key] = null
    }
    return { ok: true, patch }
}
