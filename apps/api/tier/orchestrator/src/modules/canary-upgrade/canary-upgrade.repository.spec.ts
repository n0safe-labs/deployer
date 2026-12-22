import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Database } from 'bun:sqlite'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LocalDatabase } from '@deployer/node-state'
import { LOCAL_MIGRATIONS_DIR } from '@deployer/schema'

import { CanaryUpgradeRepository } from './canary-upgrade.repository'

const MIGRATION = join(LOCAL_MIGRATIONS_DIR, '0019_canary_upgrade.sql')

describe('CanaryUpgradeRepository', () => {
    let client: Database
    let repository: CanaryUpgradeRepository['Service']

    beforeEach(() => {
        client = new Database(':memory:')
        const ddl = readFileSync(MIGRATION, 'utf8')
        for (const statement of ddl.split('--> statement-breakpoint')) {
            const sql = statement.trim()
            if (sql.length > 0) client.run(sql)
        }
        repository = new CanaryUpgradeRepository.live(
            new LocalDatabase.live(client)
        )
    })

    afterEach(() => {
        client.close()
    })

    const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
        Effect.runPromise(effect)

    const rollout = {
        id: 'rollout-1',
        targetVersion: '2.0.0',
        channel: 'stable',
        previousVersion: '1.0.0',
        signedTargetJson: { version: '2.0.0' },
        status: 'planned' as const,
        canaryNodeId: 'node-canary',
        soakStartedAt: null,
        soakEndsAt: null,
        preauthorizedRollbackJson: { previousVersion: '1.0.0' },
        preflightJson: { ok: true },
        rolloutOrderJson: {
            canary: ['node-canary'],
            remaining: ['node-a', 'node-b'],
        },
        failureCode: null,
        failureReason: null,
        soakMs: 60_000,
        createdAt: '2026-12-22T10:00:00.000Z',
        updatedAt: '2026-12-22T10:00:00.000Z',
    }

    it('returns null before any rollout exists', async () => {
        await expect(run(repository.latestRollout())).resolves.toBeNull()
        await expect(run(repository.findRollout('missing'))).resolves.toBeNull()
        await expect(run(repository.listSteps('missing'))).resolves.toEqual([])
        await expect(run(repository.listEvents('missing'))).resolves.toEqual([])
        await expect(run(repository.getSigningKey())).resolves.toBeNull()
    })

    it('creates, reads back, updates and finds the latest rollout', async () => {
        await run(
            repository.createRollout({
                ...rollout,
                updatedAt: '2026-12-22T10:00:00.000Z',
            })
        )

        const created = await run(repository.findRollout('rollout-1'))
        expect(created).toMatchObject({
            id: 'rollout-1',
            targetVersion: '2.0.0',
            status: 'planned',
            soakMs: 60_000,
            rolloutOrderJson: {
                canary: ['node-canary'],
                remaining: ['node-a', 'node-b'],
            },
        })

        await run(
            repository.updateRollout('rollout-1', {
                status: 'canary_soaking',
                soakStartedAt: '2026-12-22T10:05:00.000Z',
                soakEndsAt: '2026-12-22T10:06:00.000Z',
                updatedAt: '2026-12-22T10:05:00.000Z',
            })
        )
        const updated = await run(repository.latestRollout())
        expect(updated).toMatchObject({
            id: 'rollout-1',
            status: 'canary_soaking',
            soakEndsAt: '2026-12-22T10:06:00.000Z',
        })
        expect(updated?.updatedAt).toBe('2026-12-22T10:05:00.000Z')
    })

    it('upserts agent steps per rollout+node and lists them in order', async () => {
        await run(repository.createRollout(rollout))
        await run(
            repository.upsertStep({
                id: 'rollout-1:node-canary',
                rolloutId: 'rollout-1',
                nodeId: 'node-canary',
                wave: 'canary',
                status: 'pending',
                fromVersion: '1.0.0',
                toVersion: '2.0.0',
                detail: null,
                createdAt: '2026-12-22T10:00:01.000Z',
                updatedAt: '2026-12-22T10:00:01.000Z',
            })
        )
        const updated = await run(
            repository.upsertStep({
                id: 'rollout-1:node-canary',
                rolloutId: 'rollout-1',
                nodeId: 'node-canary',
                wave: 'canary',
                status: 'target_published',
                fromVersion: '1.0.0',
                toVersion: '2.0.0',
                detail: null,
                createdAt: '2026-12-22T10:00:01.000Z',
                updatedAt: '2026-12-22T10:00:02.000Z',
            })
        )
        expect(updated).toMatchObject({
            status: 'target_published',
            updatedAt: '2026-12-22T10:00:02.000Z',
        })

        await run(
            repository.upsertStep({
                id: 'rollout-1:node-a',
                rolloutId: 'rollout-1',
                nodeId: 'node-a',
                wave: 'agents',
                status: 'pending',
                fromVersion: '1.0.0',
                toVersion: '2.0.0',
                detail: null,
                createdAt: '2026-12-22T10:00:03.000Z',
                updatedAt: '2026-12-22T10:00:03.000Z',
            })
        )

        const steps = await run(repository.listSteps('rollout-1'))
        expect(steps.map((step) => [step.nodeId, step.status])).toEqual([
            ['node-canary', 'target_published'],
            ['node-a', 'pending'],
        ])
    })

    it('appends events with monotonic per-rollout sequence numbers', async () => {
        await run(repository.createRollout(rollout))
        await run(
            repository.appendEvent({
                id: 'evt-1',
                rolloutId: 'rollout-1',
                at: '2026-12-22T10:00:01.000Z',
                kind: 'rollout_prepared',
                detailJson: { targetVersion: '2.0.0' },
            })
        )
        await run(
            repository.appendEvent({
                id: 'evt-2',
                rolloutId: 'rollout-1',
                at: '2026-12-22T10:00:02.000Z',
                kind: 'control_plane_rolling',
                detailJson: null,
            })
        )

        const events = await run(repository.listEvents('rollout-1'))
        expect(events.map((event) => [event.seq, event.kind])).toEqual([
            [1, 'rollout_prepared'],
            [2, 'control_plane_rolling'],
        ])
        expect(events[0]?.detailJson).toEqual({ targetVersion: '2.0.0' })
    })

    it('creates, reads and updates the active signing key', async () => {
        const created = await run(
            repository.createSigningKey({
                kid: 'kid-1',
                algorithm: 'Ed25519',
                publicKeyJwkJson: { kty: 'OKP', crv: 'Ed25519', x: 'abc' },
                privateKeyPem:
                    '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----',
                active: 1,
                createdAt: '2026-12-22T10:00:00.000Z',
            })
        )
        expect(created).toMatchObject({
            kid: 'kid-1',
            algorithm: 'Ed25519',
            active: 1,
        })

        await expect(run(repository.getSigningKey())).resolves.toMatchObject({
            kid: 'kid-1',
            privateKeyPem: expect.stringContaining('PRIVATE KEY'),
        })

        const updated = await run(
            repository.updateSigningKey('kid-1', { active: 0 })
        )
        expect(updated?.active).toBe(0)
        await expect(run(repository.getSigningKey())).resolves.toBeNull()
    })
})
