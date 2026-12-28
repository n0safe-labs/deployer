import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import type { BuildCapabilities } from '@deployer/runtime-contracts/modules/builds'
import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'

import { BuildServerConfigStore } from '../../build-servers/build-server.store'
import {
    BuilderRegistry,
    type BuilderRegistryShape,
} from '../../deployment/builders/builder-registry/builder-registry.service'
import { RegistryCredentials } from '../../runners/registry-credentials.service'

import { BuildCapabilitiesService } from './build-capabilities.service'

function registry(): BuilderRegistryShape {
    return new BuilderRegistry.live([
        {
            builderType: 'nixpacks',
            isAvailable: () => false,
            unavailableReason: () =>
                'nixpacks is not installed on this node; install nixpacks (https://nixpacks.com)',
            build: () => Effect.die(new Error('must not build')),
        },
        {
            builderType: 'dockerfile',
            isAvailable: () => true,
            unavailableReason: () => '',
            build: () => Effect.die(new Error('must not build')),
        },
    ])
}

function harness(input: {
    readonly daemonReachable: boolean
    readonly sbomAvailable: boolean
    readonly stored: unknown
}): Promise<BuildCapabilities> {
    const service = new BuildCapabilitiesService.live(
        async () =>
            input.sbomAvailable
                ? { available: true, tool: 'syft', reason: null }
                : {
                      available: false,
                      tool: 'syft',
                      reason: 'syft is not installed on this node; install syft to generate SBOMs',
                  },
        () => new Date('2026-12-13T10:00:00.000Z')
    )
    const effect = service.probe().pipe(
        Effect.provideService(BuilderRegistry, registry()),
        Effect.provideService(RegistryCredentials, {
            list: () =>
                Effect.succeed([
                    { host: 'ghcr.io', username: 'bot', password: 's3cret' },
                ]),
            authForImage: () => Effect.succeed(null),
        } as never),
        Effect.provideService(BuildServerConfigStore, {
            readStored: () => Effect.succeed(input.stored),
            read: () => Effect.succeed(input.stored),
            save: () => Effect.die(new Error('unused')),
        } as never),
        Effect.provideService(DockerEngine, {
            info: () =>
                input.daemonReachable
                    ? Effect.succeed({ ServerVersion: '27.0.0' })
                    : Effect.fail({
                          _tag: 'DockerUnavailable',
                          reason: 'down',
                      }),
        } as never),
        Effect.provideService(DatabasePort, {} as never),
        Effect.provideService(PlatformDatabasePort, {} as never)
    )
    return Effect.runPromise(
        effect as unknown as Effect.Effect<BuildCapabilities>
    )
}

const readyServer = {
    state: 'ready',
    stored: {
        v: 1,
        enabled: true,
        name: 'builder-1',
        url: 'https://builder.example:2376',
        allowInsecure: false,
        concurrency: 3,
        fallbackPolicy: 'fail',
        label: 'builder-eu',
        caCertificate: null,
        clientCertificate: null,
        clientKey: null,
    },
    updatedAt: null,
} as const

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('build capabilities', () => {
    it('reports an unavailable builder and SBOM tool WITH their reasons', async () => {
        const capabilities = await harness({
            daemonReachable: true,
            sbomAvailable: false,
            stored: { state: 'absent' },
        })

        expect(capabilities.builders).toEqual([
            expect.objectContaining({
                kind: 'nixpacks',
                available: false,
                tool: 'nixpacks',
                reason: expect.stringContaining('not installed'),
            }),
            expect.objectContaining({
                kind: 'dockerfile',
                available: true,
                tool: 'docker',
            }),
        ])
        expect(capabilities.sbom.available).toBe(false)
        expect(capabilities.sbom.manualCommand).toContain(
            'syft <image> -o spdx-json'
        )
        // The capability probe reads credentials only to name their host
        // source; a stored password must never ride along in the answer.
        expect(JSON.stringify(capabilities)).not.toContain('s3cret')
    })

    it('reports the statement provenance mode, the platform registry and the build server', async () => {
        vi.stubEnv('DEPLOYER_REGISTRY', 'ghcr.io/acme')
        const capabilities = await harness({
            daemonReachable: true,
            sbomAvailable: true,
            stored: readyServer,
        })

        expect(capabilities.provenance.mode).toBe('statement')
        expect(capabilities.provenance.reason).toMatch(/buildx/)
        expect(capabilities.sbom.available).toBe(true)
        expect(capabilities.registry).toEqual({
            configured: true,
            host: 'ghcr.io',
            credentialSource: 'platform',
        })
        expect(capabilities.buildServer).toMatchObject({
            enabled: true,
            name: 'builder-1',
            label: 'builder-eu',
            concurrency: 3,
            fallbackPolicy: 'fail',
        })
        expect(capabilities.generatedAt).toBe('2026-12-13T10:00:00.000Z')
    })

    it('reports provenance unavailable when the daemon does not answer', async () => {
        const capabilities = await harness({
            daemonReachable: false,
            sbomAvailable: true,
            stored: { state: 'absent' },
        })

        expect(capabilities.provenance.mode).toBe('unavailable')
        expect(capabilities.provenance.reason).toMatch(/did not answer/)
    })
})
