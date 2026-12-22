import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EffectHost } from '@deployer/nest-effect'

import { RuntimeAppGovernanceModule } from '../../../runtime-app/runtime-app-governance.module'

import {
    WorkloadCredentialRenewalScheduler,
    WORKLOAD_CREDENTIAL_RENEWAL_ACTOR,
    WORKLOAD_CREDENTIAL_RENEWAL_REASON,
    resolveWorkloadCredentialRenewalConfig,
} from './workload-credential-renewal.scheduler'
import {
    WorkloadTokenFileService,
    workloadTokenHostDirectory,
} from './workload-token-file.service'
import { WorkloadCredentialStoreError } from './workload-token.errors'

import type { WorkloadCredentialLifecycleProjection } from './workload-credential-lifecycle.policy'
import type {
    ListDueForRenewalInput,
    WorkloadCredentialLifecycleRepositoryShape,
} from './workload-credential-lifecycle.repository'
import type {
    RenewLifecycleWorkloadCredentialInput,
    RenewedLifecycleWorkloadCredential,
} from './workload-credential-lifecycle.service'




const NOW = 1_700_000_000_000
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'
const tempDirs: string[] = []

async function tempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'workload-renewal-'))
    tempDirs.push(dir)
    return dir
}

afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
        await rm(dir, { recursive: true, force: true })
    }
})

function projection(
    overrides: Partial<WorkloadCredentialLifecycleProjection> = {}
): WorkloadCredentialLifecycleProjection {
    return {
        credentialId: 'credential-1',
        tokenHash: 'a'.repeat(64),
        organizationId: 'org-1',
        projectId: 'project-1',
        workloadId: 'service-1:production',
        serviceId: 'service-1',
        deploymentId: 'deployment-1',
        environment: 'production',
        environmentId: ENVIRONMENT_ID,
        nodeId: 'node-a',
        targetNodeIds: ['node-a'],
        scopes: ['identity'],
        status: 'active',
        generation: 1,
        issuedAt: NOW - 60_000,
        expiresAt: NOW + 60_000,
        rotatedFrom: null,
        overlapExpiresAt: null,
        revokedAt: null,
        renewedAt: null,
        rotationReason: null,
        revokedBy: null,
        revokeReason: null,
        auditRequestId: null,
        ...overrides,
    }
}

const effectHost = {
    run: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(effect as Effect.Effect<A, E>),
} as never

function fakeRepository(
    rows: readonly WorkloadCredentialLifecycleProjection[],
    failure?: WorkloadCredentialStoreError
) {
    const listDueForRenewal = vi.fn(
        (
            input: ListDueForRenewalInput
        ): ReturnType<
            WorkloadCredentialLifecycleRepositoryShape['listDueForRenewal']
        > =>
            failure === undefined
                ? Effect.succeed(rows.slice(0, input.limit ?? 50))
                : Effect.fail(failure)
    )
    return {
        listDueForRenewal,
        repository: { listDueForRenewal } satisfies Pick<
            WorkloadCredentialLifecycleRepositoryShape,
            'listDueForRenewal'
        >,
    }
}

function runTick(
    scheduler: InstanceType<typeof WorkloadCredentialRenewalScheduler.live>,
    input?: { readonly nowMs?: number }
) {
    return Effect.runPromise(
        scheduler
            .tick(input)
            .pipe(Effect.provideService(EffectHost, effectHost))
    )
}

describe('resolveWorkloadCredentialRenewalConfig', () => {
    it('uses safe defaults and falls back on invalid env values', () => {
        expect(resolveWorkloadCredentialRenewalConfig({})).toEqual({
            enabled: true,
            intervalMs: 900_000,
            leadMs: 86_400_000,
            baseDir: '/var/lib/deployer/runtime-tokens',
            tokenFileUid: null,
            tokenFileGid: null,
        })
        expect(
            resolveWorkloadCredentialRenewalConfig({
                WORKLOAD_CREDENTIAL_RENEWAL_ENABLED: ' FALSE ',
                WORKLOAD_CREDENTIAL_RENEWAL_INTERVAL_MS: 'nope',
                WORKLOAD_CREDENTIAL_RENEWAL_LEAD_MS: '-5',
                WORKSPACE_DIR: '/workspace',
                NODE_AGENT_SOCKET_UID: '1000',
                NODE_AGENT_SOCKET_GID: 'bad',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 900_000,
            leadMs: 86_400_000,
            baseDir: '/workspace/runtime-tokens',
            tokenFileUid: 1000,
            tokenFileGid: null,
        })
        expect(
            resolveWorkloadCredentialRenewalConfig({
                DEPLOYER_RUNTIME_TOKEN_DIR: '/tokens',
                WORKLOAD_CREDENTIAL_RENEWAL_INTERVAL_MS: '1000',
                WORKLOAD_CREDENTIAL_RENEWAL_LEAD_MS: '2000',
                NODE_AGENT_SOCKET_UID: '1001',
                NODE_AGENT_SOCKET_GID: '1001',
            })
        ).toMatchObject({
            enabled: true,
            intervalMs: 1000,
            leadMs: 2000,
            baseDir: '/tokens',
            tokenFileUid: 1001,
            tokenFileGid: 1001,
        })
    })
})

describe('WorkloadCredentialRenewalScheduler tick', () => {
    it('lists due credentials, renews each and writes the rotated token file', async () => {
        const baseDir = await tempDir()
        const first = projection({
            credentialId: 'credential-1',
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
        })
        const second = projection({
            credentialId: 'credential-2',
            deploymentId: 'deployment-2',
            serviceId: 'service-2',
        })
        const firstDir = workloadTokenHostDirectory({
            baseDir,
            deploymentId: first.deploymentId,
            serviceId: first.serviceId,
        })
        const secondDir = workloadTokenHostDirectory({
            baseDir,
            deploymentId: second.deploymentId,
            serviceId: second.serviceId,
        })
        await new WorkloadTokenFileService({
            path: join(firstDir, 'token'),
        }).write({ token: 'old-token', generation: 1, rotatePrevious: true })

        const { repository, listDueForRenewal } = fakeRepository([
            first,
            second,
        ])
        const renewCredential = vi.fn(
            (
                input: RenewLifecycleWorkloadCredentialInput
            ): Promise<RenewedLifecycleWorkloadCredential> => {
                const current =
                    input.credentialId === 'credential-1' ? first : second
                return Promise.resolve({
                    token: `new-token-${input.credentialId}`,
                    credential: {
                        ...current,
                        credentialId: `renewed-${input.credentialId}`,
                        generation: 2,
                        renewedAt: NOW,
                    },
                    priorCredential: current,
                    snapshots: [],
                })
            }
        )
        const scheduler = new WorkloadCredentialRenewalScheduler.live({
            env: {
                DEPLOYER_RUNTIME_TOKEN_DIR: baseDir,
                WORKLOAD_CREDENTIAL_RENEWAL_LEAD_MS: '120000',
                NODE_AGENT_SOCKET_UID: '',
                NODE_AGENT_SOCKET_GID: '',
            },
            now: () => NOW,
            repository,
            createLifecycle: () => ({ renewCredential }),
        })

        const result = await runTick(scheduler)

        expect(listDueForRenewal).toHaveBeenCalledWith({
            nowMs: NOW,
            leadMs: 120_000,
            limit: 50,
        })
        expect(renewCredential).toHaveBeenCalledTimes(2)
        expect(renewCredential).toHaveBeenCalledWith({
            credentialId: 'credential-1',
            actor: WORKLOAD_CREDENTIAL_RENEWAL_ACTOR,
            reason: WORKLOAD_CREDENTIAL_RENEWAL_REASON,
            auditRequestId: expect.any(String),
        })
        expect(result).toMatchObject({
            nowMs: NOW,
            due: 2,
            renewed: 2,
            failures: [],
        })

        const firstPath = join(firstDir, 'token')
        const firstFile = new WorkloadTokenFileService({ path: firstPath })
        await expect(firstFile.read()).resolves.toMatchObject({
            token: 'new-token-credential-1',
            previousToken: 'old-token',
            metadata: { generation: 2 },
        })
        expect((await stat(firstPath)).mode & 0o777).toBe(0o400)
        const secondPath = join(secondDir, 'token')
        expect(await readFile(secondPath, 'utf8')).toBe(
            'new-token-credential-2'
        )
        expect((await stat(secondPath)).mode & 0o777).toBe(0o400)
    })

    it('logs a per-credential failure and still renews the remaining credentials', async () => {
        const baseDir = await tempDir()
        const failing = projection({
            credentialId: 'credential-fail',
            deploymentId: 'deployment-fail',
            serviceId: 'service-fail',
        })
        const healthy = projection({
            credentialId: 'credential-ok',
            deploymentId: 'deployment-ok',
            serviceId: 'service-ok',
        })
        const { repository } = fakeRepository([failing, healthy])
        const renewCredential = vi.fn(
            (
                input: RenewLifecycleWorkloadCredentialInput
            ): Promise<RenewedLifecycleWorkloadCredential> => {
                if (input.credentialId === failing.credentialId) {
                    return Promise.reject(
                        new WorkloadCredentialStoreError({
                            operation: 'rotate',
                            reason: 'database unavailable',
                        })
                    )
                }
                return Promise.resolve({
                    token: 'token-ok',
                    credential: {
                        ...healthy,
                        credentialId: 'renewed-ok',
                        generation: 2,
                        renewedAt: NOW,
                    },
                    priorCredential: healthy,
                    snapshots: [],
                })
            }
        )
        const scheduler = new WorkloadCredentialRenewalScheduler.live({
            env: { DEPLOYER_RUNTIME_TOKEN_DIR: baseDir },
            now: () => NOW,
            repository,
            createLifecycle: () => ({ renewCredential }),
        })

        const result = await runTick(scheduler)

        expect(result).toMatchObject({
            due: 2,
            renewed: 1,
            failures: [
                {
                    credentialId: 'credential-fail',
                    reason: expect.stringContaining('database unavailable'),
                },
            ],
        })
        const healthyPath = join(
            workloadTokenHostDirectory({
                baseDir,
                deploymentId: healthy.deploymentId,
                serviceId: healthy.serviceId,
            }),
            'token'
        )
        expect(await readFile(healthyPath, 'utf8')).toBe('token-ok')
        await expect(
            stat(
                join(
                    workloadTokenHostDirectory({
                        baseDir,
                        deploymentId: failing.deploymentId,
                        serviceId: failing.serviceId,
                    }),
                    'token'
                )
            )
        ).rejects.toThrow()
    })

    it('never throws when listing due credentials fails', async () => {
        const { repository } = fakeRepository(
            [],
            new WorkloadCredentialStoreError({
                operation: 'listDueForRenewal',
                reason: 'database unavailable',
            })
        )
        const scheduler = new WorkloadCredentialRenewalScheduler.live({
            env: {},
            now: () => NOW,
            repository,
        })

        await expect(runTick(scheduler)).resolves.toEqual({
            nowMs: NOW,
            due: 0,
            renewed: 0,
            failures: [],
        })
    })
})

describe('WorkloadCredentialRenewalScheduler run', () => {
    it('returns immediately without ticking when disabled', async () => {
        const { repository, listDueForRenewal } = fakeRepository([])
        const scheduler = new WorkloadCredentialRenewalScheduler.live({
            env: { WORKLOAD_CREDENTIAL_RENEWAL_ENABLED: 'false' },
            repository,
        })

        await expect(
            Effect.runPromise(
                scheduler
                    .run()
                    .pipe(Effect.provideService(EffectHost, effectHost))
            )
        ).resolves.toBeUndefined()
        expect(listDueForRenewal).not.toHaveBeenCalled()
    })
})

describe('RuntimeAppGovernanceModule renewal scheduler wiring', () => {
    it('registers the scheduler provider and service lifecycle', () => {
        const providers =
            (Reflect.getMetadata('providers', RuntimeAppGovernanceModule) as
                | readonly {
                      readonly provide?: unknown
                      readonly useClass?: unknown
                  }[]
                | undefined) ?? []
        const schedulerProvider = providers.find(
            (provider) =>
                provider.provide === WorkloadCredentialRenewalScheduler
        )
        expect(schedulerProvider?.useClass).toBe(
            WorkloadCredentialRenewalScheduler.live
        )
        expect(
            providers.some(
                (provider) =>
                    provider.provide ===
                    Symbol.for(
                        'effect-lifecycle:runtime/WorkloadCredentialRenewalScheduler'
                    )
            )
        ).toBe(true)
    })
})
