import { describe, expect, it } from 'vitest'

import type {
    DeclarativeDrift,
    DeclarativeHistoryEntry,
    DeclarativePlan,
    MatrixCell,
    MatrixCopyResult,
    MatrixPreview,
    MatrixView,
} from '@deployer/bff-contracts/modules/declarative'

import {
    blankEditableRow,
    cellState,
    cloneChangeSummaryText,
    cloneFormErrors,
    copyPreviewSummary,
    declarativeErrorKind,
    declarativeErrorMessage,
    defaultCloneForm,
    defaultSecretBindingForm,
    driftSummary,
    editableRowsFromView,
    environmentRowPaused,
    historyEntrySummary,
    isEnvironmentPausedError,
    isStaleHashError,
    isStalePlanHashError,
    maskedCellDisplay,
    matrixKeyProblem,
    newRowProblem,
    parseAllowedValues,
    parseDeclarativeSource,
    pauseConsequence,
    pauseInput,
    planApplyBlockedReason,
    planFingerprint,
    planReport,
    planRequestBody,
    applyRequestBody,
    planSecretRefs,
    previewSummary,
    promoteAwaitingApproval,
    promoteResultText,
    secretBindingErrors,
    secretBindingLabel,
    secretNameProblem,
    shortHash,
    summarizeCloneChanges,
    summarizeMatrixChanges,
    toCloneInput,
    toMatrixRowInputs,
    toSecretCreateInput,
} from './model'

const ENV = '11111111-1111-1111-1111-111111111111'

function cell(overrides: Partial<MatrixCell> = {}): MatrixCell {
    return {
        environmentId: ENV,
        present: true,
        hasValue: true,
        masked: false,
        hash: 'abcdef0123456789',
        value: 'staging-value',
        scope: 'runtime',
        required: false,
        valueType: 'string',
        allowedValues: [],
        secretRef: null,
        problems: [],
        ...overrides,
    }
}

describe('maskedCellDisplay', () => {
    it('never shows a value for a masked cell, even if one arrived', () => {
        const secret = cell({
            masked: true,
            value: 'must-never-render',
            hash: '0123456789abcdef',
            secretRef: 'secret://db-password',
        })
        expect(maskedCellDisplay(secret)).toBe('•••• 01234567…')
        expect(maskedCellDisplay(secret)).not.toContain('must-never-render')
    })

    it('shows a hash placeholder when a secret has no hash yet', () => {
        expect(
            maskedCellDisplay(cell({ masked: true, value: null, hash: null }))
        ).toBe('Secret — no value shown')
    })

    it('shows the value of a non-secret cell', () => {
        expect(maskedCellDisplay(cell())).toBe('staging-value')
        expect(maskedCellDisplay(cell({ value: null }))).toBe('—')
    })
})

describe('shortHash', () => {
    it('shortens long hashes and keeps short ones whole', () => {
        expect(shortHash('0123456789abcdef')).toBe('01234567…')
        expect(shortHash('abc')).toBe('abc')
        expect(shortHash(null)).toBe('—')
        expect(shortHash('')).toBe('—')
    })
})

describe('cellState', () => {
    it('maps a present value to Set', () => {
        expect(cellState(cell()).kind).toBe('ok')
        expect(cellState(cell()).word).toBe('Set')
    })

    it('maps a masked secret cell to secret-masked, never ok', () => {
        const state = cellState(
            cell({ masked: true, value: null, secretRef: 'secret://x' })
        )
        expect(state.kind).toBe('secret-masked')
        expect(state.masked).toBe(true)
    })

    it('maps a required gap to required and a plain absence to missing', () => {
        expect(
            cellState(cell({ present: false, hasValue: false, required: true }))
                .kind
        ).toBe('required')
        expect(cellState(cell({ present: false, hasValue: false })).kind).toBe(
            'missing'
        )
    })

    it('maps problems to invalid ahead of the masked state', () => {
        const state = cellState(
            cell({
                masked: true,
                value: null,
                problems: ['not in allowed values'],
            })
        )
        expect(state.kind).toBe('invalid')
        expect(state.tone).toBe('fault')
        expect(state.display).not.toContain('not in allowed')
    })
})

describe('editable rows', () => {
    const view: MatrixView = {
        projectId: '22222222-2222-2222-2222-222222222222',
        hash: 'view-hash',
        diagnostics: [],
        environments: [
            { id: ENV, name: 'staging', paused: false, kind: 'stable' },
        ],
        rows: [
            {
                key: 'DATABASE_URL',
                cells: [
                    cell({
                        masked: true,
                        value: null,
                        secretRef: 'secret://db',
                    }),
                ],
            },
            { key: 'PLAIN', cells: [cell({ value: 'hello' })] },
        ],
    }

    it('never seeds a secret draft from a read value', () => {
        const rows = editableRowsFromView(
            {
                ...view,
                rows: [
                    {
                        key: 'DATABASE_URL',
                        cells: [
                            cell({
                                masked: true,
                                value: 'must-never-seed',
                                secretRef: 'secret://db',
                            }),
                        ],
                    },
                ],
            },
            ENV
        )
        expect(rows[0]?.value).toBeNull()
        expect(rows[0]?.isSecret).toBe(true)
    })

    it('seeds non-secret drafts from their read values', () => {
        const rows = editableRowsFromView(view, ENV)
        expect(rows.find((row) => row.key === 'PLAIN')?.value).toBe('hello')
    })

    it('parses allowed values and builds wire rows without empty secrets', () => {
        expect(parseAllowedValues(' a, b ,a,, c ')).toEqual(['a', 'b', 'c'])
        const rows = toMatrixRowInputs([
            {
                ...blankEditableRow('TOKEN'),
                isSecret: true,
                secretRef: ' secret://token ',
                allowedValuesText: 'x, y',
                value: null,
            },
        ])
        expect(rows[0]).toMatchObject({
            key: 'TOKEN',
            secretRef: 'secret://token',
            value: null,
            allowedValues: ['x', 'y'],
        })
    })

    it('validates new variable keys', () => {
        expect(matrixKeyProblem('')).toBeDefined()
        expect(matrixKeyProblem('1BAD')).toBeDefined()
        expect(matrixKeyProblem('GOOD_KEY1')).toBeUndefined()
        expect(newRowProblem('PLAIN', ['PLAIN'])).toContain('already')
        expect(newRowProblem('NEW_KEY', ['PLAIN'])).toBeUndefined()
    })
})

describe('preview and copy summaries', () => {
    it('counts changes by action without values', () => {
        const summary = summarizeMatrixChanges([
            { key: 'A', action: 'create', fields: ['value'] },
            { key: 'B', action: 'update', fields: ['scope'] },
            { key: 'C', action: 'no-op', fields: [] },
            { key: 'D', action: 'delete-candidate', fields: [] },
        ])
        expect(summary).toEqual({
            create: 1,
            update: 1,
            unchanged: 1,
            deleteCandidate: 1,
            total: 4,
        })
    })

    it('summarises a preview with its short hash only', () => {
        const preview = {
            environmentId: ENV,
            hash: '0123456789abcdef',
            changes: [{ key: 'A', action: 'create', fields: [] }],
            diagnostics: [],
            view: {
                projectId: ENV,
                environments: [],
                rows: [],
                diagnostics: [],
                hash: 'h',
            },
        } satisfies MatrixPreview
        const summary = previewSummary(preview)
        expect(summary.shortHash).toBe('01234567…')
        expect(summary.text).toContain('1 create')
    })

    it('summarises a copy with copied count and diff', () => {
        const result = {
            environmentId: ENV,
            hash: 'fedcba9876543210',
            copied: 3,
            changes: [{ key: 'A', action: 'create', fields: [] }],
            diagnostics: [],
            view: {
                projectId: ENV,
                environments: [],
                rows: [],
                diagnostics: [],
                hash: 'h',
            },
        } satisfies MatrixCopyResult
        const summary = copyPreviewSummary(result)
        expect(summary.copied).toBe(3)
        expect(summary.text).toContain('3 copied')
        expect(summary.shortHash).toBe('fedcba98…')
    })
})

describe('clone form', () => {
    const source = ENV
    const other = '33333333-3333-3333-3333-333333333333'

    it('defaults to a new environment copying everything', () => {
        const form = defaultCloneForm()
        expect(form.copyServices).toBe(true)
        expect(cloneFormErrors(form, source, [other]).name).toBeDefined()
    })

    it('requires a distinct existing target', () => {
        const errors = cloneFormErrors(
            {
                ...defaultCloneForm(),
                mode: 'existing',
                existingEnvironmentId: source,
            },
            source,
            [source, other]
        )
        expect(errors.existingEnvironmentId).toBeDefined()
    })

    it('builds a dry-run input first, then the real one', () => {
        const form = {
            ...defaultCloneForm(),
            name: ' staging-2 ',
            kind: 'ephemeral',
        }
        expect(cloneFormErrors(form, source, [])).toEqual({})
        expect(toCloneInput(form, true)).toEqual({
            target: { mode: 'new', name: 'staging-2', kind: 'ephemeral' },
            copy: { services: true, variables: true, resources: true },
            dryRun: true,
        })
        expect(toCloneInput(form, false).dryRun).toBe(false)
    })

    it('summarises clone changes by name and field names only', () => {
        const summary = summarizeCloneChanges([
            {
                entity: 'variable',
                name: 'DATABASE_URL',
                action: 'create',
                fields: ['key', 'value'],
            },
            {
                entity: 'service-link',
                name: 'api',
                action: 'no-op',
                fields: [],
            },
        ])
        expect(summary.create).toBe(1)
        expect(summary.lines[0]).toContain('DATABASE_URL')
        expect(cloneChangeSummaryText(summary)).toContain('1 create')
    })

    it('is a clone, never a promotion', () => {
        const text = cloneChangeSummaryText(
            summarizeCloneChanges([
                {
                    entity: 'environment',
                    name: 'qa',
                    action: 'create',
                    fields: [],
                },
            ])
        )
        expect(text.toLowerCase()).not.toContain('promot')
    })
})

describe('pause gating', () => {
    it('always sends an explicit confirm', () => {
        expect(pauseInput(true)).toEqual({ paused: true, confirm: true })
        expect(pauseInput(false)).toEqual({ paused: false, confirm: true })
    })

    it('words pause as stopping new deployments only', () => {
        expect(pauseConsequence('production', true)).toContain(
            'stops accepting new deployments'
        )
        expect(pauseConsequence('production', true)).toContain(
            'nothing is deleted'
        )
        expect(pauseConsequence('production', false)).toContain(
            'accepts new deployments again'
        )
    })

    it('reads paused from a list row as not active', () => {
        const row = {
            projectId: ENV,
            projectName: 'shop',
            id: '33333333-3333-3333-3333-333333333333',
            name: 'production',
            slug: 'production',
            kind: 'stable',
            active: false,
            requireApproval: true,
            status: 'healthy',
        } as const
        expect(environmentRowPaused(row)).toBe(true)
    })
})

describe('promote result', () => {
    it('names the awaiting_approval state', () => {
        expect(promoteAwaitingApproval('awaiting_approval')).toBe(true)
        expect(promoteAwaitingApproval('success')).toBe(false)
        expect(
            promoteResultText({
                status: 'awaiting_approval',
                message: 'Promotion queued',
            })
        ).toContain('awaiting approval')
    })
})

describe('secret bindings', () => {
    it('follows the contract name grammar', () => {
        expect(secretNameProblem('db-password')).toBeUndefined()
        expect(secretNameProblem('DB-Password')).toBeDefined()
        expect(secretNameProblem('')).toBeDefined()
        expect(secretNameProblem('-leading')).toBeDefined()
    })

    it('requires an environment and an existing variable, never a value', () => {
        const empty = defaultSecretBindingForm()
        const errors = secretBindingErrors(empty)
        expect(errors.environmentId).toBeDefined()
        expect(errors.variableId).toBeDefined()
        expect(
            toSecretCreateInput({
                name: ' db-password ',
                environmentId: ENV,
                variableId: '44444444-4444-4444-4444-444444444444',
                description: ' ',
            })
        ).toEqual({
            name: 'db-password',
            environmentId: ENV,
            variableId: '44444444-4444-4444-4444-444444444444',
        })
    })

    it('labels a binding by ref and key only', () => {
        const binding = {
            id: ENV,
            name: 'db-password',
            ref: 'secret://db-password',
            environmentId: ENV,
            environmentName: 'production',
            variableId: ENV,
            key: 'DATABASE_PASSWORD',
            description: null,
            createdAt: '2026-01-01T00:00:00.000Z',
        }
        expect(secretBindingLabel(binding)).toBe(
            'secret://db-password → DATABASE_PASSWORD'
        )
    })
})

describe('history, drift and plans', () => {
    it('shows history secret refs as ref and hash only', () => {
        const entry = {
            id: ENV,
            projectId: ENV,
            operation: 'apply',
            status: 'applied',
            actorId: 'u1',
            actorName: 'Ada',
            manifestHash: 'aaaaaaaaaaaaaaaa',
            planHash: 'bbbbbbbbbbbbbbbb',
            expectedPlanHash: null,
            summary: {
                create: 1,
                update: 0,
                unchanged: 0,
                remove: 0,
                manual: 0,
                errors: 0,
            },
            changes: [
                {
                    entity: 'service',
                    name: 'api',
                    action: 'create',
                    fields: [],
                },
            ],
            diagnostics: [],
            secretReferences: [
                {
                    name: 'db-password',
                    ref: 'secret://db-password',
                    hash: '0123456789abcdef',
                    present: true,
                },
            ],
            createdAt: '2026-01-01T00:00:00.000Z',
        } satisfies DeclarativeHistoryEntry
        const summary = historyEntrySummary(entry)
        expect(summary.actor).toBe('Ada')
        expect(summary.changedResources[0]).toContain('service api')
        expect(summary.secretRefs[0]?.ref).toBe('secret://db-password')
        expect(summary.secretRefs[0]?.shortHash).toBe('01234567…')
        expect(JSON.stringify(summary)).not.toContain('staging-value')
    })

    it('summarises drift as a read-only badge', () => {
        const drift = {
            projectId: ENV,
            managed: true,
            appliedAt: '2026-01-01T00:00:00.000Z',
            manifestHash: 'aaaaaaaaaaaaaaaa',
            drifted: true,
            changes: [
                {
                    entity: 'service',
                    name: 'api',
                    action: 'update',
                    fields: ['port'],
                },
            ],
            diagnostics: [],
            secretDrift: [
                {
                    name: 'db-password',
                    ref: 'secret://db-password',
                    changed: true,
                    hash: '0123456789abcdef',
                },
            ],
        } satisfies DeclarativeDrift
        const summary = driftSummary(drift)
        expect(summary.word).toBe('Drifted')
        expect(summary.changedSecrets).toBe(1)
        expect(summary.changes[0]).toContain('port')
    })

    it('shows plan secret references as ref and hash only', () => {
        const plan = {
            secretReferences: [
                {
                    name: 'api-token',
                    ref: 'secret://api-token',
                    hash: null,
                    present: false,
                    usedBy: ['api'],
                },
            ],
        } as Pick<DeclarativePlan, 'secretReferences'>
        expect(planSecretRefs(plan)).toEqual([
            {
                name: 'api-token',
                ref: 'secret://api-token',
                shortHash: '—',
                present: false,
            },
        ])
    })
})

describe('typed refusals', () => {
    it('recognises environment_paused from code, data code, or message', () => {
        expect(isEnvironmentPausedError({ code: 'environment_paused' })).toBe(
            true
        )
        expect(
            isEnvironmentPausedError({
                data: { code: 'environment_paused' },
            })
        ).toBe(true)
        expect(
            isEnvironmentPausedError(
                new Error("Environment 'prod' is paused (environment_paused)")
            )
        ).toBe(true)
        expect(isEnvironmentPausedError(new Error('boom'))).toBe(false)
    })

    it('recognises a stale preview hash', () => {
        expect(
            isStaleHashError(
                new Error(
                    'The matrix changed since it was previewed (expectedHash mismatch)'
                )
            )
        ).toBe(true)
        expect(isStaleHashError({ code: 'HASH_MISMATCH' })).toBe(true)
        expect(isStaleHashError(new Error('boom'))).toBe(false)
    })

    it('classifies each refusal distinctly', () => {
        expect(declarativeErrorKind({ code: 'environment_paused' })).toBe(
            'environment_paused'
        )
        expect(declarativeErrorKind(new Error('expectedHash mismatch'))).toBe(
            'stale_hash'
        )
        expect(declarativeErrorKind(new Error('boom'))).toBe('unknown')
    })
})

function declarativePlan(
    overrides: Partial<DeclarativePlan> = {}
): DeclarativePlan {
    return {
        projectId: '22222222-2222-4222-8222-222222222222',
        manifestHash: 'manifest-hash-0123456789',
        planHash: 'plan-hash-0123456789',
        noop: false,
        summary: {
            create: 1,
            update: 1,
            unchanged: 2,
            remove: 0,
            manual: 0,
            errors: 0,
        },
        changes: [
            {
                entity: 'service',
                name: 'api',
                action: 'update',
                fields: [
                    {
                        field: 'env.DATABASE_URL',
                        from: 'postgres://from-secret-literal',
                        to: 'postgres://to-secret-literal',
                    },
                ],
            },
        ],
        issues: [],
        resolvedConfig: {
            project: { 'domains.domain': 'internal-secret.example' },
            services: { api: { TOKEN: 'resolved-secret-value' } },
        },
        dynamicEnvironment: [],
        preview: null,
        diagnostics: [],
        secretReferences: [
            {
                name: 'api-token',
                ref: 'secret://api-token',
                hash: 'abcdef0123456789',
                present: true,
                usedBy: ['api'],
            },
        ],
        plannedAt: '2026-12-15T00:00:00.000Z',
        ...overrides,
    }
}

describe('declarative plan helpers', () => {
    it('reports counts, field names and secret refs without values', () => {
        const report = planReport(declarativePlan())
        expect(report.summaryText).toBe('1 create · 1 update · 2 unchanged')
        expect(report.changeLines).toEqual([
            'service api — update (env.DATABASE_URL)',
        ])
        expect(report.secretRefs).toEqual([
            {
                name: 'api-token',
                ref: 'secret://api-token',
                shortHash: 'abcdef01…',
                present: true,
            },
        ])
        const serialized = JSON.stringify(report)
        expect(serialized).not.toContain('from-secret-literal')
        expect(serialized).not.toContain('to-secret-literal')
        expect(serialized).not.toContain('resolved-secret-value')
        expect(serialized).not.toContain('internal-secret.example')
        expect(report.planHash).toBe('plan-hash-0123456789')
    })

    it('blocks apply for diagnostics errors, issues and noop', () => {
        expect(planApplyBlockedReason(declarativePlan())).toBeNull()
        expect(
            planApplyBlockedReason(declarativePlan({ noop: true }))
        ).toContain('no-op')
        expect(
            planApplyBlockedReason(
                declarativePlan({
                    issues: [
                        {
                            path: 'environments.qa',
                            message: 'Removal never deletes',
                            severity: 'info',
                        },
                    ],
                })
            )
        ).toContain('issues')
        expect(
            planApplyBlockedReason(
                declarativePlan({
                    diagnostics: [
                        {
                            path: 'services.api',
                            code: 'duplicate',
                            message: 'Duplicate service',
                            severity: 'error',
                        },
                    ],
                })
            )
        ).toContain('diagnostics')
    })

    it('fingerprints editor text and environment for stale-plan detection', () => {
        const caught = planFingerprint('kind: Project', 'production')
        expect(planFingerprint('kind: Project', 'staging')).not.toBe(caught)
        expect(planFingerprint('kind: Project\n', 'production')).not.toBe(
            caught
        )
        expect(planFingerprint('kind: Project', 'production')).toBe(caught)
    })

    it('builds plan/apply bodies with an optional environment', () => {
        expect(planRequestBody({ a: 1 })).toEqual({ document: { a: 1 } })
        expect(planRequestBody({ a: 1 }, ' staging ')).toEqual({
            document: { a: 1 },
            environment: 'staging',
        })
        expect(applyRequestBody({ a: 1 }, 'hash', 'production')).toEqual({
            document: { a: 1 },
            environment: 'production',
            expectedPlanHash: 'hash',
        })
    })

    it('recognises a stale plan hash refusal specifically', () => {
        expect(
            isStalePlanHashError(
                new Error(
                    'The plan changed since it was approved; re-run plan and approve the new diff.'
                )
            )
        ).toBe(true)
        expect(isStalePlanHashError({ code: 'PLAN_HASH_MISMATCH' })).toBe(true)
        expect(isStalePlanHashError(new Error('environment_paused'))).toBe(
            false
        )
        expect(isStalePlanHashError(new Error('boom'))).toBe(false)
    })

    it('extracts a refusal message without inventing success', () => {
        expect(declarativeErrorMessage(new Error('refused'), 'fallback')).toBe(
            'refused'
        )
        expect(
            declarativeErrorMessage({ data: { reason: 'why' } }, 'fallback')
        ).toBe('fallback')
        expect(declarativeErrorMessage(null, 'fallback')).toBe('fallback')
    })
})

describe('parseDeclarativeSource', () => {
    it('parses YAML and JSON documents with no diagnostics', () => {
        expect(
            parseDeclarativeSource(
                'apiVersion: deployer/v1\nproject:\n  name: shop\n'
            )
        ).toMatchObject({
            diagnostics: [],
            value: { apiVersion: 'deployer/v1', project: { name: 'shop' } },
        })
        expect(
            parseDeclarativeSource('{"apiVersion":"deployer/v1"}').diagnostics
        ).toEqual([])
    })

    it('reports syntax errors and empty documents without throwing', () => {
        expect(parseDeclarativeSource('apiVersion: [\n')).toMatchObject({
            value: null,
            diagnostics: [
                { path: '$', code: 'yaml_syntax', severity: 'error' },
            ],
        })
        expect(parseDeclarativeSource('# only a comment\n')).toMatchObject({
            value: null,
            diagnostics: [{ code: 'empty_document', severity: 'error' }],
        })
    })
})
