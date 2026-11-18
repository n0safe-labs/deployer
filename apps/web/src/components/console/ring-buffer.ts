/**
 * Bounded log buffer: newest lines win, capped by lines *and* bytes, ids deduped
 * so a reconnect replay never doubles a line.
 *
 * `dropped` counts the oldest lines this buffer evicted; the console discloses it
 * next to the cap. One line is always kept even when it exceeds `maxBytes`, so a
 * pathological single line cannot blank the console.
 */
export interface ConsoleCap {
    maxLines: number
    maxBytes: number
}

export const DEFAULT_CONSOLE_CAP: ConsoleCap = {
    maxLines: 5_000,
    maxBytes: 4 * 1024 * 1024,
}

export interface RingBufferSnapshot<T> {
    lines: readonly T[]
    bytes: number
    dropped: number
}

export class LogRingBuffer<T> {
    private readonly maxLines: number
    private readonly maxBytes: number
    private readonly measure: (line: T) => number
    private readonly idOf: (line: T) => string
    private lines: T[] = []
    private ids = new Set<string>()
    private byteCount = 0
    private droppedCount = 0

    constructor(
        cap: ConsoleCap,
        measure: (line: T) => number,
        idOf: (line: T) => string
    ) {
        this.maxLines = Math.max(1, Math.trunc(cap.maxLines))
        this.maxBytes = Math.max(1, Math.trunc(cap.maxBytes))
        this.measure = measure
        this.idOf = idOf
    }

    get bytes(): number {
        return this.byteCount
    }

    get dropped(): number {
        return this.droppedCount
    }

    get lineCount(): number {
        return this.lines.length
    }

    has(id: string): boolean {
        return this.ids.has(id)
    }

    /** Append `incoming`, skip ids already held, evict oldest. `false` = no change. */
    push(incoming: readonly T[]): boolean {
        let changed = false
        for (const line of incoming) {
            const id = this.idOf(line)
            if (this.ids.has(id)) continue
            this.lines.push(line)
            this.ids.add(id)
            this.byteCount += this.measure(line)
            changed = true
        }
        if (!changed) return false

        let drop = 0
        const total = this.lines.length
        while (drop < total - 1) {
            const remaining = total - drop
            if (
                remaining <= this.maxLines &&
                this.byteCount <= this.maxBytes
            )
                break
            const line = this.lines[drop]
            if (line === undefined) break
            this.byteCount -= this.measure(line)
            this.ids.delete(this.idOf(line))
            drop += 1
        }
        if (drop > 0) {
            this.lines = this.lines.slice(drop)
            this.droppedCount += drop
            this.byteCount = Math.max(0, this.byteCount)
        }
        return true
    }

    /** Immutable snapshot; a later push never mutates an array already handed out. */
    snapshot(): readonly T[] {
        return this.lines
    }

    clear(): void {
        this.lines = []
        this.ids.clear()
        this.byteCount = 0
        this.droppedCount = 0
    }
}
