import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LocalEventOutboxDispatcherService } from '@deployer/shared/core/modules/events/outbox/local-event-outbox-dispatcher.service'

import { IngressEdgeService } from './ingress-edge/ingress-edge.service'
import { MeshHealthMonitorService } from './mesh-health-monitor'

function member(overrides: Record<string, unknown> = {}) {
    return {
        memberId: 'member-b',
        name: 'Member Secret Name',
        kind: 'node',
        address: '10.0.0.2',
        state: 'active',
        self: false,
        labels: { 'deployer.node-id': 'node-secret' },
        endpoints: [],
        link: {
            path: 'direct',
            endpoint: '1.2.3.4:51820',
            latestHandshakeAt: new Date().toISOString(),
        },
        ...overrides,
    }
}

function meshState(members: readonly unknown[]) {
    return {
        available: true,
        health: 'healthy',
        clusterId: null,
        cidr: null,
        address: null,
        listenPort: null,
        interfaceUp: true,
        members,
        doors: [],
        lastGossipAt: null,
        lastError: null,
    } as never
}

function fakeServices(state: () => Effect.Effect<unknown, unknown>) {
    const mesh = vi.fn(state)
    const enqueue = vi.fn((_input: unknown) => Effect.succeed(undefined))
    return {
        mesh,
        enqueue,
        ingress: { mesh } as never,
        publisher: { enqueue } as never,
    }
}

function runTick(
    service: MeshHealthMonitorService['Service'],
    services: ReturnType<typeof fakeServices>
): Promise<void> {
    return Effect.runPromise(
        service.tick().pipe(
            Effect.provideService(IngressEdgeService, services.ingress),
            Effect.provideService(
                LocalEventOutboxDispatcherService,
                services.publisher
            )
        )
    )
}

describe('MeshHealthMonitorService.tick', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('stays quiet on the baseline observation', async () => {
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        const log = vi
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined)
        const services = fakeServices(() =>
            Effect.succeed(meshState([member()]))
        )
        const monitor = new MeshHealthMonitorService.live()

        await runTick(monitor, services)

        expect(services.mesh).toHaveBeenCalledTimes(1)
        expect(services.enqueue).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
        expect(log).not.toHaveBeenCalled()
    })

    it('enqueues an event on a transition and logs only event types and member ids', async () => {
        const log = vi
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined)
        let phase = 0
        const services = fakeServices(() => {
            const current =
                phase++ === 0
                    ? member()
                    : member({
                          link: {
                              path: 'passive',
                              endpoint: null,
                              latestHandshakeAt: null,
                          },
                      })
            return Effect.succeed(meshState([current]))
        })
        const monitor = new MeshHealthMonitorService.live()

        await runTick(monitor, services)
        await runTick(monitor, services)

        expect(services.enqueue).toHaveBeenCalledWith(
            expect.objectContaining({
                topic: 'mesh.link.down',
                payload: expect.objectContaining({
                    aggregateId: 'member-b',
                    eventType: 'mesh.link.down',
                }),
            })
        )
        const summary = log.mock.calls
            .map(([message]) => String(message))
            .find((message) => message.includes('Mesh health transitions'))
        expect(summary).toContain('mesh.link.down')
        expect(summary).toContain('member-b')
        expect(summary).not.toContain('Member Secret Name')
        expect(summary).not.toContain('node-secret')
    })

    it('advances the previous state across successive ticks', async () => {
        let phase = 0
        const services = fakeServices(() => {
            const current =
                phase++ === 0
                    ? member()
                    : phase === 2
                      ? member({
                            link: {
                                path: 'passive',
                                endpoint: null,
                                latestHandshakeAt: null,
                            },
                        })
                      : member()
            return Effect.succeed(meshState([current]))
        })
        const monitor = new MeshHealthMonitorService.live()

        await runTick(monitor, services)
        await runTick(monitor, services)
        await runTick(monitor, services)

        expect(services.enqueue).toHaveBeenCalledTimes(2)
        expect(services.enqueue.mock.calls[0]?.[0]).toEqual(
            expect.objectContaining({ topic: 'mesh.link.down' })
        )
        expect(services.enqueue.mock.calls[1]?.[0]).toEqual(
            expect.objectContaining({ topic: 'mesh.link.up' })
        )
    })

    it('logs a failure with its cause once and retries on the next tick', async () => {
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        let calls = 0
        const services = fakeServices(() => {
            calls += 1
            return calls <= 2
                ? Effect.fail(new Error('mesh service down'))
                : Effect.succeed(meshState([member()]))
        })
        const monitor = new MeshHealthMonitorService.live()

        await runTick(monitor, services)
        await runTick(monitor, services)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0]?.[0]).toContain('mesh service down')

        await expect(runTick(monitor, services)).resolves.toBeUndefined()
        expect(calls).toBe(3)
        expect(services.enqueue).not.toHaveBeenCalled()
    })
})
