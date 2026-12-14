import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import { BuilderRegistry } from './builder-registry.service'
import { isBuilderUnavailable } from '../builder-unavailable.error'
import { BuildpackFamilyBuilderStrategy } from '../strategies/buildpack-family-builder.strategy'
import { DockerComposeBuilderStrategy } from '../strategies/docker-compose-builder/docker-compose-builder.strategy'
import { DockerfileBuilderStrategy } from '../strategies/dockerfile-builder.strategy'
import { StaticSiteBuilderStrategy } from '../strategies/static-site-builder/static-site-builder.strategy'
import {
    NIXPACKS,
    PACK,
    RAILPACK,
    type Toolchain,
} from '../strategies/toolchain/toolchain'

import type { BuilderStrategy } from '../base/builder-strategy.interface'

const strategy = (builderType: string, available = true): BuilderStrategy => ({
    builderType,
    isAvailable: () => available,
    unavailableReason: () =>
        available ? '' : `${builderType} is not installed`,
    build: vi.fn(() => Effect.succeed({ image: null })),
})

describe('BuilderRegistry', () => {
    it('resolves a registered, available builder case-insensitively', async () => {
        const registry = new BuilderRegistry.live([strategy('dockerfile')])
        expect(
            (await Effect.runPromise(registry.resolve('Dockerfile')))
                .builderType
        ).toBe('dockerfile')
        expect(
            await Effect.runPromise(registry.isSupported('DOCKERFILE'))
        ).toBe(true)
    })

    it('rejects an unknown builder naming the supported ones', async () => {
        const registry = new BuilderRegistry.live([
            strategy('dockerfile'),
            strategy('docker_compose'),
        ])
        const failure = await Effect.runPromise(
            Effect.flip(registry.resolve('nope'))
        )
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure.reason).toMatch(/Supported: dockerfile, docker_compose/)
        expect(await Effect.runPromise(registry.isSupported('nope'))).toBe(
            false
        )
    })

    it("separates 'registered but unavailable' from 'unknown', with the reason", async () => {
        const registry = new BuilderRegistry.live([strategy('remote', false)])
        const failure = await Effect.runPromise(
            Effect.flip(registry.resolve('remote'))
        )
        // Typed `builder_unavailable`, distinct from the unknown-builder refusal.
        expect(isBuilderUnavailable(failure)).toBe(true)
        if (!isBuilderUnavailable(failure)) throw new Error('unreachable')
        expect(failure.code).toBe('builder_unavailable')
        expect(failure.builderType).toBe('remote')
        expect(failure.reason).toMatch(
            /registered but unavailable: remote is not installed/
        )
        expect(await Effect.runPromise(registry.isSupported('remote'))).toBe(
            false
        )
        expect(await Effect.runPromise(registry.supportedBuilders())).toEqual([
            {
                builderType: 'remote',
                available: false,
                reason: 'remote is not installed',
            },
        ])
    })

    it('lets a custom-command build bypass an unavailable toolchain without lying in the catalog', async () => {
        const registry = new BuilderRegistry.live([strategy('nixpacks', false)])

        expect(
            isBuilderUnavailable(
                await Effect.runPromise(
                    Effect.flip(registry.resolve('nixpacks'))
                )
            )
        ).toBe(true)
        expect(
            (
                await Effect.runPromise(
                    registry.resolve('nixpacks', { allowUnavailable: true })
                )
            ).builderType
        ).toBe('nixpacks')
        expect(await Effect.runPromise(registry.supportedBuilders())).toEqual([
            {
                builderType: 'nixpacks',
                available: false,
                reason: 'nixpacks is not installed',
            },
        ])
    })

    it('the later strategy wins when a type is registered twice', async () => {
        const first = strategy('dockerfile')
        const second = strategy('dockerfile')
        expect(
            await Effect.runPromise(
                new BuilderRegistry.live([first, second]).resolve('dockerfile')
            )
        ).toBe(second)
    })

    it('starts cleanly, reporting a duplicate and the available builders', async () => {
        await expect(
            Effect.runPromise(
                new BuilderRegistry.live([
                    strategy('dockerfile'),
                    strategy('dockerfile'),
                ]).onModuleInit()
            )
        ).resolves.toBeUndefined()
    })
})

/**
 * The strategies reach Docker through `getEngine().build`; the specs keep their `buildImage` /
 * `buildCompose` mocks (so the assertions read as before) and expose them as the engine's Effects.
 */
const withEngine = <T extends { buildImage: unknown; buildCompose?: unknown }>(
    mocks: T
): T =>
    Object.assign(mocks, {
        build: {
            image: (...args: unknown[]) =>
                Effect.promise(() =>
                    Promise.resolve(
                        (mocks.buildImage as (...a: unknown[]) => unknown)(
                            ...args
                        )
                    )
                ),
            compose: (...args: unknown[]) =>
                Effect.promise(() =>
                    Promise.resolve(
                        (mocks.buildCompose as (...a: unknown[]) => unknown)(
                            ...args
                        )
                    )
                ),
        },
    })

describe('builder strategies', () => {
    const docker = () =>
        withEngine({
            buildImage: vi.fn().mockResolvedValue(undefined),
            buildCompose: vi.fn().mockResolvedValue({ projectName: 'p' }),
        })
    const context = {
        buildContextPath: '/ctx',
        deploymentId: '0123456789abcdef',
        serviceId: 's',
        dockerfileName: null,
        imageTag: 'deployer/s:d-x',
    }

    it('dockerfile builds one image, passing the custom Dockerfile when there is one', async () => {
        const d = docker()
        const s = new DockerfileBuilderStrategy(d as never)
        await expect(Effect.runPromise(s.build(context))).resolves.toEqual({
            image: 'deployer/s:d-x',
        })
        expect(d.buildImage).toHaveBeenCalledWith('/ctx', 'deployer/s:d-x', {})
        await Effect.runPromise(
            s.build({
                ...context,
                dockerfileName: 'Dockerfile.deployer.custom',
            })
        )
        expect(d.buildImage).toHaveBeenLastCalledWith(
            '/ctx',
            'deployer/s:d-x',
            { dockerfileName: 'Dockerfile.deployer.custom' }
        )
    })

    it.each(['nixpacks', 'buildpack', 'railpack'] as const)(
        "%s without its toolchain and without custom commands fails naming what is missing, not 'Dockerfile not found'",
        async (kind) => {
            const d = docker()
            const missing: Toolchain = {
                binary: `deployer-missing-toolchain-${kind}`,
                envVar: `DEPLOYER_TEST_MISSING_${kind.toUpperCase()}`,
                installHint: 'install it for this test',
                buildArgs: () => [],
            }
            const s = new BuildpackFamilyBuilderStrategy(
                kind,
                d as never,
                missing
            )
            const failure = await Effect.runPromise(
                Effect.flip(s.build(context))
            )
            // Typed builder_unavailable — and crucially no image was produced.
            expect(isBuilderUnavailable(failure)).toBe(true)
            if (!isBuilderUnavailable(failure)) throw new Error('unreachable')
            expect(failure.code).toBe('builder_unavailable')
            expect(failure.builderType).toBe(kind)
            expect(failure.tool).toBe(`deployer-missing-toolchain-${kind}`)
            expect(failure.installHint).toBe('install it for this test')
            expect(failure.reason).toMatch(
                new RegExp(
                    `'${kind}' is not available on this node: deployer-missing-toolchain-${kind} is not installed`
                )
            )
            expect(d.buildImage).not.toHaveBeenCalled()
        }
    )

    it('a buildpack-family builder with custom commands builds the generated Dockerfile', async () => {
        const d = docker()
        await Effect.runPromise(
            new BuildpackFamilyBuilderStrategy(
                'nixpacks',
                d as never,
                RAILPACK
            ).build({
                ...context,
                dockerfileName: 'Dockerfile.deployer.custom',
            })
        )
        expect(d.buildImage).toHaveBeenCalledWith('/ctx', 'deployer/s:d-x', {
            dockerfileName: 'Dockerfile.deployer.custom',
        })
    })

    it('passes the build-cache source to the engine so unchanged layers are reused', async () => {
        const d = docker()
        await Effect.runPromise(
            new DockerfileBuilderStrategy(d as never).build({
                ...context,
                cacheFrom: ['deployer/s:cache'],
            })
        )
        expect(d.buildImage).toHaveBeenCalledWith('/ctx', 'deployer/s:d-x', {
            cacheFrom: ['deployer/s:cache'],
        })
    })

    it('docker_compose refuses custom commands and a missing compose file, and never returns an image', async () => {
        const d = docker()
        // Probe injected: this spec never depends on a real docker binary.
        const s = new DockerComposeBuilderStrategy(d as never, () => true)
        const combined = await Effect.runPromise(
            Effect.flip(s.build({ ...context, dockerfileName: 'x' }))
        )
        expect(combined).toBeInstanceOf(RuntimeInvalid)
        expect(combined).toMatchObject({
            reason: expect.stringMatching(/cannot be combined/),
        })
        const missing = await Effect.runPromise(Effect.flip(s.build(context)))
        expect(missing).toBeInstanceOf(RuntimeInvalid)
        expect(missing).toMatchObject({
            reason: expect.stringMatching(/requires a compose file/),
        })
        expect(d.buildCompose).not.toHaveBeenCalled()
    })

    it('reports the static builder available now that the deploy path supplies its inputs', async () => {
        const registry = new BuilderRegistry.live([
            new StaticSiteBuilderStrategy(docker() as never),
        ])

        expect(await Effect.runPromise(registry.supportedBuilders())).toEqual([
            {
                builderType: 'static',
                available: true,
                reason: null,
            },
        ])
        expect(await Effect.runPromise(registry.isSupported('static'))).toBe(
            true
        )
    })

    it('docker_compose without the docker CLI is typed builder_unavailable and never calls the engine', async () => {
        const d = docker()
        const s = new DockerComposeBuilderStrategy(d as never, () => false)
        expect(s.isAvailable()).toBe(false)
        expect(s.unavailableReason()).toMatch(/docker CLI is not installed/)

        const failure = await Effect.runPromise(Effect.flip(s.build(context)))
        expect(isBuilderUnavailable(failure)).toBe(true)
        expect(failure).toMatchObject({
            code: 'builder_unavailable',
            builderType: 'docker_compose',
            tool: 'docker compose',
        })
        expect(d.buildCompose).not.toHaveBeenCalled()
    })

    it('dockerfile forwards platform/target to the engine build', async () => {
        const d = docker()
        const s = new DockerfileBuilderStrategy(d as never)
        await expect(
            Effect.runPromise(
                s.build({
                    ...context,
                    platform: 'linux/arm64',
                    targetStage: 'runtime',
                })
            )
        ).resolves.toEqual({ image: 'deployer/s:d-x' })
        expect(d.buildImage).toHaveBeenCalledWith(
            '/ctx',
            'deployer/s:d-x',
            expect.objectContaining({
                platform: 'linux/arm64',
                target: 'runtime',
            })
        )
    })

    it('a toolchain build refuses secrets and a target stage with their reasons', async () => {
        const d = docker()
        const s = new BuildpackFamilyBuilderStrategy(
            'nixpacks',
            d as never,
            NIXPACKS
        )
        const secrets = await Effect.runPromise(
            Effect.flip(
                s.build({
                    ...context,
                    buildSecrets: { NPM_TOKEN: 's3cret-value' },
                })
            )
        )
        expect(secrets).toBeInstanceOf(RuntimeInvalid)
        expect(secrets).toMatchObject({
            reason: expect.stringMatching(
                /build secrets are only supported by the dockerfile builder/
            ),
        })
        // The secret value must not ride along in the refusal either.
        expect((secrets as RuntimeInvalid).reason).not.toContain('s3cret-value')

        const target = await Effect.runPromise(
            Effect.flip(s.build({ ...context, targetStage: 'runtime' }))
        )
        expect(target).toMatchObject({
            reason: expect.stringMatching(/no stage to target/),
        })
        expect(d.buildImage).not.toHaveBeenCalled()
    })

    it('a pack (buildpack) build refuses a registry cache it cannot import without publishing', async () => {
        const d = docker()
        const s = new BuildpackFamilyBuilderStrategy(
            'buildpack',
            d as never,
            PACK
        )
        const failure = await Effect.runPromise(
            Effect.flip(
                s.build({
                    ...context,
                    cacheFrom: [
                        'type=registry,ref=registry.example/deployer/s:buildcache-main',
                    ],
                })
            )
        )
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringMatching(/cannot import a cache/),
        })
        expect(d.buildImage).not.toHaveBeenCalled()
    })

    it('runs the real toolchain mapping against a fake binary: platform, env and cache reach argv', async () => {
        const { chmodSync, mkdtempSync, writeFileSync } =
            await import('node:fs')
        const { tmpdir } = await import('node:os')
        const path = (await import('node:path')).default
        const directory = mkdtempSync(
            path.join(tmpdir(), 'deployer-fake-tool-')
        )
        const fake = path.join(directory, 'fake-nixpacks')
        writeFileSync(fake, '#!/bin/sh\necho "argv: $@"\n', 'utf8')
        chmodSync(fake, 0o755)
        const toolchain: Toolchain = {
            ...NIXPACKS,
            binary: 'fake-nixpacks',
            envVar: 'DEPLOYER_TEST_FAKE_NIXPACKS',
        }
        const s = new BuildpackFamilyBuilderStrategy(
            'nixpacks',
            docker() as never,
            toolchain,
            { DEPLOYER_TEST_FAKE_NIXPACKS: fake }
        )
        expect(s.isAvailable()).toBe(true)
        const lines: string[] = []
        const result = await Effect.runPromise(
            s.build({
                ...context,
                platform: 'linux/arm64',
                buildArgs: { PUBLIC_FLAG: '1' },
                cacheFrom: [
                    'type=registry,ref=registry.example/deployer/s:buildcache-main',
                ],
                cacheTo: [
                    'type=registry,ref=registry.example/deployer/s:buildcache-main,mode=max',
                ],
                onProgressLine: (line) => lines.push(line),
            })
        )
        expect(result).toEqual({ image: 'deployer/s:d-x' })
        const argvLine = lines.find((line) => line.startsWith('argv:'))
        expect(argvLine).toContain('--platform linux/arm64')
        expect(argvLine).toContain('--env PUBLIC_FLAG=1')
        expect(argvLine).toContain(
            '--cache-from registry.example/deployer/s:buildcache-main'
        )
        expect(argvLine).toContain('--inline-cache')
    })
})
