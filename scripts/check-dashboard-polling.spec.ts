import { describe, expect, it } from 'vitest'

import {
    APPROVED_SET_INTERVAL_SITES,
    findPollingViolations,
    readDashboardSources,
    type PollingBaseline,
    type PollingSource,
} from './check-dashboard-polling'

const source = (file: string, content: string): PollingSource => ({
    file,
    content,
})

const baseline = (
    options: {
        refetchInterval?: Record<string, number>
        setInterval?: Record<string, number>
    } = {}
): PollingBaseline => ({
    refetchInterval: options.refetchInterval ?? {},
    setInterval: options.setInterval ?? {},
})

const ONE_POLL = `import { useQuery } from '@/lib/query'

export function useThing() {
    return useQuery({ refetchInterval: 5_000 })
}
`

describe('findPollingViolations', () => {
    it('flags a new refetchInterval in a source file', () => {
        const violations = findPollingViolations(
            [source('src/domains/thing/hooks.ts', ONE_POLL)],
            baseline()
        )

        expect(violations).toHaveLength(1)
        expect(violations[0]).toMatchObject({
            file: 'src/domains/thing/hooks.ts',
            line: 4,
            token: 'refetchInterval',
            kind: 'new',
        })
    })

    it('keeps a legacy file at its recorded count', () => {
        const violations = findPollingViolations(
            [source('src/domains/thing/hooks.ts', ONE_POLL)],
            baseline({ refetchInterval: { 'src/domains/thing/hooks.ts': 1 } })
        )

        expect(violations).toEqual([])
    })

    it('flags an extra site in a legacy file', () => {
        const content = `${ONE_POLL}\nexport const again = { refetchInterval: 10_000 }\n`
        const violations = findPollingViolations(
            [source('src/domains/thing/hooks.ts', content)],
            baseline({ refetchInterval: { 'src/domains/thing/hooks.ts': 1 } })
        )

        expect(violations).toHaveLength(1)
        expect(violations[0]).toMatchObject({
            token: 'refetchInterval',
            kind: 'over-budget',
        })
    })

    it('reports a stale budget so the ratchet can shrink', () => {
        const violations = findPollingViolations(
            [source('src/domains/thing/hooks.ts', ONE_POLL)],
            baseline({ refetchInterval: { 'src/domains/thing/hooks.ts': 2 } })
        )

        expect(violations).toHaveLength(1)
        expect(violations[0]).toMatchObject({
            token: 'refetchInterval',
            kind: 'stale',
        })
    })

    it('ignores the token in documentation comments', () => {
        const violations = findPollingViolations(
            [
                source(
                    'src/lib/live-orpc.ts',
                    '// Both replace `refetchInterval`: the server pushes.\nexport const live = true\n'
                ),
                source(
                    'src/lib/README.md.ts',
                    '/* Never add refetchInterval to a screen. */\nexport const doc = true\n'
                ),
            ],
            baseline()
        )

        expect(violations).toEqual([])
    })

    it('does not treat refetchIntervalInBackground as a poll', () => {
        const violations = findPollingViolations(
            [
                source(
                    'src/domains/thing/hooks.ts',
                    'export const options = { refetchIntervalInBackground: false }\n'
                ),
            ],
            baseline()
        )

        expect(violations).toEqual([])
    })

    it('allows the approved live clock', () => {
        const violations = findPollingViolations(
            [
                source(
                    'src/lib/use-now.ts',
                    'const timer = setInterval(onChange, intervalMs)\n'
                ),
            ],
            baseline({ setInterval: APPROVED_SET_INTERVAL_SITES })
        )

        expect(violations).toEqual([])
    })

    it('flags setInterval anywhere else in dashboard source', () => {
        const violations = findPollingViolations(
            [
                source(
                    'src/lib/use-now.ts',
                    'const timer = setInterval(onChange, intervalMs)\n'
                ),
                source(
                    'src/domains/thing/hooks.ts',
                    'const timer = setInterval(refresh, 5_000)\n'
                ),
            ],
            baseline({ setInterval: APPROVED_SET_INTERVAL_SITES })
        )

        expect(violations).toHaveLength(1)
        expect(violations[0]).toMatchObject({
            file: 'src/domains/thing/hooks.ts',
            line: 1,
            token: 'setInterval',
            kind: 'new',
        })
    })

    it('ignores test files and fixtures', () => {
        const violations = findPollingViolations(
            [
                source('src/domains/thing/hooks.spec.ts', ONE_POLL),
                source('src/domains/thing/hooks.test.tsx', ONE_POLL),
                source('src/domains/thing/__tests__/hooks.ts', ONE_POLL),
                source('src/domains/thing/__fixtures__/hooks.ts', ONE_POLL),
            ],
            baseline()
        )

        expect(violations).toEqual([])
    })

    it('keeps the real dashboard on its recorded budget', () => {
        // The guard must pass on this tree: a new poll, a new legacy site, or a
        // removed site with a stale count all fail here before CI sees them.
        expect(findPollingViolations(readDashboardSources())).toEqual([])
    })
})
