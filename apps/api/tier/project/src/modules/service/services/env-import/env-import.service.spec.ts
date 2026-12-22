import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectInvalid } from '@/modules/project/domain/project/project.errors'

import { ProjectDb } from '@project/core/database/project-db'

import { EnvImportRepository } from '../../repositories/env-import.repository'

import {
    EnvImportServiceImpl,
    VariableReferenced,
    referrersForTarget,
} from './env-import.service'

import type { EnvImportVariableRow } from '../../repositories/env-import.repository'

function row(
    overrides: Partial<EnvImportVariableRow> & Pick<EnvImportVariableRow, 'key'>
): EnvImportVariableRow {
    return {
        id: `row-${overrides.key}-${overrides.serviceId ?? 'env'}`,
        environmentId: 'env-1',
        serviceId: null,
        value: '',
        isSecret: false,
        isDynamic: false,
        template: null,
        references: [],
        ...overrides,
    }
}

const serviceNames = new Map([
    ['svc-api', 'api'],
    ['svc-web', 'web'],
    ['svc-worker', 'worker'],
])

describe('referrersForTarget', () => {
    const target = row({ key: 'DB_HOST', serviceId: 'svc-api', id: 'target-1' })
    const base = {
        target,
        environmentRows: [target],
        environmentId: 'env-1',
        serviceNameById: serviceNames,
        excludedIds: new Set<string>(),
    }

    it('matches a persisted reference by row id', () => {
        const candidate = row({
            key: 'CONN',
            serviceId: 'svc-web',
            isDynamic: true,
            references: [
                { type: 'environment', id: 'target-1', property: 'DB_HOST' },
            ],
        })
        expect(
            referrersForTarget({ ...base, candidates: [candidate] })
        ).toEqual([{ serviceName: 'web', serviceId: 'svc-web', key: 'CONN' }])
    })

    it('matches a service reference by service id and by name fallback', () => {
        const byId = row({
            key: 'A',
            serviceId: 'svc-worker',
            references: [
                {
                    type: 'service',
                    id: 'svc-api',
                    property: 'DB_HOST',
                    path: 'dep.api.DB_HOST',
                },
            ],
        })
        const byName = row({
            key: 'B',
            serviceId: 'svc-worker',
            references: [
                {
                    type: 'service',
                    id: 'api',
                    property: 'DB_HOST',
                    path: 'api.DB_HOST',
                },
            ],
        })
        const byPath = row({
            key: 'C',
            serviceId: 'svc-web',
            references: [
                {
                    type: 'service',
                    id: 'svc-whatever',
                    property: 'DB_HOST',
                    path: 'dep.api.DB_HOST',
                },
            ],
        })
        expect(
            referrersForTarget({ ...base, candidates: [byId, byName, byPath] })
        ).toHaveLength(3)
    })

    it('matches a template token even when persisted references are stale', () => {
        const candidate = row({
            key: 'CONN2',
            serviceId: 'svc-web',
            isDynamic: true,
            template: 'host=${dep.api.DB_HOST}',
            references: [],
        })
        expect(
            referrersForTarget({ ...base, candidates: [candidate] })
        ).toHaveLength(1)
    })

    it('does not match a self token shadowed by the referrer own override', () => {
        const envTarget = row({ key: 'SHARED', id: 'env-shared' })
        const ownOverride = row({
            key: 'SHARED',
            serviceId: 'svc-web',
            id: 'web-shared',
        })
        const candidate = row({
            key: 'USES',
            serviceId: 'svc-web',
            isDynamic: true,
            template: '${SHARED}',
        })
        const result = referrersForTarget({
            target: envTarget,
            candidates: [candidate],
            environmentRows: [envTarget, ownOverride],
            environmentId: 'env-1',
            serviceNameById: serviceNames,
            excludedIds: new Set(),
        })
        // The candidate reads its OWN override, not the shared row.
        expect(result).toEqual([])
    })

    it('ignores rows selected for deletion together and project references', () => {
        const candidate = row({
            key: 'CONN',
            serviceId: 'svc-web',
            references: [
                { type: 'environment', id: 'target-1', property: 'DB_HOST' },
                { type: 'project', id: 'proj-1', property: 'DB_HOST' },
            ],
        })
        expect(
            referrersForTarget({
                ...base,
                candidates: [candidate],
                excludedIds: new Set([candidate.id]),
            })
        ).toEqual([])
        const projectOnly = row({
            key: 'P',
            serviceId: 'svc-web',
            references: [
                { type: 'project', id: 'proj-1', property: 'DB_HOST' },
            ],
        })
        expect(
            referrersForTarget({ ...base, candidates: [projectOnly] })
        ).toEqual([])
    })
})

describe('EnvImportService', () => {
    let repository: Record<string, ReturnType<typeof vi.fn>>
    let service: EnvImportServiceImpl
    let layerRows: EnvImportVariableRow[] = []
    let targetRows: EnvImportVariableRow[] = []
    let candidates: EnvImportVariableRow[] = []

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            EnvImportRepository | DatabasePort | ProjectDb
        >
    ) =>
        Effect.runPromise<A, E>(
            effect.pipe(
                Effect.provideService(
                    EnvImportRepository,
                    repository as unknown as typeof EnvImportRepository.live
                ),
                Effect.provideService(DatabasePort, { db: {} as never }),
                Effect.provideService(ProjectDb, {} as never)
            )
        )

    beforeEach(() => {
        service = new EnvImportServiceImpl()
        layerRows = [
            row({ key: 'SAME', value: 'x', id: 'r-same' }),
            row({
                key: 'SECRET_TOKEN',
                value: 'plain',
                isSecret: true,
                id: 'r-secret',
            }),
        ]
        targetRows = []
        candidates = []
        repository = {
            findService: vi.fn(() =>
                Effect.succeed({
                    id: 'svc-api',
                    name: 'api',
                    projectId: 'proj-1',
                })
            ),
            findEnvironmentProjectId: vi.fn(() => Effect.succeed('proj-1')),
            findLayerRows: vi.fn(() => Effect.succeed(layerRows)),
            findEnvironmentRows: vi.fn(() =>
                Effect.succeed([...layerRows, ...candidates])
            ),
            findRowsByIds: vi.fn((_env: string, ids: readonly string[]) =>
                Effect.succeed(targetRows.filter((r) => ids.includes(r.id)))
            ),
            findServicesByIds: vi.fn(() =>
                Effect.succeed([
                    { id: 'svc-api', name: 'api' },
                    { id: 'svc-web', name: 'web' },
                ])
            ),
            findReferrerCandidates: vi.fn(() => Effect.succeed(candidates)),
            applyImport: vi.fn(() => Effect.succeed([])),
            deleteVariables: vi.fn(() => Effect.void),
            recordScanFindings: vi.fn(() => Effect.void),
        }
    })

    it('previews states without echoing any value', async () => {
        const preview = await run(
            service.previewImport(
                'svc-api',
                'env-1',
                ['NEW=1', 'SAME=x', 'SECRET_TOKEN=plain', 'BAD-KEY=2'].join(
                    '\n'
                )
            )
        )
        expect(preview.items.map((i) => [i.key, i.state])).toEqual([
            ['NEW', 'new'],
            ['SAME', 'unchanged'],
            ['SECRET_TOKEN', 'unchanged'],
        ])
        expect(preview.invalid).toHaveLength(1)
        expect(preview.summary).toMatchObject({
            new: 1,
            unchanged: 2,
            invalid: 1,
        })
        for (const item of preview.items) {
            expect(item).not.toHaveProperty('value')
        }
    })

    it('refuses a confirmed key missing from the blob, by name', async () => {
        const failure = await run(
            service.applyImport('svc-api', 'env-1', 'user-1', {
                text: 'A=1',
                keys: ['A', 'GHOST'],
            })
        ).catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(ProjectInvalid)
        expect(repository.applyImport).not.toHaveBeenCalled()
    })

    it('applies only confirmed changed/new keys and skips unchanged ones', async () => {
        const applied: unknown[] = []
        repository.applyImport = vi.fn(
            (_e: string, _s: string, _a: string, writes: unknown[]) => {
                applied.push(...writes)
                return Effect.succeed(
                    (writes as { key: string }[]).map((w, i) => ({
                        id: `new-${String(i)}`,
                        key: w.key,
                        serviceId: 'svc-api',
                    }))
                )
            }
        )
        const result = await run(
            service.applyImport('svc-api', 'env-1', 'user-1', {
                text: ['NEWK=1', 'SAME=x'].join('\n'),
                keys: ['NEWK', 'SAME'],
            })
        )
        expect(result).toEqual({ added: 1, updated: 0, skipped: 1 })
        expect(applied).toEqual([
            {
                key: 'NEWK',
                value: '1',
                isSecret: false,
                existingServiceRowId: null,
            },
        ])
    })

    it('refuses the whole bulk delete when a key is still referenced', async () => {
        const victim = row({
            key: 'DB_HOST',
            serviceId: 'svc-api',
            id: 'victim-1',
        })
        targetRows = [victim]
        candidates = [
            row({
                key: 'CONN',
                serviceId: 'svc-web',
                isDynamic: true,
                references: [
                    {
                        type: 'environment',
                        id: 'victim-1',
                        property: 'DB_HOST',
                    },
                ],
            }),
        ]
        const failure = await run(
            service.deleteVariables('svc-api', 'env-1', ['victim-1'])
        ).catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(VariableReferenced)
        expect((failure as VariableReferenced).publicMessage()).toContain(
            'VARIABLE_REFERENCED'
        )
        expect((failure as VariableReferenced).publicMessage()).toContain('web')
        expect(repository.deleteVariables).not.toHaveBeenCalled()
    })

    it('deletes unreferenced rows in one repository call', async () => {
        const victim = row({
            key: 'DB_HOST',
            serviceId: 'svc-api',
            id: 'victim-1',
        })
        targetRows = [victim]
        candidates = []
        const result = await run(
            service.deleteVariables('svc-api', 'env-1', ['victim-1'])
        )
        expect(result).toEqual({ deleted: 1, keys: ['DB_HOST'] })
        expect(repository.deleteVariables).toHaveBeenCalledWith('env-1', [
            'victim-1',
        ])
    })
})
