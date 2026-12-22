import { Cause, Effect, Exit, Option } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    projectSnapshotDiffInputSchema,
    projectSnapshotListInputSchema,
    projectSnapshotRestoreInputSchema,
    projectTimeMachineContract,
} from '@deployer/project-contracts/modules/config-history'
import type {
    ProjectConfigRestorePointRow,
    ProjectConfigSnapshotRow,
} from '@deployer/schema/global/project/project-snapshot'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { ActivityStore } from '@/modules/activity/repositories/activity.repository'
import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { ProjectStore } from '@/modules/project/repositories/project.repository'


import { ProjectDb } from '@project/core/database/project-db'

import { projectSnapshotRedactedPaths } from '../domain/project-snapshot'
import {
    ProjectSnapshotNotFound,
    ProjectRestoreConflict,
    ProjectRestoreUnconfirmed,
} from '../domain/project-time-machine.errors'
import { ProjectSnapshotRestorePort } from '../repositories/project-snapshot-restore.repository'
import {
    ProjectSnapshotStore,
    type ProjectSnapshotStoreShape,
} from '../repositories/project-snapshot.repository'

import { ProjectTimeMachineService } from './project-time-machine.service'

import type {
    ProjectSnapshotDocument,
    ProjectSnapshotSourceData,
} from '../domain/project-snapshot'
import type {
    ProjectSnapshotRestoreInput,
    ProjectSnapshotRestoreOutcome,
    ProjectSnapshotRestorePortShape,
} from '../repositories/project-snapshot-restore.repository'


const ORG = 'org-a'
const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const OWNER_ID = 'owner-1'

const clone = <T>(value: T): T => structuredClone(value)

function liveSource(): ProjectSnapshotSourceData {
    return {
        project: {
            id: PROJECT_ID,
            organizationId: ORG,
            name: 'Acme',
            description: 'Old project',
            baseDomain: 'acme.example.com',
            network: null,
            settings: null,
            ownerId: OWNER_ID,
            planId: 'free',
            metadata: null,
            createdAt: new Date('2026-12-01T00:00:00Z'),
            updatedAt: new Date('2026-12-01T00:00:00Z'),
        },
        groups: [
            {
                id: 'g-root',
                organizationId: ORG,
                parentId: null,
                ownerId: OWNER_ID,
                name: 'Acme',
                slug: 'acme',
                description: null,
                projectId: PROJECT_ID,
                reserved: false,
                version: 1,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        groupSettings: [],
        groupDependencies: [],
        environments: [
            {
                id: 'env-1',
                organizationId: ORG,
                projectId: PROJECT_ID,
                name: 'production',
                slug: 'production',
                description: 'Prod',
                type: 'production',
                kind: 'stable',
                rules: null,
                trigger: null,
                isActive: true,
                domainConfig: null,
                networkConfig: null,
                deploymentConfig: null,
                resourceLimits: null,
                previewSettings: { autoCleanupEnabled: true },
                metadata: null,
                status: 'done',
                createdBy: OWNER_ID,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        serviceEnvironments: [],
        environmentVariables: [
            {
                id: 'var-1',
                organizationId: ORG,
                environmentId: 'env-1',
                serviceId: null,
                key: 'PUBLIC_FLAG',
                value: 'on',
                isSecret: false,
                previewValue: null,
                isPreview: false,
                description: null,
                category: null,
                isDynamic: false,
                template: null,
                resolutionStatus: 'resolved',
                resolvedValue: null,
                resolutionError: null,
                lastResolved: null,
                secretVersion: 1,
                previousValue: null,
                previousVersion: null,
                rotatedAt: null,
                references: [],
                createdBy: OWNER_ID,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
            {
                id: 'var-secret',
                organizationId: ORG,
                environmentId: 'env-1',
                serviceId: null,
                key: 'DB_PASSWORD',
                value: 'db-live-secret',
                isSecret: true,
                previewValue: 'preview-live-secret',
                isPreview: true,
                description: null,
                category: null,
                isDynamic: false,
                template: null,
                resolutionStatus: 'resolved',
                resolvedValue: null,
                resolutionError: null,
                lastResolved: null,
                secretVersion: 1,
                previousValue: null,
                previousVersion: null,
                rotatedAt: null,
                references: [],
                createdBy: OWNER_ID,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        services: [
            {
                id: 'svc-1',
                organizationId: ORG,
                projectId: PROJECT_ID,
                groupId: 'g-root',
                name: 'api',
                description: 'API',
                type: 'application',
                providerId: 'github',
                providerConfig: { repository: 'acme/api' },
                builderId: 'dockerfile',
                builderConfig: { dockerfile: 'Dockerfile' },
                port: 3000,
                processes: null,
                portMappings: null,
                sidecars: null,
                configFiles: null,
                environmentVariables: {
                    API_KEY: 'svc-live-secret',
                    PUBLIC: 'old',
                },
                secretEnvironmentVariables: ['API_KEY'],
                environmentVariableScopes: null,
                environmentVariablesAudit: null,
                resourceLimits: null,
                replicas: 1,
                restartPolicy: null,
                healthCheckPath: '/health',
                healthCheckInterval: 30,
                healthCheckTimeout: 10,
                healthCheckRetries: 3,
                healthCheckMethod: 'GET',
                healthCheckScheme: 'http',
                healthCheckHost: '127.0.0.1',
                healthCheckPort: null,
                healthCheckStartPeriod: 0,
                healthCheckExpectedStatus: null,
                healthCheckExpectedText: null,
                healthCheckCommand: null,
                deploymentRetention: null,
                traefikConfig: null,
                customDomains: null,
                network: null,
                implementsContract: null,
                preview: { backendResolution: { mode: 'shared' } },
                isActive: true,
                state: 'active',
                revision: 1,
                setup: null,
                createdBy: OWNER_ID,
                metadata: null,
                parentId: null,
                parentPath: null,
                depth: 0,
                deployHookTokenHash: null,
                deployHookTokenPrefix: null,
                deployHookRotatedAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
            },
        ],
        serviceDependencies: [],
        serviceReleasePolicies: [],
        serviceSettings: [],
        projectDomains: [],
        serviceDomainMappings: [],
    } as unknown as ProjectSnapshotSourceData
}

type WorldOptions = {
    /** Simulates a leaky project-access layer; the store must still scope by org. */
    accessProjectFromAnyOrg?: boolean
    restore?: (
        input: ProjectSnapshotRestoreInput,
        state: WorldState
    ) => Effect.Effect<
        ProjectSnapshotRestoreOutcome,
        | ProjectRestoreConflict
        | ProjectRestoreUnconfirmed
        | ProjectSnapshotNotFound
    >
}

type WorldState = {
    source: ReturnType<typeof liveSource>
    original: ReturnType<typeof liveSource>
    snapshots: ProjectConfigSnapshotRow[]
    restorePoints: ProjectConfigRestorePointRow[]
}

function world(options: WorldOptions = {}) {
    const state: WorldState = {
        source: liveSource(),
        original: liveSource(),
        snapshots: [],
        restorePoints: [],
    }
    let clock = 0
    const nextDate = () =>
        new Date(Date.parse('2026-12-16T10:00:00.000Z') + clock++ * 60_000)

    const store = {
        sourceForProject: vi.fn((org: string, projectId: string) =>
            Effect.succeed(
                org === ORG && projectId === PROJECT_ID ? state.source : null
            )
        ),
        insertSnapshot: vi.fn(
            (input: {
                organizationId: string
                projectId: string
                capturedAt: Date
                source: ProjectConfigSnapshotRow['source']
                snapshot: ProjectSnapshotDocument
                snapshotHash: string
                parentSnapshotId: string | null
                actorId: string | null
                note: string | null
            }) => {
                const row: ProjectConfigSnapshotRow = {
                    id: `snap-${String(state.snapshots.length + 1)}`,
                    organizationId: input.organizationId,
                    projectId: input.projectId,
                    capturedAt: input.capturedAt,
                    source: input.source,
                    snapshot: input.snapshot,
                    snapshotHash: input.snapshotHash,
                    parentSnapshotId: input.parentSnapshotId,
                    actorId: input.actorId,
                    note: input.note,
                    createdAt: nextDate(),
                }
                state.snapshots.push(row)
                return Effect.succeed(row)
            }
        ),
        latestSnapshot: vi.fn((org: string, projectId: string) => {
            const rows = state.snapshots
                .filter(
                    (row) =>
                        row.organizationId === org &&
                        row.projectId === projectId
                )
                .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())
            return Effect.succeed(rows[0] ?? null)
        }),
        findSnapshot: vi.fn((org: string, projectId: string, id: string) =>
            Effect.succeed(
                state.snapshots.find(
                    (row) =>
                        row.id === id &&
                        row.organizationId === org &&
                        row.projectId === projectId
                ) ?? null
            )
        ),
        findSnapshotAtOrBefore: vi.fn(
            (org: string, projectId: string, at: Date) => {
                const rows = state.snapshots
                    .filter(
                        (row) =>
                            row.organizationId === org &&
                            row.projectId === projectId &&
                            row.capturedAt.getTime() <= at.getTime()
                    )
                    .sort(
                        (a, b) =>
                            b.capturedAt.getTime() - a.capturedAt.getTime()
                    )
                return Effect.succeed(rows[0] ?? null)
            }
        ),
        listSnapshots: vi.fn((org: string, projectId: string, limit: number) =>
            Effect.succeed(
                state.snapshots
                    .filter(
                        (row) =>
                            row.organizationId === org &&
                            row.projectId === projectId
                    )
                    .sort(
                        (a, b) =>
                            b.capturedAt.getTime() - a.capturedAt.getTime()
                    )
                    .slice(0, limit)
            )
        ),
        insertRestorePoint: vi.fn(
            (input: {
                organizationId: string
                projectId: string
                snapshotId: string
                preRestoreSnapshotId?: string | null
                targetTime: Date
                status: ProjectConfigRestorePointRow['status']
                targetHash?: string | null
                plan?: Record<string, unknown> | null
                preview?: Record<string, unknown> | null
                applied?: Record<string, unknown> | null
                verification?: Record<string, unknown> | null
                refusalCode?: string | null
                refusalReason?: string | null
                error?: string | null
                requestedBy: string
                confirmedBy?: string | null
                startedAt?: Date | null
                completedAt?: Date | null
            }) => {
                const now = nextDate()
                const row: ProjectConfigRestorePointRow = {
                    id: `rp-${String(state.restorePoints.length + 1)}`,
                    organizationId: input.organizationId,
                    projectId: input.projectId,
                    snapshotId: input.snapshotId,
                    preRestoreSnapshotId: input.preRestoreSnapshotId ?? null,
                    targetTime: input.targetTime,
                    status: input.status,
                    targetHash: input.targetHash ?? null,
                    plan: input.plan ?? null,
                    preview: input.preview ?? null,
                    applied: input.applied ?? null,
                    verification: input.verification ?? null,
                    refusalCode: input.refusalCode ?? null,
                    refusalReason: input.refusalReason ?? null,
                    error: input.error ?? null,
                    requestedBy: input.requestedBy,
                    confirmedBy: input.confirmedBy ?? null,
                    startedAt: input.startedAt ?? null,
                    completedAt: input.completedAt ?? null,
                    createdAt: now,
                    updatedAt: now,
                }
                state.restorePoints.push(row)
                return Effect.succeed(row)
            }
        ),
        updateRestorePoint: vi.fn(
            (
                org: string,
                projectId: string,
                id: string,
                patch: Partial<ProjectConfigRestorePointRow>
            ) => {
                const row = state.restorePoints.find(
                    (candidate) =>
                        candidate.id === id &&
                        candidate.organizationId === org &&
                        candidate.projectId === projectId
                )
                if (!row) return Effect.succeed(null)
                Object.assign(row, patch, { updatedAt: nextDate() })
                return Effect.succeed(row)
            }
        ),
        findRestorePoint: vi.fn((org: string, projectId: string, id: string) =>
            Effect.succeed(
                state.restorePoints.find(
                    (row) =>
                        row.id === id &&
                        row.organizationId === org &&
                        row.projectId === projectId
                ) ?? null
            )
        ),
        listRestorePoints: vi.fn(
            (org: string, projectId: string, limit: number) =>
                Effect.succeed(
                    state.restorePoints
                        .filter(
                            (row) =>
                                row.organizationId === org &&
                                row.projectId === projectId
                        )
                        .slice(0, limit)
                )
        ),
    } as unknown as ProjectSnapshotStoreShape

    const applyDefaultRestore = (
        input: ProjectSnapshotRestoreInput
    ): ProjectSnapshotRestoreOutcome => {
        const next = clone(state.original)
        // Preserve live secrets at every redacted path (the key rule under test).
        const current = state.source
        ;(
            next.services as {
                id: string
                environmentVariables: Record<string, string>
            }[]
        ).forEach((service) => {
            const live = (
                current.services as unknown as {
                    id: string
                    environmentVariables: Record<string, string>
                }[]
            ).find((row) => row.id === service.id)
            if (!live) return
            for (const [key, value] of Object.entries(
                service.environmentVariables
            )) {
                const targetValue = (
                    input.target.services[service.id] as
                        | {
                              environmentVariables?: Record<string, unknown>
                          }
                        | undefined
                )?.environmentVariables?.[key]
                if (
                    typeof targetValue === 'string' &&
                    targetValue.startsWith('redacted:sha256:')
                ) {
                    service.environmentVariables[key] =
                        live.environmentVariables[key] ?? value
                }
            }
        })
        const currentVars = current.environmentVariables as unknown as {
            id: string
            value: string
            previewValue: string | null
            isSecret: boolean
        }[]
        ;(
            next.environmentVariables as unknown as {
                id: string
                value: string
                previewValue: string | null
                isSecret: boolean
            }[]
        ).forEach((variable) => {
            const live = currentVars.find((row) => row.id === variable.id)
            if (!live) return
            if (variable.isSecret) variable.value = live.value
            if (live.previewValue !== null) {
                variable.previewValue = live.previewValue
            }
        })
        state.source = next
        return {
            applied: { project: 1, services: 1, environmentVariables: 2 },
            skippedSecrets: projectSnapshotRedactedPaths(input.target),
            skippedRemovals: [],
            appliedAt: new Date().toISOString(),
        }
    }

    const restorePort = {
        restore: vi.fn((input: ProjectSnapshotRestoreInput) =>
            options.restore
                ? options.restore(input, state)
                : Effect.succeed(applyDefaultRestore(input))
        ),
    } as unknown as ProjectSnapshotRestorePortShape

    const recorder = {
        record: vi.fn(() => Effect.succeed({ id: 'activity-1' })),
    }

    const projectRow = {
        id: PROJECT_ID,
        ownerId: OWNER_ID,
        name: 'Acme',
        metadata: null,
    }

    const projectStore = {
        findById: vi.fn((id: string) => {
            if (id !== PROJECT_ID) return Effect.succeed(null)
            if (options.accessProjectFromAnyOrg) {
                return Effect.succeed(projectRow)
            }
            return Effect.succeed(
                currentOrganizationId() === ORG ? projectRow : null
            )
        }),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
    }

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | ProjectSnapshotStore
            | ProjectSnapshotRestorePort
            | ActivityRecorder
            | ActivityStore
            | ProjectStore
            | ProjectDb
            | DatabasePort
        >,
        org: string = ORG
    ) =>
        runWithTenant(org, () =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(ProjectSnapshotStore, store as never),
                    Effect.provideService(
                        ProjectSnapshotRestorePort,
                        restorePort as never
                    ),
                    Effect.provideService(ActivityRecorder, recorder as never),
                    Effect.provideService(ActivityStore, {} as never),
                    Effect.provideService(ProjectStore, projectStore as never),
                    Effect.provideService(ProjectDb, {} as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        )

    const runExit = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | ProjectSnapshotStore
            | ProjectSnapshotRestorePort
            | ActivityRecorder
            | ActivityStore
            | ProjectStore
            | ProjectDb
            | DatabasePort
        >,
        org: string = ORG
    ) =>
        runWithTenant(org, () =>
            Effect.runPromiseExit(
                effect.pipe(
                    Effect.provideService(ProjectSnapshotStore, store as never),
                    Effect.provideService(
                        ProjectSnapshotRestorePort,
                        restorePort as never
                    ),
                    Effect.provideService(ActivityRecorder, recorder as never),
                    Effect.provideService(ActivityStore, {} as never),
                    Effect.provideService(ProjectStore, projectStore as never),
                    Effect.provideService(ProjectDb, {} as never),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        )

    return {
        state,
        store,
        restorePort,
        recorder,
        projectStore,
        run,
        runExit,
        mutateLive: <T>(mutate: (source: ReturnType<typeof liveSource>) => T) =>
            mutate(state.source),
    }
}

function expectTag(exit: Exit.Exit<unknown, unknown>, tag: string) {
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
        const failure = Cause.findErrorOption(exit.cause)
        expect(Option.isSome(failure)).toBe(true)
        if (Option.isSome(failure)) {
            expect((failure.value as { _tag?: string })._tag).toBe(tag)
        }
    }
}

describe('ProjectTimeMachineService (I05-5)', () => {
    it('captures a persisted redacted snapshot and writes audit activity', async () => {
        const t = world()
        const service = new ProjectTimeMachineService.live()
        const result = await t.run(
            service.captureSnapshot(PROJECT_ID, OWNER_ID, {
                source: 'manual',
                note: 'before release',
            })
        )
        expect(result.snapshot.id).toBe('snap-1')
        expect(result.snapshot.snapshotHash).toBeTruthy()
        expect(result.snapshot.source).toBe('manual')
        expect(result.snapshot.note).toBe('before release')
        expect(JSON.stringify(result.snapshot.snapshot)).not.toContain(
            'svc-live-secret'
        )
        expect(result.redactedPaths).toContain(
            'services.svc-1.environmentVariables.API_KEY'
        )
        expect(result.sectionCounts.services).toBe(1)
        expect(t.state.snapshots).toHaveLength(1)
        expect(t.recorder.record).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: PROJECT_ID,
                actorId: OWNER_ID,
                kind: 'time_machine_snapshot_captured',
                resourceKind: 'project',
            })
        )
        const listed = await t.run(service.listSnapshots(PROJECT_ID, OWNER_ID))
        expect(listed.snapshots.map((row) => row.id)).toEqual(['snap-1'])
        const got = await t.run(
            service.getSnapshot(PROJECT_ID, 'snap-1', OWNER_ID)
        )
        expect(got.snapshot.id).toBe('snap-1')
    })

    it('diffs live state at a snapshot id and at timestamp T without effects', async () => {
        const t = world()
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID))
        const capturedAt = t.state.snapshots[0]?.capturedAt ?? new Date()
        t.mutateLive((source) => {
            const raw = source as unknown as {
                project: { description: string }
                services: {
                    description: string
                    environmentVariables: Record<string, string>
                }[]
            }
            raw.project.description = 'Live changed'
            raw.services[0]!.description = 'Live API'
            raw.services[0]!.environmentVariables.PUBLIC = 'new-public'
            raw.services[0]!.environmentVariables.API_KEY = 'rotated-secret'
        })
        const byId = await t.run(
            service.diffAt(PROJECT_ID, { snapshotId: 'snap-1' }, OWNER_ID)
        )
        expect(byId.unchanged).toBe(false)
        expect(byId.changes.map((c) => c.path)).toContain('project.description')
        expect(byId.changes.map((c) => c.path)).toContain(
            'services.svc-1.environmentVariables.PUBLIC'
        )
        const secretChange = byId.changes.find(
            (c) => c.path === 'services.svc-1.environmentVariables.API_KEY'
        )
        expect(secretChange?.redacted).toBe(true)
        expect(JSON.stringify(byId.changes)).not.toContain('rotated-secret')

        const byTime = await t.run(
            service.diffAt(
                PROJECT_ID,
                { at: new Date(capturedAt.getTime() + 1000).toISOString() },
                OWNER_ID
            )
        )
        expect(byTime.snapshot.id).toBe('snap-1')
        expect(byTime.unchanged).toBe(false)

        const tooEarly = await t.runExit(
            service.diffAt(
                PROJECT_ID,
                { at: new Date(capturedAt.getTime() - 1000).toISOString() },
                OWNER_ID
            )
        )
        expectTag(tooEarly, 'ProjectSnapshotNotFound')
        expect(t.state.restorePoints).toHaveLength(0)
    })

    it('previews a restore without writing and reports skipped secrets', async () => {
        const t = world()
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID))
        t.mutateLive((source) => {
            const raw = source as unknown as {
                services: {
                    description: string
                    environmentVariables: Record<string, string>
                }[]
            }
            raw.services[0]!.description = 'Live API'
            raw.services[0]!.environmentVariables.PUBLIC = 'new-public'
            raw.services[0]!.environmentVariables.API_KEY = 'rotated-secret'
        })
        const snapshotsBefore = t.state.snapshots.length
        const preview = await t.run(
            service.previewRestore(PROJECT_ID, 'snap-1', OWNER_ID)
        )
        expect(preview.unchanged).toBe(false)
        expect(preview.keys.map((k) => k.key)).toContain(
            'services.svc-1.description'
        )
        expect(preview.skippedSecrets).toContain(
            'services.svc-1.environmentVariables.API_KEY'
        )
        expect(preview.degraded.length).toBeGreaterThan(0)
        expect(preview.degraded[0]?.surface).toContain('pull_request_previews')
        // Preview is read-only: no snapshot/restore point/apply side effects.
        expect(t.state.snapshots).toHaveLength(snapshotsBefore)
        expect(t.state.restorePoints).toHaveLength(0)
        expect(t.restorePort.restore).not.toHaveBeenCalled()
    })

    it('refuses an unconfirmed restore with a typed code and writes nothing', async () => {
        const t = world()
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID))
        const exit = await t.runExit(
            service.restore(PROJECT_ID, 'snap-1', { confirm: false }, OWNER_ID)
        )
        expectTag(exit, 'ProjectRestoreUnconfirmed')
        if (Exit.isFailure(exit)) {
            const failure = Cause.findErrorOption(exit.cause)
            if (Option.isSome(failure)) {
                expect((failure.value as ProjectRestoreUnconfirmed).code).toBe(
                    'restore_unconfirmed'
                )
            }
        }
        expect(t.state.restorePoints).toHaveLength(0)
        expect(t.state.snapshots).toHaveLength(1)
        expect(t.restorePort.restore).not.toHaveBeenCalled()
    })

    it('restores non-secret config, keeps secrets live, pre-captures and audits', async () => {
        const t = world()
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID))
        t.mutateLive((source) => {
            const raw = source as unknown as {
                project: { description: string }
                services: {
                    description: string
                    environmentVariables: Record<string, string>
                }[]
                environmentVariables: { id: string; value: string }[]
            }
            raw.project.description = 'Live changed'
            raw.services[0]!.description = 'Live API'
            raw.services[0]!.environmentVariables.PUBLIC = 'changed-public'
            raw.services[0]!.environmentVariables.API_KEY = 'rotated-secret'
            raw.environmentVariables[0]!.value = 'off'
        })
        const result = await t.run(
            service.restore(PROJECT_ID, 'snap-1', { confirm: true }, OWNER_ID)
        )
        expect(result.restorePoint.status).toBe('completed')
        expect(result.restorePoint.preRestoreSnapshotId).toBeTruthy()
        expect(result.preRestoreSnapshotId).toBeTruthy()
        expect(result.skippedSecrets).toContain(
            'services.svc-1.environmentVariables.API_KEY'
        )
        expect(
            result.skippedSecrets.some((path) =>
                path.startsWith('previews.variables.')
            )
        ).toBe(true)
        expect(result.applied.services).toBe(1)
        expect(result.verification.verified).toBe(true)
        // Pre-restore snapshot persisted with source pre_restore.
        const pre = t.state.snapshots.find(
            (row) => row.source === 'pre_restore'
        )
        expect(pre).toBeDefined()
        expect(pre?.parentSnapshotId).toBe('snap-1')
        // The restore port applied the target snapshot through its adapter.
        expect(t.restorePort.restore).toHaveBeenCalledWith(
            expect.objectContaining({
                organizationId: ORG,
                projectId: PROJECT_ID,
                actorId: OWNER_ID,
            })
        )
        // Non-secret restored; rotated secret stayed live.
        const live = t.state.source as unknown as {
            project: { description: string }
            services: {
                description: string
                environmentVariables: Record<string, string>
            }[]
            environmentVariables: { id: string; value: string }[]
        }
        expect(live.project.description).toBe('Old project')
        expect(live.services[0]!.description).toBe('API')
        expect(live.services[0]!.environmentVariables.PUBLIC).toBe('old')
        expect(live.services[0]!.environmentVariables.API_KEY).toBe(
            'rotated-secret'
        )
        expect(live.environmentVariables[0]!.value).toBe('on')
        expect(t.recorder.record).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'time_machine_restored',
                resourceKind: 'project',
            })
        )
        const ledger = await t.run(
            service.listRestorePoints(PROJECT_ID, OWNER_ID)
        )
        expect(ledger.restorePoints[0]?.status).toBe('completed')
        expect(ledger.restorePoints[0]?.requestedBy).toBe(OWNER_ID)
        expect(ledger.restorePoints[0]?.confirmedBy).toBe(OWNER_ID)
    })

    it('persists failed restore point when apply fails (never fake success)', async () => {
        const t = world({
            restore: () =>
                Effect.fail(
                    new ProjectRestoreConflict({
                        code: 'restore_conflict',
                        reason: 'simulated apply failure',
                    })
                ),
        })
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID))
        const exit = await t.runExit(
            service.restore(PROJECT_ID, 'snap-1', { confirm: true }, OWNER_ID)
        )
        expectTag(exit, 'ProjectRestoreConflict')
        expect(t.state.restorePoints).toHaveLength(1)
        const point = t.state.restorePoints[0]!
        expect(point.status).toBe('failed')
        expect(point.error).toContain('simulated apply failure')
        expect(point.refusalCode).toBe('restore_conflict')
        expect(point.completedAt).not.toBeNull()
        // Pre-restore capture still persisted for recovery/audit.
        expect(
            t.state.snapshots.some((row) => row.source === 'pre_restore')
        ).toBe(true)
    })

    it('fails the restore point when post-restore verification finds non-secret drift', async () => {
        const t = world({
            restore: () =>
                Effect.succeed({
                    applied: { project: 1 },
                    skippedSecrets: [],
                    skippedRemovals: [],
                    appliedAt: new Date().toISOString(),
                }),
        })
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID))
        t.mutateLive((source) => {
            const raw = source as unknown as {
                project: { description: string }
            }
            raw.project.description = 'Live changed'
        })
        const exit = await t.runExit(
            service.restore(PROJECT_ID, 'snap-1', { confirm: true }, OWNER_ID)
        )
        expectTag(exit, 'ProjectRestoreConflict')
        const point = t.state.restorePoints[0]!
        expect(point.status).toBe('failed')
        expect(point.error).toContain('verification failed')
        expect(point.verification).toMatchObject({ verified: false })
    })

    it('refuses cross-tenant reads and writes (negative tenant scoping)', async () => {
        const t = world()
        const service = new ProjectTimeMachineService.live()
        await t.run(service.captureSnapshot(PROJECT_ID, OWNER_ID), ORG)
        const snapshotId = t.state.snapshots[0]!.id
        // Project access check refuses in org-b.
        const getExit = await t.runExit(
            service.getSnapshot(PROJECT_ID, snapshotId, OWNER_ID),
            'org-b'
        )
        expect(Exit.isFailure(getExit)).toBe(true)
        const listExit = await t.runExit(
            service.listSnapshots(PROJECT_ID, OWNER_ID),
            'org-b'
        )
        expect(Exit.isFailure(listExit)).toBe(true)
        const captureExit = await t.runExit(
            service.captureSnapshot(PROJECT_ID, OWNER_ID),
            'org-b'
        )
        expect(Exit.isFailure(captureExit)).toBe(true)
        expect(
            t.state.snapshots.filter((row) => row.organizationId === 'org-b')
        ).toHaveLength(0)

        // Even if the access layer leaks the project across tenants, snapshot
        // lookups are scoped by organization_id + project_id and return not-found.
        const leaky = world({ accessProjectFromAnyOrg: true })
        const otherService = new ProjectTimeMachineService.live()
        await leaky.run(otherService.captureSnapshot(PROJECT_ID, OWNER_ID), ORG)
        const foreignGet = await leaky.runExit(
            otherService.getSnapshot(PROJECT_ID, 'snap-1', OWNER_ID),
            'org-b'
        )
        expectTag(foreignGet, 'ProjectSnapshotNotFound')
        const foreignRestore = await leaky.runExit(
            otherService.restore(
                PROJECT_ID,
                'snap-1',
                { confirm: true },
                OWNER_ID
            ),
            'org-b'
        )
        expectTag(foreignRestore, 'ProjectSnapshotNotFound')
        expect(leaky.restorePort.restore).not.toHaveBeenCalled()
        expect(leaky.state.restorePoints).toHaveLength(0)
    })
})

describe('project time machine contract (I05-5)', () => {
    it('exposes snapshot, diff, preview, restore and restore-point procedures', () => {
        expect(Object.keys(projectTimeMachineContract)).toEqual([
            'capture',
            'list',
            'get',
            'diff',
            'previewRestore',
            'restore',
            'restorePoints',
        ])
    })

    it('defaults restore confirm to false and validates diff inputs', () => {
        expect(
            projectSnapshotRestoreInputSchema.parse({
                projectId: PROJECT_ID,
                snapshotId: '11111111-1111-4111-8111-111111111112',
            }).confirm
        ).toBe(false)
        expect(
            projectSnapshotListInputSchema.parse({ projectId: PROJECT_ID })
                .limit
        ).toBe(50)
        expect(() =>
            projectSnapshotDiffInputSchema.parse({ projectId: PROJECT_ID })
        ).toThrow()
        expect(() =>
            projectSnapshotDiffInputSchema.parse({
                projectId: PROJECT_ID,
                snapshotId: '11111111-1111-4111-8111-111111111112',
                at: '2026-12-16T10:00:00.000Z',
            })
        ).toThrow()
        expect(
            projectSnapshotDiffInputSchema.parse({
                projectId: PROJECT_ID,
                at: '2026-12-16T10:00:00.000Z',
            }).at
        ).toBe('2026-12-16T10:00:00.000Z')
    })
})
