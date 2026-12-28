import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    buildLocalManifest,
    toComposeRelease,
    type ReleaseManifest,
    type ReleaseResolution,
} from '@deployer/release'

import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { OrchestratorClient } from '../clients/orchestrator-client'

import { BackupGate } from './backup-gate'
import { ComposeStack } from './compose-stack'
import { LifecycleService } from './lifecycle.service'
import { ReleaseService } from './release.service'

import type { CommandResult } from '../../runtime/output-errors/cli-output'

const manifests: string[] = []

afterEach(() => {
    for (const path of manifests.splice(0)) {
        rmSync(path, { recursive: true, force: true })
    }
})

function stateDir(): string {
    const path = mkdtempSync(join(tmpdir(), 'deployer-upgrade-test-'))
    manifests.push(path)
    return path
}

function resolution(): ReleaseResolution {
    return manifestResolution(buildLocalManifest({ releaseVersion: '2.0.0' }))
}

function manifestResolution(manifest: ReleaseManifest): ReleaseResolution {
    return {
        source: 'local-build',
        environment: 'local',
        manifest,
        manifestOrigin: 'local',
        images: manifest.images,
        warnings: [],
        compose: toComposeRelease(manifest.images, {
            source: 'local-build',
            releaseVersion: manifest.release.version,
        }),
    }
}

/** health ships its own version; identity leaves it to the release version. */
function perServiceResolution(): ReleaseResolution {
    const manifest = buildLocalManifest({ releaseVersion: '2.0.0' })
    manifest.images.health = { ...manifest.images.health, version: '2.1.0' }
    delete manifest.images.identity.version
    return manifestResolution(manifest)
}

const previousConfig = JSON.stringify({
    services: {
        'svc-orchestrator': {
            image: 'deployer-svc-orchestrator:old',
            environment: {
                DEPLOYER_BFF_IMAGE: 'deployer-svc-bff:old',
                DEPLOYER_SVC_HEALTH_IMAGE: 'deployer-svc-health:old',
                DEPLOYER_RELEASE_VERSION: '1.0.0',
                DEPLOYER_IMAGE_SOURCE: 'local-build',
                DEPLOYER_BFF_VERSION: '1.0.1',
                DEPLOYER_SVC_HEALTH_VERSION: '1.0.3',
            },
        },
    },
})

function makeLifecycle(
    options: {
        mode?: 'compose' | 'swarm'
        apply?: 'succeeded' | 'failed'
        resolution?: ReleaseResolution
    } = {}
) {
    const dataPath = stateDir()
    const up = vi.fn(
        (_input: {
            readonly services: readonly string[]
            readonly env?: Readonly<Record<string, string>>
        }) => Effect.succeed({ project: 'test', services: [], output: '' })
    )
    const compose = {
        projectName: 'test',
        composeFile: '',
        managed: true,
        up,
        down: vi.fn(() =>
            Effect.succeed({ project: 'test', services: [], output: '' })
        ),
        build: vi.fn(() =>
            Effect.succeed({ project: 'test', services: [], output: '' })
        ),
        buildImage: vi.fn(() =>
            Effect.succeed({ project: 'test', services: [], output: '' })
        ),
        pullImages: vi.fn(() =>
            Effect.succeed({ project: 'test', services: [], output: '' })
        ),
        tagImage: vi.fn(() =>
            Effect.succeed({ project: 'test', services: [], output: '' })
        ),
        ps: vi.fn(() => Effect.succeed([])),
        config: vi.fn(() => Effect.succeed(previousConfig)),
    }

    const status = vi.fn(() =>
        Effect.succeed({
            mode: options.mode ?? ('swarm' as const),
            phase: 'running' as const,
            setupState: 'setup_done',
        })
    )
    const apply = vi.fn(() =>
        Effect.succeed({
            status: options.apply ?? ('succeeded' as const),
            currentVersion: '1.0.0',
            targetVersion: '2.0.0',
            operationId: 'op-1',
            detail: null,
        })
    )
    const orchestrator = {
        status,
        boot: vi.fn(() =>
            Effect.succeed({
                mode: options.mode ?? ('swarm' as const),
                phase: 'running' as const,
                setupState: 'setup_done',
            })
        ),
        upgradeStatus: vi.fn(() =>
            Effect.succeed({
                status: 'succeeded' as const,
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                operationId: 'op-1',
                detail: null,
            })
        ),
        upgradePlan: vi.fn(
            (_input: {
                readonly images?: readonly {
                    readonly key: string
                    readonly ref: string
                    readonly version?: string
                }[]
            }) =>
                Effect.succeed({
                    planId: 'plan-1',
                    currentVersion: '1.0.0',
                    targetVersion: '2.0.0',
                    imageSource: 'local-build' as const,
                    images: [],
                })
        ),
        upgradeBegin: vi.fn(() =>
            Effect.succeed({
                status: 'backup_verified' as const,
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                operationId: 'op-1',
                detail: null,
            })
        ),
        upgradeApply: apply,
        upgradeRollback: vi.fn(() =>
            Effect.succeed({
                status: 'rolled_back' as const,
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                operationId: 'op-1',
                detail: null,
            })
        ),
    }
    const backup = {
        run: vi.fn(() => Effect.succeed({ path: '/backups/pre-upgrade' })),
    }
    const release = {
        resolve: vi.fn(() => Effect.succeed(options.resolution ?? resolution())),
    }
    const mode = {
        environment: 'local' as const,
        imageSource: 'local-build' as const,
        origin: 'env' as const,
        endpoints: {
            bffUrl: 'http://127.0.0.1:3007',
            orchestratorUrl: 'http://127.0.0.1:3100',
            setupUiUrl: 'http://setup.test',
        },
        timeouts: { bffMs: 1000, orchestratorMs: 1000 },
        release: {
            allowLocalBuild: true,
            allowTagDeploy: false,
        },
        dataPath,
        apply: vi.fn(),
        report: vi.fn(),
    }

    const run = <A>(
        effect: Effect.Effect<
            A,
            unknown,
            | ComposeStack
            | OrchestratorClient
            | DeploymentMode
            | BackupGate
            | ReleaseService
        >
    ): Promise<A> =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ComposeStack,
                    compose as unknown as ComposeStack['Service']
                ),
                Effect.provideService(
                    OrchestratorClient,
                    orchestrator as unknown as OrchestratorClient['Service']
                ),
                Effect.provideService(
                    BackupGate,
                    backup as unknown as BackupGate['Service']
                ),
                Effect.provideService(
                    ReleaseService,
                    release as unknown as ReleaseService['Service']
                ),
                Effect.provideService(
                    DeploymentMode,
                    mode as unknown as DeploymentMode['Service']
                )
            )
        )

    return { run, dataPath, up, compose, orchestrator, backup, release }
}

function lifecycle() {
    return new LifecycleService.live()
}

describe('LifecycleService.upgrade', () => {
    it('resolves, verifies, replaces and stamps a release', async () => {
        const { run, dataPath, up, orchestrator, backup } = makeLifecycle()
        const result = (await run(
            lifecycle().upgrade({ targetVersion: '2.0.0' })
        )) as CommandResult<{ status: string }>

        expect(result.exitCode).toBeUndefined()
        expect(result.data.status).toBe('succeeded')
        expect(backup.run).toHaveBeenCalledOnce()
        expect(orchestrator.upgradePlan).toHaveBeenCalledOnce()
        expect(orchestrator.upgradeBegin).toHaveBeenCalledWith({
            planId: 'plan-1',
            backupVerified: true,
        })
        const replaceCall = up.mock.calls.at(-1)?.[0] as
            { services: string[]; env: Record<string, string> } | undefined
        expect(replaceCall?.services).toEqual(['svc-orchestrator'])
        expect(replaceCall?.env.DEPLOYER_RELEASE_VERSION).toBe('2.0.0')
        expect(orchestrator.upgradeApply).toHaveBeenCalledWith({
            operationId: 'op-1',
        })

        const persisted = JSON.parse(
            readFileSync(join(dataPath, 'release.json'), 'utf8')
        ) as { version: string }
        expect(persisted.version).toBe('2.0.0')
    })

    it('sends each image’s own manifest version, defaulting to the release', async () => {
        const { run, orchestrator } = makeLifecycle({
            resolution: perServiceResolution(),
        })
        await run(lifecycle().upgrade({ targetVersion: '2.0.0' }))

        const planInput = orchestrator.upgradePlan.mock.calls.at(-1)?.[0]
        const versions = new Map(
            (planInput?.images ?? []).map((image) => [image.key, image.version])
        )
        expect(versions.get('health')).toBe('2.1.0')
        expect(versions.get('health')).not.toBe('2.0.0')
        expect(versions.get('identity')).toBe('2.0.0')
        expect(versions.get('bff')).toBe('2.0.0')
        expect(planInput?.images?.length).toBe(
            Object.keys(perServiceResolution().images).length
        )
    })

    it('restores the previous images when apply fails', async () => {
        const { run, compose, orchestrator } = makeLifecycle({
            apply: 'failed',
        })
        const result = (await run(
            lifecycle().upgrade({ targetVersion: '2.0.0' })
        )) as CommandResult<{ status: string }>

        expect(result.exitCode).toBe(4)
        expect(result.data.status).toBe('failed')
        expect(orchestrator.upgradeRollback).toHaveBeenCalledWith({
            operationId: 'op-1',
        })
        const rollbackCall = compose.up.mock.calls.at(-1)?.[0] as
            { services: string[]; env: Record<string, string> } | undefined
        expect(rollbackCall?.services).toEqual(['svc-orchestrator'])
        expect(rollbackCall?.env.DEPLOYER_RELEASE_VERSION).toBe('1.0.0')
        expect(rollbackCall?.env.DEPLOYER_BFF_VERSION).toBe('1.0.1')
        expect(rollbackCall?.env.DEPLOYER_SVC_HEALTH_VERSION).toBe('1.0.3')
    })

    it('refuses a Compose-owned stack before taking a backup', async () => {
        const { run, backup, release } = makeLifecycle({ mode: 'compose' })
        await expect(
            run(lifecycle().upgrade({ targetVersion: '2.0.0' }))
        ).rejects.toMatchObject({ code: 'UPGRADE_COMPOSE_OWNED', exitCode: 1 })
        expect(backup.run).not.toHaveBeenCalled()
        expect(release.resolve).not.toHaveBeenCalled()
    })

    it('reuses the persisted release env on a later start', async () => {
        const { run, up } = makeLifecycle()
        await run(lifecycle().upgrade({ targetVersion: '2.0.0' }))
        up.mockClear()

        await run(lifecycle().start())
        const startCall = up.mock.calls.at(-1)?.[0] as
            { services: string[]; env?: Record<string, string> } | undefined
        expect(startCall?.services).toEqual(['svc-orchestrator'])
        expect(startCall?.env?.DEPLOYER_RELEASE_VERSION).toBe('2.0.0')
    })

    it('checks the release without mutating anything', async () => {
        const { run, compose, backup, orchestrator } = makeLifecycle()
        const result = (await run(
            lifecycle().check({ targetVersion: '2.0.0' })
        )) as CommandResult<{ status: string }>

        expect(result.data.status).toBe('upgrade-available')
        expect(backup.run).not.toHaveBeenCalled()
        expect(compose.up).not.toHaveBeenCalled()
        expect(orchestrator.upgradeApply).not.toHaveBeenCalled()
    })
})
