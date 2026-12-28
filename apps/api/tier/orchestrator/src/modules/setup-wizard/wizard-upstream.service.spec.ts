import { Logger } from '@nestjs/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { EnvService } from '@deployer/shared/config/env/env.module'

import { ApiUnreachable } from './wizard.errors'
import {
    classifyUpstreamFailure,
    EXPECTED_UPSTREAM_WARN_AFTER_ATTEMPTS,
    WizardUpstreamService,
} from './wizard-upstream.service'

const env = {
    get: (key: string) =>
        ({
            SETUP_MODE: 'dev',
            SETUP_API_URL: 'http://bff:3007',
            DEPLOYER_PREFIX: '',
        })[key],
} as unknown as EnvService

const refused = (): TypeError =>
    Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(
            new Error(
                'ECONNREFUSED: Unable to connect. Is the computer able to access the url?'
            ),
            { code: 'ECONNREFUSED' }
        ),
    })

function messages(spy: { mock: { calls: unknown[][] } }): string[] {
    return spy.mock.calls.map((call) => String(call[0]))
}

describe('WizardUpstreamService upstream logging', () => {
    let log: ReturnType<typeof vi.spyOn>
    let warn: ReturnType<typeof vi.spyOn>
    let fetchMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
        log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        fetchMock = vi.fn()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    it('logs expected pre-bind failures at INFO once, dedupes repeats, and recovers at INFO', async () => {
        let now = 0
        fetchMock.mockRejectedValue(refused())
        const service = new WizardUpstreamService.live(env, { now: () => now })

        await expect(
            service.forward('/health/ready', { method: 'GET' })
        ).rejects.toBeInstanceOf(ApiUnreachable)
        expect(log).toHaveBeenCalledTimes(1)
        expect(warn).not.toHaveBeenCalled()
        const first = messages(log)[0]
        expect(first).toContain('expected during onboarding')
        expect(first).toContain('cause=connection-refused')
        expect(first).toContain('attempt 1')
        expect(first).toContain('next: caller retries on the next request')
        expect(first).not.toContain('WARN')

        await expect(
            service.forward('/health/ready', { method: 'GET' })
        ).rejects.toBeInstanceOf(ApiUnreachable)
        await expect(
            service.forward('/health/ready', { method: 'GET' })
        ).rejects.toBeInstanceOf(ApiUnreachable)
        expect(log).toHaveBeenCalledTimes(1)
        expect(warn).not.toHaveBeenCalled()

        now = 5_000
        fetchMock.mockResolvedValueOnce(new Response('ok', { status: 200 }))
        const response = await service.forward('/health/ready', {
            method: 'GET',
        })
        expect(response.status).toBe(200)
        expect(log).toHaveBeenCalledTimes(2)
        expect(messages(log)[1]).toContain(
            'reachable again after 3 failed attempt(s) in 5000 ms'
        )

        // A fresh failure after recovery starts a fresh INFO transition.
        fetchMock.mockRejectedValue(refused())
        await expect(
            service.forward('/health/ready', { method: 'GET' })
        ).rejects.toBeInstanceOf(ApiUnreachable)
        expect(log).toHaveBeenCalledTimes(3)
        expect(messages(log)[2]).toContain('attempt 1')
    })

    it('classifies DNS, timeout and wrapped fetch failures as expected', () => {
        expect(
            classifyUpstreamFailure(
                Object.assign(new Error('getaddrinfo ENOTFOUND bff'), {
                    code: 'ENOTFOUND',
                })
            )
        ).toEqual({ expected: true, category: 'dns-not-found' })
        expect(
            classifyUpstreamFailure(
                Object.assign(new Error('The operation was aborted'), {
                    name: 'AbortError',
                })
            )
        ).toEqual({ expected: true, category: 'timeout' })
        expect(
            classifyUpstreamFailure(
                Object.assign(new TypeError('fetch failed'), {
                    cause: new Error('socket hang up'),
                })
            )
        ).toEqual({ expected: true, category: 'network-unavailable' })
        expect(classifyUpstreamFailure(new Error('boom')).expected).toBe(
            false
        )
    })

    it('WARNs for unexpected errors immediately', async () => {
        fetchMock.mockRejectedValue(new Error('boom'))
        const service = new WizardUpstreamService.live(env)

        await expect(
            service.forward('/setup/state', { method: 'GET' })
        ).rejects.toBeInstanceOf(ApiUnreachable)

        expect(log).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(1)
        expect(messages(warn)[0]).toContain('unexpected error: unexpected')
        expect(messages(warn)[0]).toContain('boom')
    })

    it('warns once when expected unavailability persists past the bounded threshold', async () => {
        let now = 0
        fetchMock.mockImplementation(() => {
            now += 2_000
            return Promise.reject(refused())
        })
        const service = new WizardUpstreamService.live(env, { now: () => now })

        for (let attempt = 0; attempt < EXPECTED_UPSTREAM_WARN_AFTER_ATTEMPTS; attempt += 1) {
            await expect(
                service.forward('/health/ready', { method: 'GET' })
            ).rejects.toBeInstanceOf(ApiUnreachable)
        }

        expect(log).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(messages(warn)[0]).toContain(
            `still not reachable after ${String(EXPECTED_UPSTREAM_WARN_AFTER_ATTEMPTS)} attempts`
        )
        expect(messages(warn)[0]).toContain('cause=connection-refused')

        await expect(
            service.forward('/health/ready', { method: 'GET' })
        ).rejects.toBeInstanceOf(ApiUnreachable)
        expect(warn).toHaveBeenCalledTimes(1)
    })

    it('keeps the 30s default timeout and the stream exemption', async () => {
        fetchMock.mockResolvedValue(new Response('ok', { status: 200 }))
        const service = new WizardUpstreamService.live(env)

        await service.forward('/health/ready', { method: 'GET' })
        const normalInit = fetchMock.mock.calls[0]?.[1] as RequestInit
        expect(normalInit.signal).toBeInstanceOf(AbortSignal)

        fetchMock.mockClear()
        await service.forward('/setup/stream', {
            method: 'GET',
            headers: { accept: 'text/event-stream' },
        })
        const streamInit = fetchMock.mock.calls[0]?.[1] as RequestInit
        expect(streamInit.signal).toBeUndefined()
    })
})
