/**
 * Log-side secret scan (`N5`, defects D15/D16/D17).
 *
 * A container that prints its environment on boot writes every value into a
 * surface with a wider audience than the config page. This module is the one
 * matcher: given the values that belong to a deployment, it replaces each one
 * with `[redacted: KEY]` and counts what it took out, so a log header can say
 * "3 values redacted in 2 lines" instead of pretending the stream was clean.
 *
 * It also matches the two copies that escape a naive scan: the JSON-escaped
 * form of a value (quotes, backslashes, `\n`) and its base64 form. A value
 * shorter than {@link MIN_SCANNED_LENGTH} is left alone — replacing every `1` in
 * a build log would hide the build.
 *
 * ponytail: this is a DISPLAY-side guard, so the value has already reached the
 * browser. Ingestion-side redaction (build worker, container log reader) needs a
 * `redactions` field on the log DTO and the deployment's env list at read time;
 * until that contract exists this module cannot make the claim D16 asks for.
 */

/** Values shorter than this are not redacted: they occur too often to be distinguishable. */
export const MIN_SCANNED_LENGTH = 4

/** A named environment value. The key is what the marker names, never the value. */
export interface SecretValue {
    readonly key: string
    readonly value: string
}

export interface RedactionResult {
    readonly text: string
    /** Keys whose value was removed, in the order they were found. */
    readonly keys: readonly string[]
    /** How many occurrences were replaced. */
    readonly occurrences: number
}

function base64Of(value: string): string | null {
    try {
        const bytes = new TextEncoder().encode(value)
        let binary = ''
        for (const byte of bytes) binary += String.fromCharCode(byte)
        return btoa(binary)
    } catch {
        return null
    }
}

/** Every form a value takes in a log: verbatim, JSON-escaped and base64. */
function variantsOf(value: string): string[] {
    const variants = [value]
    const json = JSON.stringify(value).slice(1, -1)
    if (json !== value) variants.push(json)
    const encoded = base64Of(value)
    if (encoded !== null && encoded !== value) variants.push(encoded)
    return variants
}

/** Longest first, so a shorter secret cannot eat a longer one's prefix. */
function patternsOf(
    secrets: readonly SecretValue[]
): readonly { readonly pattern: string; readonly key: string }[] {
    const seen = new Set<string>()
    const rows: { pattern: string; key: string }[] = []
    for (const secret of secrets) {
        const key = secret.key.trim()
        if (key === '' || secret.value.length < MIN_SCANNED_LENGTH) continue
        for (const variant of variantsOf(secret.value)) {
            if (variant.length < MIN_SCANNED_LENGTH || seen.has(variant)) {
                continue
            }
            seen.add(variant)
            rows.push({ pattern: variant, key })
        }
    }
    return rows.sort((a, b) => b.pattern.length - a.pattern.length)
}

/** Replace every known value in one string with its `[redacted: KEY]` marker. */
export function redactKnownValues(
    text: string,
    secrets: readonly SecretValue[]
): RedactionResult {
    let redacted = text
    const keys: string[] = []
    let occurrences = 0

    for (const { pattern, key } of patternsOf(secrets)) {
        const parts = redacted.split(pattern)
        if (parts.length === 1) continue
        occurrences += parts.length - 1
        redacted = parts.join(`[redacted: ${key}]`)
        if (!keys.includes(key)) keys.push(key)
    }

    return { text: redacted, keys, occurrences }
}

/** One scanned line: the original message replaced, plus what was taken out. */
export type ScannedLogLine<T> = T & {
    readonly message: string
    readonly leakedKeys: readonly string[]
}

export interface LogScan<T> {
    readonly lines: readonly ScannedLogLine<T>[]
    /** Occurrences replaced across the stream, for the header count. */
    readonly redactions: number
    /** Keys that leaked at least once, for the header sentence. */
    readonly keys: readonly string[]
}

/**
 * Scan a stream. Lines that matched nothing are returned unchanged (the same
 * object shape, no marker) so the console can render them as they are.
 */
export function scanLogLines<T extends { readonly message: string }>(
    lines: readonly T[],
    secrets: readonly SecretValue[]
): LogScan<T> {
    if (secrets.length === 0) {
        return {
            lines: lines.map(
                (line): ScannedLogLine<T> => ({ ...line, leakedKeys: [] })
            ),
            redactions: 0,
            keys: [],
        }
    }

    const keys = new Set<string>()
    let redactions = 0

    const scanned = lines.map((line): ScannedLogLine<T> => {
        const result = redactKnownValues(line.message, secrets)
        for (const key of result.keys) keys.add(key)
        redactions += result.occurrences
        return {
            ...line,
            message: result.text,
            leakedKeys: result.keys,
        }
    })

    return { lines: scanned, redactions, keys: [...keys] }
}
