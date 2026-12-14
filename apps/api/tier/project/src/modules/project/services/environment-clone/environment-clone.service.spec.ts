import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

// The config-history ledger has its own spec (and its import chain is
// currently broken upstream); the clone only needs the seam to succeed.
vi.mock('@/modules/config-history/record', async () => {
    const { Effect: MockEffect } = await import('effect')
    return { recordConfigRevision: () => MockEffect.void }
})

import type { ConfigRevisionStore } from '@/modules/config-history/repositories/config-history.repository'
import type { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'

import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { ProjectDb } from '@project/core/database/project-db'

import type { EnvironmentVariableRecord } from '../../repositories/environment-variable.repository'
import { EnvironmentVariableStore } from '../../repositories/environment-variable.repository'
import { ProjectStore } from '../../repositories/project.repository'
import type { ProjectEventService } from '../project-event.service'
import { ProjectService } from '../project/project.service'

import { EnvironmentCloneConflict } from './environment-clone.errors'
import { EnvironmentCloneSecretReferenceRepository } from './environment-clone-secret-reference.repository'
import {
    EnvironmentCloneService,
    EnvironmentCloneServiceImpl,
} from './environment-clone.service'

/**
 * The clone manifest over stubbed stores: flags decide what is copied,
 * every omission is named in `skipped`, and the two typed refusals happen
 * before any write. The delegated environment creation is faked at the
 * `ProjectService` seam (its own spec proves the config copy).
 */

const PROJECT_ID = 'proj-1'
const OWNER = 'user-1'
const SOURCE_ID = 'env-src'
const TARGET_ID = 'env-tgt'

function envRow(overrides: Record<string, unknown> = {}) {
    return {
        id: SOURCE_ID,
        projectId: PROJECT_ID,
        name: 'production',
        slug: 'production',
        description: 'prod env',
        kind: 'stable',
        type: 'production',
        status: 'pending',
        rules: {},
        trigger: null,
        isActive: true,
        requireApproval: false,
        domainConfig: null,
        deploymentConfig: null,
        metadata: null,
        createdBy: OWNER,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        ...overrides,
    }
}

function varRow(
    overrides: Partial<EnvironmentVariableRecord> = {}
): EnvironmentVariableRecord {
    return {
        id: 'var-1',
        serviceId: null,
        key: 'PLAIN',
        value: 'plain-value',
        isSecret: false,
        previewValue: null,
        isPreview: false,
        description: null,
        isDynamic: false,
        template: null,
        resolutionStatus: 'resolved',
        resolutionError: null,
        lastResolved: null,
        resolvedValue: null,
        references: [],
        secretVersion: 1,
        previousValue: null,
        previousVersion: null,
        rotatedAt: null,
        ...overrides,
    }
}

function setup(
    overrides: {
        source?: ReturnType<typeof envRow> | null
        collision?: { name: string; slug: string } | null
        collisionProjectId?: string
        sourceRows?: EnvironmentVariableRecord[]
        targetRows?: EnvironmentVariableRecord[]
        bindings?: { id: string; variableId: string; name: string }[]
        projectBindingNames?: string[]
        links?: {
            serviceId: string
            serviceName: string
            isEnabled: boolean
            overrides: Record<string, unknown> | null
        }[]
        serviceProjectId?: string | null
    } = {}
) {
    const sourceRows = overrides.sourceRows ?? [
        varRow({ id: 'var-plain', key: 'PLAIN' }),
        varRow({
            id: 'var-secret',
            key: 'API_KEY',
            value: 's3cret',
            isSecret: true,
        }),
        varRow({
            id: 'var-svc',
            key: 'SVC_ONLY',
            serviceId: 'svc-1',
            value: 'svc-value',
        }),
    ]
    const created: EnvironmentVariableRecord[] = []

    const projectStore = {
        findById: vi.fn(() =>
            Effect.succeed({ id: PROJECT_ID, ownerId: OWNER })
        ),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
        findEnvironmentById: vi.fn((id: string) =>
            Effect.succeed(
                id === SOURCE_ID
                    ? 'source' in overrides
                        ? overrides.source
                        : envRow()
                    : envRow({ id: TARGET_ID, name: 'staging-copy' })
            )
        ),
        findEnvironmentNameOrSlugInProject: vi.fn(() =>
            Effect.succeed(overrides.collision ?? null)
        ),
        findServiceEnvironmentLinksByProject: vi.fn(() =>
            Effect.succeed(
                (
                    overrides.links ?? [
                        {
                            serviceId: 'svc-1',
                            serviceName: 'api',
                            isEnabled: true,
                            overrides: null,
                            environmentId: SOURCE_ID,
                        },
                    ]
                ).map((link) => ({
                    id: `link-${link.serviceId}`,
                    environmentId: SOURCE_ID,
                    environmentName: 'production',
                    environmentKind: 'stable',
                    ...link,
                }))
            )
        ),
        findServiceProjectId: vi.fn(() =>
            Effect.succeed(
                overrides.serviceProjectId === undefined
                    ? PROJECT_ID
                    : overrides.serviceProjectId
            )
        ),
        upsertServiceEnvironmentLink: vi.fn(() => Effect.succeed({})),
    }

    const varStore = {
        findByEnvironment: vi.fn((environmentId: string) =>
            Effect.succeed(
                environmentId === SOURCE_ID
                    ? sourceRows
                    : (overrides.targetRows ?? [])
            )
        ),
        create: vi.fn(
            (
                environmentId: string,
                variable: {
                    key: string
                    value: string
                    isSecret: boolean
                    serviceId?: string | null
                },
                _actorId: string,
                serviceId: string | null = null
            ) => {
                const row = varRow({
                    id: `new-${variable.key}`,
                    key: variable.key,
                    value: variable.value,
                    isSecret: variable.isSecret,
                    serviceId,
                })
                created.push(row)
                return Effect.succeed(row)
            }
        ),
    }

    const secretRefs = {
        listByEnvironment: vi.fn(() =>
            Effect.succeed(
                (
                    overrides.bindings ?? [
                        {
                            id: 'bind-1',
                            variableId: 'var-secret',
                            name: 'api-key',
                        },
                    ]
                ).map((binding) => ({
                    ...binding,
                    projectId: PROJECT_ID,
                    environmentId: SOURCE_ID,
                    description: null,
                }))
            )
        ),
        listByProject: vi.fn(() =>
            Effect.succeed(
                (overrides.projectBindingNames ?? []).map((name, index) => ({
                    id: `existing-${String(index)}`,
                    projectId: PROJECT_ID,
                    environmentId: SOURCE_ID,
                    variableId: 'var-elsewhere',
                    name,
                    description: null,
                }))
            )
        ),
        create: vi.fn(() => Effect.succeed({ id: 'bind-new' })),
    }

    const projectService = {
        cloneEnvironment: vi.fn(() =>
            Effect.succeed(envRow({ id: TARGET_ID, name: 'staging-copy' }))
        ),
        createEnvironment: vi.fn(() =>
            Effect.succeed(envRow({ id: TARGET_ID, name: 'staging-copy' }))
        ),
    }

    const service = new EnvironmentCloneServiceImpl()

    type Deps =
        | ProjectStore
        | EnvironmentVariableStore
        | EnvironmentCloneSecretReferenceRepository
        | ProjectService
        | ConfigHistoryService
        | ConfigRevisionStore
        | DatabasePort
        | ProjectDb
        | ProjectEventService

    const run = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ProjectStore, projectStore as never),
                Effect.provideService(
                    EnvironmentVariableStore,
                    varStore as never
                ),
                Effect.provideService(
                    EnvironmentCloneSecretReferenceRepository,
                    secretRefs as never
                ),
                Effect.provideService(ProjectService, projectService as never)
            ) as Effect.Effect<A, E>
        )

    const clone = (
        include: {
            variables?: boolean
            secretReferences?: boolean
            services?: boolean
            config?: boolean
        } = {},
        name = 'staging-copy'
    ) =>
        run(
            Effect.result(
                service.cloneManifest(PROJECT_ID, OWNER, SOURCE_ID, {
                    name,
                    include: {
                        variables: include.variables ?? true,
                        secretReferences: include.secretReferences ?? true,
                        services: include.services ?? true,
                        config: include.config ?? true,
                    },
                })
            )
        )

    return {
        clone,
        created,
        projectStore,
        varStore,
        secretRefs,
        projectService,
    }
}

describe('EnvironmentCloneService.cloneManifest', () => {
    it('copies everything selected and counts real inserts', async () => {
        const { clone, projectService, secretRefs, varStore } = setup()

        const result = await clone()
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return

        expect(result.success.copied).toEqual({
            config: true,
            variables: 3,
            secretReferences: 1,
            services: 1,
        })
        expect(result.success.skipped).toEqual([])
        expect(result.success.warnings).toEqual([])
        expect(result.success.environment.id).toBe(TARGET_ID)
        expect(projectService.cloneEnvironment).toHaveBeenCalledTimes(1)
        // The secret binding points at the NEW copied variable, never a value.
        expect(secretRefs.create).toHaveBeenCalledWith(
            expect.objectContaining({
                variableId: 'new-API_KEY',
                name: 'api-key',
            })
        )
        // Service-scoped rows keep their service when services are included.
        expect(varStore.create).toHaveBeenCalledWith(
            TARGET_ID,
            expect.objectContaining({ key: 'SVC_ONLY' }),
            OWNER,
            'svc-1'
        )
    })

    it('reports flag-off categories in warnings and every skipped row', async () => {
        const { clone } = setup()

        const result = await clone({
            variables: false,
            secretReferences: false,
            services: false,
            config: false,
        })
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return

        expect(result.success.copied).toEqual({
            config: false,
            variables: 0,
            secretReferences: 0,
            services: 0,
        })
        expect(result.success.warnings).toEqual([
            'Configuration was not copied (include.config=false); the target starts from identity only.',
            'Variables were not copied (include.variables=false)',
            'Secret references were not copied (include.secretReferences=false)',
            'Services were not copied (include.services=false)',
        ])
        expect(result.success.skipped).toEqual(
            expect.arrayContaining([
                {
                    kind: 'variable',
                    name: 'PLAIN',
                    reason: 'include.variables=false',
                },
                {
                    kind: 'variable',
                    name: 'api:SVC_ONLY',
                    reason: 'include.variables=false',
                },
                {
                    kind: 'secretReference',
                    name: 'api-key',
                    reason: 'include.secretReferences=false',
                },
                {
                    kind: 'service',
                    name: 'api',
                    reason: 'include.services=false',
                },
            ])
        )
        // Variable names are keys only — secret values never appear.
        expect(JSON.stringify(result.success.skipped)).not.toContain('s3cret')
    })

    it('skips service-scoped variables when services are excluded', async () => {
        const { clone } = setup()

        const result = await clone({ services: false })
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return

        expect(result.success.copied.variables).toBe(2)
        expect(result.success.skipped).toEqual(
            expect.arrayContaining([
                {
                    kind: 'variable',
                    name: 'api:SVC_ONLY',
                    reason: expect.stringContaining('include.services=false'),
                },
            ])
        )
    })

    it('creates identity only when config=false', async () => {
        const { clone, projectService } = setup()

        const result = await clone({ config: false })
        expect(result._tag).toBe('Success')
        expect(projectService.createEnvironment).toHaveBeenCalledWith(
            PROJECT_ID,
            OWNER,
            expect.objectContaining({ name: 'staging-copy', kind: 'stable' })
        )
        expect(projectService.cloneEnvironment).not.toHaveBeenCalled()
    })

    it('refuses a taken target name with the typed code before writing', async () => {
        const { clone, projectService } = setup({
            collision: { name: 'staging-copy', slug: 'staging-copy' },
        })

        const result = await clone()
        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        const failure = result.failure as unknown as EnvironmentCloneConflict
        expect(failure).toBeInstanceOf(EnvironmentCloneConflict)
        expect(failure.code).toBe('environment_clone_name_taken')
        expect(failure.publicMessage()).toContain(
            'environment_clone_name_taken'
        )
        expect(projectService.cloneEnvironment).not.toHaveBeenCalled()
        expect(projectService.createEnvironment).not.toHaveBeenCalled()
    })

    it('refuses a missing source with the typed code', async () => {
        const { clone, projectService } = setup({ source: null })

        const result = await clone()
        expect(result._tag).toBe('Failure')
        if (result._tag !== 'Failure') return
        const failure = result.failure as unknown as EnvironmentCloneConflict
        expect(failure).toBeInstanceOf(EnvironmentCloneConflict)
        expect(failure.code).toBe('environment_clone_source_missing')
        expect(failure.publicMessage()).toContain(
            'environment_clone_source_missing'
        )
        expect(projectService.cloneEnvironment).not.toHaveBeenCalled()
    })

    it('skips a secret reference whose name is taken and a dangling one', async () => {
        const { clone } = setup({
            bindings: [
                { id: 'b1', variableId: 'var-secret', name: 'taken-name' },
                { id: 'b2', variableId: 'var-gone', name: 'dangling-name' },
            ],
            projectBindingNames: ['taken-name'],
        })

        const result = await clone()
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return

        expect(result.success.copied.secretReferences).toBe(0)
        expect(result.success.skipped).toEqual(
            expect.arrayContaining([
                {
                    kind: 'secretReference',
                    name: 'taken-name',
                    reason: expect.stringContaining('already exists'),
                },
                {
                    kind: 'secretReference',
                    name: 'dangling-name',
                    reason: expect.stringContaining('dangling'),
                },
            ])
        )
    })

    it('skips a service link whose service no longer exists', async () => {
        const { clone } = setup({ serviceProjectId: null })

        const result = await clone()
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return

        expect(result.success.copied.services).toBe(0)
        expect(result.success.skipped).toEqual(
            expect.arrayContaining([
                {
                    kind: 'service',
                    name: 'api',
                    reason: expect.stringContaining('no longer exists'),
                },
            ])
        )
    })

    it('skips a duplicate variable key instead of crashing', async () => {
        const { clone } = setup({
            sourceRows: [
                varRow({ id: 'v1', key: 'PLAIN' }),
                varRow({ id: 'v2', key: 'PLAIN', value: 'other' }),
            ],
            bindings: [],
        })

        const result = await clone()
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return

        expect(result.success.copied.variables).toBe(1)
        expect(result.success.skipped).toEqual([
            {
                kind: 'variable',
                name: 'PLAIN',
                reason: expect.stringContaining('already exists'),
            },
        ])
    })
})

describe('EnvironmentCloneService tag', () => {
    it('exposes a live layer', () => {
        expect(EnvironmentCloneService.live).toBeInstanceOf(
            EnvironmentCloneServiceImpl
        )
    })
})
