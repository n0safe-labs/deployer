import { Logger } from '@nestjs/common'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureRuntimeTransport } from './runtime-transport.module'

import type { UnixTransportShape } from '@deployer/effect-unix'

const fakeTransport = {
    socketPath: '/tmp/runtime.sock',
} as unknown as UnixTransportShape

describe('configureRuntimeTransport', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('logs disabled without building or binding the socket path', async () => {
        const log = vi
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined)
        const build = vi.fn(() => Promise.resolve(fakeTransport))

        const transport = await configureRuntimeTransport({
            socketPath: '/tmp/disabled.sock',
            enabled: false,
            build,
        })

        expect(build).not.toHaveBeenCalled()
        expect(transport.socketPath).toBe('/tmp/disabled.sock')
        expect(transport.state()).toBe('closed')
        const message = String(log.mock.calls[0]?.[0])
        expect(message).toContain('disabled')
        expect(message).toContain('/tmp/disabled.sock')
        expect(message).toContain('not bound')
    })

    it('logs configuring and configured around a successful build', async () => {
        const log = vi
            .spyOn(Logger.prototype, 'log')
            .mockImplementation(() => undefined)
        const build = vi.fn(() => Promise.resolve(fakeTransport))

        const transport = await configureRuntimeTransport({
            socketPath: '/tmp/runtime.sock',
            enabled: true,
            build,
        })

        expect(transport).toBe(fakeTransport)
        expect(build).toHaveBeenCalledTimes(1)
        const messages = log.mock.calls.map(([message]) => String(message))
        expect(messages[0]).toContain('Configuring runtime transport')
        expect(messages[0]).toContain('/tmp/runtime.sock')
        expect(messages[1]).toContain('Runtime transport configured')
        expect(messages[1]).toContain('/tmp/runtime.sock')
    })

    it('logs a bounded sanitized failure and rethrows', async () => {
        const error = vi
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined)
        const cause = new Error(
            `authorization=Bearer-secret token=abc ${'x'.repeat(500)}`
        )

        await expect(
            configureRuntimeTransport({
                socketPath: '/tmp/runtime.sock',
                enabled: true,
                build: () => Promise.reject(cause),
            })
        ).rejects.toBe(cause)

        expect(error).toHaveBeenCalledTimes(1)
        const message = String(error.mock.calls[0]?.[0])
        expect(message).toContain('Failed to configure runtime transport')
        expect(message).toContain('/tmp/runtime.sock')
        expect(message).not.toContain('Bearer-secret')
        expect(message).not.toContain('abc')
        expect(message).not.toContain('x'.repeat(301))
    })
})
