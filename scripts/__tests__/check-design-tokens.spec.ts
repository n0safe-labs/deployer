import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
    baselineFromFindings,
    compareFindings,
    DESIGN_TOKEN_ALLOWLIST,
    findDesignTokenFindings,
    parseBaseline,
    readDashboardSources,
    type DesignTokenAllowlistEntry,
    type DesignTokenFinding,
    type DesignTokenSource,
} from '../check-design-tokens'

const source = (file: string, content: string): DesignTokenSource => ({
    file,
    content,
})

const finding = (
    file: string,
    rule: DesignTokenFinding['rule'],
    match: string,
    line = 1
): DesignTokenFinding => ({
    file,
    rule,
    match,
    line,
    column: 1,
})

const allow = (
    id: string,
    applies: (file: string) => boolean,
    rules: DesignTokenAllowlistEntry['rules'] = 'all'
): DesignTokenAllowlistEntry => ({
    id,
    reason: 'fixture',
    rules,
    applies,
})

describe('findDesignTokenFindings', () => {
    it('finds every hex form and an inline style colour', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/thing/page.tsx',
                    `const a = '#fff'\nconst b = '#1E6B61'\nconst c = '#11223344'\nconst d = <div style={{ color: '#c8312a' }} />\n`
                ),
            ],
            []
        )

        expect(findings.map((item) => item.match)).toEqual([
            '#fff',
            '#1E6B61',
            '#11223344',
            '#c8312a',
        ])
        expect(findings.map((item) => item.line)).toEqual([1, 2, 3, 4])
    })

    it('finds colour-function literals', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/thing/page.tsx',
                    `const a = 'rgb(30 107 97)'\nconst b = 'hsl(168 56% 27%)'\nconst c = 'oklch(0.55 0.08 180)'\n`
                ),
            ],
            []
        )

        expect(findings.map((item) => item.rule)).toEqual([
            'color-function',
            'color-function',
            'color-function',
        ])
    })

    it('finds Tailwind palette scales, including variants and opacity', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/thing/page.tsx',
                    `<div className="bg-red-500 hover:text-amber-700 border-emerald-500/40 text-white" />\n`
                ),
            ],
            []
        )

        expect(findings.map((item) => item.match)).toEqual([
            'bg-red-500',
            'hover:text-amber-700',
            'border-emerald-500/40',
            'text-white',
        ])
    })

    it('finds arbitrary pixel classes and leaves rem/calc alone', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/thing/page.tsx',
                    `<div className="p-[13px] text-[12px] w-[232px] max-h-[calc(100dvh-2rem)]" />\n`
                ),
            ],
            []
        )

        expect(findings.map((item) => item.match)).toEqual([
            'p-[13px]',
            'text-[12px]',
            'w-[232px]',
        ])
    })

    it('ignores comments and documentation prose', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/thing/page.tsx',
                    `// Never write #fff or bg-red-500 here.\n/* padding-[13px] is also debt. */\nexport const ok = 'text-muted-foreground'\n`
                ),
                source(
                    'apps/dashboard/src/app/(app)/thing/theme.css',
                    `/* #fff was the old token */\n.x { color: red; }\n`
                ),
            ],
            []
        )

        expect(findings).toEqual([])
    })
})

describe('allowlist', () => {
    it('allows the token source by file name', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/globals.css',
                    `:root { --ink: #16201d; }\n`
                ),
                source(
                    'apps/dashboard/src/domains/theme/tokens.css',
                    `:root { --paper: #f7f8f5; }\n`
                ),
            ],
            DESIGN_TOKEN_ALLOWLIST
        )

        expect(findings).toEqual([])
    })

    it('allows px inside a viewBox canvas but not a raw colour there', () => {
        const file =
            'apps/dashboard/src/app/(app)/fleet/mesh/_components/mesh-topology.tsx'
        const findings = findDesignTokenFindings(
            [
                source(
                    file,
                    `<svg viewBox="0 0 10 10"><text className="text-[13px]" fill="#123456" /></svg>\n`
                ),
            ],
            DESIGN_TOKEN_ALLOWLIST
        )

        expect(findings.map((item) => item.rule)).toEqual(['hex'])
    })

    it('applies a narrow rule set to the manifest', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/manifest.ts',
                    `export const manifest = { background_color: '#E8EBE6' }\nconst cls = 'p-[13px]'\n`
                ),
            ],
            DESIGN_TOKEN_ALLOWLIST
        )

        expect(findings.map((item) => item.rule)).toEqual(['arbitrary-px'])
    })

    it('does not allowlist a screen, even when named like a token', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/tokens/page.tsx',
                    `<div className="bg-red-500 p-[13px]" />\n`
                ),
            ],
            DESIGN_TOKEN_ALLOWLIST
        )

        expect(findings).toHaveLength(2)
    })

    it('takes a narrow custom entry', () => {
        const findings = findDesignTokenFindings(
            [
                source(
                    'apps/dashboard/src/app/(app)/thing/page.tsx',
                    `<div className="bg-red-500 p-[13px]" />\n`
                ),
            ],
            [allow('palette-only', () => true, ['palette'])]
        )

        expect(findings.map((item) => item.rule)).toEqual(['arbitrary-px'])
    })
})

describe('baseline ratchet', () => {
    it('records counts per file, rule and value', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'arbitrary-px', 'text-[12px]', 4),
            finding('a.tsx', 'arbitrary-px', 'text-[12px]', 9),
            finding('a.tsx', 'palette', 'bg-red-500'),
            finding('b.tsx', 'hex', '#fff'),
        ])

        expect(baseline.counts['a.tsx']).toEqual({
            'arbitrary-px': { 'text-[12px]': 2 },
            palette: { 'bg-red-500': 1 },
        })
        expect(baseline.counts['b.tsx']).toEqual({ hex: { '#fff': 1 } })
    })

    it('passes when the counts are equal', () => {
        const findings = [finding('a.tsx', 'arbitrary-px', 'text-[12px]', 2)]
        const drift = compareFindings(findings, baselineFromFindings(findings))

        expect(drift.added).toEqual([])
        expect(drift.shrunk).toEqual([])
    })

    it('does not care that a line moved', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'arbitrary-px', 'text-[12px]', 2),
        ])
        const drift = compareFindings(
            [finding('a.tsx', 'arbitrary-px', 'text-[12px]', 20)],
            baseline
        )

        expect(drift.added).toEqual([])
    })

    it('fails a new site and a swapped value', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'arbitrary-px', 'text-[12px]', 2),
        ])
        const extra = compareFindings(
            [
                finding('a.tsx', 'arbitrary-px', 'text-[12px]', 2),
                finding('a.tsx', 'arbitrary-px', 'text-[12px]', 8),
            ],
            baseline
        )
        const swapped = compareFindings(
            [finding('a.tsx', 'arbitrary-px', 'text-[13px]', 2)],
            baseline
        )

        expect(extra.added).toHaveLength(1)
        expect(extra.added[0]?.line).toBe(8)
        expect(swapped.added.map((item) => item.match)).toEqual(['text-[13px]'])
        expect(swapped.shrunk.map((item) => item.match)).toEqual([
            'text-[12px]',
        ])
    })

    it('reports a smaller tree as a shrink, not a failure', () => {
        const baseline = baselineFromFindings([
            finding('a.tsx', 'palette', 'bg-red-500', 3),
            finding('a.tsx', 'palette', 'bg-red-500', 7),
        ])
        const drift = compareFindings(
            [finding('a.tsx', 'palette', 'bg-red-500', 3)],
            baseline
        )

        expect(drift.added).toEqual([])
        expect(drift.shrunk).toEqual([
            {
                file: 'a.tsx',
                rule: 'palette',
                match: 'bg-red-500',
                allowed: 2,
                actual: 1,
            },
        ])
    })

    it('rejects a malformed baseline instead of ignoring it', () => {
        expect(() => parseBaseline('{ "version": 2, "counts": {} }')).toThrow(
            /version-1/
        )
        expect(() =>
            parseBaseline(
                '{ "version": 1, "counts": { "a.tsx": { "hex": { "#fff": -1 } } } }'
            )
        ).toThrow(/non-negative integer/)
        expect(() =>
            parseBaseline(
                '{ "version": 1, "counts": { "a.tsx": { "rainbow": {} } } }'
            )
        ).toThrow(/unknown rule/)
    })

    it('keeps the real dashboard on its recorded baseline', () => {
        // The guard must pass on this tree: a new literal, a new value, or a removed
        // site with a stale count all show up here before CI sees them.
        const baseline = parseBaseline(
            readFileSync(
                fileURLToPath(
                    new URL('../design-token-baseline.json', import.meta.url)
                ),
                'utf8'
            )
        )
        const drift = compareFindings(
            findDesignTokenFindings(readDashboardSources()),
            baseline
        )

        expect(drift.added).toEqual([])
    })
})
