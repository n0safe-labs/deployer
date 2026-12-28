import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DeploymentProviderBuilderRunnerStateMachineService } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'

import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'
import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { BuildServerSelector } from '../../../build-servers/build-server.selector'
import { BuildServerConfigStore } from '../../../build-servers/build-server.store'
import { GithubCredentials } from '../../../providers/code/github/services/github-credentials.service'
import { GitlabCredentials } from '../../../providers/code/gitlab/services/gitlab-credentials.service'
import { RegistryCredentials } from '../../../runners/registry-credentials.service'
import { provideTo, run } from '../../../runners/testing'

import {
    BuilderRegistry,
    type BuilderRegistryShape,
} from '../builder-registry/builder-registry.service'
import { isBuilderUnavailable } from '../builder-unavailable.error'
import { BuilderGitPort, BuilderStateMachinePort } from '../builders.ports'
import {
    DeploymentArtifactBuilder,
    buildRunsOnRemoteEngine,
    createImageTag,
    type BuildArtifactInput,
} from './deployment-artifact-builder.service'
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

import type { BuilderSelection } from '../detect/builder-detection'

/**
 * The builder registry the real module wires, assembled here with the same shape.
 *
 * Built from the real strategy classes rather than mocks so these tests exercise the
 * actual dispatch — including the fact that the three buildpack-family builders are
 * registered but UNAVAILABLE, which is the behaviour that replaces the old
 * "Dockerfile not found" failure.
 */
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
                Effect.tryPromise({
                    try: () =>
                        Promise.resolve(
                            (mocks.buildImage as (...a: unknown[]) => unknown)(
                                ...args
                            )
                        ),
                    catch: (cause) => cause,
                }),
            compose: (...args: unknown[]) =>
                Effect.tryPromise({
                    try: () =>
                        Promise.resolve(
                            (
                                mocks.buildCompose as (
                                    ...a: unknown[]
                                ) => unknown
                            )(...args)
                        ),
                    catch: (cause) => cause,
                }),
        },
    })

const createRegistry = (dockerService: {
    buildImage: ReturnType<typeof vi.fn>
    buildCompose?: ReturnType<typeof vi.fn>
}) =>
    new BuilderRegistry.live([
        // `as never` at the boundary only: the strategies take the real `DockerService`,
        // and this spec supplies the two methods it actually calls. A narrower
        // constructor type would weaken the production contract to suit a test.
        new DockerfileBuilderStrategy(dockerService as never),
        // Probe injected: the mock engine must not depend on a real docker CLI.
        new DockerComposeBuilderStrategy(dockerService as never, () => true),
        new StaticSiteBuilderStrategy(dockerService as never),
        new BuildpackFamilyBuilderStrategy(
            'nixpacks',
            dockerService as never,
            NIXPACKS
        ),
        new BuildpackFamilyBuilderStrategy(
            'buildpack',
            dockerService as never,
            PACK
        ),
        new BuildpackFamilyBuilderStrategy(
            'railpack',
            dockerService as never,
            RAILPACK
        ),
    ])

const createService = (
    rawDockerService: {
        buildImage: ReturnType<typeof vi.fn>
        buildCompose?: ReturnType<typeof vi.fn>
    },
    gitServiceOverrides?: Partial<{
        extractUploadedFile: ReturnType<typeof vi.fn>
        cloneRepository: ReturnType<typeof vi.fn>
    }>,
    registry?: BuilderRegistryShape,
    gitlabCredentials?: {
        forRepository: ReturnType<typeof vi.fn>
    },
    buildServerSelector?: {
        select: ReturnType<typeof vi.fn>
        inUse?: ReturnType<typeof vi.fn>
    }
) => {
    const dockerService = withEngine(rawDockerService)
    const builder = provideTo(new DeploymentArtifactBuilder.live(), (effect) =>
        effect.pipe(
            Effect.provideService(BuilderGitPort, {
                extractUploadedFile: vi.fn(),
                ...(gitServiceOverrides ?? {}),
            } as never),
            Effect.provideService(
                BuilderStateMachinePort,
                DeploymentProviderBuilderRunnerStateMachineService.live
            ),
            Effect.provideService(
                BuilderRegistry,
                registry ?? createRegistry(dockerService)
            ),
            Effect.provideService(RegistryCredentials, {
                list: () => Effect.succeed([]),
                authForImage: () => Effect.succeed(null),
            } as never),
            Effect.provideService(
                BuildServerSelector,
                (buildServerSelector ?? {
                    select: () =>
                        Effect.succeed({
                            mode: 'local',
                            reason: 'test: local build',
                        }),
                    inUse: () => 0,
                }) as never
            ),
            Effect.provideService(BuildServerConfigStore, {} as never),
            // The credential service yields these when it runs; this fake does not read them.
            Effect.provideService(DatabasePort, {} as never),
            Effect.provideService(PlatformDatabasePort, {} as never),
            Effect.provideService(
                GitlabCredentials,
                (gitlabCredentials ?? {
                    forRepository: () => Effect.succeed(null),
                }) as never
            ),
            Effect.provideService(GithubCredentials, {
                forService: () => Effect.succeed(null),
            } as never)
        )
    )
    return {
        buildContainerizedArtifact: (input: BuildArtifactInput) =>
            run(builder.buildContainerizedArtifact(input)),
        failure: (input: BuildArtifactInput) =>
            run(Effect.flip(builder.buildContainerizedArtifact(input))),
    }
}

describe('DeploymentArtifactBuilder', () => {
    it('uses external builder only with explicit container image', async () => {
        const service = createService({ buildImage: vi.fn() })

        const failure = await service.failure({
            deploymentId: 'dep-1',
            serviceId: 'svc-1',
            builder: 'external',
            sourceCheckout: null,
            fallbackContainerImage: null,
        })
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'requires an explicit prebuilt container image'
            ),
        })
    })

    it('returns provided image for external builder', async () => {
        const dockerService = { buildImage: vi.fn() }
        const service = createService(dockerService)

        const result = await service.buildContainerizedArtifact({
            deploymentId: 'dep-1',
            serviceId: 'svc-1',
            builder: 'external',
            sourceCheckout: null,
            fallbackContainerImage: 'ghcr.io/acme/web:1',
        })

        expect(result).toBe('ghcr.io/acme/web:1')
        expect(dockerService.buildImage).not.toHaveBeenCalled()
    })

    it('builds with generated custom Dockerfile when custom commands are provided', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-custom-')
        )

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-2',
            serviceId: 'svc-2',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-2',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: {
                    bun: true,
                },
                buildCommand: 'bun install && bun run build',
                runCommand: 'bun run start',
            },
        })

        expect(image).toContain('deployer/')
        expect(dockerService.buildImage).toHaveBeenCalledWith(
            uploadDir,
            expect.stringContaining('deployer/'),
            expect.objectContaining({
                dockerfileName: 'Dockerfile.deployer.custom',
            })
        )
    })

    it('rejects custom command when referenced CLI is disabled', async () => {
        const service = createService({ buildImage: vi.fn() })
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-policy-')
        )

        const failure = await service.failure({
            deploymentId: 'dep-3',
            serviceId: 'svc-3',
            builder: 'buildpack',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-3',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { bun: false },
                buildCommand: 'bun run build',
            },
        })
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'execution.customCommands.cli.bun is disabled'
            ),
        })
    })

    it('allows command-driven custom builder mode when builder is omitted', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-managed-')
        )

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-4',
            serviceId: 'svc-4',
            builder: null,
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-4',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: {
                    node: true,
                    npm: true,
                },
                buildCommand: 'npm ci && npm run build',
                runCommand: 'node dist/server.js',
            },
        })

        expect(image).toContain('deployer/')
        expect(dockerService.buildImage).toHaveBeenCalledWith(
            uploadDir,
            expect.stringContaining('deployer/'),
            expect.objectContaining({
                dockerfileName: 'Dockerfile.deployer.custom',
            })
        )
    })

    it('rejects custom commands for user-managed dockerfile builder', async () => {
        const service = createService({ buildImage: vi.fn() })
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-user-dockerfile-')
        )

        const failure = await service.failure({
            deploymentId: 'dep-5',
            serviceId: 'svc-5',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-5',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { node: true },
                runCommand: 'node server.js',
            },
        })
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'Custom build/run commands are allowed only for platform-managed builders'
            ),
        })
    })

    it('rejects custom commands for external builder', async () => {
        const service = createService({ buildImage: vi.fn() })

        const failure = await service.failure({
            deploymentId: 'dep-6',
            serviceId: 'svc-6',
            builder: 'external',
            sourceCheckout: null,
            fallbackContainerImage: 'ghcr.io/acme/prebuilt:latest',
            customCommands: {
                cli: { node: true },
                runCommand: 'node server.js',
            },
        })
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'Custom build/run commands are allowed only for platform-managed builders'
            ),
        })
    })

    it('extracts uploaded ZIP file and builds dockerfile image from extracted context', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const extractedDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-extracted-')
        )
        writeFileSync(
            path.join(extractedDir, 'Dockerfile'),
            'FROM nginx:alpine\n',
            'utf8'
        )

        const extractUploadedFile = vi.fn(() => Effect.succeed(extractedDir))
        const service = createService(dockerService, { extractUploadedFile })

        const archivePath = path.join(
            mkdtempSync(path.join('/tmp', 'deployer-builder-archive-')),
            'bundle.zip'
        )
        writeFileSync(archivePath, 'fake-archive-content', 'utf8')

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-zip-1',
            serviceId: 'svc-zip-1',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-zip-1',
                uploadPath: archivePath,
            },
            fallbackContainerImage: null,
        })

        expect(extractUploadedFile).toHaveBeenCalledWith({
            filePath: archivePath,
            deploymentId: 'dep-zip-1',
        })
        // The daemon's own layer cache is the single-node cache; the local tag is not
        // passed as `cachefrom` (its restore can fail the build on a containerd store).
        expect(dockerService.buildImage).toHaveBeenCalledWith(
            extractedDir,
            'deployer/svc-zip-1:dep-zip-1-dockerfile',
            {}
        )
        expect(image).toContain('deployer/')
    })

    it('forwards build output lines to the build strategy (DEPLOY-044)', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-output-')
        )
        writeFileSync(
            path.join(uploadDir, 'Dockerfile'),
            'FROM scratch\n',
            'utf8'
        )
        const onProgressLine = vi.fn()

        await service.buildContainerizedArtifact({
            deploymentId: 'dep-output-1',
            serviceId: 'svc-output-1',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-output-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            onProgressLine,
        })

        expect(dockerService.buildImage).toHaveBeenCalledWith(
            uploadDir,
            expect.stringContaining('deployer/'),
            expect.objectContaining({ onProgressLine })
        )
    })

    it('fails dockerfile builder when extracted ZIP context has no Dockerfile', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const extractedDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-no-dockerfile-')
        )
        const extractUploadedFile = vi.fn(() => Effect.succeed(extractedDir))
        const service = createService(dockerService, { extractUploadedFile })

        const archivePath = path.join(
            mkdtempSync(path.join('/tmp', 'deployer-builder-archive-')),
            'bundle.zip'
        )
        writeFileSync(archivePath, 'fake-archive-content', 'utf8')

        const failure = await service.failure({
            deploymentId: 'dep-zip-2',
            serviceId: 'svc-zip-2',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-zip-2',
                uploadPath: archivePath,
            },
            fallbackContainerImage: null,
        })
        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                "Builder 'dockerfile' requires a Dockerfile in the source context"
            ),
        })

        expect(dockerService.buildImage).not.toHaveBeenCalled()
    })

    it('generates an unprivileged build from a pinned image with no remote installer (DEPLOY-049)', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-sandbox-')
        )

        await service.buildContainerizedArtifact({
            deploymentId: 'dep-sandbox',
            serviceId: 'svc-sandbox',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-sandbox',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { bun: true },
                buildCommand: 'bun install && bun run build',
                runCommand: 'bun run start',
            },
        })

        const dockerfile = readFileSync(
            path.join(uploadDir, 'Dockerfile.deployer.custom'),
            'utf8'
        )
        expect(dockerfile).toContain('FROM oven/bun:1-alpine')
        expect(dockerfile).toContain('USER deployer')
        expect(dockerfile).not.toContain('curl')
        expect(dockerfile).not.toContain('bun.sh/install')
        // The operator's code runs only after the unprivileged user is in effect.
        expect(dockerfile.indexOf('USER deployer')).toBeLessThan(
            dockerfile.indexOf('RUN sh -lc')
        )
    })

    it('passes build args and mounts build secrets without baking the value in (DEPLOY-048)', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-secrets-')
        )

        await service.buildContainerizedArtifact({
            deploymentId: 'dep-secret',
            serviceId: 'svc-secret',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-secret',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { npm: true },
                buildCommand: 'npm ci && npm run build',
            },
            buildArgs: { PUBLIC_FLAG: '1' },
            buildSecrets: { NPM_TOKEN: 's3cret-value' },
        })

        const options = dockerService.buildImage.mock.calls[0]?.[2] as Record<
            string,
            unknown
        >
        expect(options.buildArgs).toEqual({ PUBLIC_FLAG: '1' })
        expect(options.secrets).toEqual({ NPM_TOKEN: 's3cret-value' })

        const dockerfile = readFileSync(
            path.join(uploadDir, 'Dockerfile.deployer.custom'),
            'utf8'
        )
        expect(dockerfile).toContain('ARG PUBLIC_FLAG')
        expect(dockerfile).toContain(
            '--mount=type=secret,id=NPM_TOKEN,env=NPM_TOKEN'
        )
        // The value is a mount, never a Dockerfile line or an image layer.
        expect(dockerfile).not.toContain('s3cret-value')
    })

    it('refuses a build arg that is also declared as a build secret', async () => {
        const service = createService({ buildImage: vi.fn() })
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-secret-arg-')
        )

        const failure = await service.failure({
            deploymentId: 'dep-secret-arg',
            serviceId: 'svc-secret-arg',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-secret-arg',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: { buildCommand: 'npm ci' },
            buildArgs: { NPM_TOKEN: 'as-arg' },
            buildSecrets: { NPM_TOKEN: 'as-secret' },
        })

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'is also declared as a build secret'
            ),
        })
    })

    it('refuses build args and secrets on a builder that cannot pass them', async () => {
        const dockerService = {
            buildImage: vi.fn(),
            buildCompose: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-compose-args-')
        )
        writeFileSync(
            path.join(uploadDir, 'docker-compose.yml'),
            'services: {}\n',
            'utf8'
        )

        const failure = await service.failure({
            deploymentId: 'dep-compose-args',
            serviceId: 'svc-compose-args',
            builder: 'docker_compose',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-compose-args',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            buildArgs: { PUBLIC_FLAG: '1' },
        })

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'only supported by the dockerfile builder'
            ),
        })
    })

    it('refuses command substitution in a custom command (DEPLOY-049)', async () => {
        const service = createService({ buildImage: vi.fn() })
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-substitution-')
        )

        const failure = await service.failure({
            deploymentId: 'dep-substitution',
            serviceId: 'svc-substitution',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-substitution',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { node: true },
                buildCommand: 'echo $(cat /etc/passwd)',
            },
        })

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining('command substitution'),
        })
    })

    it('refuses a disabled CLI reached through an absolute path or npx', async () => {
        const service = createService({ buildImage: vi.fn() })
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-cli-path-')
        )

        const failure = await service.failure({
            deploymentId: 'dep-cli-path',
            serviceId: 'svc-cli-path',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-cli-path',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { bun: false },
                buildCommand: '/root/.bun/bin/bun run build',
            },
        })

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect(failure).toMatchObject({
            reason: expect.stringContaining(
                'execution.customCommands.cli.bun is disabled'
            ),
        })
    })

    /**
     * DEPLOY-010: with no builder on the plan the checkout decides, and the deploy records why.
     * Before this, only a root Dockerfile was recognised and nothing said which signal won.
     */
    it('detects a Dockerfile when no builder is configured and reports the reason', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-detect-')
        )
        writeFileSync(
            path.join(uploadDir, 'Dockerfile'),
            'FROM scratch\n',
            'utf8'
        )
        const selections: BuilderSelection[] = []

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-detect-1',
            serviceId: 'svc-detect-1',
            builder: null,
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-detect-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            onBuilderSelected: (selection) =>
                Effect.sync(() => {
                    selections.push(selection)
                }),
        })

        expect(image).toContain('deployer/')
        expect(selections).toEqual([
            {
                builder: 'dockerfile',
                reason: expect.stringContaining('Dockerfile'),
                source: 'detected',
            },
        ])
        expect(dockerService.buildImage).toHaveBeenCalled()
    })

    it('clones a GitLab repository with the stored account credential (DEPLOY-034)', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const checkoutDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-gitlab-')
        )
        writeFileSync(
            path.join(checkoutDir, 'Dockerfile'),
            'FROM scratch\n',
            'utf8'
        )
        const cloneRepository = vi.fn(() => Effect.succeed(checkoutDir))
        const forRepository = vi.fn(() =>
            Effect.succeed({ kind: 'token' as const, token: 'glpat-secret' })
        )
        const service = createService(
            dockerService,
            { cloneRepository },
            undefined,
            { forRepository }
        )

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-gitlab-1',
            serviceId: 'svc-gitlab-1',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/repo',
                branch: 'main',
            },
            fallbackContainerImage: null,
        })

        expect(forRepository).toHaveBeenCalledWith(
            'https://gitlab.com/acme/repo'
        )
        expect(cloneRepository).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'https://gitlab.com/acme/repo',
                deploymentId: 'dep-gitlab-1',
                credential: { kind: 'token', token: 'glpat-secret' },
            })
        )
        expect(image).toContain('deployer/')
    })

    it('fails with the signals it looked for when the checkout names no builder', async () => {
        const service = createService({ buildImage: vi.fn() })
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-no-signal-')
        )
        writeFileSync(path.join(uploadDir, 'README.md'), '# nothing\n', 'utf8')

        const failure = await service.failure({
            deploymentId: 'dep-no-signal-1',
            serviceId: 'svc-no-signal-1',
            builder: null,
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-no-signal-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
        })

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        const reason = (failure as RuntimeInvalid).reason
        expect(reason).toContain('No builder could be detected')
        expect(reason).toContain('package.json')
        expect(reason).toContain('pnpm-lock.yaml')
        expect(reason).toContain('*.csproj/*.fsproj')
    })

    it('fails naming the detected language when the builder it implies cannot run here', async () => {
        const dockerService = { buildImage: vi.fn() }
        const missingToolchain: Toolchain = {
            binary: 'deployer-missing-nixpacks-for-detect-test',
            envVar: 'DEPLOYER_TEST_MISSING_NIXPACKS_DETECT',
            installHint: 'install it for this test',
            buildArgs: () => [],
        }
        const registry = new BuilderRegistry.live([
            new BuildpackFamilyBuilderStrategy(
                'nixpacks',
                withEngine(dockerService) as never,
                missingToolchain
            ),
        ])
        const service = createService(dockerService, undefined, registry)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-detect-node-')
        )
        writeFileSync(
            path.join(uploadDir, 'package.json'),
            JSON.stringify({ scripts: { build: 'tsc' } }),
            'utf8'
        )

        const failure = await service.failure({
            deploymentId: 'dep-detect-node-1',
            serviceId: 'svc-detect-node-1',
            builder: null,
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-detect-node-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
        })

        // Typed builder_unavailable, not a generic validation refusal.
        expect(isBuilderUnavailable(failure)).toBe(true)
        expect(failure).toMatchObject({
            code: 'builder_unavailable',
            builderType: 'nixpacks',
            tool: 'deployer-missing-nixpacks-for-detect-test',
        })
        const reason = (failure as { reason: string }).reason
        // Both halves matter: WHY this builder (the detected evidence) and WHY it cannot run.
        expect(reason).toContain('Node.js project (package.json)')
        expect(reason).toContain('not available on this node')
        expect(dockerService.buildImage).not.toHaveBeenCalled()
    })

    it('applies a patch before detection, so an added Dockerfile selects the dockerfile builder', async () => {
        const dockerService = {
            buildImage: vi.fn().mockResolvedValue(undefined),
        }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-patch-detect-')
        )
        const applied: { path: string; sha256: string }[] = []

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-patch-detect-1',
            serviceId: 'svc-patch-detect-1',
            builder: null,
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-patch-detect-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            patches: [
                {
                    path: 'Dockerfile',
                    content: 'FROM alpine:3.20\nCMD ["true"]\n',
                },
            ],
            onPatchesApplied: (summaries) =>
                Effect.sync(() => {
                    applied.push(...summaries)
                }),
        })

        expect(image).toContain('deployer/')
        expect(readFileSync(path.join(uploadDir, 'Dockerfile'), 'utf8')).toBe(
            'FROM alpine:3.20\nCMD ["true"]\n'
        )
        expect(dockerService.buildImage).toHaveBeenCalled()
        expect(applied).toEqual([
            expect.objectContaining({
                path: 'Dockerfile',
                sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
            }),
        ])
        expect(JSON.stringify(applied)).not.toContain('FROM alpine')
    })

    it('refuses to build when a patch cannot be applied', async () => {
        const dockerService = { buildImage: vi.fn() }
        const service = createService(dockerService)
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-patch-fail-')
        )
        mkdirSync(path.join(uploadDir, 'public'))

        const failure = await service.failure({
            deploymentId: 'dep-patch-fail-1',
            serviceId: 'svc-patch-fail-1',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-patch-fail-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            patches: [{ path: 'public', content: 'not a file' }],
        })

        expect(failure).toBeInstanceOf(RuntimeInvalid)
        expect((failure as RuntimeInvalid).reason).toContain(
            'cannot overwrite a directory'
        )
        expect(dockerService.buildImage).not.toHaveBeenCalled()
    })
})

describe('FEAT-044 build-engine routing', () => {
    const remoteSelector = (engine: unknown) => ({
        select: vi.fn(() =>
            Effect.succeed({
                mode: 'remote',
                engine,
                serverName: 'builder-1',
                release: Effect.void,
                dispose: Effect.void,
            })
        ),
        inUse: vi.fn(() => 1),
    })

    it('names exactly which builders may leave the node', () => {
        expect(buildRunsOnRemoteEngine('dockerfile', null)).toBe(true)
        expect(buildRunsOnRemoteEngine('static', null)).toBe(true)
        expect(buildRunsOnRemoteEngine('buildpack', 'Dockerfile.custom')).toBe(
            true
        )
        expect(buildRunsOnRemoteEngine('nixpacks', 'Dockerfile.custom')).toBe(
            true
        )
        expect(buildRunsOnRemoteEngine('docker_compose', null)).toBe(false)
        expect(buildRunsOnRemoteEngine('buildpack', null)).toBe(false)
    })

    it('builds a dockerfile image on the remote engine, not the local one', async () => {
        const local = { buildImage: vi.fn() }
        const remote = withEngine({
            buildImage: vi.fn().mockResolvedValue(undefined),
        })
        const selector = remoteSelector(remote)
        const service = createService(
            local,
            undefined,
            undefined,
            undefined,
            selector
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-remote-dockerfile-')
        )
        writeFileSync(
            path.join(uploadDir, 'Dockerfile'),
            'FROM scratch\n',
            'utf8'
        )

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-remote-1',
            serviceId: 'svc-remote-1',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-remote-1',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
        })

        expect(image).toContain('deployer/')
        expect(remote.buildImage).toHaveBeenCalledWith(
            uploadDir,
            expect.stringContaining('deployer/'),
            expect.any(Object)
        )
        expect(local.buildImage).not.toHaveBeenCalled()
        expect(selector.select).toHaveBeenCalledOnce()
    })

    it('builds a static image on the remote engine', async () => {
        const local = { buildImage: vi.fn() }
        const remote = withEngine({
            buildImage: vi.fn().mockResolvedValue(undefined),
        })
        const service = createService(
            local,
            undefined,
            undefined,
            undefined,
            remoteSelector(remote)
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-remote-static-')
        )

        await service.buildContainerizedArtifact({
            deploymentId: 'dep-remote-static',
            serviceId: 'svc-remote-static',
            builder: 'static',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-remote-static',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            staticSite: {
                buildCommand: 'npm run build',
                outputDir: 'dist',
            },
        })

        expect(remote.buildImage).toHaveBeenCalledWith(
            uploadDir,
            expect.stringContaining('deployer/'),
            expect.objectContaining({
                dockerfileName: 'Dockerfile.deployer.static',
            })
        )
        expect(local.buildImage).not.toHaveBeenCalled()
    })

    it('keeps a compose build local and never asks the build server', async () => {
        const local = {
            buildImage: vi.fn(),
            buildCompose: vi.fn().mockResolvedValue(undefined),
        }
        const selector = remoteSelector(healthyRemote())
        const service = createService(
            local,
            undefined,
            undefined,
            undefined,
            selector
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-local-compose-')
        )
        writeFileSync(
            path.join(uploadDir, 'docker-compose.yml'),
            'services: {}\n',
            'utf8'
        )

        const image = await service.buildContainerizedArtifact({
            deploymentId: 'dep-local-compose',
            serviceId: 'svc-local-compose',
            builder: 'docker_compose',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-local-compose',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
        })

        expect(image).toBeNull()
        expect(local.buildCompose).toHaveBeenCalled()
        expect(selector.select).not.toHaveBeenCalled()
    })

    it('keeps a buildpack toolchain build local and never asks the build server', async () => {
        const local = { buildImage: vi.fn() }
        const selector = remoteSelector(healthyRemote())
        const buildpack = {
            builderType: 'buildpack',
            isAvailable: () => true,
            unavailableReason: () => '',
            build: vi.fn(() =>
                Effect.succeed({ image: 'deployer/svc-toolchain:dep' })
            ),
        }
        const service = createService(
            local,
            undefined,
            new BuilderRegistry.live([buildpack]),
            undefined,
            selector
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-local-toolchain-')
        )

        await service.buildContainerizedArtifact({
            deploymentId: 'dep-local-toolchain',
            serviceId: 'svc-local-toolchain',
            builder: 'buildpack',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-local-toolchain',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
        })

        expect(buildpack.build).toHaveBeenCalled()
        expect(selector.select).not.toHaveBeenCalled()
        expect(local.buildImage).not.toHaveBeenCalled()
    })

    it('releases the remote slot when the remote build fails', async () => {
        const local = { buildImage: vi.fn() }
        const remote = withEngine({
            buildImage: vi.fn().mockRejectedValue(new Error('layer failed')),
        })
        let released = 0
        let disposed = 0
        const selector = {
            select: vi.fn(() =>
                Effect.succeed({
                    mode: 'remote',
                    engine: remote,
                    serverName: 'builder-1',
                    release: Effect.sync(() => {
                        released += 1
                    }),
                    dispose: Effect.sync(() => {
                        disposed += 1
                    }),
                })
            ),
            inUse: vi.fn(() => 1),
        }
        const service = createService(
            local,
            undefined,
            undefined,
            undefined,
            selector
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-remote-failure-')
        )
        writeFileSync(
            path.join(uploadDir, 'Dockerfile'),
            'FROM scratch\n',
            'utf8'
        )

        const failure = await service.failure({
            deploymentId: 'dep-remote-failure',
            serviceId: 'svc-remote-failure',
            builder: 'dockerfile',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-remote-failure',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
        })

        expect(failure).toBeInstanceOf(Error)
        expect(released).toBe(1)
        expect(disposed).toBe(1)
    })

    it('sends a custom-command generated Dockerfile to the remote engine', async () => {
        const local = { buildImage: vi.fn() }
        const remote = withEngine({
            buildImage: vi.fn().mockResolvedValue(undefined),
        })
        const service = createService(
            local,
            undefined,
            undefined,
            undefined,
            remoteSelector(remote)
        )
        const uploadDir = mkdtempSync(
            path.join('/tmp', 'deployer-builder-remote-custom-')
        )

        await service.buildContainerizedArtifact({
            deploymentId: 'dep-remote-custom',
            serviceId: 'svc-remote-custom',
            builder: 'nixpacks',
            sourceCheckout: {
                provider: 'upload',
                uploadId: 'upload-remote-custom',
                uploadPath: uploadDir,
            },
            fallbackContainerImage: null,
            customCommands: {
                cli: { bun: true },
                buildCommand: 'bun install && bun run build',
                runCommand: 'bun run start',
            },
        })

        expect(remote.buildImage).toHaveBeenCalledWith(
            uploadDir,
            expect.stringContaining('deployer/'),
            expect.objectContaining({
                dockerfileName: 'Dockerfile.deployer.custom',
            })
        )
        expect(local.buildImage).not.toHaveBeenCalled()
    })
})

function healthyRemote() {
    return withEngine({
        buildImage: vi.fn().mockResolvedValue(undefined),
    })
}

describe('createImageTag', () => {
    it('never ends a tag component on a separator after slicing', () => {
        // The real shape: a UUID sliced at 24 can leave the trailing `-`.
        const tag = createImageTag({
            serviceId: '0f8fad5b-d9cb-469f-a165-70867728950e',
            deploymentId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
            builder: 'dockerfile',
        })

        expect(tag).toBe(
            'deployer/0f8fad5b-d9cb-469f-a165:7c9e6679-7425-40de-944b-e07fc1f9-dockerfile'
        )
        for (const part of tag.slice('deployer/'.length).split(/[:]/)) {
            expect(part).not.toMatch(/[-_.]$/)
        }
    })
})
