import { readFileSync } from 'node:fs'

import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { clamp, createProgressLine, visibleLength } from './line'

/** `isInteractive` reads the tty at call time, so each case can shape it. */
function setTty(options: { isTTY: boolean; columns?: number }): void {
    Object.defineProperty(process.stderr, 'isTTY', {
        value: options.isTTY,
        configurable: true,
    })
    Object.defineProperty(process.stderr, 'columns', {
        value: options.columns ?? 80,
        configurable: true,
    })
}

function capture(): { writes: string[]; log: string[]; restore(): void } {
    const writes: string[] = []
    const log: string[] = []
    const write = vi
        .spyOn(process.stderr, 'write')
        .mockImplementation((chunk) => {
            writes.push(String(chunk))
            return true
        })
    const logSpy = vi.spyOn(console, 'log').mockImplementation((chunk) => {
        log.push(String(chunk))
    })
    return {
        writes,
        log,
        restore() {
            write.mockRestore()
            logSpy.mockRestore()
        },
    }
}

/** Frames only, with ANSI stripped. */
const frames = (writes: string[]): string[] =>
    writes
        .filter((w) => w.startsWith('\r\x1b[2K'))
        .map((w) => w.replace(/\x1b\[[0-9;]*m/g, ''))

beforeEach(() => {
    delete process.env['TURBO_HASH']
    delete process.env['TURBO_IS_TUI']
    delete process.env['DEBUG']
})

afterEach(() => {
    vi.restoreAllMocks()
})

test('without a repaintable terminal it prints one summary line and no frames', () => {
    setTty({ isTTY: false })
    const captured = capture()
    const line = createProgressLine({ label: '@deployer/x' })

    line.start(2)
    line.add(1)
    line.add(1, 'types')
    line.finish('ok @deployer/x 2 files')

    expect(captured.log).toEqual(['ok @deployer/x 2 files'])
    expect(frames(captured.writes)).toHaveLength(0)
    captured.restore()
})

test('an enabled:false line never paints and never summarises', () => {
    setTty({ isTTY: true, columns: 100 })
    const captured = capture()
    const line = createProgressLine({ label: '@deployer/x', enabled: false })

    line.start(2)
    line.add(1)
    line.finish('ok @deployer/x 1 file')

    expect(captured.writes).toHaveLength(0)
    expect(captured.log).toHaveLength(0)
    captured.restore()
})

test('under turbo --ui=stream it does not repaint (no \\r wall of text)', () => {
    setTty({ isTTY: true, columns: 100 })
    // `TURBO_HASH` set but `TURBO_IS_TUI` absent is the stream UI.
    process.env['TURBO_HASH'] = 'abc'
    const captured = capture()
    const line = createProgressLine({ label: '@deployer/x' })

    line.start(3)
    line.add(1)
    line.finish('ok')

    expect(frames(captured.writes)).toHaveLength(0)
    expect(captured.log).toEqual(['ok'])
    captured.restore()
})

test('a frame never exceeds the terminal width and keeps the counts', () => {
    setTty({ isTTY: true, columns: 40 })
    const captured = capture()
    const line = createProgressLine({
        label: '@deployer/a-very-long-package-name-here',
        detail: '[dev]',
    })

    line.start(200)
    line.add(150, 'some-really-long-file-name.tsx')
    line.add(50)

    const drawn = frames(captured.writes)
    expect(drawn.length).toBeGreaterThan(0)
    for (const frame of drawn)
        expect(visibleLength(frame)).toBeLessThanOrEqual(40)
    expect(drawn.at(-1)).toContain('200 / 200 files')
    captured.restore()
})

test('the unit noun belongs to the caller, so the line cannot claim files wrongly', () => {
    setTty({ isTTY: true, columns: 100 })
    const captured = capture()
    const line = createProgressLine({ label: 'lint', unit: 'workspaces' })

    line.start(4)
    line.add(2)

    expect(frames(captured.writes).at(-1)).toContain('2 / 4 workspaces')
    captured.restore()
})

test('glyphs are emitted as code points so a @bun-marked bundle stays ASCII', () => {
    // bun build stamps its output `@bun`, and under that marker bun 1.4.4
    // mis-decodes non-ASCII literals. The CODE must therefore hold no literal bar
    // or spinner glyph — only code points. Comments are excluded: they are never
    // emitted into a bundle, so prose about the glyphs is not a hazard.
    const source = readFileSync(new URL('./line.ts', import.meta.url), 'utf8')
    const code = source
        .split('\n')
        .filter((line) => {
            const trimmed = line.trim()
            return (
                !trimmed.startsWith('*') &&
                !trimmed.startsWith('//') &&
                !trimmed.startsWith('/*')
            )
        })
        .join('\n')

    for (const literal of [0x2501, 0x280b, 0x2819]) {
        expect(code).not.toContain(String.fromCharCode(literal))
    }
    expect(code).toContain('String.fromCharCode')
})

test('clamp trims to the requested width and marks the cut', () => {
    expect(clamp('abc', 5)).toBe('abc')
    expect(clamp('abcdef', 5)).toBe('ab...')
    expect(clamp('abcdef', 0)).toBe('')
})
