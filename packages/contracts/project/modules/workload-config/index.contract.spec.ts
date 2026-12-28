import { describe, expect, it } from 'vitest'

import {
    projectWorkloadConfigContract,
    projectWorkloadConfigSnapshotSchema,
    projectWorkloadConfigVariableSchema,
} from './index'

/**
 * The workload config surface is mirrored on the runtime app side. A path
 * segment typo would only show up as a 404, so the route is pinned here.
 */
type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
}

function routes(node: unknown, prefix = ''): string[] {
    if (node === null || typeof node !== 'object') return []
    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix
    if (meta?.method !== undefined) {
        const path = `${effectivePrefix}${meta.path ?? ''}`
            .replace(/\{[^}]+\}/g, '{}')
            .replace(/\/$/, '')
        return [`${meta.method} ${path}`]
    }
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, child]) =>
            key === '~orpc' ? [] : routes(child, effectivePrefix)
    )
}

const STANDARD_ERROR_CODES = [
    'NOT_FOUND',
    'BAD_REQUEST',
    'CONFLICT',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'FAILED_DEPENDENCY',
    'BAD_GATEWAY',
]

const SNAPSHOT_FIELDS = [
    'deploymentId',
    'serviceId',
    'projectId',
    'environment',
    'environmentId',
    'environmentName',
    'environmentKind',
    'variables',
    'generatedAt',
]

const SNAPSHOT = {
    deploymentId: 'dep-1',
    serviceId: 'svc-1',
    projectId: 'proj-1',
    environment: 'production',
    environmentId: 'env-1',
    environmentName: 'Production',
    environmentKind: 'production',
    variables: [
        {
            key: 'DATABASE_URL',
            source: 'project',
            scope: 'runtime',
            secret: false,
            value: 'postgres://db/app',
        },
    ],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

function inputStandardSchema(contract: unknown): {
    validate: (input: unknown) => Promise<{ issues?: unknown }>
} {
    const descriptor = (
        contract as {
            '~orpc': {
                inputSchemas: readonly {
                    '~standard': {
                        validate: (input: unknown) => Promise<{
                            issues?: unknown
                        }>
                    }
                }[]
            }
        }
    )['~orpc']
    const schema = descriptor.inputSchemas[0]
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema['~standard']
}

function errorCodes(contract: unknown): string[] {
    const errorMap = (
        contract as { '~orpc'?: { errorMap?: Record<string, unknown> } }
    )['~orpc']?.errorMap
    expect(errorMap).toBeDefined()
    return Object.keys(errorMap ?? {})
}

describe('project workload config contract', () => {
    it('pins GET /workload/config', () => {
        expect(routes(projectWorkloadConfigContract).sort()).toEqual([
            'GET /workload/config',
        ])
    })

    it('accepts the empty object the zero-input GET sends', async () => {
        const result = await inputStandardSchema(
            projectWorkloadConfigContract
        ).validate({})
        expect(result.issues).toBeUndefined()
    })

    it('keeps the runtime-app snapshot wire shape', () => {
        expect(
            Object.keys(projectWorkloadConfigSnapshotSchema.shape).sort()
        ).toEqual([...SNAPSHOT_FIELDS].sort())
        expect(
            Object.keys(projectWorkloadConfigVariableSchema.shape).sort()
        ).toEqual(['key', 'scope', 'secret', 'source', 'value'])

        expect(
            projectWorkloadConfigSnapshotSchema.safeParse(SNAPSHOT).success
        ).toBe(true)
        expect(
            projectWorkloadConfigSnapshotSchema.safeParse({
                ...SNAPSHOT,
                variables: [{ ...SNAPSHOT.variables[0], source: 'unknown' }],
            }).success
        ).toBe(false)
        expect(
            projectWorkloadConfigSnapshotSchema.safeParse({
                ...SNAPSHOT,
                variables: [{ ...SNAPSHOT.variables[0], scope: 'deploy' }],
            }).success
        ).toBe(false)
    })

    it('declares the standard domain error codes', () => {
        expect(errorCodes(projectWorkloadConfigContract)).toEqual(
            expect.arrayContaining([...STANDARD_ERROR_CODES])
        )
    })
})
