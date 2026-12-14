/**
 * Secret redaction for diagnostic bundles — pure, no I/O.
 *
 * A bundle is built to leave the platform (download, webhook, S3), so it must
 * never carry a credential even when a collected source echoed one. Keys stay
 * visible — an operator debugging "which variable was set" needs the name —
 * only values are removed.
 */

/** Whether a config key / assignment name reads as a secret holder. */
export function isSecretKey(key: string): boolean {
    return /secret|token|pass(word|passwd)?|credential|api[-_]?key|private[-_]?key|access[-_]?key|authorization|cookie|session[-_]?key|^auth$/i.test(
        key
    )
}

export type ConfigEntryInput = {
    readonly key: string
    readonly value: string
    readonly source: string
}

export type RedactedConfigEntry = {
    readonly key: string
    readonly value: string | null
    readonly source: string
    readonly redacted: boolean
}

export type RedactedConfigEntries = {
    readonly entries: readonly RedactedConfigEntry[]
    readonly redactedCount: number
}

/**
 * Scrub free text: URL userinfo passwords, `Authorization:` headers, bearer /
 * basic tokens, and `key=value` / `key: value` assignments whose key looks
 * secret. There is intentionally no global secret-value list: the bundle does
 * not know collected values ahead of time, so the shapes above are the rule.
 */
export function redactText(text: string): string {
    let out = text
    // URL userinfo password: scheme://user:PASS@host -> ://user:[redacted]@
    out = out.replace(
        /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+):([^\s/@]+)@/gi,
        '$1:[redacted]@'
    )
    // `Authorization: Bearer X` / `Authorization: Basic X` / bare credential.
    out = out.replace(
        /\b(authorization\s*[:=]\s*)(?:bearer|basic|token)?\s*[^\s,;]+/gi,
        '$1[redacted]'
    )
    // Bare `Bearer X` / `Basic X` tokens anywhere in prose.
    out = out.replace(/\b(bearer|basic)\s+\S+/gi, '$1 [redacted]')
    // `key=value`, `key: value`, `"key": "value"` when the key is secret.
    out = out.replace(
        /"?([A-Za-z0-9][A-Za-z0-9_.-]*)("?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/g,
        (whole, key: string, separator: string) =>
            isSecretKey(key) ? `"${key}${separator}[redacted]` : whole
    )
    return out
}

/**
 * Redact config entries: secret keys keep their name with `value: null`;
 * non-secret values pass through `redactText` so an embedded URL password is
 * scrubbed rather than shipped.
 */
export function redactConfigEntries(
    entries: readonly ConfigEntryInput[]
): RedactedConfigEntries {
    let redactedCount = 0
    const redacted = entries.map((entry): RedactedConfigEntry => {
        if (isSecretKey(entry.key)) {
            redactedCount += 1
            return {
                key: entry.key,
                value: null,
                source: entry.source,
                redacted: true,
            }
        }
        const scrubbed = redactText(entry.value)
        if (scrubbed !== entry.value) {
            redactedCount += 1
            return {
                key: entry.key,
                value: scrubbed,
                source: entry.source,
                redacted: true,
            }
        }
        return {
            key: entry.key,
            value: entry.value,
            source: entry.source,
            redacted: false,
        }
    })
    return { entries: redacted, redactedCount }
}
