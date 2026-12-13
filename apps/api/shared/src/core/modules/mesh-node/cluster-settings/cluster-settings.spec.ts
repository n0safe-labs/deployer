import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import z from 'zod/v4'

import type {
    NodeDoorClient,
    NodeDoorSetting,
    NodeDoorWriteResult,
} from '@deployer/mesh-client'

import {
    ClusterSettingsConflict,
    ClusterSettingsUnavailable,
    ClusterSettings,
} from './cluster-settings'

/**
 * The real door JSON-encodes on write and hands back the stored strings; the fake does the same so the
 * tests assert the format the agent actually keeps. A write is a compare-and-set over `stored`, as the
 * agent's own CAS is.
 */
function fakeDoor(stored: readonly NodeDoorSetting[] | null) {
    const writes: NodeDoorSetting[] = []
    const current = (key: string) =>
        stored?.find((setting) => setting.key === key) ?? null
    const door: NodeDoorClient = {
        status: () => Promise.resolve(null),
        settings: vi.fn(() => Promise.resolve(stored)),
        view: () => Promise.resolve(null),
        writeSetting: vi.fn(
            (
                key: string,
                value: unknown,
                expectedRevision: number | null
            ): Promise<NodeDoorWriteResult> => {
                const before = current(key)
                const matches =
                    expectedRevision === null
                        ? before === null
                        : before?.revision === expectedRevision
                if (!matches) {
                    return Promise.resolve({
                        applied: false as const,
                        current: before,
                    })
                }
                const written = {
                    key,
                    value: JSON.stringify(value),
                    updatedAt: 1,
                    revision: (before?.revision ?? 0) + 1,
                    writer: 'A',
                }
                writes.push(written)
                return Promise.resolve({
                    applied: true as const,
                    setting: written,
                })
            }
        ),
        issueJoinToken: () => Promise.resolve(null),
        joinWithToken: () => Promise.resolve(null),
        checkJoinToken: () => Promise.resolve(null),
        labels: () => Promise.resolve(null),
        fleetSecrets: () => Promise.resolve(null),
        rotatePlatformSecret: () =>
            Promise.resolve({ kind: 'absent' as const }),
        retirePlatformSecret: () =>
            Promise.resolve({ kind: 'absent' as const }),
        blockNode: () => Promise.resolve(null),
        unblockNode: () => Promise.resolve(null),
    }
    return { door, writes }
}

const setting = (key: string, value: unknown): NodeDoorSetting => ({
    key,
    value: JSON.stringify(value),
    updatedAt: 1,
    revision: 1,
    writer: 'A',
})
const portSchema = z.object({ port: z.number() })

describe('ClusterSettings', () => {
    it('decodes every setting the agent holds', async () => {
        const { door } = fakeDoor([
            setting('ingress.lanes', { entryPort: 80 }),
            setting('node.doors', { entryPort: 80 }),
        ])
        expect(
            await Effect.runPromise(new ClusterSettings.live(door).readAll())
        ).toEqual({
            'ingress.lanes': { entryPort: 80 },
            'node.doors': { entryPort: 80 },
        })
    })

    it('skips a malformed value instead of taking a plane down', async () => {
        const { door } = fakeDoor([
            { key: 'broken', value: '{not json', updatedAt: 1 },
            setting('ok', { port: 80 }),
        ])
        expect(
            await Effect.runPromise(new ClusterSettings.live(door).readAll())
        ).toEqual({ ok: { port: 80 } })
    })

    it("answers the caller's default when there is no agent, so no plane fails", async () => {
        const { door } = fakeDoor(null)
        const settings = new ClusterSettings.live(door)
        expect(
            await Effect.runPromise(settings.read('k', portSchema, { port: 1 }))
        ).toEqual({ port: 1 })
        expect(await Effect.runPromise(settings.available())).toBe(false)
    })

    it('reads nothing as the default when the key is unset', async () => {
        const { door } = fakeDoor([])
        expect(
            await Effect.runPromise(
                new ClusterSettings.live(door).read('k', portSchema, null)
            )
        ).toBeNull()
        expect(
            await Effect.runPromise(new ClusterSettings.live(door).available())
        ).toBe(true)
    })

    it('reads the entry with the revision a compare-and-set writer needs', async () => {
        const { door } = fakeDoor([setting('ingress.lanes', { entryPort: 80 })])
        expect(
            await Effect.runPromise(
                new ClusterSettings.live(door).readEntry('ingress.lanes')
            )
        ).toEqual({
            value: { entryPort: 80 },
            revision: 1,
            updatedAt: 1,
            writer: 'A',
        })
    })

    it('validates through the schema when one is given', async () => {
        const { door } = fakeDoor([setting('k', { port: 'eighty' })])
        expect(
            await Effect.runPromise(
                new ClusterSettings.live(door).read('k', portSchema, {
                    port: 1,
                })
            )
        ).toEqual({ port: 1 })
    })

    it('returns the stored value unvalidated when no schema is given', async () => {
        const { door } = fakeDoor([setting('k', { port: 'eighty' })])
        expect(
            await Effect.runPromise(
                new ClusterSettings.live(door).read('k', null, null)
            )
        ).toEqual({ port: 'eighty' })
    })

    it('writes the value as JSON through the door, with the revision it read', async () => {
        const { door, writes } = fakeDoor([])
        await Effect.runPromise(
            new ClusterSettings.live(door).write(
                'node.doors',
                { namePrefix: 'deployer' },
                null
            )
        )
        expect(door.writeSetting).toHaveBeenCalledWith(
            'node.doors',
            { namePrefix: 'deployer' },
            null
        )
        expect(writes).toEqual([
            {
                key: 'node.doors',
                value: '{"namePrefix":"deployer"}',
                updatedAt: 1,
                revision: 1,
                writer: 'A',
            },
        ])
    })

    it('refuses a stale write with the current value instead of overwriting it', async () => {
        const { door, writes } = fakeDoor([
            {
                key: 'ingress.lanes',
                value: '{"entryPort":8080}',
                updatedAt: 7,
                revision: 3,
                writer: 'B',
            },
        ])
        const failure = await Effect.runPromise(
            Effect.flip(
                new ClusterSettings.live(door).write(
                    'ingress.lanes',
                    { entryPort: 80 },
                    2
                )
            )
        )
        expect(failure).toBeInstanceOf(ClusterSettingsConflict)
        expect((failure as ClusterSettingsConflict).key).toBe('ingress.lanes')
        expect((failure as ClusterSettingsConflict).expectedRevision).toBe(2)
        expect((failure as ClusterSettingsConflict).current).toEqual({
            value: { entryPort: 8080 },
            revision: 3,
            updatedAt: 7,
            writer: 'B',
        })
        expect(writes).toEqual([])
    })

    it('fails a write when no agent owns the door, never dropping the choice silently', async () => {
        const door: NodeDoorClient = {
            ...fakeDoor([]).door,
            writeSetting: () => Promise.resolve(null),
        }
        const failure = await Effect.runPromise(
            Effect.flip(
                new ClusterSettings.live(door).write('ingress.lanes', {}, null)
            )
        )
        expect(failure).toBeInstanceOf(ClusterSettingsUnavailable)
        if (failure instanceof ClusterSettingsUnavailable) {
            expect(failure.operation).toMatch(/not written/)
        }
    })
})
