import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import { openSqlite } from '../sqlite'

import { openAgentStore, type StoredWorkloadCredential } from './agent-store'

const dirs: string[] = []
const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'agent-store-'))
    dirs.push(dir)
    return dir
}
afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true })
})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe('agent store', () => {
    it("generates the node's identity on first boot and gives the same one ever after", async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        const created = await run(first.identity())
        await run(first.close())

        const second = await openAgentStore(dir)

        expect(created.nodeId).toMatch(/^node-[0-9a-f-]{36}$/)
        expect(await run(second.identity())).toEqual(created)
        await run(second.close())
    })

    it('reopens the store in WAL with a busy timeout, and keeps its file owner-only', async () => {
        const dir = freshDir()
        await run((await openAgentStore(dir)).close())
        // The second open is a reopen of the same file: the pragmas are re-applied, and WAL is a property of the database.
        await run((await openAgentStore(dir)).close())

        const handle = await openSqlite(join(dir, 'agent.db'))
        expect(handle.prepare('PRAGMA journal_mode').get()).toEqual({
            journal_mode: 'wal',
        })
        expect(handle.prepare('PRAGMA busy_timeout').get()).toEqual({
            timeout: 5000,
        })
        handle.close()

        expect(statSync(join(dir, 'agent.db')).mode & 0o777).toBe(0o600)
        expect(statSync(dir).mode & 0o777).toBe(0o700)
    })

    it('gives two nodes two different identities', async () => {
        const a = await openAgentStore(freshDir())
        const b = await openAgentStore(freshDir())

        expect((await run(a.identity())).nodeId).not.toBe(
            (await run(b.identity())).nodeId
        )
    })

    it('starts with a standalone credential of its own, outside any swarm, and keeps it', async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        const credential = await run(first.credential())
        await run(first.close())

        expect(credential.swarmId).toBeNull()
        expect(credential.secret.length).toBeGreaterThanOrEqual(40)
        expect(await run((await openAgentStore(dir)).credential())).toEqual(
            credential
        )
    })

    it("replaces the credential when a swarm's is installed, and keeps that across restarts", async () => {
        const dir = freshDir()
        const store = await openAgentStore(dir)
        await run(store.credential())

        await run(store.installCredential('the-swarm-secret', 'swarm-1'))
        await run(store.close())

        expect(
            await run((await openAgentStore(dir)).credential())
        ).toMatchObject({ secret: 'the-swarm-secret', swarmId: 'swarm-1' })
    })

    it('remembers the seeds it was given, once each, in the order it got them', async () => {
        const dir = freshDir()
        const store = await openAgentStore(dir)

        await run(store.addSeed('ws://b'))
        await run(store.addSeed('ws://c'))
        await run(store.addSeed('ws://b'))
        await run(store.close())

        expect(await run((await openAgentStore(dir)).seeds())).toEqual([
            'ws://b',
            'ws://c',
        ])
    })

    it('applies its schema steps once, so reopening a migrated file changes nothing', async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        await run(first.identity())
        await run(first.close())

        const reopened = await openAgentStore(dir)

        expect(await run(reopened.seeds())).toEqual([])
        await run(reopened.close())
    })

    it('fails with a typed error when the store cannot be written', async () => {
        const store = await openAgentStore(freshDir())
        await run(store.close())

        const error = await run(store.identity().pipe(Effect.flip))

        expect(error).toMatchObject({
            _tag: 'AgentStoreError',
            operation: 'identity',
        })
    })
})

describe('agent store credential rotation', () => {
    it('keeps the secret a rotation replaces, with its expiry, across a reopen', async () => {
        const dir = freshDir()
        const store = await openAgentStore(dir)
        await run(store.installCredential('swarm-secret', 'swarm-1'))

        await run(store.rotateCredential('next-secret', 2_000))
        await run(store.close())

        const reopened = await openAgentStore(dir)
        expect(await run(reopened.credential())).toMatchObject({
            secret: 'next-secret',
            swarmId: 'swarm-1',
            previousSecret: 'swarm-secret',
            previousValidUntil: 2_000,
        })
        await run(reopened.close())
    })

    it('clears the rotation when the node joins a swarm, because a join is a new membership', async () => {
        const store = await openAgentStore(freshDir())
        await run(store.credential())
        await run(store.rotateCredential('next-secret', 2_000))

        await run(store.installCredential('joined-secret', 'swarm-2'))

        expect(await run(store.credential())).toMatchObject({
            secret: 'joined-secret',
            previousSecret: null,
            previousValidUntil: null,
        })
        await run(store.close())
    })
})

describe('agent store settings', () => {
    it('keeps a roster setting by key, and updates it in place', async () => {
        const store = await openAgentStore(freshDir())

        expect(await run(store.setting('node.doors'))).toBeUndefined()

        await run(store.putSetting('node.doors', '{"a":1}'))
        expect(await run(store.setting('node.doors'))).toBe('{"a":1}')

        await run(store.putSetting('node.doors', '{"a":2}'))
        expect(await run(store.setting('node.doors'))).toBe('{"a":2}')
        await run(store.close())
    })
})

describe('agent store setting stamps', () => {
    it('lists settings with their stamps and keeps one written out of order', async () => {
        const store = await openAgentStore(freshDir())

        await run(store.putSetting('b', '2', 20))
        await run(store.putSetting('a', '1', 10))

        expect(await run(store.settings())).toEqual([
            {
                key: 'a',
                value: '1',
                updatedAt: 10,
                counter: 0,
                revision: 0,
                writer: '',
                signature: '',
            },
            {
                key: 'b',
                value: '2',
                updatedAt: 20,
                counter: 0,
                revision: 0,
                writer: '',
                signature: '',
            },
        ])
        await run(store.close())
    })
})

describe('agent store compare-and-set (NET-049)', () => {
    const envelope = (revision: number, value: string) => ({
        key: 'ingress.lanes',
        value,
        updatedAt: 1_000 + revision,
        counter: 0,
        revision,
        writer: 'A',
        signature: `sig-${String(revision)}`,
    })

    it('applies a write whose expected revision matches and stores the signed revision', async () => {
        const store = await openAgentStore(freshDir())

        const first = await run(
            store.compareAndSetSetting(null, envelope(1, '{"v":1}'))
        )
        expect(first).toMatchObject({
            applied: true,
            setting: { value: '{"v":1}', revision: 1 },
        })
        expect(await run(store.setting('ingress.lanes'))).toBe('{"v":1}')

        const second = await run(
            store.compareAndSetSetting(1, envelope(2, '{"v":2}'))
        )
        expect(second).toMatchObject({
            applied: true,
            setting: { value: '{"v":2}', revision: 2 },
        })
        await run(store.close())
    })

    it('refuses a stale revision, keeps the newer value and answers it', async () => {
        const store = await openAgentStore(freshDir())
        await run(store.compareAndSetSetting(null, envelope(1, '{"v":1}')))
        await run(store.compareAndSetSetting(1, envelope(2, '{"v":2}')))

        const stale = await run(
            store.compareAndSetSetting(1, envelope(2, '{"v":"lost"}'))
        )
        expect(stale).toMatchObject({
            applied: false,
            current: { value: '{"v":2}', revision: 2 },
        })
        expect(await run(store.setting('ingress.lanes'))).toBe('{"v":2}')
        await run(store.close())
    })

    it('refuses "must not exist" when the key already exists', async () => {
        const store = await openAgentStore(freshDir())
        await run(store.compareAndSetSetting(null, envelope(1, '{"v":1}')))

        const refused = await run(
            store.compareAndSetSetting(null, envelope(1, '{"v":"other"}'))
        )
        expect(refused).toMatchObject({
            applied: false,
            current: { value: '{"v":1}', revision: 1 },
        })
        await run(store.close())
    })

    it('lets exactly one of two concurrent writers at the same revision win', async () => {
        const store = await openAgentStore(freshDir())
        await run(store.compareAndSetSetting(null, envelope(1, '{"v":0}')))

        const results = await run(
            Effect.all(
                [
                    store.compareAndSetSetting(1, envelope(2, '{"v":"a"}')),
                    store.compareAndSetSetting(1, envelope(2, '{"v":"b"}')),
                ],
                { concurrency: 'unbounded' }
            )
        )

        expect(results.filter((result) => result.applied)).toHaveLength(1)
        const loser = results.find((result) => !result.applied)
        expect(loser).toMatchObject({ current: { revision: 2 } })
        expect(['{"v":"a"}', '{"v":"b"}']).toContain(
            await run(store.setting('ingress.lanes'))
        )
        await run(store.close())
    })
    it('answers a missing admission and accepts a first block entry, instead of crashing on the null row', async () => {
        // `bun:sqlite` answers a missing row with `null`: guarding on `undefined` alone threw on the other, which is how
        // an operator write surfaced as "The node's local store failed" instead of applying.
        const store = await openAgentStore(freshDir())
        await expect(run(store.admission())).resolves.toBeNull()
        const first = await run(
            store.putBlockEntry({
                nodeId: 'node-b',
                blocked: true,
                updatedAt: 1,
                by: 'operator',
                approvedBy: [],
            })
        )
        expect(first).toBe(true)
        await run(store.close())
    })
})

describe('agent store join-token refusals', () => {
    it('records a revoked or spent token by its id, idempotently, and reports which', async () => {
        const store = await openAgentStore(freshDir())

        expect(await run(store.joinTokenRejection('jti-a', 1_000))).toBe(
            undefined
        )
        expect(
            await run(
                store.rejectJoinToken({
                    jti: 'jti-a',
                    kind: 'revoked',
                    expiresAt: 10_000,
                })
            )
        ).toBe(true)
        expect(
            await run(
                store.rejectJoinToken({
                    jti: 'jti-a',
                    kind: 'used',
                    expiresAt: 10_000,
                })
            )
        ).toBe(false)

        expect(await run(store.joinTokenRejection('jti-a', 1_000))).toBe(
            'revoked'
        )
        expect(await run(store.joinTokenRejection('jti-b', 1_000))).toBe(
            undefined
        )
        await run(store.close())
    })

    it('forgets a refusal once the token it names is expired, so the list stays bounded', async () => {
        const store = await openAgentStore(freshDir())

        await run(
            store.rejectJoinToken({
                jti: 'jti-old',
                kind: 'used',
                expiresAt: 10_000,
            })
        )
        await run(
            store.rejectJoinToken({
                jti: 'jti-live',
                kind: 'used',
                expiresAt: 30_000,
            })
        )

        expect(
            (await run(store.joinTokenRejections(20_000))).map(
                (entry) => entry.jti
            )
        ).toEqual(['jti-live'])
        // Reading an expired refusal as if it were live is never allowed, even before a prune runs.
        expect(await run(store.joinTokenRejection('jti-old', 20_000))).toBe(
            undefined
        )

        await run(store.pruneJoinTokenRejections(20_000))

        expect(
            (await run(store.joinTokenRejections(0))).map((entry) => entry.jti)
        ).toEqual(['jti-live'])
        await run(store.close())
    })
})

describe('agent store identity seeding', () => {
    it('uses a seed only for a node that does not exist yet, then the store wins', async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        const seeded = await run(first.identity('node-dev-pin'))
        await run(first.close())

        const second = await openAgentStore(dir)
        const unseeded = await run(second.identity('node-another-pin'))

        expect(seeded.nodeId).toBe('node-dev-pin')
        expect(unseeded.nodeId).toBe('node-dev-pin')
        await run(second.close())
    })
})

describe('agent store secrets', () => {
    it('has no secret until one is written', async () => {
        const store = await openAgentStore(freshDir())

        expect(await run(store.secret('overlay.self'))).toBeUndefined()
        await run(store.close())
    })

    it('keeps a secret by name, and overwrites it in place', async () => {
        const store = await openAgentStore(freshDir())

        await run(store.putSecret('overlay.self', 'first'))
        expect(await run(store.secret('overlay.self'))).toBe('first')

        await run(store.putSecret('overlay.self', 'second'))
        expect(await run(store.secret('overlay.self'))).toBe('second')
        await run(store.close())
    })

    it('keeps a secret across a reopen', async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        await run(first.putSecret('wireguard.private-key', 'the-key'))
        await run(first.close())

        const second = await openAgentStore(dir)
        expect(await run(second.secret('wireguard.private-key'))).toBe(
            'the-key'
        )
        await run(second.close())
    })
})

describe('agent store blocked nodes', () => {
    it('blocks a node once, lists the blocklist in order, and lifts it', async () => {
        const store = await openAgentStore(freshDir())

        expect(await run(store.blockedNodes())).toEqual([])

        await run(store.blockNode('B'))
        await run(store.blockNode('B'))
        await run(store.blockNode('A'))
        expect(await run(store.blockedNodes())).toEqual(['A', 'B'])

        await run(store.unblockNode('B'))
        await run(store.unblockNode('missing'))
        expect(await run(store.blockedNodes())).toEqual(['A'])
        await run(store.close())
    })

    it('keeps the blocklist across a reopen, so a revoked node stays revoked after a restart', async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        await run(first.blockNode('B'))
        await run(first.close())

        const second = await openAgentStore(dir)
        expect(await run(second.blockedNodes())).toEqual(['B'])
        await run(second.close())
    })
})

describe('agent store node config', () => {
    it('has no config until one is written, and keeps it across a reopen', async () => {
        const dir = freshDir()
        const first = await openAgentStore(dir)
        expect(await run(first.nodeConfig())).toBeNull()

        await run(first.putNodeConfig('{"strategy":"local"}', 1_000))
        await run(first.close())

        const second = await openAgentStore(dir)
        expect(await run(second.nodeConfig())).toEqual({
            config: '{"strategy":"local"}',
            updatedAt: 1_000,
        })
        await run(second.close())
    })
})

describe('agent store workload credentials', () => {
    const credential = (
        overrides: Partial<StoredWorkloadCredential> = {}
    ): StoredWorkloadCredential => ({
        credentialId: 'credential-1',
        tokenHash: 'a'.repeat(64),
        organizationId: 'org-1',
        projectId: 'project-1',
        workloadId: 'service-1:production',
        serviceId: 'service-1',
        deploymentId: 'deployment-1',
        environment: 'production',
        nodeId: 'node-a',
        scopes: ['identity', 'discovery', 'logs.read'],
        status: 'active',
        generation: 1,
        issuedAt: 1_000,
        expiresAt: 9_000,
        rotatedFrom: null,
        overlapExpiresAt: null,
        revokedAt: null,
        ...overrides,
    })

    it('starts with no projection and no sync state, then stores a snapshot and records sync', async () => {
        const store = await openAgentStore(freshDir())

        expect(await run(store.workloadCredentialSyncState())).toBeNull()
        expect(await run(store.workloadCredentials())).toEqual([])
        expect(await run(store.workloadCredential('credential-1'))).toBeNull()

        await run(store.replaceWorkloadCredentials([credential()], 5_000))

        expect(await run(store.workloadCredentialSyncState())).toEqual({
            syncedAt: 5_000,
        })
        expect(await run(store.workloadCredential('credential-1'))).toEqual(
            credential()
        )
        await run(store.close())
    })

    it('replaces the snapshot transactionally, keeps revoked rows explicit and survives a reopen', async () => {
        const dir = freshDir()
        const store = await openAgentStore(dir)
        await run(
            store.replaceWorkloadCredentials(
                [
                    credential(),
                    credential({
                        credentialId: 'credential-2',
                        status: 'retiring',
                        generation: 2,
                        overlapExpiresAt: 8_000,
                    }),
                ],
                5_000
            )
        )

        await run(
            store.replaceWorkloadCredentials(
                [
                    credential({
                        status: 'revoked',
                        revokedAt: 6_000,
                    }),
                ],
                6_000
            )
        )
        expect(await run(store.workloadCredentials())).toEqual([
            credential({ status: 'revoked', revokedAt: 6_000 }),
        ])
        expect(await run(store.workloadCredential('credential-2'))).toBeNull()
        expect(await run(store.workloadCredentialSyncState())).toEqual({
            syncedAt: 6_000,
        })
        await run(store.close())

        const reopened = await openAgentStore(dir)
        expect(await run(reopened.workloadCredential('credential-1'))).toEqual(
            credential({ status: 'revoked', revokedAt: 6_000 })
        )
        await run(reopened.close())
    })
})
