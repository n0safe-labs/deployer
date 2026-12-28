import { describe, expect, it } from 'vitest'

import { agentContract } from '@deployer/agent-contracts'
import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The agent service serves its contract — every procedure, and nothing else.
 *
 * The root contract carries the `/agent` OpenAPI prefix while Nest records the
 * procedure path without it, so both sides are compared after dropping that
 * prefix.
 */
const KNOWN_GAPS: readonly string[] = []

const normalizeKey = (key: string): string =>
    key.replace(/^([A-Z]+) \/agent(\/|$)/, '$1 /')

const controllers = Object.values(
    import.meta.glob<Record<string, unknown>>('./**/*.controller.ts', {
        eager: true,
    })
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )

const served = new Set(
    collectControllerRoutes(controllers).map((route) =>
        normalizeKey(routeKey(route))
    )
)
const promised = new Map(
    collectContractRoutes(agentContract).map((route) => [
        normalizeKey(routeKey(route)),
        route.name,
    ])
)

describe('the agent service contract surface', () => {
    it('really walked both sides', () => {
        expect(controllers.length).toBeGreaterThan(0)
        expect(promised.size).toBeGreaterThanOrEqual(6)
    })

    it('implements every contracted procedure, except the listed gaps', () => {
        const missing = [...promised]
            .filter(([key]) => !served.has(key))
            .map(([key, name]) => `${key} (${name})`)
            .sort()

        expect(
            missing,
            'a contracted procedure with no @Implement answers 404'
        ).toEqual([...KNOWN_GAPS].sort())
    })

    it('serves no route the contract does not declare', () => {
        const extra = [...served].filter((key) => !promised.has(key)).sort()

        expect(
            extra,
            'a served route the contract dropped: its client can no longer reach it'
        ).toEqual([])
    })
})
