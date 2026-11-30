/**
 * Console palette.
 *
 * Every colour on the log surface resolves through a `--console-*` custom
 * property owned by the theme (wave 1, agent 01: `apps/web/src/app/theme.css`).
 * The second argument is the fallback the console paints with when the theme has
 * not shipped a token yet, so a mount is never colourless or unreadable.
 *
 * ANSI colours use the same mechanism (`--console-ansi-*`), so terminal output
 * follows the theme instead of carrying a second hard-coded palette.
 */
export function consoleVar(name: string, fallback: string): string {
    return `var(--console-${name}, ${fallback})`
}

export const consoleColor = {
    bg: consoleVar('bg', '#070b14'),
    fg: consoleVar('fg', '#e2e8f0'),
    dim: consoleVar('dim', '#94a3b8'),
    rule: consoleVar('rule', '#1e293b'),
    accent: consoleVar('accent', '#38bdf8'),
    hover: consoleVar('hover', '#ffffff0d'),
    select: consoleVar('select', '#0f2a44'),
    match: consoleVar('match', '#facc15'),
    matchCurrent: consoleVar('match-current', '#fb923c'),
    matchFg: consoleVar('match-fg', '#0f172a'),
    levelError: consoleVar('level-error', '#f87171'),
    levelWarn: consoleVar('level-warn', '#fbbf24'),
    levelInfo: consoleVar('level-info', '#7dd3fc'),
    levelDebug: consoleVar('level-debug', '#94a3b8'),
} as const

/** The console's one type ramp: mono 13px on a 20px line box. */
export const consoleType = {
    fontFamily: 'var(--font-mono, ui-monospace, SFMono-Regular, monospace)',
    fontSize: 13,
    lineHeight: '20px',
    /** Fixed timestamp gutter, wide enough for `HH:MM:SS.mmm` at 13px mono. */
    gutter: 92,
} as const
