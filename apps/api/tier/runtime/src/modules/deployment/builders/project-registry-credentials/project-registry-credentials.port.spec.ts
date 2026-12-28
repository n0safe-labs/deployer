import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    mergeRegistryCredentials,
    projectRegistryCredentialsForServiceFromModule,
    resetProjectRegistryCredentialModule,
} from './project-registry-credentials.port'

/**
 * B1 — the lazy specifier must resolve to the REAL registry module
 * (`modules/registry/project-registry-credentials`). The proof is behavioural
 * and needs no database: the real `projectRegistryCredentialsForService`
 * first asks the db which project owns the service, so a fake db chain that
 * answers "no such service" must be CONSULTED and yield `[]`. When the
 * specifier pointed at the nonexistent `deployment/registry/…`, the load
 * failed, null was cached, and the db was never touched — this test goes red.
 */
function fakeDb(rows: readonly unknown[]) {
    const select = vi.fn()
    const limit = vi.fn(
        (): Effect.Effect<readonly unknown[], unknown> =>
            Effect.succeed(rows)
    )
    const chain = {
        select: () => {
            select()
            return chain
        },
        from: () => chain,
        where: () => chain,
        limit,
    }
    return { port: { db: chain as never }, select, limit }
}

const peer = {
    call: (
        _service: string,
        _contract: unknown,
        run: (client: {
            serviceRefs: () => Effect.Effect<{
                services: { projectId: string }[]
            }>
        }) => Effect.Effect<unknown>
    ) =>
        run({
            serviceRefs: () =>
                Effect.succeed({
                    services: [{ projectId: 'project-1' }],
                }),
        }),
} as never

const provideDb = <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>,
    db: ReturnType<typeof fakeDb>
): Effect.Effect<A, E> =>
    effect.pipe(Effect.provideService(DatabasePort, db.port))

describe('project registry credentials port (B1)', () => {
    beforeEach(() => {
        resetProjectRegistryCredentialModule()
    })

    it('resolves the real registry module and consults the db through it', async () => {
        const db = fakeDb([])
        const credentials = await Effect.runPromise(
            provideDb(
                projectRegistryCredentialsForServiceFromModule('svc-1', peer),
                db
            )
        )
        // No such service -> no project -> no credentials, via the REAL module.
        expect(credentials).toEqual([])
        expect(db.select).toHaveBeenCalled()
    })

    it('degrades to [] when the db read fails (by-design fallback, load still resolved)', async () => {
        const db = fakeDb([])
        db.limit.mockReturnValueOnce(Effect.fail(new Error('db down')))
        const credentials = await Effect.runPromise(
            provideDb(
                projectRegistryCredentialsForServiceFromModule('svc-1', peer),
                db
            )
        )
        expect(credentials).toEqual([])
        expect(db.select).toHaveBeenCalled()
    })

    it('mergeRegistryCredentials lets the project credential win its host', () => {
        const merged = mergeRegistryCredentials(
            [{ host: 'ghcr.io', username: 'project-bot', password: 'p1' }],
            [
                { host: 'ghcr.io', username: 'platform-bot', password: 'p2' },
                { host: 'docker.io', username: 'platform-bot', password: 'p3' },
            ]
        )
        expect(merged).toEqual([
            { host: 'ghcr.io', username: 'project-bot', password: 'p1' },
            { host: 'docker.io', username: 'platform-bot', password: 'p3' },
        ])
    })
})
