import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    defaultIngressLanes,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'

import {
    ClusterSettings,
    ClusterSettingsConflict,
} from '../../../mesh-node/cluster-settings/cluster-settings'

import {
    INGRESS_LANES_SETTING,
    IngressLanesService,
} from './ingress-lanes.service'

import type { ClusterSettingsShape } from '../../../mesh-node/cluster-settings/cluster-settings'

const settings = (stored: IngressLanes | undefined) =>
    ({
        read: vi.fn((_key: string, _schema: unknown, fallback: IngressLanes) =>
            Effect.succeed(stored ?? fallback)
        ),
        readEntry: vi.fn(() =>
            Effect.succeed(
                stored === undefined
                    ? null
                    : {
                          value: stored,
                          revision: 1,
                          updatedAt: 1,
                          writer: 'A',
                      }
            )
        ),
        write: vi.fn(() => Effect.void),
    }) as unknown as ClusterSettingsShape

/** The service over a fake cluster store: only the tag its operations yield is provided. */
const serviceOver = (store: ClusterSettingsShape, entryPort = 8080) =>
    provideTo(new IngressLanesService.live(entryPort), (effect) =>
        effect.pipe(Effect.provideService(ClusterSettings, store))
    )

describe('IngressLanesService', () => {
    it('reads local-only on the configured entry port when nothing is stored (never fails open)', async () => {
        expect(
            await Effect.runPromise(serviceOver(settings(undefined)).getLanes())
        ).toEqual(defaultIngressLanes(8080))
    })

    it('leaves the console PRIVATE on a fresh install (NET-008)', () => {
        expect(defaultIngressLanes().consoleVisibility).toBe('private')
    })

    it('reads the replicated lanes when they exist', async () => {
        const stored = {
            ...defaultIngressLanes(80),
            private: {
                enabled: true,
                domain: 'corp.internal',
                exposeOnLan: false,
            },
        }
        expect(
            await Effect.runPromise(serviceOver(settings(stored)).getLanes())
        ).toEqual(stored)
    })

    it('writes the lanes under the replicated key', async () => {
        const store = settings(undefined)
        const lanes = defaultIngressLanes(80)
        await Effect.runPromise(serviceOver(store).setLanes(lanes))
        expect(store.write).toHaveBeenCalledWith(
            INGRESS_LANES_SETTING,
            lanes,
            null
        )
    })

    const publicLane = (domain: string) => ({
        provider: 'cloudflare-tunnel',
        domain,
        acknowledgedInboundPorts: false,
        options: {},
    })

    it('rejects a public lane on a .internal domain', async () => {
        const store = settings(undefined)
        const lanes = {
            ...defaultIngressLanes(80),
            public: publicLane('apps.internal'),
        }
        await expect(
            Effect.runPromise(serviceOver(store).setLanes(lanes))
        ).rejects.toThrow(/public domain/)
        expect(store.write).not.toHaveBeenCalled()
    })

    it('rejects overlapping private and public domains', async () => {
        const store = settings(undefined)
        const lanes: IngressLanes = {
            ...defaultIngressLanes(80),
            private: {
                enabled: true,
                domain: 'apps.example.com',
                exposeOnLan: false,
            },
            public: publicLane('example.com'),
        }
        await expect(
            Effect.runPromise(serviceOver(store).setLanes(lanes))
        ).rejects.toThrow(/overlap/)
        expect(store.write).not.toHaveBeenCalled()
    })

    it('accepts distinct private and public domains', async () => {
        const store = settings(undefined)
        const lanes: IngressLanes = {
            ...defaultIngressLanes(80),
            private: {
                enabled: true,
                domain: 'deployer.internal',
                exposeOnLan: false,
            },
            public: publicLane('apps.example.com'),
        }
        await Effect.runPromise(serviceOver(store).setLanes(lanes))
        expect(store.write).toHaveBeenCalledWith(
            INGRESS_LANES_SETTING,
            lanes,
            null
        )
    })

    it('tells a stale writer the lanes changed instead of overwriting a newer plan', async () => {
        const lanes = defaultIngressLanes(80)
        const store = {
            ...settings(lanes),
            write: vi.fn(() =>
                Effect.fail(
                    new ClusterSettingsConflict({
                        key: INGRESS_LANES_SETTING,
                        expectedRevision: 1,
                        current: {
                            value: lanes,
                            revision: 2,
                            updatedAt: 1,
                            writer: 'B',
                        },
                    })
                )
            ),
        } as unknown as ClusterSettingsShape

        const failure = await Effect.runPromise(
            Effect.flip(
                serviceOver(store).setLanes({
                    ...lanes,
                    entryPort: 8080,
                })
            )
        )
        expect(failure._tag).toBe('IngressLanesConflict')
        expect(failure).toMatchObject({ currentRevision: 2 })
    })
})
