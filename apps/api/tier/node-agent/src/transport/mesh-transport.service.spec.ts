import { Logger } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    MeshTransportService,
    createFailureThrottle,
} from './mesh-transport.service'

type HostResult = () => Promise<unknown>

const publish = async (results: readonly HostResult[]) => {
    const runUnwrapped = vi.fn()
    for (const result of results) {
        runUnwrapped.mockImplementationOnce(result)
    }
    const log = vi
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined)
    const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined)
    const service = new MeshTransportService(
        {} as never,
        { runUnwrapped } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    )
    await (
        service as unknown as { publishSwarmNodeId(): Promise<void> }
    ).publishSwarmNodeId()
    return { runUnwrapped, log, warn }
}

describe('MeshTransportService.publishSwarmNodeId', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('logs a warning with the cause and stops when the engine node id cannot be read', async () => {
        const { runUnwrapped, log, warn } = await publish([
            () => Promise.reject(new Error('docker socket unavailable')),
        ])

        expect(runUnwrapped).toHaveBeenCalledTimes(1)
        expect(log).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('docker socket unavailable')
        )
    })

    it('logs a warning when roster labels cannot be read but still merges the node id', async () => {
        const { log, warn } = await publish([
            () => Promise.resolve('swarm-node-1'),
            () => Promise.reject(new Error('labels store unavailable')),
            () => Promise.resolve({}),
        ])

        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('labels store unavailable')
        )
        expect(log).toHaveBeenCalledWith(
            'Published Swarm node id swarm-node-1 on the roster'
        )
    })

    it('logs a warning with a bounded cause when merging the node id fails', async () => {
        const longCause = 'x'.repeat(500)
        const { log, warn } = await publish([
            () => Promise.resolve('swarm-node-1'),
            () => Promise.resolve({}),
            () => Promise.reject(new Error(longCause)),
        ])

        expect(log).not.toHaveBeenCalled()
        const message = warn.mock.calls[0]?.[0] as string
        expect(message).toContain('Could not publish the Swarm node id')
        expect(message).not.toContain(longCause)
        expect(message).toContain('x'.repeat(300))
    })

    it('does not merge when the roster already names the engine node id', async () => {
        const { runUnwrapped, log, warn } = await publish([
            () => Promise.resolve('swarm-node-1'),
            () =>
                Promise.resolve({
                    'deployer.swarm-node-id': 'swarm-node-1',
                }),
        ])

        expect(runUnwrapped).toHaveBeenCalledTimes(2)
        expect(log).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('createFailureThrottle', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('logs first failure, suppresses repeats, logs after cooldown with count, and logs changed errors', () => {
        let now = 1_000
        const warn = vi.fn()
        const throttle = createFailureThrottle(warn, {
            cooldownMs: 60_000,
            now: () => now,
        })

        throttle.report('doors', 'Doors pass failed: boom')
        throttle.report('doors', 'Doors pass failed: boom')
        now += 30_000
        throttle.report('doors', 'Doors pass failed: boom')
        expect(warn).toHaveBeenCalledTimes(1)

        now += 30_000
        throttle.report('doors', 'Doors pass failed: boom')
        expect(warn).toHaveBeenCalledTimes(2)
        expect(warn.mock.calls[1]?.[0]).toContain(
            '2 similar failure(s) suppressed'
        )

        throttle.report('doors', 'Doors pass failed: different')
        expect(warn).toHaveBeenCalledTimes(3)
        expect(warn.mock.calls[2]?.[0]).toContain('different')

        throttle.reset('doors')
        throttle.report('doors', 'Doors pass failed: different')
        expect(warn).toHaveBeenCalledTimes(4)
        expect(warn.mock.calls[3]?.[0]).not.toContain('suppressed')
    })

    it('tracks keys independently and logs a changed error immediately', () => {
        const warn = vi.fn()
        const throttle = createFailureThrottle(warn)

        throttle.report('doors', 'Doors pass failed: boom')
        throttle.report('wireguard', 'Wireguard pass failed: boom')
        throttle.report('doors', 'Doors pass failed: changed')

        expect(warn).toHaveBeenCalledTimes(3)
    })
})
