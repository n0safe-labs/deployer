/**
 * `.env` IMPORT GRAMMAR (E07 feature 3) — pure, no I/O, no framework imports.
 *
 * Accepted (the real grammar this parser implements, and refuses beyond):
 *
 * - an optional leading BOM (`\uFEFF`) and CRLF / CR / LF line endings;
 * - blank lines and comment lines (`#` after optional leading whitespace);
 * - an optional `export ` prefix (`export KEY=…`; `exportKEY=…` is a key);
 * - `KEY=VALUE` with optional whitespace around `=`; `KEY` must match
 *   `[A-Za-z_][A-Za-z0-9_]*`;
 * - unquoted values: trimmed; a ` #` (whitespace + `#`) starts a trailing
 *   comment, a `#` glued to text (`a#b`) is part of the value; backslashes
 *   are literal (so `C:\data` survives);
 * - double-quoted values: may span multiple physical lines until an
 *   unescaped `"`; escapes `\n \r \t \\ \" \$` (and `\x` → `x` for any other
 *   `x`) are decoded; a trailing comment after the closing quote is allowed;
 * - single-quoted values: one physical line, fully literal (no escapes, no
 *   multiline); a trailing comment after the closing quote is allowed;
 * - empty values (`KEY=`, `KEY=""`, `KEY=''`) are values, not absences;
 * - duplicate keys: last value wins, the key is reported in `duplicates`.
 *
 * Refused (reported in `invalid` with its 1-based starting line, never
 * silently dropped and never partially accepted):
 *
 * - a line with no `=` or with an empty key;
 * - a key that is not a valid variable name;
 * - an unterminated single- or double-quoted value (EOF before the closer);
 * - non-comment text after a closing quote.
 *
 * A `${ … }` inside an imported value stays literal text: a `.env` file
 * carries literals, and importing it must never start resolving templates
 * behind the operator's back. The preview/apply procedures compare this
 * parse against the stored rows server-side; a stored secret is compared
 * there from its decrypted value, and no plaintext is ever echoed back.
 */

export const ENV_IMPORT_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Keys that look sensitive default to secret — the dashboard's existing rule. */
const SECRET_KEY = /(PASSWORD|PASSWD|TOKEN|SECRET|KEY|CREDENTIAL|PRIVATE)/i

export function envImportLooksSecret(key: string): boolean {
    return SECRET_KEY.test(key)
}

/**
 * The mask sentinels a stored secret can arrive as. `'***'` is the contract's
 * `MASKED_ENV_VALUE`; the bullet strings are the display masks the read
 * models return. On the CLIENT a stored secret's value is one of these (or
 * empty): the operator cannot compare plaintext they never received, so
 * "incoming equals a mask" is the only client-side equality that proves
 * "unchanged" — anything else classifies as changed, provisionally, until
 * the server preview compares the decrypted rows.
 */
export const ENV_IMPORT_MASK_VALUES: readonly string[] = [
    '***',
    '••••••',
    '••••••••••••',
]

export function isEnvImportMask(value: string | null | undefined): boolean {
    return (
        value !== null &&
        value !== undefined &&
        ENV_IMPORT_MASK_VALUES.includes(value)
    )
}

export interface EnvImportParsedItem {
    key: string
    value: string
    /** 1-based physical line where the entry STARTS (multiline double-quoted values). */
    line: number
    quoted: 'none' | 'single' | 'double'
}

export interface EnvImportInvalidLine {
    line: number
    text: string
    reason: string
}

export interface EnvImportParseResult {
    items: EnvImportParsedItem[]
    invalid: EnvImportInvalidLine[]
    /** Keys seen more than once, in first-repeat order; the last value won. */
    duplicates: string[]
}

export type EnvImportItemState = 'new' | 'changed' | 'unchanged' | 'invalid'

/** The stored-row shape the classifier compares against. */
export interface EnvImportStoredLike {
    key: string
    id?: string | null
    serviceId?: string | null
    /** Plaintext when `storedValuesArePlaintext`, else the masked wire value. */
    value?: string | null
    isSecret: boolean
    isDynamic?: boolean
    template?: string | null
}

export interface EnvImportClassifiedItem extends EnvImportParsedItem {
    state: Exclude<EnvImportItemState, 'invalid'>
    /** The stored row that wins for this key, when one exists. */
    existingId: string | null
    /** `service` = this service's override row; `environment` = shared layer. */
    existingScope: 'service' | 'environment' | null
    existingIsSecret: boolean
    /** Would-be secret flag on write: never downgrades a stored secret. */
    isSecret: boolean
}

/**
 * Per-key dry-run state against the stored rows.
 *
 * - no stored row for the key → `new`;
 * - stored row is dynamic → `changed` (the import writes a fixed literal,
 *   which is a mode change whatever the template expands to);
 * - server mode (`storedValuesArePlaintext: true`): the decrypted stored
 *   value is compared, so a secret classifies for real, and neither value
 *   leaves the server in the result (this result carries no stored value);
 * - client mode (default): a stored secret arrives masked, so only
 *   "incoming equals a mask sentinel" proves `unchanged`; a stored
 *   non-secret compares its literal value.
 *
 * `stored` must already be precedence-ordered lowest→highest (environment
 * layer first, the service's own rows last) so the last row per key wins.
 */
export function classifyEnvImportItems(
    items: readonly EnvImportParsedItem[],
    stored: readonly EnvImportStoredLike[],
    options?: { storedValuesArePlaintext?: boolean }
): EnvImportClassifiedItem[] {
    const plaintext = options?.storedValuesArePlaintext === true
    const byKey = new Map<string, EnvImportStoredLike>()
    for (const row of stored) byKey.set(row.key, row)

    return items.map((item) => {
        const existing = byKey.get(item.key)
        const looks = envImportLooksSecret(item.key)
        if (existing === undefined) {
            return {
                ...item,
                state: 'new' as const,
                existingId: null,
                existingScope: null,
                existingIsSecret: false,
                isSecret: looks,
            }
        }
        const scope =
            existing.serviceId === null || existing.serviceId === undefined
                ? ('environment' as const)
                : ('service' as const)
        let state: 'changed' | 'unchanged'
        if (existing.isDynamic === true) {
            state = 'changed'
        } else if (plaintext) {
            state =
                (existing.value ?? '') === item.value ? 'unchanged' : 'changed'
        } else if (existing.isSecret) {
            state = isEnvImportMask(item.value) ? 'unchanged' : 'changed'
        } else {
            state =
                (existing.value ?? '') === item.value ? 'unchanged' : 'changed'
        }
        return {
            ...item,
            state,
            existingId: existing.id ?? null,
            existingScope: scope,
            existingIsSecret: existing.isSecret,
            isSecret: existing.isSecret || looks,
        }
    })
}

function decodeDoubleQuoted(inner: string): string {
    let out = ''
    for (let i = 0; i < inner.length; i += 1) {
        const ch = inner.charAt(i)
        if (ch === '\\' && i + 1 < inner.length) {
            const next = inner.charAt(i + 1)
            if (next === 'n') out += '\n'
            else if (next === 'r') out += '\r'
            else if (next === 't') out += '\t'
            else out += next
            i += 1
            continue
        }
        out += ch
    }
    return out
}

/** Index of the closing `"`, honouring backslash escapes, or -1. */
function closingDoubleQuote(logical: string): number {
    for (let i = 1; i < logical.length; i += 1) {
        const ch = logical.charAt(i)
        if (ch === '\\') {
            i += 1
            continue
        }
        if (ch === '"') return i
    }
    return -1
}

function trailingGarbageReason(after: string): string | null {
    const rest = after.trim()
    if (rest === '' || rest.startsWith('#')) return null
    return 'Unexpected text after the closing quote'
}

export function parseEnvImport(text: string): EnvImportParseResult {
    const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text
    const lines = withoutBom
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .split('\n')
    const byKey = new Map<string, EnvImportParsedItem>()
    const invalid: EnvImportInvalidLine[] = []
    const duplicates: string[] = []
    const seenDuplicate = new Set<string>()

    const record = (item: EnvImportParsedItem): void => {
        if (byKey.has(item.key) && !seenDuplicate.has(item.key)) {
            seenDuplicate.add(item.key)
            duplicates.push(item.key)
        }
        byKey.set(item.key, item)
    }

    let index = 0
    while (index < lines.length) {
        const raw = lines[index]
        index += 1
        if (raw === undefined) break
        const startLine = index
        const trimmed = raw.trim()
        if (trimmed === '' || trimmed.startsWith('#')) continue

        const withoutExport = trimmed.replace(/^export\s+/, '')
        const eq = withoutExport.indexOf('=')
        if (eq <= 0) {
            invalid.push({
                line: startLine,
                text: trimmed,
                reason: 'Missing "=" between key and value',
            })
            continue
        }
        const key = withoutExport.slice(0, eq).trim()
        if (!ENV_IMPORT_KEY_PATTERN.test(key)) {
            invalid.push({
                line: startLine,
                text: trimmed,
                reason: `"${key}" is not a valid key`,
            })
            continue
        }

        const rawRest = withoutExport.slice(eq + 1)
        // `KEY= # comment`: whitespace, then a comment — an empty value. A `#`
        // glued to `=` (`KEY=#foo`) is a value instead.
        if (/^\s+#/.test(rawRest)) {
            record({ key, value: '', line: startLine, quoted: 'none' })
            continue
        }
        const rest = rawRest.replace(/^\s+/, '')

        if (rest.startsWith('"')) {
            // May span physical lines: keep consuming until the closer.
            let logical = rest
            let close = closingDoubleQuote(logical)
            while (close < 0) {
                const next = lines[index]
                if (next === undefined) break
                index += 1
                logical += `\n${next}`
                close = closingDoubleQuote(logical)
            }
            if (close < 0) {
                invalid.push({
                    line: startLine,
                    text: trimmed,
                    reason: 'Unterminated double-quoted value',
                })
                continue
            }
            const garbage = trailingGarbageReason(logical.slice(close + 1))
            if (garbage !== null) {
                invalid.push({
                    line: startLine,
                    text: trimmed,
                    reason: garbage,
                })
                continue
            }
            record({
                key,
                value: decodeDoubleQuoted(logical.slice(1, close)),
                line: startLine,
                quoted: 'double',
            })
            continue
        }

        if (rest.startsWith("'")) {
            const close = rest.indexOf("'", 1)
            if (close < 0) {
                invalid.push({
                    line: startLine,
                    text: trimmed,
                    reason: 'Unterminated single-quoted value',
                })
                continue
            }
            const garbage = trailingGarbageReason(rest.slice(close + 1))
            if (garbage !== null) {
                invalid.push({
                    line: startLine,
                    text: trimmed,
                    reason: garbage,
                })
                continue
            }
            record({
                key,
                value: rest.slice(1, close),
                line: startLine,
                quoted: 'single',
            })
            continue
        }

        // Unquoted: a whitespace-preceded `#` starts a trailing comment.
        let end = rest.length
        for (let i = 1; i < rest.length; i += 1) {
            const ch = rest.charAt(i)
            if (ch === '#' && (rest[i - 1] === ' ' || rest[i - 1] === '\t')) {
                end = i
                break
            }
        }
        record({
            key,
            value: rest.slice(0, end).trim(),
            line: startLine,
            quoted: 'none',
        })
    }

    return { items: [...byKey.values()], invalid, duplicates }
}
