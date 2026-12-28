import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DeploymentProviderBuilderRunnerStateMachineService } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'

import {
    DatabasePort,
    PlatformDatabasePort,
} from '@deployer/shared/core/modules/database/storage'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import { BuildServerSelector } from '../../build-servers/build-server.selector'
import { BuildServerConfigStore } from '../../build-servers/build-server.store'
import { BitbucketCredentials } from '../../providers/code/bitbucket/services/bitbucket-credentials.service'
import { GiteaCredentials } from '../../providers/code/gitea/services/gitea-credentials.service'
import { GithubCredentials } from '../../providers/code/github/services/github-credentials.service'
import { GitlabCredentials } from '../../providers/code/gitlab/services/gitlab-credentials.service'
import { RegistryCredentials } from '../../runners/registry-credentials.service'

import { BuilderRegistry } from './builder-registry/builder-registry.service'
import { BuilderGitPort, BuilderStateMachinePort } from './builders.ports'
import {
    DeploymentArtifactBuilder,
    type BuildArtifactInput,
} from './deployment-artifact-builder/deployment-artifact-builder.service'

import type { BuilderStrategy } from './base/builder-strategy.interface'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const ATTEMPT_ID = '44444444-4444-4444-8444-444444444444'
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'unavailable'])

const peer = {
    call: () =>
        Effect.succeed({
            services: [
                {
                    id: SERVICE_ID,
                    projectId: PROJECT_ID,
                    builderConfig: null,
                },
            ],
        }),
} as never

type Recorded = {
    inserted: { table: unknown; values: unknown }[]
    sets: Record<string, unknown>[]
}

/** The chainable Drizzle stand-in the ledger writes through. */
function recordingDb(record: Recorded) {
    let mode: 'select' | 'insert' | 'update' = 'select'
    const startedAt = new Date('2026-12-13T10:00:00.000Z')
    const chain = {
        select: () => {
            mode = 'select'
            return chain
        },
        from: () => chain,
        where: () => chain,
        limit: () =>
            Effect.succeed([{ projectId: PROJECT_ID, builderConfig: null }]),
        insert: () => {
            mode = 'insert'
            return chain
        },
        values: (values: unknown) => {
            record.inserted.push({ table: undefined, values })
            return chain
        },
        onConflictDoNothing: () => chain,
        update: () => {
            mode = 'update'
            return chain
        },
        set: (values: Record<string, unknown>) => {
            record.sets.push(values)
            return chain
        },
        returning: () => {
            const last = record.sets.at(-1)
            if (mode === 'update' && last?.state === 'running') {
                return Effect.succeed([
                    { id: ATTEMPT_ID, state: 'running', startedAt },
                ])
            }
            if (mode === 'update') return Effect.succeed([{ id: ATTEMPT_ID }])
            if (mode === 'insert') {
                return Effect.succeed([
                    { id: ATTEMPT_ID, state: 'queued', startedAt: null },
                ])
            }
            return Effect.succeed([])
        },
    }
    return chain
}

function provideAll<A, E>(
    effect: Effect.Effect<A, E, unknown>,
    strategy: BuilderStrategy,
    db: ReturnType<typeof recordingDb>
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(BuilderGitPort, {} as never),
        Effect.provideService(
            BuilderStateMachinePort,
            DeploymentProviderBuilderRunnerStateMachineService.live
        ),
        Effect.provideService(
            BuilderRegistry,
            new BuilderRegistry.live([strategy])
        ),
        Effect.provideService(RegistryCredentials, {
            list: () => Effect.succeed([]),
            authForImage: () => Effect.succeed(null),
        } as never),
        Effect.provideService(BuildServerSelector, {
            select: () =>
                Effect.succeed({ mode: 'local', reason: 'test: local' }),
            inUse: () => 0,
        } as never),
        Effect.provideService(BuildServerConfigStore, {} as never),
        Effect.provideService(DatabasePort, { db: db as never }),
        Effect.provideService(PlatformDatabasePort, {} as never),
        Effect.provideService(GitlabCredentials, {
            forRepository: () => Effect.succeed(null),
        } as never),
        Effect.provideService(GiteaCredentials, {
            forRepository: () => Effect.succeed(null),
        } as never),
        Effect.provideService(BitbucketCredentials, {
            forRepository: () => Effect.succeed(null),
        } as never),
        Effect.provideService(GithubCredentials, {
            forService: () => Effect.succeed(null),
        } as never)
    ) as Effect.Effect<A, E>
}

function uploadContext(files: Readonly<Record<string, string>>): string {
    const directory = mkdtempSync(path.join(tmpdir(), 'deployer-attempt-'))
    for (const [name, content] of Object.entries(files)) {
        writeFileSync(path.join(directory, name), content)
    }
    return directory
}

function input(
    builderKind: BuildArtifactInput['builder'],
    uploadPath: string,
    extra: Partial<BuildArtifactInput> = {}
): BuildArtifactInput {
    return {
        deploymentId: DEPLOYMENT_ID,
        serviceId: SERVICE_ID,
        builder: builderKind,
        sourceCheckout: {
            provider: 'upload',
            uploadId: 'upload-1',
            uploadPath,
        },
        fallbackContainerImage: null,
        ...extra,
    }
}

describe('DeploymentArtifactBuilder — attempt ledger (C05)', () => {
    it('records an unavailable builder as a typed refusal at detect, with the install hint', async () => {
        const record: Recorded = { inserted: [], sets: [] }
        const db = recordingDb(record)
        const strategy: BuilderStrategy = {
            builderType: 'nixpacks',
            isAvailable: () => false,
            unavailableReason: () =>
                'nixpacks is not installed on this node; install nixpacks (https://nixpacks.com) or set DEPLOYER_NIXPACKS_BIN to its path',
            build: () => Effect.die(new Error('must not run')),
        }
        const directory = uploadContext({ 'package.json': '{}' })

        const error = await Effect.runPromise(
            Effect.flip(
                provideAll(
                    new DeploymentArtifactBuilder.live(peer).buildContainerizedArtifact(
                        input('nixpacks', directory)
                    ),
                    strategy,
                    db
                )
            )
        )

        expect(error).toMatchObject({
            reason: expect.stringMatching(
                /install nixpacks.*Install the tool named above/
            ),
        })
        const terminal = terminalSet(record)
        expect(terminal).toMatchObject({
            state: 'unavailable',
            failureStage: 'detect',
            failureExitCode: null,
        })
        expect(String(terminal.failureReason)).toContain('install nixpacks')
        expect(record.inserted[0]?.values).toMatchObject({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            projectId: PROJECT_ID,
            builder: 'nixpacks',
            builderRequested: 'nixpacks',
            state: 'queued',
        })
    })

    it('records a failed build with its stage, real exit code and redacted tail', async () => {
        const record: Recorded = { inserted: [], sets: [] }
        const db = recordingDb(record)
        const progress = vi.fn()
        const strategy: BuilderStrategy = {
            builderType: 'dockerfile',
            isAvailable: () => true,
            unavailableReason: () => '',
            build: (context) =>
                Effect.gen(function* () {
                    context.onProgressLine?.('starting build')
                    context.onProgressLine?.(
                        'deploying with super-secret-value'
                    )
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'docker build exited with code 23: boom',
                        })
                    )
                }),
        }
        const directory = uploadContext({ Dockerfile: 'FROM scratch' })

        await expect(
            Effect.runPromise(
                Effect.flip(
                    provideAll(
                        new DeploymentArtifactBuilder.live(peer).buildContainerizedArtifact(
                            input('dockerfile', directory, {
                                buildSecrets: {
                                    DEPLOY_TOKEN: 'super-secret-value',
                                },
                                onProgressLine: progress,
                            })
                        ),
                        strategy,
                        db
                    )
                )
            )
        ).resolves.toMatchObject({
            reason: 'docker build exited with code 23: boom',
        })

        const terminal = terminalSet(record)
        expect(terminal).toMatchObject({
            state: 'failed',
            failureStage: 'build',
            failureExitCode: 23,
            failureReason: 'docker build exited with code 23: boom',
        })
        const tail = String(terminal.failureLogTail)
        expect(tail).toContain('starting build')
        expect(tail).toContain('deploying with')
        expect(tail).not.toContain('super-secret-value')
        // The deployment's own log seam still received the raw line; redaction
        // is the attempt pipeline's job, not the caller's.
        expect(progress).toHaveBeenCalledWith(
            'deploying with super-secret-value'
        )
    })

    // B3 — the canonical SBOM mapping is strict: `generated` only when a real
    // generator document is present to store. A `generated` claim whose
    // document was lost records `unavailable` + the manual command instead.
    it.each([
        ['generated-without-document', null, 'unavailable'],
        ['generated-with-document', { spdx: 'doc' }, 'generated'],
    ] as const)(
        'records %s through the canonical mapping (sbomStatus=%s)',
        async (_name, document, expectedStatus) => {
            const record: Recorded = { inserted: [], sets: [] }
            const db = recordingDb(record)
            const image = `deployer/svc@sha256:${'a'.repeat(64)}`
            const strategy: BuilderStrategy = {
                builderType: 'dockerfile',
                isAvailable: () => true,
                unavailableReason: () => '',
                build: (context) =>
                    Effect.sync(() => {
                        context.onEvidence?.({
                            sbom: {
                                status: 'generated',
                                format: 'spdx-json',
                                digest: `sha256:${'b'.repeat(64)}`,
                                generator: 'syft',
                                packageCount: 3,
                                reason: 'syft could not read some packages',
                            },
                            cosign: null,
                            document,
                        })
                        return { image }
                    }),
            }
            const directory = uploadContext({ Dockerfile: 'FROM scratch' })

            const result = await Effect.runPromise(
                provideAll(
                    new DeploymentArtifactBuilder.live(peer).buildContainerizedArtifact(
                        input('dockerfile', directory)
                    ),
                    strategy,
                    db
                )
            )
            expect(result).toBe(image)

            const artifact = record.inserted
                .map((entry) => entry.values as Record<string, unknown>)
                .find((values) => 'sbomStatus' in values)
            expect(artifact).toBeDefined()
            expect(artifact).toMatchObject({
                sbomStatus: expectedStatus,
                sbomGenerator: expectedStatus === 'generated' ? 'syft' : null,
                sbomDocument: document,
                sbomManualCommand:
                    expectedStatus === 'generated'
                        ? null
                        : expect.stringContaining('syft'),
                // The generator's own reason is preserved either way.
                sbomReason: 'syft could not read some packages',
            })
        }
    )
})

function terminalSet(record: Recorded): Record<string, unknown> {
    const terminal = record.sets.find((set) => TERMINAL.has(String(set.state)))
    if (terminal === undefined) {
        throw new Error('no terminal attempt write was recorded')
    }
    return terminal
}
