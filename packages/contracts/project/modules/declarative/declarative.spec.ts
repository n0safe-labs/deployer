import { describe, expect, it } from 'vitest'

import {
    collectSecretReferences,
    declarativeApplyResultSchema,
    declarativeDriftSchema,
    declarativeEnvironmentCloneInputSchema,
    declarativeEnvironmentCloneResultSchema,
    declarativeEnvironmentPauseInputSchema,
    declarativeEnvironmentPauseResultSchema,
    declarativeHistoryEntrySchema,
    declarativeHistoryQuerySchema,
    declarativePlanSchema,
    declarativeSecretBindingSchema,
    declarativeSecretCreateInputSchema,
    hashSecretValue,
    manifestIssueDiagnostic,
    manifestIssueCode,
    matrixCopyInputSchema,
    matrixDiff,
    matrixHash,
    matrixPreviewSchema,
    matrixRowInputSchema,
    matrixSaveInputSchema,
    parseSecretReference,
    validateMatrixRows,
} from './index'

import type { DeclarativeHistoryEntry } from './index'

const projectId = '00000000-0000-4000-8000-000000000000'
const environmentId = '11111111-1111-4111-8111-111111111111'
const variableId = '22222222-2222-4222-8222-222222222222'

const emptySummary = {
    create: 0,
    update: 0,
    unchanged: 0,
    remove: 0,
    manual: 0,
    errors: 0,
} as const

function minimalPlan() {
    return {
        projectId,
        manifestHash: 'manifest-hash',
        planHash: 'plan-hash',
        noop: true,
        summary: emptySummary,
        changes: [],
        issues: [],
        resolvedConfig: { project: {}, services: {} },
        preview: null,
        diagnostics: [],
        secretReferences: [],
        plannedAt: '2026-12-13T00:00:00.000Z',
    }
}

function minimalHistory(): DeclarativeHistoryEntry {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        projectId,
        operation: 'plan',
        status: 'planned',
        actorId: null,
        actorName: 'operator',
        manifestHash: 'manifest-hash',
        planHash: 'plan-hash',
        expectedPlanHash: null,
        summary: emptySummary,
        changes: [],
        diagnostics: [],
        secretReferences: [],
        createdAt: '2026-12-13T00:00:00.000Z',
    }
}

describe('declarative diagnostics', () => {
    it('maps manifest prose onto deterministic codes', () => {
        expect(
            manifestIssueCode(
                'Removal never deletes: the service exists in live state but not in the manifest.'
            )
        ).toBe('removal_skipped')
        expect(
            manifestIssueCode('"web" depends on unknown service "db".')
        ).toBe('unknown_reference')
        expect(
            manifestIssueCode(
                '"TOKEN" is manually owned (sync: false) and is not set; apply leaves it untouched.'
            )
        ).toBe('env_manual')
        expect(manifestIssueCode('Duplicate service "web".')).toBe('duplicate')
        expect(
            manifestIssueCode(
                'Manifest plan/apply supports up to 100 services per project.'
            )
        ).toBe('limit_exceeded')
        expect(manifestIssueCode('something else entirely')).toBe(
            'manifest_invalid'
        )
    })

    it('keeps the path and severity of a planner issue', () => {
        expect(
            manifestIssueDiagnostic({
                path: 'services[0].env.TOKEN',
                message: '"TOKEN" is manually owned.',
                severity: 'warning',
            })
        ).toEqual({
            path: 'services[0].env.TOKEN',
            code: 'env_manual',
            message: '"TOKEN" is manually owned.',
            severity: 'warning',
        })
    })
})

describe('secret references', () => {
    it('accepts exactly one lowercase segment', () => {
        expect(parseSecretReference('secret://api-key')).toEqual({
            name: 'api-key',
        })
        expect(parseSecretReference('secret://a.b_c-1')).toEqual({
            name: 'a.b_c-1',
        })
        expect(parseSecretReference(`secret://${'a'.repeat(64)}`)).toEqual({
            name: 'a'.repeat(64),
        })
    })

    it('rejects multi-segment and malformed refs', () => {
        expect(parseSecretReference('secret://provider/key')).toBeNull()
        expect(parseSecretReference('secret://')).toBeNull()
        expect(parseSecretReference('secret://UPPER')).toBeNull()
        expect(parseSecretReference('secret://-dash')).toBeNull()
        expect(parseSecretReference('secret://two segments')).toBeNull()
        expect(parseSecretReference(`secret://${'a'.repeat(65)}`)).toBeNull()
        expect(parseSecretReference('vault://name')).toBeNull()
        expect(parseSecretReference(42)).toBeNull()
    })

    it('collects refs from services[].env and dedupes users', () => {
        const document = {
            services: [
                {
                    name: 'web',
                    env: {
                        DATABASE_URL: 'secret://db-password',
                        LOG_LEVEL: 'debug',
                        TOKEN: { sync: false },
                    },
                },
                {
                    name: 'api',
                    env: {
                        DATABASE_URL: 'secret://db-password',
                        EXTERNAL: 'secret://provider/key',
                    },
                },
            ],
        }
        expect(collectSecretReferences(document)).toEqual([
            { name: 'db-password', usedBy: ['web', 'api'] },
        ])
        expect(collectSecretReferences({ services: 'nope' })).toEqual([])
        expect(collectSecretReferences(null)).toEqual([])
    })

    it('hashes a value deterministically without returning it', () => {
        const first = hashSecretValue('super-secret')
        expect(first).toMatch(/^[0-9a-f]{64}$/)
        expect(hashSecretValue('super-secret')).toBe(first)
        expect(hashSecretValue('other-secret')).not.toBe(first)
        expect(first).not.toContain('super-secret')
    })
})

describe('matrix rows', () => {
    it('reports duplicates, missing required values and invalid types', () => {
        const diagnostics = validateMatrixRows([
            { key: 'A' },
            { key: 'A' },
            { key: 'PORT', valueType: 'number', value: 'eighty' },
            { key: 'FLAG', valueType: 'boolean', value: 'yes' },
            { key: 'URL', valueType: 'url', value: 'not a url' },
            { key: 'MODE', value: 'staging', allowedValues: ['prod'] },
            { key: 'TOKEN', required: true },
        ])
        const codes = diagnostics.map((diagnostic) => diagnostic.code)
        expect(codes).toContain('matrix_duplicate_key')
        expect(codes).toContain('matrix_required_missing')
        expect(codes).toContain('matrix_type_invalid')
        expect(codes).toContain('matrix_allowed_value')
        expect(
            diagnostics.every((diagnostic) => diagnostic.severity === 'error')
        ).toBe(true)
    })

    it('accepts a required secret reference with no plaintext value', () => {
        expect(
            validateMatrixRows([
                {
                    key: 'TOKEN',
                    required: true,
                    isSecret: true,
                    secretRef: 'secret://api-token',
                },
            ])
        ).toEqual([])
    })

    it('separates a malformed ref from a missing one', () => {
        expect(
            validateMatrixRows([
                { key: 'A', secretRef: 'secret://provider/key' },
                { key: 'B', isSecret: true },
            ]).map((diagnostic) => diagnostic.code)
        ).toEqual(['secret_reference_invalid', 'secret_reference_missing'])
    })

    it('diffs by field name and never prints a value', () => {
        const entries = matrixDiff(
            [
                { key: 'A', scope: 'runtime' },
                { key: 'B', scope: 'build' },
                { key: 'C', value: 'super-secret-value' },
            ],
            [
                {
                    key: 'A',
                    scope: 'runtime',
                    required: false,
                    valueType: 'string',
                    allowedValues: [],
                    secretRef: null,
                },
                {
                    key: 'C',
                    valueHash: hashSecretValue('another-value'),
                },
                { key: 'OLD' },
            ]
        )
        expect(entries).toEqual([
            { key: 'A', action: 'no-op', fields: [] },
            {
                key: 'B',
                action: 'create',
                fields: ['scope', 'required', 'valueType', 'allowedValues'],
            },
            { key: 'C', action: 'update', fields: ['value'] },
            { key: 'OLD', action: 'delete-candidate', fields: [] },
        ])
        expect(JSON.stringify(entries)).not.toContain('super-secret-value')
    })

    it('hashes the shape deterministically and ignores plaintext values', () => {
        const cell = {
            environmentId,
            present: true,
            hasValue: true,
            hash: hashSecretValue('value'),
            scope: 'runtime' as const,
            required: true,
            valueType: 'string' as const,
            allowedValues: ['a', 'b'],
            secretRef: null,
        }
        const rows = [{ key: 'A', cells: [cell] }]
        const reordered = [
            {
                key: 'A',
                cells: [
                    {
                        ...cell,
                        allowedValues: ['b', 'a'],
                        // Extra property: a plaintext value must not change the hash.
                        value: 'plaintext',
                    },
                ],
            },
        ]
        expect(matrixHash(rows)).toBe(matrixHash(reordered))
        expect(matrixHash(rows)).toMatch(/^[0-9a-f]{64}$/)
        expect(
            matrixHash([{ key: 'A', cells: [{ ...cell, hash: 'other' }] }])
        ).not.toBe(matrixHash(rows))
        expect(
            matrixHash([
                { key: 'A', cells: [{ ...cell, secretRef: 'secret://x' }] },
            ])
        ).not.toBe(matrixHash(rows))
    })
})

describe('declarative outputs', () => {
    it('parses a minimal plan', () => {
        expect(declarativePlanSchema.safeParse(minimalPlan()).success).toBe(
            true
        )
    })

    it('parses a minimal apply result', () => {
        const result = {
            projectId,
            manifestHash: 'manifest-hash',
            planHash: 'plan-hash',
            appliedAt: '2026-12-13T00:00:00.000Z',
            applied: [],
            skipped: [],
            issues: [],
            diagnostics: [],
        }
        expect(declarativeApplyResultSchema.safeParse(result).success).toBe(
            true
        )
    })

    it('parses drift with secret drift and rejects a missing field', () => {
        const drift = {
            projectId,
            managed: true,
            appliedAt: null,
            manifestHash: null,
            drifted: false,
            changes: [],
            diagnostics: [],
            secretDrift: [
                {
                    name: 'api-token',
                    ref: 'secret://api-token',
                    changed: false,
                    hash: null,
                },
            ],
        }
        expect(declarativeDriftSchema.safeParse(drift).success).toBe(true)
        expect(
            declarativeDriftSchema.safeParse({
                ...drift,
                secretDrift: undefined,
            }).success
        ).toBe(false)
    })

    it('parses a history page and applies query defaults', () => {
        expect(
            declarativeHistoryEntrySchema.safeParse(minimalHistory()).success
        ).toBe(true)
        expect(declarativeHistoryQuerySchema.parse({})).toEqual({
            limit: 20,
            offset: 0,
        })
        expect(
            declarativeHistoryQuerySchema.parse({
                limit: '5',
                offset: '10',
                operation: 'apply',
            })
        ).toEqual({ limit: 5, offset: 10, operation: 'apply' })
        expect(
            declarativeHistoryQuerySchema.safeParse({ limit: 101 }).success
        ).toBe(false)
    })

    it('parses the secret registry shapes', () => {
        expect(
            declarativeSecretBindingSchema.safeParse({
                id: '33333333-3333-4333-8333-333333333333',
                name: 'api-token',
                ref: 'secret://api-token',
                environmentId,
                environmentName: 'production',
                variableId,
                key: 'API_TOKEN',
                description: null,
                createdAt: '2026-12-13T00:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            declarativeSecretCreateInputSchema.safeParse({
                name: 'API_TOKEN',
                environmentId,
                variableId,
            }).success
        ).toBe(false)
    })
})

describe('declarative matrix contracts', () => {
    it('applies row defaults', () => {
        expect(
            matrixRowInputSchema.parse({ key: 'DATABASE_URL' })
        ).toMatchObject({
            key: 'DATABASE_URL',
            scope: 'runtime',
            required: false,
            valueType: 'string',
            allowedValues: [],
            isSecret: false,
        })
    })

    it('requires the preview hash on save', () => {
        const input = {
            environmentId,
            rows: [{ key: 'A' }],
        }
        expect(matrixSaveInputSchema.safeParse(input).success).toBe(false)
        expect(
            matrixSaveInputSchema.safeParse({ ...input, expectedHash: 'hash' })
                .success
        ).toBe(true)
    })

    it('defaults a copy to a dry run', () => {
        expect(
            matrixCopyInputSchema.parse({
                fromEnvironmentId: environmentId,
                toEnvironmentId: projectId,
            }).dryRun
        ).toBe(true)
    })

    it('parses a minimal preview', () => {
        const view = {
            projectId,
            environments: [
                {
                    id: environmentId,
                    name: 'production',
                    paused: false,
                    kind: 'stable',
                },
            ],
            rows: [],
            diagnostics: [],
            hash: 'hash',
        }
        expect(
            matrixPreviewSchema.safeParse({
                environmentId,
                hash: 'hash',
                changes: [],
                diagnostics: [],
                view,
            }).success
        ).toBe(true)
    })
})

describe('declarative environment lifecycle', () => {
    it('defaults clone copy flags and dry-run for a new target', () => {
        const parsed = declarativeEnvironmentCloneInputSchema.parse({
            target: { mode: 'new', name: 'staging' },
        })
        expect(parsed).toEqual({
            target: { mode: 'new', name: 'staging' },
            copy: { services: true, variables: true, resources: true },
            dryRun: true,
        })
    })

    it('accepts an existing target and explicit copy flags', () => {
        expect(
            declarativeEnvironmentCloneInputSchema.parse({
                target: { mode: 'existing', environmentId },
                copy: { variables: false },
                dryRun: false,
            })
        ).toEqual({
            target: { mode: 'existing', environmentId },
            copy: { services: true, variables: false, resources: true },
            dryRun: false,
        })
    })

    it('rejects a target without its identity', () => {
        expect(
            declarativeEnvironmentCloneInputSchema.safeParse({
                target: { mode: 'new' },
            }).success
        ).toBe(false)
        expect(
            declarativeEnvironmentCloneInputSchema.safeParse({
                target: { mode: 'existing' },
            }).success
        ).toBe(false)
    })

    it('requires an honest pause confirmation', () => {
        expect(
            declarativeEnvironmentPauseInputSchema.safeParse({ paused: true })
                .success
        ).toBe(false)
        expect(
            declarativeEnvironmentPauseInputSchema.safeParse({
                paused: true,
                confirm: false,
            }).success
        ).toBe(false)
        expect(
            declarativeEnvironmentPauseInputSchema.parse({
                paused: true,
                confirm: true,
            })
        ).toEqual({ paused: true, confirm: true })
    })

    it('parses the clone and pause results', () => {
        expect(
            declarativeEnvironmentCloneResultSchema.safeParse({
                sourceEnvironmentId: environmentId,
                targetEnvironmentId: null,
                targetName: 'staging',
                dryRun: true,
                changes: [
                    {
                        entity: 'variable',
                        name: 'DATABASE_URL',
                        action: 'create',
                        fields: ['value'],
                    },
                ],
                diagnostics: [],
            }).success
        ).toBe(true)
        expect(
            declarativeEnvironmentPauseResultSchema.safeParse({
                environmentId,
                name: 'production',
                paused: true,
            }).success
        ).toBe(true)
    })
})
