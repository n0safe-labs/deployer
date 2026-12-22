import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { openSqlite } from '../sqlite'

import {
    EngineBrokerStoreError,
    engineBrokerStoreOver,
    openEngineBrokerStore,
} from './engine-broker-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'engine-broker-store-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)
const failure = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.flip(effect))

const HASH = 'a'.repeat(64)
const DB_FILE = 'engine-broker.sqlite'

describe('engine broker store', () => {
    it('grants, revokes, re-grants and lists active capabilities from an in-memory handle', async () => {
        const store = engineBrokerStoreOver(await openSqlite(':memory:'))
        await run(
            store.grant({
                callerId: 'runtime',
                capability: 'containers.read',
                grantedBy: 'operator',
                now: 1_000,
            })
        )
        await run(
            store.grant({
                callerId: 'runtime',
                capability: 'swarm.read',
                grantedBy: 'operator',
                now: 1_001,
            })
        )
        await expect(run(store.capabilitiesFor('runtime'))).resolves.toEqual([
            'containers.read',
            'swarm.read',
        ])
        await expect(
            run(store.isGranted('runtime', 'containers.read'))
        ).resolves.toBe(true)
        await expect(
            run(store.isGranted('fleet', 'containers.read'))
        ).resolves.toBe(false)

        await expect(
            run(
                store.revoke({
                    callerId: 'runtime',
                    capability: 'swarm.read',
                    now: 1_100,
                })
            )
        ).resolves.toBe(true)
        await expect(
            run(
                store.revoke({
                    callerId: 'runtime',
                    capability: 'swarm.read',
                    now: 1_101,
                })
            )
        ).resolves.toBe(false)
        await expect(run(store.capabilitiesFor('runtime'))).resolves.toEqual([
            'containers.read',
        ])
        await expect(
            run(store.isGranted('runtime', 'swarm.read'))
        ).resolves.toBe(false)

        await run(
            store.grant({
                callerId: 'runtime',
                capability: 'swarm.read',
                grantedBy: 'operator-2',
                now: 1_200,
            })
        )
        await expect(
            run(store.isGranted('runtime', 'swarm.read'))
        ).resolves.toBe(true)
        await run(store.close())
    })

    it('persists grants, revocations and audit rows across reopen with owner-only files', async () => {
        const dir = freshDir()
        const store = await openEngineBrokerStore(dir)
        await run(
            store.grant({
                callerId: 'runtime',
                capability: 'containers.read',
                grantedBy: 'operator',
                now: 1_000,
            })
        )
        await run(
            store.grant({
                callerId: 'runtime',
                capability: 'containers.exec',
                grantedBy: 'operator',
                now: 1_001,
            })
        )
        await run(
            store.revoke({
                callerId: 'runtime',
                capability: 'containers.exec',
                now: 1_050,
            })
        )
        const recorded = await run(
            store.recordAudit({
                callerId: 'runtime',
                capability: 'containers.read',
                verb: 'inspectContainer',
                allowed: true,
                reason: 'executed',
                requestHash: HASH,
                createdAt: 1_100,
            })
        )
        expect(recorded).toMatchObject({
            id: 1,
            callerId: 'runtime',
            capability: 'containers.read',
            verb: 'inspectContainer',
            allowed: true,
            reason: 'executed',
            requestHash: HASH,
            createdAt: 1_100,
        })
        await run(store.close())

        expect(statSync(join(dir, DB_FILE)).mode & 0o777).toBe(0o600)
        expect(statSync(dir).mode & 0o777).toBe(0o700)
        const raw = await openSqlite(join(dir, DB_FILE))
        expect(raw.prepare('PRAGMA journal_mode').get()).toEqual({
            journal_mode: 'wal',
        })
        expect(raw.prepare('PRAGMA busy_timeout').get()).toEqual({
            timeout: 5000,
        })
        expect(raw.prepare('PRAGMA user_version').get()).toEqual({
            user_version: 1,
        })
        raw.close()

        const reopened = await openEngineBrokerStore(dir)
        await expect(run(reopened.capabilitiesFor('runtime'))).resolves.toEqual(
            ['containers.read']
        )
        await expect(
            run(reopened.isGranted('runtime', 'containers.exec'))
        ).resolves.toBe(false)
        await expect(run(reopened.listAudit())).resolves.toEqual([recorded])
        await run(reopened.close())
    })

    it('bounds audit listing, orders newest first and returns typed store failures', async () => {
        const store = engineBrokerStoreOver(await openSqlite(':memory:'))
        for (const [callerId, createdAt] of [
            ['runtime', 1_000],
            ['fleet', 1_001],
            ['runtime', 1_002],
        ] as const) {
            await run(
                store.recordAudit({
                    callerId,
                    capability: 'containers.read',
                    verb: 'listContainers',
                    allowed: true,
                    reason: 'executed',
                    requestHash: HASH,
                    createdAt,
                })
            )
        }
        const newest = await run(store.listAudit())
        expect(newest.map((entry) => entry.createdAt)).toEqual([
            1_002, 1_001, 1_000,
        ])
        const limited = await run(store.listAudit({ limit: 2 }))
        expect(limited.map((entry) => entry.createdAt)).toEqual([1_002, 1_001])
        const filtered = await run(
            store.listAudit({ callerId: 'runtime', limit: 10 })
        )
        expect(filtered.map((entry) => entry.createdAt)).toEqual([1_002, 1_000])

        const invalidLimit = await failure(store.listAudit({ limit: 501 }))
        expect(invalidLimit).toBeInstanceOf(EngineBrokerStoreError)
        const invalidHash = await failure(
            store.recordAudit({
                callerId: 'runtime',
                capability: 'containers.read',
                verb: 'listContainers',
                allowed: true,
                reason: 'executed',
                requestHash: 'not-a-hash',
                createdAt: 1_003,
            })
        )
        expect(invalidHash).toBeInstanceOf(EngineBrokerStoreError)
        const badGrant = await failure(
            store.grant({
                callerId: '',
                capability: 'containers.read',
                grantedBy: 'operator',
                now: 1_003,
            })
        )
        expect(badGrant).toBeInstanceOf(EngineBrokerStoreError)
        await run(store.close())
        const closedStore = await failure(
            store.isGranted('runtime', 'containers.read')
        )
        expect(closedStore).toBeInstanceOf(EngineBrokerStoreError)
    })
})
