import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { RelayMetrics } from '../../modules/mesh/services/relay-metrics.service'
import { relayPortFor } from '../relay-plan/relay-plan'

import { RelayForwarder, type UdpBinder } from './relay-forwarder'

type Sent = {
    readonly data: Uint8Array
    readonly address: string
    readonly port: number
}

type FakeSocket = {
    bindAddress: string
    port: number
    onMessage: (
        data: Uint8Array,
        from: { address: string; port: number }
    ) => void
    sent: Sent[]
    closed: boolean
}

const memoryBinder = () => {
    const sockets: FakeSocket[] = []
    const binder: UdpBinder = (input) => {
        const socket: FakeSocket = {
            bindAddress: input.bindAddress,
            port: input.port,
            onMessage: input.onMessage,
            sent: [],
            closed: false,
        }
        sockets.push(socket)
        return {
            send: (data, address, port) => {
                socket.sent.push({ data, address, port })
            },
            close: () => {
                socket.closed = true
            },
        }
    }
    return { sockets, binder }
}

const run = <A, E>(
    effect: Effect.Effect<A, E, RelayMetrics>,
    metrics: RelayMetrics['Service']
) =>
    Effect.runPromise(effect.pipe(Effect.provideService(RelayMetrics, metrics)))

describe('RelayForwarder (NET-073)', () => {
    it('binds the derived port on the overlay address and forwards each client to the target', async () => {
        const { sockets, binder } = memoryBinder()
        const metrics = new RelayMetrics.live()
        const forwarder = new RelayForwarder.live(binder)

        await run(
            forwarder.ensure({
                bindAddress: '10.88.0.3',
                targetKey: 'target-key',
                endpoint: '10.88.0.9:51820',
            }),
            metrics
        )

        const downlink = sockets[0]
        expect(downlink).toMatchObject({
            bindAddress: '10.88.0.3',
            port: relayPortFor('target-key'),
        })

        const payload = new Uint8Array([1, 2, 3])
        downlink?.onMessage(payload, { address: '10.88.0.1', port: 40000 })

        const uplink = sockets[1]
        expect(uplink).toMatchObject({ bindAddress: '0.0.0.0', port: 0 })
        expect(uplink?.sent).toEqual([
            { data: payload, address: '10.88.0.9', port: 51_820 },
        ])

        // The target's reply comes back on the uplink and is delivered to that client's own address and port.
        uplink?.onMessage(new Uint8Array([9]), {
            address: '10.88.0.9',
            port: 51_820,
        })
        expect(downlink?.sent).toEqual([
            {
                data: new Uint8Array([9]),
                address: '10.88.0.1',
                port: 40_000,
            },
        ])
        expect(await Effect.runPromise(metrics.snapshot())).toMatchObject({
            udpRelayed: 1,
            udpDropped: 0,
        })

        await Effect.runPromise(forwarder.stop())
        expect(sockets.every((socket) => socket.closed)).toBe(true)
    })

    it('keeps one upstream socket per client and rebinds only when the target endpoint changes', async () => {
        const { sockets, binder } = memoryBinder()
        const metrics = new RelayMetrics.live()
        const forwarder = new RelayForwarder.live(binder)
        const target = {
            bindAddress: '10.88.0.3',
            targetKey: 'target-key',
            endpoint: '10.88.0.9:51820',
        }

        await run(forwarder.ensure(target), metrics)
        await run(forwarder.ensure(target), metrics)
        expect(sockets).toHaveLength(1)

        sockets[0]?.onMessage(new Uint8Array([1]), {
            address: '10.88.0.1',
            port: 40_000,
        })
        sockets[0]?.onMessage(new Uint8Array([2]), {
            address: '10.88.0.1',
            port: 40_000,
        })
        expect(sockets).toHaveLength(2)
        expect(sockets[1]?.sent).toHaveLength(2)

        await run(
            forwarder.ensure({ ...target, endpoint: '10.88.0.9:51821' }),
            metrics
        )
        expect(sockets[0]?.closed).toBe(true)
        expect(sockets[1]?.closed).toBe(true)
        expect(sockets[2]).toMatchObject({ port: relayPortFor('target-key') })
    })

    it('drops datagrams above the per-target rate and counts them', async () => {
        const { sockets, binder } = memoryBinder()
        const metrics = new RelayMetrics.live()
        const forwarder = new RelayForwarder.live(binder, () => 1_000, 64, 4)

        await run(
            forwarder.ensure({
                bindAddress: '10.88.0.3',
                targetKey: 'target-key',
                endpoint: '10.88.0.9:51820',
            }),
            metrics
        )

        sockets[0]?.onMessage(new Uint8Array(3), {
            address: '10.88.0.1',
            port: 40_000,
        })
        sockets[0]?.onMessage(new Uint8Array(3), {
            address: '10.88.0.1',
            port: 40_000,
        })

        expect(sockets[1]?.sent).toHaveLength(1)
        expect(await Effect.runPromise(metrics.snapshot())).toMatchObject({
            udpRelayed: 1,
            udpDropped: 1,
        })
    })

    it('drops a client above the per-target client cap', async () => {
        const { sockets, binder } = memoryBinder()
        const metrics = new RelayMetrics.live()
        const forwarder = new RelayForwarder.live(binder, () => 1_000, 1)

        await run(
            forwarder.ensure({
                bindAddress: '10.88.0.3',
                targetKey: 'target-key',
                endpoint: '10.88.0.9:51820',
            }),
            metrics
        )

        sockets[0]?.onMessage(new Uint8Array([1]), {
            address: '10.88.0.1',
            port: 40_000,
        })
        sockets[0]?.onMessage(new Uint8Array([1]), {
            address: '10.88.0.2',
            port: 40_001,
        })

        expect(await Effect.runPromise(metrics.snapshot())).toMatchObject({
            udpRelayed: 1,
            udpDropped: 1,
        })
    })
})
