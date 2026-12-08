/// <reference types="vite/client" />
import { readdirSync } from 'node:fs'
import path from 'node:path'

import { oc } from '@orpc/contract'
import { describe, expect, it } from 'vitest'

import {
    domainContract,
    groupAccessContract,
    groupContract,
    projectContract,
    serviceContract,
    servicePreviewTopologyContract,
} from '@deployer/project-contracts'
import { projectTransferContract } from '@deployer/project-contracts/modules/project-transfer/index'
import { templateContract } from '@deployer/project-contracts/modules/template/index'
import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The project service serves its contract — every procedure, and nothing else.
 *
 * ── WHY THE CONTRACT IS COMPOSED HERE ───────────────────────────────────────
 * A service implements per-domain routers, so the promise is their union under the
 * namespace keys the BFF mounts. Composing it locally is the same thing the BFF and the
 * web do; the type is never serialized here.
 *
 * ── WHY A GAP LIST AND NOT AN EXCLUSION ─────────────────────────────────────
 * The check runs in both directions, so a missing procedure fails, and so does a listed
 * gap that has been implemented — the list can only shrink. That is what keeps a known
 * hole from becoming a forgotten one.
 */
const contract = oc.router({
    project: projectContract,
    service: serviceContract,
    domain: domainContract,
    group: groupContract,
    groupAccess: groupAccessContract,
    servicePreviewTopology: servicePreviewTopologyContract,
    // FEAT-089 is served here but not yet in the shared service barrel.
    projectTransfer: projectTransferContract,
    // Served here, owned by the BFF's package: the template catalogue.
    template: templateContract,
})

/** Procedures the contract promises and this service does not implement yet. */
const KNOWN_GAPS: readonly string[] = [
    // Contract-only WIP: the group domain list is being added with the domain
    // settings rework; no GroupController handler or GroupStore read exists yet.
    'GET /groups/{}/domains (group.domains)',
]

/**
 * Routes the service serves with no contract yet.
 *
 * The config-repo / manifest surface is landing ahead of its contract (the module,
 * controller and service exist; `packages/contracts/project` has no router for them yet,
 * so the BFF cannot mount them either). Listed here so the gap is a decision, not an
 * accident; remove an entry in the change that contracts it.
 */
const KNOWN_UNCONTRACTED: readonly string[] = [
    'GET /projects/{}/manifest/drift',
    'GET /projects/{}/manifest/generate',
    'POST /config-repo/apply',
    'POST /config-repo/diff',
    'POST /config-repo/drift',
    'POST /config-repo/history',
    'POST /config-repo/managed',
    'POST /config-repo/plan',
    'POST /config-repo/restore',
    'POST /config-repo/revisions',
    'POST /config-repo/rollback',
    'POST /config-repo/status',
    'POST /config-repo/sync',
    'POST /projects/{}/manifest/apply',
    'POST /projects/{}/manifest/plan',
]

const controllerFiles = (
    readdirSync(import.meta.dirname, { recursive: true }) as string[]
).filter((file) => file.endsWith('.controller.ts'))

// `import.meta.glob` is Vite-only; Bun's test runtime does not transform it.
const controllers = (
    await Promise.all(
        controllerFiles.map(
            (file) => import(path.join(import.meta.dirname, file))
        )
    )
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )

const served = new Set(collectControllerRoutes(controllers).map(routeKey))
const promised = new Map(
    collectContractRoutes(contract).map((route) => [
        routeKey(route),
        route.name,
    ])
)

describe('the project service contract surface', () => {
    it('really walked both sides', () => {
        expect(controllers.length).toBeGreaterThan(4)
        expect(promised.size).toBeGreaterThan(80)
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
        ).toEqual([...KNOWN_UNCONTRACTED].sort())
    })
})
