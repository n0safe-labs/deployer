export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogLine {
    /** Stable key when the source has one (a sequence number); otherwise the index is used. */
    id?: string | number
    text: string
    /** A timestamp already formatted for display. */
    at?: string
    level?: LogLevel
}

/** Best-effort level from the text itself, for plain-text logs that carry no structure. */
export function detectLevel(text: string): LogLevel | undefined {
    if (/\b(error|fatal|panic|exception)\b/i.test(text)) return 'error'
    if (/\bwarn(ing)?\b/i.test(text)) return 'warn'
    return undefined
}

/** Plain text (a log tail) into lines. Drops one trailing newline, keeps blank lines inside. */
export function parseLogText(text: string): LogLine[] {
    if (text === '') return []
    const lines = text.replace(/\r\n/g, '\n').split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    return lines.map((line) => {
        const level = detectLevel(line)
        return level === undefined ? { text: line } : { text: line, level }
    })
}

export interface Segment {
    text: string
    match: boolean
}

/** Split `text` around case-insensitive literal matches of `query` (not a regex). */
export function splitHighlight(text: string, query: string): Segment[] {
    if (query === '') return [{ text, match: false }]
    const haystack = text.toLowerCase()
    const needle = query.toLowerCase()
    const out: Segment[] = []
    let from = 0
    for (;;) {
        const at = haystack.indexOf(needle, from)
        if (at === -1) break
        if (at > from) out.push({ text: text.slice(from, at), match: false })
        out.push({ text: text.slice(at, at + needle.length), match: true })
        from = at + needle.length
    }
    if (from < text.length) out.push({ text: text.slice(from), match: false })
    return out.length === 0 ? [{ text, match: false }] : out
}

/** The last `max` lines, and whether anything was cut. */
export function tail<T>(
    lines: readonly T[],
    max: number
): { visible: readonly T[]; cut: number } {
    if (lines.length <= max) return { visible: lines, cut: 0 }
    return { visible: lines.slice(lines.length - max), cut: lines.length - max }
}
