import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

import {
    ProjectConflict,
    ProjectInvalid,
} from '../../domain/project/project.errors'
import { EnvironmentVariableStore } from '../../repositories/environment-variable.repository'
import { ProjectStore } from '../../repositories/project.repository'
import { VariableGroupStore } from '../../repositories/variable-group.repository'

import { EnvironmentVariableServiceImpl } from './environment-variable.service'

import type {
    EnvironmentVariableRecord,
    EnvironmentVariableWrite,
} from '../../repositories/environment-variable.repository'

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { [K in keyof T]: Fn }

const project = { id: 'proj-1', ownerId: 'user-1', settings: null }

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

// Built from parts so the fake credential is not itself a scannable literal.
const GITHUB_TOKEN_VALUE = [
    'ghp_0123456789',
    'abcdefghijklmnopqrstuvwxyz',
].join('')

describe('EnvironmentVariableService preview scope (PROJ-034)', () => {
    let service: EnvironmentVariableServiceImpl
    let variables: Fakes<typeof EnvironmentVariableStore.live>
    let projects: Fakes<typeof ProjectStore.live>
    let groups: Fakes<typeof VariableGroupStore.live>
    /**
     * A mutable stand-in for the table. The old tests prime a single read with
     * `mockReturnValue`; the dynamic tests need the write and the following
     * resolution to agree, so they use `setRows` and the default fakes.
     */
    let storeRows: EnvironmentVariableRecord[] = []

    const setRows = (rows: EnvironmentVariableRecord[]) => {
        storeRows = rows
        variables.findByEnvironment.mockImplementation(() =>
            Effect.succeed(storeRows)
        )
        // A DISTINCT mock, not the `findByScope = findByEnvironment` alias the
        // old tests rely on: a service-scoped test must be able to narrow the
        // scope read without also narrowing the environment-wide read.
        variables.findByScope = vi.fn(() => Effect.succeed(storeRows))
        variables.findById.mockImplementation(
            (_environmentId: string, variableId: string) =>
                Effect.succeed(
                    storeRows.find((stored) => stored.id === variableId) ?? null
                )
        )
    }

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | EnvironmentVariableStore
            | ProjectStore
            | VariableGroupStore
            | DatabasePort
            | ProjectDb
        >
    ) =>
        Effect.runPromise<A, E>(
            effect.pipe(
                Effect.provideService(
                    EnvironmentVariableStore,
                    variables as unknown as typeof EnvironmentVariableStore.live
                ),
                Effect.provideService(
                    ProjectStore,
                    projects as unknown as typeof ProjectStore.live
                ),
                Effect.provideService(
                    VariableGroupStore,
                    groups as unknown as typeof VariableGroupStore.live
                ),
                // Named only by the shapes' types; the stores are faked here.
                Effect.provideService(DatabasePort, { db: {} as never }),
                Effect.provideService(ProjectDb, {} as never)
            )
        )

    const written = (): EnvironmentVariableWrite[] =>
        variables.replaceForEnvironment.mock.calls[0]?.[1] ?? []

    beforeEach(() => {
        storeRows = []
        variables = {
            findByEnvironment: vi.fn(() => Effect.succeed(storeRows)),
            findById: vi.fn(() => Effect.succeed(null)),
            create: vi.fn(
                (
                    _environmentId: string,
                    variable: EnvironmentVariableWrite
                ) => {
                    const isDynamic = variable.isDynamic ?? false
                    const created = row({
                        key: variable.key,
                        value: variable.value,
                        isSecret: variable.isSecret,
                        description: variable.description ?? null,
                        isDynamic,
                        template: variable.template ?? null,
                        resolutionStatus: isDynamic ? 'pending' : 'resolved',
                    })
                    storeRows = [...storeRows, created]
                    return Effect.succeed(created)
                }
            ),
            update: vi.fn(
                (
                    _environmentId: string,
                    variableId: string,
                    patch: Partial<EnvironmentVariableRecord>
                ) => {
                    const current = storeRows.find(
                        (stored) => stored.id === variableId
                    )
                    if (!current) return Effect.succeed(null)
                    const isDynamic = patch.isDynamic ?? current.isDynamic
                    const template =
                        patch.template !== undefined
                            ? patch.template
                            : current.template
                    const stale =
                        isDynamic !== current.isDynamic ||
                        template !== current.template
                    const updated: EnvironmentVariableRecord = {
                        ...current,
                        key: patch.key ?? current.key,
                        value: patch.value ?? current.value,
                        isSecret: patch.isSecret ?? current.isSecret,
                        description:
                            patch.description !== undefined
                                ? patch.description
                                : current.description,
                        isDynamic,
                        template,
                        ...(stale
                            ? {
                                  resolutionStatus: 'pending' as const,
                                  resolvedValue: null,
                                  resolutionError: null,
                                  lastResolved: null,
                              }
                            : {}),
                    }
                    storeRows = storeRows.map((stored) =>
                        stored.id === variableId ? updated : stored
                    )
                    return Effect.succeed(updated)
                }
            ),
            delete: vi.fn((_environmentId: string, variableId: string) => {
                storeRows = storeRows.filter(
                    (stored) => stored.id !== variableId
                )
                return Effect.void
            }),
            replaceForEnvironment: vi.fn(() => Effect.succeed([])),
            findService: vi.fn(() => Effect.succeed(null)),
            findDependencyEdges: vi.fn(() => Effect.succeed([])),
            updateResolution: vi.fn(
                (
                    _environmentId: string,
                    variableId: string,
                    resolution: {
                        status: 'pending' | 'resolved' | 'failed'
                        value: string | null
                        error: string | null
                        references: EnvironmentVariableRecord['references']
                    }
                ) => {
                    const current = storeRows.find(
                        (stored) => stored.id === variableId
                    )
                    if (!current) return Effect.succeed(null)
                    const updated: EnvironmentVariableRecord = {
                        ...current,
                        resolutionStatus: resolution.status,
                        resolvedValue: resolution.value,
                        resolutionError: resolution.error,
                        references: resolution.references,
                        lastResolved:
                            resolution.status === 'resolved'
                                ? new Date()
                                : null,
                    }
                    storeRows = storeRows.map((stored) =>
                        stored.id === variableId ? updated : stored
                    )
                    return Effect.succeed(updated)
                }
            ),
            rotate: vi.fn(
                (
                    _environmentId: string,
                    variableId: string,
                    rotation: {
                        value: string
                        keepPrevious: boolean
                        rotatedAt: Date
                    }
                ) => {
                    const current = storeRows.find(
                        (stored) => stored.id === variableId
                    )
                    if (!current) return Effect.succeed(null)
                    const updated: EnvironmentVariableRecord = {
                        ...current,
                        value: rotation.value,
                        previousValue: rotation.keepPrevious
                            ? current.value
                            : null,
                        previousVersion: rotation.keepPrevious
                            ? current.secretVersion
                            : null,
                        secretVersion: current.secretVersion + 1,
                        rotatedAt: rotation.rotatedAt,
                    }
                    storeRows = storeRows.map((stored) =>
                        stored.id === variableId ? updated : stored
                    )
                    return Effect.succeed(updated)
                }
            ),
            clearPreviousGeneration: vi.fn(
                (_environmentId: string, variableId: string) => {
                    const current = storeRows.find(
                        (stored) => stored.id === variableId
                    )
                    if (!current) return Effect.succeed(null)
                    const updated: EnvironmentVariableRecord = {
                        ...current,
                        previousValue: null,
                        previousVersion: null,
                    }
                    storeRows = storeRows.map((stored) =>
                        stored.id === variableId ? updated : stored
                    )
                    return Effect.succeed(updated)
                }
            ),
            recordScanFindings: vi.fn(() => Effect.void),
        } as unknown as Fakes<typeof EnvironmentVariableStore.live>
        // The service reads the scope in its per-row write path; the fixture's
        // rows are the same set the read tests prime.
        variables.findByScope = variables.findByEnvironment
        projects = {
            findById: vi.fn(() => Effect.succeed(project)),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
            findEnvironmentById: vi.fn(() =>
                Effect.succeed({ id: 'env-1', projectId: 'proj-1' })
            ),
            findEnvironmentsByProject: vi.fn(() => Effect.succeed([])),
            findServiceEnvironmentLinksByProject: vi.fn(() =>
                Effect.succeed([])
            ),
            latestSuccessfulDeploymentAt: vi.fn(() => Effect.succeed(null)),
        } as unknown as Fakes<typeof ProjectStore.live>
        groups = {
            findAttachedForTarget: vi.fn(() => Effect.succeed([])),
        } as unknown as Fakes<typeof VariableGroupStore.live>
        service = new EnvironmentVariableServiceImpl()
    })

    it('keeps a stored preview override when the client sends null (a secret is never returned)', async () => {
        variables.findByEnvironment.mockReturnValue(
            Effect.succeed([
                row({
                    key: 'DATABASE_URL',
                    value: 'postgres://prod',
                    isSecret: true,
                    previewValue: 'postgres://preview',
                }),
            ])
        )

        await run(
            service.replace('proj-1', 'env-1', 'user-1', {
                variables: [
                    {
                        key: 'DATABASE_URL',
                        value: null,
                        isSecret: true,
                        previewValue: null,
                        isPreview: false,
                        isDynamic: false,
                    },
                ],
            })
        )

        expect(written()).toEqual([
            expect.objectContaining({
                key: 'DATABASE_URL',
                value: 'postgres://prod',
                previewValue: 'postgres://preview',
            }),
        ])
    })

    it('removes the override on an empty preview value and stores a new one otherwise', async () => {
        await run(
            service.replace('proj-1', 'env-1', 'user-1', {
                variables: [
                    {
                        key: 'OLD',
                        value: 'x',
                        isSecret: false,
                        previewValue: '',
                        isPreview: false,
                        isDynamic: false,
                    },
                    {
                        key: 'NEW',
                        value: 'y',
                        isSecret: false,
                        previewValue: 'y-preview',
                        isPreview: true,
                        isDynamic: false,
                    },
                ],
            })
        )

        const [removed, created] = written()
        expect(removed?.previewValue).toBeNull()
        expect(created).toMatchObject({
            previewValue: 'y-preview',
            isPreview: true,
        })
    })

    it('never returns a secret preview value from the read model', async () => {
        variables.findByEnvironment.mockReturnValue(
            Effect.succeed([
                row({
                    key: 'DATABASE_URL',
                    value: 'postgres://prod',
                    isSecret: true,
                    previewValue: 'postgres://preview',
                }),
            ])
        )

        const result = await run(service.list('proj-1', 'env-1', 'user-1'))
        const entry = result.variables[0]
        expect(entry).toMatchObject({
            key: 'DATABASE_URL',
            value: null,
            previewValue: null,
            hasPreviewValue: true,
        })
        expect(JSON.stringify(result)).not.toContain('postgres://preview')
    })

    it('applies the preview override only to the preview environment', async () => {
        projects.findEnvironmentsByProject.mockReturnValue(
            Effect.succeed([
                {
                    id: 'env-stable',
                    name: 'production',
                    kind: 'stable',
                    isActive: true,
                },
                {
                    id: 'env-preview',
                    name: 'preview',
                    kind: 'preview',
                    isActive: true,
                },
            ])
        )
        variables.findService.mockReturnValue(
            Effect.succeed({
                id: 'svc-1',
                name: 'web',
                projectId: 'proj-1',
                port: null,
                customDomains: [],
                environmentVariables: null,
                secretEnvironmentVariables: null,
            })
        )
        const shared = row({
            id: 'row-db',
            key: 'DATABASE_URL',
            value: 'postgres://prod',
            previewValue: 'postgres://preview',
        })
        const previewOnly = row({
            id: 'row-flag',
            key: 'PREVIEW_FLAG',
            value: 'on',
            isPreview: true,
        })
        variables.findByEnvironment.mockImplementation(
            (environmentId: string) =>
                Effect.succeed(
                    environmentId === 'env-preview'
                        ? [shared, previewOnly]
                        : [shared]
                )
        )

        const result = await run(
            service.resolveForService('proj-1', 'svc-1', 'user-1', [])
        )
        const stable = result.environments.find(
            (env) => env.environmentId === 'env-stable'
        )
        const preview = result.environments.find(
            (env) => env.environmentId === 'env-preview'
        )

        expect(
            stable?.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({ source: 'environment', value: 'postgres://prod' })
        expect(
            stable?.entries.some((entry) => entry.key === 'PREVIEW_FLAG')
        ).toBe(false)

        expect(
            preview?.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({ source: 'preview', value: 'postgres://preview' })
        expect(
            preview?.entries.find((entry) => entry.key === 'PREVIEW_FLAG')
        ).toMatchObject({ source: 'preview', value: 'on' })
        expect(preview?.layers).toContain('preview')
        expect(stable?.layers).not.toContain('preview')
    })

    // ── one row at a time (the editor's unit of change) ───────────────────

    describe('per-row writes', () => {
        it('refuses a create whose key already exists in the environment', async () => {
            variables.findByEnvironment.mockReturnValue(
                Effect.succeed([row({ key: 'DATABASE_URL', value: 'x' })])
            )

            await expect(
                run(
                    service.create('proj-1', 'env-1', 'user-1', {
                        key: 'DATABASE_URL',
                        value: 'y',
                        isSecret: false,
                        isDynamic: false,
                    })
                )
            ).rejects.toThrow(ProjectConflict)
            expect(variables.create).not.toHaveBeenCalled()
        })

        it("refuses a rename onto another row's key instead of last-wins", async () => {
            variables.findById.mockReturnValue(
                Effect.succeed(row({ key: 'OLD', value: 'x' }))
            )
            variables.findByEnvironment.mockReturnValue(
                Effect.succeed([
                    row({ key: 'OLD', value: 'x' }),
                    row({ key: 'TAKEN', value: 'y' }),
                ])
            )

            await expect(
                run(
                    service.update('proj-1', 'env-1', 'user-1', 'row-OLD', {
                        key: 'TAKEN',
                    })
                )
            ).rejects.toThrow(ProjectConflict)
            expect(variables.update).not.toHaveBeenCalled()
        })

        it('keeps the stored value when the patch omits `value`', async () => {
            const current = row({
                key: 'TOKEN',
                value: 'tok_live',
                isSecret: true,
            })
            variables.findById.mockReturnValue(Effect.succeed(current))
            variables.update.mockReturnValue(
                Effect.succeed({ ...current, key: 'TOKEN_NEW' })
            )

            const result = await run(
                service.update('proj-1', 'env-1', 'user-1', current.id, {
                    key: 'TOKEN_NEW',
                })
            )

            expect(variables.update).toHaveBeenCalledWith(
                'env-1',
                current.id,
                expect.objectContaining({ value: undefined })
            )
            expect(result).toMatchObject({
                id: current.id,
                key: 'TOKEN_NEW',
                value: null,
                isSecret: true,
            })
        })
    })

    // ── dynamic variables (templates) ──────────────────────────────────────

    describe('dynamic templates', () => {
        it('resolves literal-embedded references and persists the outcome', async () => {
            const user = row({ key: 'USER', value: 'admin' })
            const pass = row({ key: 'PASS', value: 's3cret' })
            const url = row({
                key: 'DATABASE_URL',
                value: '',
                isDynamic: true,
                template: 'postgres://${{ USER }}:${{ PASS }}@db:5432/app',
                resolutionStatus: 'pending',
            })
            setRows([user, pass, url])

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const entry = result.variables.find(
                (variable) => variable.key === 'DATABASE_URL'
            )

            expect(entry).toMatchObject({
                isDynamic: true,
                template: 'postgres://${{ USER }}:${{ PASS }}@db:5432/app',
                resolutionStatus: 'resolved',
                resolutionError: null,
                maskedResolved: 'postgres://admin:s3cret@db:5432/app',
                hasResolvedValue: true,
            })
            expect(entry?.references).toHaveLength(2)
            expect(variables.updateResolution).toHaveBeenCalledWith(
                'env-1',
                url.id,
                {
                    status: 'resolved',
                    value: 'postgres://admin:s3cret@db:5432/app',
                    error: null,
                    references: expect.any(Array),
                }
            )
        })

        it('persists a missing reference as failed without failing the read', async () => {
            const user = row({ key: 'USER', value: 'admin' })
            const url = row({
                key: 'DATABASE_URL',
                isDynamic: true,
                template: 'postgres://${{ USER }}:${{ PASS }}@db',
                resolutionStatus: 'pending',
            })
            setRows([user, url])

            await expect(
                run(service.list('proj-1', 'env-1', 'user-1'))
            ).resolves.toBeDefined()

            const call = variables.updateResolution.mock.calls.find(
                ([, variableId]) => variableId === url.id
            )
            expect(call?.[2]).toMatchObject({
                status: 'failed',
                value: null,
            })
            expect(call?.[2].error).toContain('DATABASE_URL')
            expect(call?.[2].error).toContain('${{ PASS }}')

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const entry = result.variables.find(
                (variable) => variable.key === 'DATABASE_URL'
            )
            expect(entry).toMatchObject({
                resolutionStatus: 'failed',
                maskedResolved: null,
                hasResolvedValue: false,
            })
            expect(entry?.resolutionError).toContain('${{ PASS }}')
        })

        it('fails both rows of a cycle with the cycle message', async () => {
            const a = row({
                key: 'A',
                isDynamic: true,
                template: '${{ B }}',
                resolutionStatus: 'pending',
            })
            const b = row({
                key: 'B',
                isDynamic: true,
                template: '${{ A }}',
                resolutionStatus: 'pending',
            })
            setRows([a, b])

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))

            for (const key of ['A', 'B']) {
                const entry = result.variables.find(
                    (variable) => variable.key === key
                )
                expect(entry?.resolutionStatus).toBe('failed')
                expect(entry?.resolutionError).toContain('cycle')
            }
            expect(variables.updateResolution).toHaveBeenCalledTimes(2)
        })

        it('never exposes a referenced secret: fixed mask, no value', async () => {
            const pass = row({
                key: 'PASS',
                value: 'hunter2',
                isSecret: true,
            })
            const url = row({
                key: 'DATABASE_URL',
                isDynamic: true,
                isSecret: true,
                template: '${{ secrets.PASS }}',
                resolutionStatus: 'pending',
            })
            setRows([pass, url])

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const entry = result.variables.find(
                (variable) => variable.key === 'DATABASE_URL'
            )

            expect(entry).toMatchObject({
                value: null,
                maskedResolved: '••••••',
                hasResolvedValue: true,
                resolutionStatus: 'resolved',
            })
            expect(JSON.stringify(result)).not.toContain('hunter2')
        })

        it('refuses an invalid template on create, naming the key', async () => {
            const failure = await run(
                service.create('proj-1', 'env-1', 'user-1', {
                    key: 'BROKEN',
                    value: '',
                    isSecret: false,
                    isDynamic: true,
                    template: '${{ UNCLOSED',
                })
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(ProjectInvalid)
            expect((failure as Error).message).toMatch(
                /Dynamic environment variable 'BROKEN' has an invalid template/
            )
            expect(variables.create).not.toHaveBeenCalled()
        })

        it('refuses an invalid template on update, naming the key', async () => {
            const current = row({ key: 'BROKEN', value: 'x' })
            setRows([current])

            const failure = await run(
                service.update('proj-1', 'env-1', 'user-1', current.id, {
                    isDynamic: true,
                    template: '${{ UNCLOSED',
                })
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(ProjectInvalid)
            expect((failure as Error).message).toMatch(
                /Dynamic environment variable 'BROKEN' has an invalid template/
            )
            expect(variables.update).not.toHaveBeenCalled()
        })

        it('flips a dependent row to failed when its key is deleted', async () => {
            const base = row({ key: 'BASE', value: 'x' })
            const dependent = row({
                key: 'DERIVED',
                isDynamic: true,
                template: '${{ BASE }}',
                resolutionStatus: 'resolved',
                resolvedValue: 'x',
            })
            setRows([base, dependent])

            await run(service.delete('proj-1', 'env-1', 'user-1', base.id))

            const call = variables.updateResolution.mock.calls.find(
                ([, variableId]) => variableId === dependent.id
            )
            expect(call?.[2]).toMatchObject({
                status: 'failed',
                value: null,
            })
            expect(call?.[2].error).toContain('BASE')
        })

        it('leaves a non-dynamic row untouched', async () => {
            setRows([row({ key: 'PLAIN', value: 'v' })])

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))

            expect(result.variables[0]).toMatchObject({
                isDynamic: false,
                template: null,
                resolutionStatus: 'resolved',
                maskedResolved: null,
                hasResolvedValue: false,
            })
            expect(variables.updateResolution).not.toHaveBeenCalled()
        })

        it('resolves a nested dynamic reference from the other row value', async () => {
            const base = row({ key: 'BASE', value: 'root' })
            const b = row({
                key: 'B',
                isDynamic: true,
                template: '${{ BASE }}',
                resolutionStatus: 'pending',
            })
            const a = row({
                key: 'A',
                isDynamic: true,
                template: 'prefix-${{ B }}',
                resolutionStatus: 'pending',
            })
            setRows([base, b, a])

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const entryA = result.variables.find(
                (variable) => variable.key === 'A'
            )
            const entryB = result.variables.find(
                (variable) => variable.key === 'B'
            )

            expect(entryB?.maskedResolved).toBe('root')
            expect(entryA?.maskedResolved).toBe('prefix-root')
        })

        it('returns the resolved value from resolve(), and null for a broken row', async () => {
            const base = row({ key: 'BASE', value: 'root' })
            const good = row({
                key: 'GOOD',
                isDynamic: true,
                template: 'from-${{ BASE }}',
                resolutionStatus: 'pending',
            })
            const broken = row({
                key: 'BROKEN',
                isDynamic: true,
                template: '${{ MISSING }}',
                resolutionStatus: 'pending',
            })
            setRows([base, good, broken])

            const result = await run(
                service.resolve('proj-1', 'env-1', 'user-1')
            )

            expect(
                result.variables.find((entry) => entry.key === 'GOOD')
            ).toMatchObject({ value: 'from-root', source: 'environment' })
            expect(
                result.variables.find((entry) => entry.key === 'BROKEN')
            ).toMatchObject({ value: null, source: 'environment' })
        })

        it('masks a resolved secret even when the row itself is not flagged', async () => {
            const pass = row({
                key: 'DB_PASS',
                value: 'hunter2',
                isSecret: true,
            })
            const url = row({
                key: 'DATABASE_URL',
                isDynamic: true,
                // The author did NOT mark the row secret: the template reads one.
                isSecret: false,
                template: '${{secrets.DB_PASS}}',
                resolutionStatus: 'pending',
            })
            setRows([pass, url])

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const entry = result.variables.find(
                (variable) => variable.key === 'DATABASE_URL'
            )

            expect(entry).toMatchObject({
                isSecret: false,
                maskedResolved: '••••••',
                hasResolvedValue: true,
                resolutionStatus: 'resolved',
            })
            // The persisted value is the real text; only the read model masks.
            const call = variables.updateResolution.mock.calls.find(
                ([, variableId]) => variableId === url.id
            )
            expect(call?.[2]).toMatchObject({
                status: 'resolved',
                value: 'hunter2',
            })
            expect(JSON.stringify(result)).not.toContain('hunter2')

            // `resolve()` must not expose it either, even though the row's own
            // flag is false.
            const resolved = await run(
                service.resolve('proj-1', 'env-1', 'user-1')
            )
            expect(
                resolved.variables.find(
                    (variable) => variable.key === 'DATABASE_URL'
                )
            ).toMatchObject({ value: null, isSecret: true })
        })

        it('resolves a declared dependency shorthand and keeps an undeclared one foreign', async () => {
            const apiPort = row({
                id: 'row-api-port',
                key: 'PORT',
                value: '3001',
                serviceId: 'svc-api',
            })
            const apiUrl = row({
                key: 'API_URL',
                serviceId: 'svc-web',
                isDynamic: true,
                template: 'http://${{ api.PORT }}',
                resolutionStatus: 'pending',
            })
            const otherUrl = row({
                key: 'OTHER_URL',
                serviceId: 'svc-web',
                isDynamic: true,
                // `other` is NOT a declared dependency: the token belongs to
                // the deploy-time builtin pass and must survive verbatim.
                template: '${{ other.PORT }}',
                resolutionStatus: 'pending',
            })
            setRows([apiPort, apiUrl, otherUrl])
            variables.findByScope.mockImplementation(
                (_environmentId: string, serviceId: string | null) =>
                    Effect.succeed(
                        storeRows.filter(
                            (stored) => stored.serviceId === serviceId
                        )
                    )
            )
            variables.findDependencyEdges.mockImplementation(
                (serviceId: string) =>
                    Effect.succeed(
                        serviceId === 'svc-web'
                            ? [
                                  {
                                      dependsOnServiceId: 'svc-api',
                                      isRequired: true,
                                      targetConfig:
                                          defaultServiceDependencyTargetConfig,
                                  },
                              ]
                            : []
                    )
            )
            variables.findService.mockImplementation((serviceId: string) =>
                Effect.succeed(
                    serviceId === 'svc-api'
                        ? {
                              id: 'svc-api',
                              name: 'api',
                              projectId: 'proj-1',
                              port: 3000,
                              customDomains: [],
                              environmentVariables: null,
                              secretEnvironmentVariables: null,
                              environmentVariableScopes: null,
                          }
                        : null
                )
            )

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const declared = result.variables.find(
                (variable) => variable.key === 'API_URL'
            )
            const foreign = result.variables.find(
                (variable) => variable.key === 'OTHER_URL'
            )

            expect(declared).toMatchObject({
                resolutionStatus: 'resolved',
                maskedResolved: 'http://3001',
            })
            expect(foreign).toMatchObject({
                resolutionStatus: 'resolved',
                maskedResolved: '${{ other.PORT }}',
            })
        })

        it('saves a dynamic secret row whose literal value is empty', async () => {
            const source = row({
                key: 'UPSTREAM_PASS',
                value: 'hunter2',
                isSecret: true,
            })
            const current = row({
                key: 'DB_PASS',
                value: '',
                isDynamic: true,
                isSecret: true,
                template: '${{secrets.UPSTREAM_PASS}}',
                resolutionStatus: 'pending',
            })
            setRows([source, current])

            const result = await run(
                service.update('proj-1', 'env-1', 'user-1', current.id, {
                    value: '',
                    isSecret: true,
                })
            )

            expect(variables.update).toHaveBeenCalledWith(
                'env-1',
                current.id,
                expect.objectContaining({ value: '', isSecret: true })
            )
            expect(result).toMatchObject({
                key: 'DB_PASS',
                isDynamic: true,
                isSecret: true,
                resolutionStatus: 'resolved',
                maskedResolved: '••••••',
            })
        })

        it('saves a fixed secret switched to dynamic with an empty literal', async () => {
            const source = row({
                key: 'UPSTREAM_PASS',
                value: 'hunter2',
                isSecret: true,
            })
            const current = row({
                key: 'DB_PASS',
                value: 'old-literal',
                isSecret: true,
            })
            setRows([source, current])

            const result = await run(
                service.update('proj-1', 'env-1', 'user-1', current.id, {
                    value: '',
                    isDynamic: true,
                    template: '${{secrets.UPSTREAM_PASS}}',
                })
            )

            expect(result).toMatchObject({
                key: 'DB_PASS',
                isDynamic: true,
                isSecret: true,
                resolutionStatus: 'resolved',
                maskedResolved: '••••••',
            })
        })

        it('creates a dynamic secret row with an empty literal', async () => {
            const source = row({
                key: 'UPSTREAM_PASS',
                value: 'hunter2',
                isSecret: true,
            })
            setRows([source])

            const created = await run(
                service.create('proj-1', 'env-1', 'user-1', {
                    key: 'DB_PASS',
                    value: '',
                    isSecret: true,
                    isDynamic: true,
                    template: '${{secrets.UPSTREAM_PASS}}',
                })
            )

            expect(variables.create).toHaveBeenCalledWith(
                'env-1',
                expect.objectContaining({
                    value: '',
                    isSecret: true,
                    isDynamic: true,
                    template: '${{secrets.UPSTREAM_PASS}}',
                }),
                'user-1',
                null
            )
            expect(created).toMatchObject({
                key: 'DB_PASS',
                isDynamic: true,
                isSecret: true,
                resolutionStatus: 'resolved',
                maskedResolved: '••••••',
            })
        })

        it('still refuses an empty value for a FIXED secret', async () => {
            const current = row({
                key: 'TOKEN',
                value: 'tok_live',
                isSecret: true,
            })
            setRows([current])

            const failure = await run(
                service.update('proj-1', 'env-1', 'user-1', current.id, {
                    value: '',
                })
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(ProjectInvalid)
            expect((failure as Error).message).toMatch(
                /a secret cannot be empty/
            )
            expect(variables.update).not.toHaveBeenCalled()
        })
    })

    describe('secret generation rotation', () => {
        it('stores a new generation and keeps the previous one pending', async () => {
            const current = row({
                key: 'DATABASE_PASSWORD',
                value: 'old-secret',
                isSecret: true,
            })
            setRows([current])

            const rotated = await run(
                service.rotate('proj-1', 'env-1', 'user-1', current.id, {
                    value: 'new-secret',
                })
            )

            expect(variables.rotate).toHaveBeenCalledWith(
                'env-1',
                current.id,
                expect.objectContaining({
                    value: 'new-secret',
                    keepPrevious: true,
                })
            )
            expect(rotated).toMatchObject({
                key: 'DATABASE_PASSWORD',
                secretVersion: 2,
                previousVersion: 1,
                hasPreviousValue: true,
                rotationPending: true,
            })
            // The read model never returns either generation.
            expect(rotated.value).toBeNull()
            expect(JSON.stringify(rotated)).not.toContain('new-secret')
            expect(JSON.stringify(rotated)).not.toContain('old-secret')
        })

        it('replaces a never-deployed previous generation when asked', async () => {
            const current = row({
                key: 'API_KEY',
                value: 'v1',
                isSecret: true,
                secretVersion: 2,
                previousValue: 'v0',
                previousVersion: 1,
            })
            setRows([current])

            await run(
                service.rotate('proj-1', 'env-1', 'user-1', current.id, {
                    value: 'v2',
                    retirePrevious: true,
                })
            )

            expect(variables.rotate).toHaveBeenCalledWith(
                'env-1',
                current.id,
                expect.objectContaining({ keepPrevious: false })
            )
        })

        it('refuses to rotate a non-secret or dynamic row', async () => {
            const plain = row({ key: 'PUBLIC_URL', value: 'https://x.test' })
            setRows([plain])
            const failure = await run(
                service.rotate('proj-1', 'env-1', 'user-1', plain.id, {
                    value: 'new',
                })
            ).catch((error: unknown) => error)
            expect(failure).toBeInstanceOf(ProjectInvalid)
            expect(variables.rotate).not.toHaveBeenCalled()

            const dynamic = row({
                key: 'DB_PASS',
                value: '',
                isSecret: true,
                isDynamic: true,
                template: '${{secrets.UPSTREAM}}',
            })
            setRows([dynamic])
            const dynFailure = await run(
                service.rotate('proj-1', 'env-1', 'user-1', dynamic.id, {
                    value: 'new',
                })
            ).catch((error: unknown) => error)
            expect(dynFailure).toBeInstanceOf(ProjectInvalid)
        })

        it('retires the previous generation after a successful deployment', async () => {
            const rotatedAt = new Date('2026-12-01T00:00:00Z')
            const current = row({
                key: 'DATABASE_PASSWORD',
                value: 'new-secret',
                isSecret: true,
                secretVersion: 2,
                previousValue: 'old-secret',
                previousVersion: 1,
                rotatedAt,
            })
            setRows([current])
            projects.latestSuccessfulDeploymentAt.mockReturnValue(
                Effect.succeed(new Date('2026-12-02T00:00:00Z'))
            )

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))

            expect(variables.clearPreviousGeneration).toHaveBeenCalledWith(
                'env-1',
                current.id
            )
            expect(result.variables[0]).toMatchObject({
                key: 'DATABASE_PASSWORD',
                secretVersion: 2,
                previousVersion: null,
                hasPreviousValue: false,
                rotationPending: false,
            })
            expect(projects.latestSuccessfulDeploymentAt).toHaveBeenCalledWith(
                'env-1',
                null
            )
        })

        it('keeps the previous generation while no deployment succeeded after the rotation', async () => {
            const current = row({
                key: 'DATABASE_PASSWORD',
                value: 'new-secret',
                isSecret: true,
                secretVersion: 2,
                previousValue: 'old-secret',
                previousVersion: 1,
                rotatedAt: new Date('2026-12-05T00:00:00Z'),
            })
            setRows([current])
            projects.latestSuccessfulDeploymentAt.mockReturnValue(
                Effect.succeed(new Date('2026-12-01T00:00:00Z'))
            )

            const result = await run(service.list('proj-1', 'env-1', 'user-1'))

            expect(variables.clearPreviousGeneration).not.toHaveBeenCalled()
            expect(result.variables[0]).toMatchObject({
                hasPreviousValue: true,
                rotationPending: true,
            })
        })
    })

    describe('secret scanning on writes and reads', () => {
        it('blocks an unmarked credential pasted into a fixed value', async () => {
            setRows([])
            const failure = await run(
                service.create('proj-1', 'env-1', 'user-1', {
                    key: 'GITHUB_TOKEN',
                    value: GITHUB_TOKEN_VALUE,
                    isSecret: false,
                    isDynamic: false,
                })
            ).catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(ProjectInvalid)
            expect((failure as Error).message).toMatch(/GitHub token/)
            expect(variables.create).not.toHaveBeenCalled()
        })

        it('records a finding for a value the operator marked secret', async () => {
            setRows([])
            await run(
                service.create('proj-1', 'env-1', 'user-1', {
                    key: 'GITHUB_TOKEN',
                    value: GITHUB_TOKEN_VALUE,
                    isSecret: true,
                    isDynamic: false,
                })
            )
            expect(variables.recordScanFindings).toHaveBeenCalledWith(
                'env-1',
                expect.objectContaining({ key: 'GITHUB_TOKEN' }),
                expect.arrayContaining([
                    expect.objectContaining({ provider: 'github-token' }),
                ]),
                'recorded',
                'env-write'
            )
        })

        it('redacts a legacy unmarked credential on read and explains why', async () => {
            setRows([
                row({
                    key: 'GITHUB_TOKEN',
                    value: GITHUB_TOKEN_VALUE,
                    isSecret: false,
                }),
            ])
            const result = await run(service.list('proj-1', 'env-1', 'user-1'))
            const entry = result.variables[0]
            expect(entry).toMatchObject({
                key: 'GITHUB_TOKEN',
                value: null,
                valueRedacted: true,
                masked: '••••••',
            })
            expect(entry?.scanFindings[0]?.provider).toBe('github-token')
            expect(JSON.stringify(result)).not.toContain(GITHUB_TOKEN_VALUE)
        })

        it('redacts under the redact policy and flips the row to secret', async () => {
            const redacting = new EnvironmentVariableServiceImpl('redact')
            setRows([])
            await run(
                redacting.create('proj-1', 'env-1', 'user-1', {
                    key: 'GITHUB_TOKEN',
                    value: GITHUB_TOKEN_VALUE,
                    isSecret: false,
                    isDynamic: false,
                })
            )
            expect(variables.create).toHaveBeenCalledWith(
                'env-1',
                expect.objectContaining({
                    value: '[REDACTED:github-token]',
                    isSecret: true,
                }),
                'user-1',
                null
            )
            expect(variables.recordScanFindings).toHaveBeenCalledWith(
                'env-1',
                expect.anything(),
                expect.anything(),
                'redacted',
                'env-write'
            )
        })
    })
})
