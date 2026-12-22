import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EnvironmentMatrixView } from '@deployer/project-contracts/modules/project/environments/matrix'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectDb } from '@project/core/database/project-db'

import { EnvironmentVariableStore } from '../../repositories/environment-variable.repository'
import { ProjectStore } from '../../repositories/project.repository'

import {
    EnvironmentOverrideEnvironmentMismatch,
    EnvironmentOverrideKeyNotInherited,
    EnvironmentOverrideReplicaRangeInvalid,
    EnvironmentOverrideValueKindMismatch,
} from './environment-matrix.errors'
import { EnvironmentMatrixServiceImpl } from './environment-matrix.service'

import type { EnvironmentVariableRecord } from '../../repositories/environment-variable.repository'

type Fn = ReturnType<typeof vi.fn>

const ENVIRONMENTS = [
    {
        id: 'env-prod',
        name: 'production',
        kind: 'stable' as const,
        isActive: true,
    },
    {
        id: 'env-staging',
        name: 'staging',
        kind: 'stable' as const,
        isActive: true,
    },
]

function row(
    overrides: Partial<EnvironmentVariableRecord> &
        Pick<EnvironmentVariableRecord, 'key'>
): EnvironmentVariableRecord {
    return {
        id: `row-${overrides.key}`,
        serviceId: null,
        value: '',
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

describe('EnvironmentMatrixService', () => {
    let service: EnvironmentMatrixServiceImpl
    let projects: { [K in keyof typeof ProjectStore.live]: Fn }
    let variables: { [K in keyof typeof EnvironmentVariableStore.live]: Fn }
    let settings: Record<string, unknown>
    let envRows: Map<string, EnvironmentVariableRecord[]>

    const project = () => ({
        id: 'proj-1',
        ownerId: 'user-1',
        settings,
    })

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            ProjectStore | EnvironmentVariableStore | DatabasePort | ProjectDb
        >
    ) =>
        Effect.runPromise<A, E>(
            effect.pipe(
                Effect.provideService(
                    ProjectStore,
                    projects as unknown as typeof ProjectStore.live
                ),
                Effect.provideService(
                    EnvironmentVariableStore,
                    variables as unknown as typeof EnvironmentVariableStore.live
                ),
                // Named only by the store shapes' types; the stores are faked.
                Effect.provideService(DatabasePort, { db: {} as never }),
                Effect.provideService(ProjectDb, {} as never)
            )
        )

    const cellOf = (
        view: EnvironmentMatrixView,
        key: string,
        environmentId: string
    ) =>
        view.rows
            .find((candidate) => candidate.key === key)
            ?.cells.find((cell) => cell.environmentId === environmentId)

    beforeEach(() => {
        settings = {
            defaultEnvironmentVariables: { LOG_LEVEL: 'info' },
            defaultReplicas: { min: 1, max: 2 },
        }
        envRows = new Map(ENVIRONMENTS.map((env) => [env.id, []]))

        projects = {
            findById: vi.fn(() => Effect.succeed(project())),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
            findEnvironmentsByProject: vi.fn(() =>
                Effect.succeed([...ENVIRONMENTS])
            ),
            patchSettings: vi.fn(
                (_id: string, patch: Record<string, unknown>) => {
                    settings = { ...settings, ...patch }
                    return Effect.succeed(project())
                }
            ),
        } as unknown as { [K in keyof typeof ProjectStore.live]: Fn }

        variables = {
            findByEnvironment: vi.fn(
                (environmentId: string, serviceId?: string | null) => {
                    const rows = envRows.get(environmentId) ?? []
                    if (serviceId === undefined) return Effect.succeed(rows)
                    if (serviceId === null)
                        return Effect.succeed(
                            rows.filter((stored) => stored.serviceId === null)
                        )
                    return Effect.succeed(
                        rows.filter((stored) => stored.serviceId === serviceId)
                    )
                }
            ),
            create: vi.fn(
                (
                    environmentId: string,
                    variable: Pick<
                        EnvironmentVariableRecord,
                        'key' | 'value' | 'isSecret'
                    > &
                        Partial<EnvironmentVariableRecord>,
                    _actorId: string,
                    serviceId: string | null = null
                ) => {
                    const created = row({
                        id: `row-${variable.key}@${environmentId}`,
                        key: variable.key,
                        value: variable.value,
                        isSecret: variable.isSecret,
                        serviceId,
                        description: variable.description ?? null,
                        isDynamic: variable.isDynamic ?? false,
                        template: variable.template ?? null,
                    })
                    envRows.set(environmentId, [
                        ...(envRows.get(environmentId) ?? []),
                        created,
                    ])
                    return Effect.succeed(created)
                }
            ),
            update: vi.fn(
                (
                    environmentId: string,
                    variableId: string,
                    patch: Partial<EnvironmentVariableRecord>
                ) => {
                    const rows = envRows.get(environmentId) ?? []
                    const current = rows.find(
                        (stored) => stored.id === variableId
                    )
                    if (!current) return Effect.succeed(null)
                    const updated: EnvironmentVariableRecord = {
                        ...current,
                        key: patch.key ?? current.key,
                        value: patch.value ?? current.value,
                        isSecret: patch.isSecret ?? current.isSecret,
                        description:
                            patch.description !== undefined
                                ? patch.description
                                : current.description,
                        isDynamic: patch.isDynamic ?? current.isDynamic,
                        template:
                            patch.template !== undefined
                                ? patch.template
                                : current.template,
                    }
                    envRows.set(
                        environmentId,
                        rows.map((stored) =>
                            stored.id === variableId ? updated : stored
                        )
                    )
                    return Effect.succeed(updated)
                }
            ),
            delete: vi.fn((environmentId: string, variableId: string) => {
                envRows.set(
                    environmentId,
                    (envRows.get(environmentId) ?? []).filter(
                        (stored) => stored.id !== variableId
                    )
                )
                return Effect.void
            }),
        } as unknown as {
            [K in keyof typeof EnvironmentVariableStore.live]: Fn
        }

        service = new EnvironmentMatrixServiceImpl()
    })

    it('inherits the project default in every environment with no stored override', async () => {
        const view = await run(service.getMatrix('proj-1', 'user-1'))

        expect(view.defaults).toEqual({
            variables: { LOG_LEVEL: 'info' },
            replicas: { min: 1, max: 2 },
        })
        expect(cellOf(view, 'LOG_LEVEL', 'env-prod')).toEqual({
            environmentId: 'env-prod',
            inherited: true,
            value: null,
            effectiveDisplay: 'info',
            stored: false,
        })
        expect(cellOf(view, 'replicas', 'env-staging')).toEqual({
            environmentId: 'env-staging',
            inherited: true,
            value: null,
            effectiveDisplay: '1..2',
            stored: false,
        })
        const replicaRow = view.rows.find(
            (candidate) => candidate.kind === 'replicas'
        )
        expect(replicaRow?.defaultDisplay).toBe('1..2')
    })

    it('stores a variable override and shows it only in that environment', async () => {
        const view = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'LOG_LEVEL',
                kind: 'variable',
                value: 'debug',
            })
        )

        expect(cellOf(view, 'LOG_LEVEL', 'env-prod')).toEqual({
            environmentId: 'env-prod',
            inherited: false,
            value: 'debug',
            effectiveDisplay: 'debug',
            stored: true,
        })
        expect(cellOf(view, 'LOG_LEVEL', 'env-staging')).toMatchObject({
            inherited: true,
            effectiveDisplay: 'info',
        })
        // The write landed in the environment layer, not a copy.
        expect(
            (envRows.get('env-prod') ?? []).find((r) => r.key === 'LOG_LEVEL')
        ).toMatchObject({ value: 'debug', serviceId: null })
    })

    it('clears an override back to inherit by deleting the environment row', async () => {
        await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'LOG_LEVEL',
                value: 'debug',
            })
        )
        const view = await run(
            service.clearOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'LOG_LEVEL',
            })
        )

        expect(cellOf(view, 'LOG_LEVEL', 'env-prod')).toEqual({
            environmentId: 'env-prod',
            inherited: true,
            value: null,
            effectiveDisplay: 'info',
            stored: false,
        })
        expect(envRows.get('env-prod')).toEqual([])
    })

    it('refuses overriding a variable the project defaults do not own', async () => {
        const failure = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'NOT_A_DEFAULT',
                value: 'x',
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(EnvironmentOverrideKeyNotInherited)
        expect((failure as EnvironmentOverrideKeyNotInherited).code).toBe(
            'environment_override_key_not_inherited'
        )
        expect((failure as Error).message).toContain(
            'environment_override_key_not_inherited'
        )
        expect(variables.create).not.toHaveBeenCalled()
    })

    it('refuses an environment that belongs to another project', async () => {
        const failure = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-other-project',
                key: 'LOG_LEVEL',
                value: 'debug',
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(EnvironmentOverrideEnvironmentMismatch)
        expect((failure as EnvironmentOverrideEnvironmentMismatch).code).toBe(
            'environment_override_environment_mismatch'
        )
        expect((failure as Error).message).toContain(
            'environment_override_environment_mismatch'
        )
    })

    it('never leaks a secret override value, before or after a write', async () => {
        settings.defaultEnvironmentVariables = {
            ...(settings.defaultEnvironmentVariables as object),
            API_KEY: 'default-key',
        }
        envRows.set('env-prod', [
            row({ key: 'API_KEY', value: 'prod-secret-value', isSecret: true }),
        ])

        const view = await run(service.getMatrix('proj-1', 'user-1'))
        expect(JSON.stringify(view)).not.toContain('prod-secret-value')
        expect(cellOf(view, 'API_KEY', 'env-prod')).toEqual({
            environmentId: 'env-prod',
            inherited: false,
            value: null,
            effectiveDisplay: '***',
            stored: true,
        })

        const after = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'API_KEY',
                value: 'rotated-secret-value',
            })
        )
        expect(JSON.stringify(after)).not.toContain('rotated-secret-value')
        expect(JSON.stringify(after)).not.toContain('prod-secret-value')
        // The update preserved the row's secrecy.
        expect(
            (envRows.get('env-prod') ?? []).find((r) => r.key === 'API_KEY')
        ).toMatchObject({ value: 'rotated-secret-value', isSecret: true })
    })

    it('refuses a replica range with max below min, writing nothing', async () => {
        const failure = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'replicas',
                kind: 'replicas',
                value: { min: 3, max: 1 },
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(EnvironmentOverrideReplicaRangeInvalid)
        expect((failure as Error).message).toContain(
            'environment_override_replica_range_invalid'
        )
        expect(settings.environments).toBeUndefined()
        expect(projects.patchSettings).not.toHaveBeenCalled()
    })

    it('refuses a value whose shape does not match its kind', async () => {
        const failure = await run(
            service.setDefault('proj-1', 'user-1', {
                key: 'LOG_LEVEL',
                kind: 'variable',
                value: { min: 1, max: 1 },
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(EnvironmentOverrideValueKindMismatch)
        expect((failure as Error).message).toContain(
            'environment_override_value_kind_mismatch'
        )
    })

    it('writes the project default, then allows an override of the new key', async () => {
        const withDefault = await run(
            service.setDefault('proj-1', 'user-1', {
                key: 'REGION',
                kind: 'variable',
                value: 'eu-west-1',
            })
        )
        expect(withDefault.defaults.variables).toMatchObject({
            REGION: 'eu-west-1',
        })
        expect(
            (settings.defaultEnvironmentVariables as Record<string, string>)
                .REGION
        ).toBe('eu-west-1')

        const overridden = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-staging',
                key: 'REGION',
                value: 'us-east-1',
            })
        )
        expect(cellOf(overridden, 'REGION', 'env-staging')).toMatchObject({
            inherited: false,
            effectiveDisplay: 'us-east-1',
        })
    })

    it('stores replica bounds per environment and clears them to {} (inherit)', async () => {
        const overridden = await run(
            service.setOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'replicas',
                kind: 'replicas',
                value: { min: 2, max: 5 },
            })
        )
        expect(cellOf(overridden, 'replicas', 'env-prod')).toEqual({
            environmentId: 'env-prod',
            inherited: false,
            value: JSON.stringify({ min: 2, max: 5 }),
            effectiveDisplay: '2..5',
            stored: true,
        })
        expect(
            (settings.environments as Record<string, { replicas: unknown }>)
                .production?.replicas
        ).toEqual({ min: 2, max: 5 })

        const cleared = await run(
            service.clearOverride('proj-1', 'user-1', {
                environmentId: 'env-prod',
                key: 'replicas',
                kind: 'replicas',
            })
        )
        expect(cellOf(cleared, 'replicas', 'env-prod')).toMatchObject({
            inherited: true,
            value: null,
            effectiveDisplay: '1..2',
        })
        expect(
            (settings.environments as Record<string, { replicas: unknown }>)
                .production?.replicas
        ).toEqual({})
    })

    it('writes the default replica bounds and shows them in inherited cells', async () => {
        const view = await run(
            service.setDefault('proj-1', 'user-1', {
                key: 'replicas',
                kind: 'replicas',
                value: { min: 0, max: 3 },
            })
        )
        expect(view.defaults.replicas).toEqual({ min: 0, max: 3 })
        expect(cellOf(view, 'replicas', 'env-prod')).toMatchObject({
            inherited: true,
            effectiveDisplay: '0..3',
        })
        expect(settings.defaultReplicas).toEqual({ min: 0, max: 3 })
    })

    it('lists keys from defaults and any environment, deterministically sorted', async () => {
        settings.defaultEnvironmentVariables = { ZEBRA: 'z', ALPHA: 'a' }
        envRows.set('env-staging', [row({ key: 'MIDDLE', value: 'm' })])

        const view = await run(service.getMatrix('proj-1', 'user-1'))
        expect(view.rows.map((candidate) => candidate.key)).toEqual([
            'ALPHA',
            'MIDDLE',
            'ZEBRA',
            'replicas',
        ])
        const middle = view.rows.find((candidate) => candidate.key === 'MIDDLE')
        expect(middle?.defaultDisplay).toBe('')
    })
})
