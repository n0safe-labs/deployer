/**
 * A tiny line diff (longest common subsequence), enough to show what changed between two
 * generated configuration files: which lines were added, which were removed, and which stayed.
 * Pure and deterministic. Configurations are a few hundred lines, so the quadratic table is fine.
 */

export type DiffKind = 'same' | 'added' | 'removed'

export interface DiffLine {
    kind: DiffKind
    text: string
}

export interface DiffStats {
    added: number
    removed: number
    same: number
}

function split(text: string): string[] {
    if (text === '') return []
    const lines = text.split('\n')
    // A trailing newline is not an extra empty line.
    if (lines[lines.length - 1] === '') lines.pop()
    return lines
}

export function diffLines(before: string, after: string): DiffLine[] {
    const a = split(before)
    const b = split(after)

    // Trim what both sides share at the ends: most edits touch a small middle.
    let start = 0
    while (start < a.length && start < b.length && a[start] === b[start])
        start += 1
    let endA = a.length
    let endB = b.length
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA -= 1
        endB -= 1
    }

    const head: DiffLine[] = a
        .slice(0, start)
        .map((text) => ({ kind: 'same', text }))
    const tail: DiffLine[] = a
        .slice(endA)
        .map((text) => ({ kind: 'same', text }))
    const midA = a.slice(start, endA)
    const midB = b.slice(start, endB)

    const rows = midA.length
    const cols = midB.length
    // lcs[i][j] = length of the LCS of midA[i..] and midB[j..].
    const lcs: number[][] = Array.from({ length: rows + 1 }, () =>
        new Array<number>(cols + 1).fill(0)
    )
    const cell = (i: number, j: number): number => lcs[i]?.[j] ?? 0
    for (let i = rows - 1; i >= 0; i -= 1) {
        const row = lcs[i]
        if (!row) continue
        for (let j = cols - 1; j >= 0; j -= 1) {
            row[j] =
                midA[i] === midB[j]
                    ? cell(i + 1, j + 1) + 1
                    : Math.max(cell(i + 1, j), cell(i, j + 1))
        }
    }

    const middle: DiffLine[] = []
    let i = 0
    let j = 0
    while (i < rows && j < cols) {
        const left = midA[i] ?? ''
        const right = midB[j] ?? ''
        if (left === right) {
            middle.push({ kind: 'same', text: left })
            i += 1
            j += 1
        } else if (cell(i + 1, j) >= cell(i, j + 1)) {
            middle.push({ kind: 'removed', text: left })
            i += 1
        } else {
            middle.push({ kind: 'added', text: right })
            j += 1
        }
    }
    while (i < rows) {
        middle.push({ kind: 'removed', text: midA[i] ?? '' })
        i += 1
    }
    while (j < cols) {
        middle.push({ kind: 'added', text: midB[j] ?? '' })
        j += 1
    }
    return [...head, ...middle, ...tail]
}

export function diffStats(lines: readonly DiffLine[]): DiffStats {
    const stats: DiffStats = { added: 0, removed: 0, same: 0 }
    for (const line of lines) stats[line.kind] += 1
    return stats
}
