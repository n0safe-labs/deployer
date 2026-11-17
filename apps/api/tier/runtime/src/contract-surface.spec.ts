import { oc } from '@orpc/contract'
import { describe, expect, it } from 'vitest'

import {
    databaseContract,
    deploymentContract,
    dockerContract,
} from '@deployer/runtime-contracts'
import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The runtime service serves its contract — every procedure, and nothing else.
 *
 * See `apps/api/tier/project/src/contract-surface.spec.ts` for why the contract is
 * composed here and why the gap list shrinks in both directions.
 */
const contract = oc.router({
    deployment: deploymentContract,
    docker: dockerContract,
    database: databaseContract,
})

/** Procedures the contract promises and this service does not implement yet. */
const KNOWN_GAPS: readonly string[] = []

const glob = (
    import.meta as unknown as {
        glob: (
            patterns: string[],
            options: { eager: true }
        ) => Record<string, Record<string, unknown>>
    }
).glob

const controllers = Object.values(
    glob(['./**/*.controller.ts', '!./**/*.spec.ts'], { eager: true })
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )

const served = new Set(collectControllerRoutes(controllers).map(routeKey))
const promised = new Map(
    collectContractRoutes(contract).map((route) => [routeKey(route), route.name])
)

describe('the runtime service contract surface', () => {
    it('really walked both sides', () => {
        expect(controllers.length).toBeGreaterThan(2)
        expect(promised.size).toBeGreaterThan(80)
    })

    it('implements every contracted procedure, except the listed gaps', () => {
        const missing = [...promised]
            .filter(([key]) => !served.has(key))
            .map(([key, name]) => `${key} (${name})`)
            .sort()

        expect(missing, 'a contracted procedure with no @Implement answers 404').toEqual(
            [...KNOWN_GAPS].sort()
        )
    })

    it('serves no route the contract does not declare', () => {
        const extra = [...served].filter((key) => !promised.has(key)).sort()

        expect(
            extra,
            'a served route the contract dropped: its client can no longer reach it'
        ).toEqual([])
    })
})
