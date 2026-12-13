import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { ScopeNotFound } from '@deployer/nest-effect'

import type { DatabaseShape } from '@deployer/shared/core/modules/database/storage'

import {
    EnvironmentScopeLive,
    ProjectScopeLive,
    ServiceScopeLive,
} from './scope-resolvers'

/**
 * The `live` scope resolvers (`AUTHZ-017`): a project/environment/service is found in this service's own table, its
 * lineage names the parent project, and a missing row is `ScopeNotFound` (a concealed 404) rather than a 500.
 *
 * The database is a one-row stand-in: the store issues `select().from().where().limit(1)` for the row and
 * `select().from().where().orderBy()` for the service's saved patches (FEAT-046), so the chain is the whole contract this
 * spec needs to prove.
 */
const dbWith = (row: unknown): DatabaseShape => ({
    db: {
        select: () => ({
            from: () => ({
                where: () => ({
                    limit: () => Promise.resolve(row === null ? [] : [row]),
                    orderBy: () => Promise.resolve([]),
                }),
            }),
        }),
    } as unknown as DatabaseShape['db'],
})

const dates = {
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
}

const project = {
    id: 'p1',
    name: 'Project',
    description: null,
    baseDomain: null,
    ownerId: 'u1',
    settings: null,
    network: null,
    status: 'active',
    ...dates,
}

const environment = {
    id: 'e1',
    projectId: 'p1',
    name: 'production',
    type: 'production',
    kind: 'stable',
    rules: {},
    ...dates,
}

const service = {
    id: 's1',
    projectId: 'p1',
    parentId: null,
    name: 'api',
    type: 'docker',
    isActive: true,
    providerConfig: null,
    builderConfig: null,
    traefikConfig: null,
    implementsContract: null,
    preview: null,
    network: null,
    ...dates,
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

const failureOf = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.flip(effect))

describe('live scope resolvers', () => {
    it('walks project -> platform and exposes the owner', async () => {
        const scope = new ProjectScopeLive(dbWith(project))
        await expect(run(scope.lineage('p1'))).resolves.toEqual([
            { kind: 'project', id: 'p1' },
        ])
        await expect(run(scope.facts('p1'))).resolves.toEqual({
            ownerId: 'u1',
        })
    })

    it('walks environment -> project and maps the legacy type to the condition vocabulary', async () => {
        const scope = new EnvironmentScopeLive(dbWith(environment))
        await expect(run(scope.lineage('e1'))).resolves.toEqual([
            { kind: 'environment', id: 'e1' },
            { kind: 'project', id: 'p1' },
        ])
        await expect(run(scope.facts('e1'))).resolves.toEqual({
            ownerId: null,
            environmentKind: 'production',
        })
    })

    it('walks service -> project', async () => {
        const scope = new ServiceScopeLive(dbWith(service))
        await expect(run(scope.lineage('s1'))).resolves.toEqual([
            { kind: 'service', id: 's1' },
            { kind: 'project', id: 'p1' },
        ])
    })

    it('answers a missing row as ScopeNotFound, not a defect', async () => {
        const scope = new ProjectScopeLive(dbWith(null))
        await expect(failureOf(scope.lineage('ghost'))).resolves.toBeInstanceOf(
            ScopeNotFound
        )
    })
})
