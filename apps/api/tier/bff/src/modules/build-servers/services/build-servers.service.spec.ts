import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { BuildServersClientsPort } from '../build-servers.clients.port'

import { BuildServersService } from './build-servers.service'

const VIEW = {
    configured: true,
    enabled: true,
    name: 'builder-1',
    url: 'https://build.example.com:2376',
    allowInsecure: false,
    concurrency: 2,
    fallbackPolicy: 'fail' as const,
    label: 'hetzner-1',
    hasCaCertificate: true,
    hasClientCertificate: true,
    hasClientKey: true,
    configError: null,
    updatedAt: '2026-12-07T10:00:00.000Z',
}

function makeService(runtime: Record<string, unknown>) {
    const bindEffect = vi.fn(() => runtime)
    const service = provideTo(new BuildServersService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(BuildServersClientsPort, {
                bindEffect,
            } as never)
        )
    )
    return { service, bindEffect, runtime }
}

describe('the build-server forwarding surface', () => {
    it('forwards reads and the whole update body unchanged', async () => {
        const runtime = {
            get: vi.fn(() => Effect.succeed(VIEW)),
            update: vi.fn(() => Effect.succeed(VIEW)),
        }
        const { service, bindEffect } = makeService(runtime)

        await expect(Effect.runPromise(service.get())).resolves.toBe(VIEW)
        await expect(
            Effect.runPromise(
                service.update({
                    enabled: true,
                    name: 'builder-1',
                    url: 'https://build.example.com:2376',
                    concurrency: 2,
                    fallbackPolicy: 'fail',
                })
            )
        ).resolves.toBe(VIEW)

        expect(bindEffect).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.get).toHaveBeenCalledWith({})
        expect(runtime.update).toHaveBeenCalledWith({
            enabled: true,
            name: 'builder-1',
            url: 'https://build.example.com:2376',
            concurrency: 2,
            fallbackPolicy: 'fail',
        })
    })

    it('forwards the live status and the saved test with no body', async () => {
        const status = {
            configured: true,
            enabled: true,
            name: 'builder-1',
            label: null,
            url: 'https://build.example.com:2376',
            allowInsecure: false,
            reachable: true,
            serverVersion: '27.0.0',
            os: 'Ubuntu',
            arch: 'x86_64',
            containers: 3,
            images: 4,
            capacity: { concurrency: 2, inUse: 0, available: 2 },
            fallbackPolicy: 'fail' as const,
            registryConfigured: true,
            registryPrefix: 'registry.example.com/team',
            lastError: null,
            checkedAt: '2026-12-07T10:00:00.000Z',
        }
        const result = {
            reachable: true,
            serverVersion: '27.0.0',
            os: 'Ubuntu',
            arch: 'x86_64',
            containers: 3,
            images: 4,
            error: null,
            url: 'https://build.example.com:2376',
            testedAt: '2026-12-07T10:00:00.000Z',
        }
        const runtime = {
            status: vi.fn(() => Effect.succeed(status)),
            test: vi.fn(() => Effect.succeed(result)),
        }
        const { service } = makeService(runtime)

        await expect(Effect.runPromise(service.status())).resolves.toBe(status)
        await expect(Effect.runPromise(service.test())).resolves.toBe(result)
        expect(runtime.status).toHaveBeenCalledWith({})
        expect(runtime.test).toHaveBeenCalledWith({})
    })
})
