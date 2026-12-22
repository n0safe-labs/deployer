import { describe, expect, it } from 'vitest'

import type {
    RetentionPolicy,
    RetentionRun,
} from '@deployer/bff-contracts/modules/retention/retention'

import {
    archiveStatusModel,
    classifyRetentionError,
    emptyRetentionPolicyForm,
    lastRunTimeline,
    POLICY_STATUS,
    policyFormToInput,
    policyLimitsSummary,
    policyScopeKind,
    policyScopeLabel,
    policyStatusModel,
    RUN_STATUS,
    runCheckpointLabel,
    runCountsSummary,
    runModeLabel,
    runStatusModel,
} from './model'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const SERVICE = '22222222-2222-4222-8222-222222222222'

const POLICY: RetentionPolicy = {
    id: '33333333-3333-4333-8333-333333333333',
    organizationId: 'org-a',
    projectId: null,
    serviceId: null,
    scopeKey: 'org-a||',
    name: '',
    enabled: true,
    retentionDays: 30,
    maxBytes: null,
    maxEntries: null,
    archiveBeforeDelete: false,
    rowVersion: 1,
    createdBy: 'admin-1',
    updatedBy: 'admin-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const RUN: RetentionRun = {
    id: '44444444-4444-4444-8444-444444444444',
    policyId: POLICY.id,
    organizationId: 'org-a',
    projectId: null,
    serviceId: null,
    scopeKey: 'org-a||',
    trigger: 'manual',
    status: 'succeeded',
    dryRun: false,
    cutoff: '2026-11-16T00:00:00.000Z',
    eligible: 2,
    eligibleBytes: 22,
    deleted: 2,
    archived: 0,
    batches: 1,
    checkpoint: null,
    error: null,
    refusalCode: null,
    dependency: null,
    notChecked: [],
    actorId: 'admin-1',
    startedAt: '2026-12-16T00:00:00.000Z',
    finishedAt: '2026-12-16T00:00:01.000Z',
}

describe('runtime-log retention scope and policy model', () => {
    it('labels every scope deterministically', () => {
        expect(policyScopeKind(POLICY)).toBe('organization')
        expect(policyScopeLabel(POLICY)).toBe('Organization')
        const project = {
            ...POLICY,
            projectId: PROJECT,
            scopeKey: `org-a|${PROJECT}|`,
        }
        expect(policyScopeKind(project)).toBe('project')
        expect(policyScopeLabel(project)).toContain(PROJECT)
        const service = {
            ...POLICY,
            serviceId: SERVICE,
            scopeKey: `org-a||${SERVICE}`,
        }
        expect(policyScopeKind(service)).toBe('service')
        expect(policyScopeLabel(service)).toContain(SERVICE)
        const serviceProject = {
            ...POLICY,
            projectId: PROJECT,
            serviceId: SERVICE,
            scopeKey: `org-a|${PROJECT}|${SERVICE}`,
        }
        expect(policyScopeKind(serviceProject)).toBe('service_project')
        expect(policyScopeLabel(serviceProject)).toContain(PROJECT)
        expect(policyScopeLabel(serviceProject)).toContain(SERVICE)
        expect(policyScopeLabel(serviceProject)).not.toContain('null')
    })

    it('summarizes limits honestly and never paints disabled as active', () => {
        expect(policyLimitsSummary(POLICY)).toBe('30 days')
        expect(
            policyLimitsSummary({
                ...POLICY,
                retentionDays: null,
                maxBytes: 1024,
                maxEntries: 1,
            })
        ).toBe('1024 bytes · 1 entry')
        expect(
            policyLimitsSummary({
                ...POLICY,
                retentionDays: 1,
                maxBytes: null,
                maxEntries: null,
            })
        ).toBe('1 day')
        expect(policyStatusModel(POLICY)).toEqual(POLICY_STATUS.enabled)
        expect(policyStatusModel({ ...POLICY, enabled: false })).toEqual(
            POLICY_STATUS.disabled
        )
        expect(POLICY_STATUS.disabled.tone).not.toBe('live')
    })
})

describe('runtime-log retention run model', () => {
    it('paints refused/failed runs as faults and surfaces the archive dependency', () => {
        expect(RUN_STATUS.running.tone).toBe('motion')
        expect(RUN_STATUS.partial.tone).toBe('fault')
        expect(RUN_STATUS.failed.tone).toBe('fault')
        expect(RUN_STATUS.refused.tone).toBe('fault')
        const refused: RetentionRun = {
            ...RUN,
            status: 'refused',
            trigger: 'dry_run',
            dryRun: true,
            deleted: 0,
            archived: 0,
            batches: 0,
            refusalCode: 'retention_archive_unavailable',
            dependency: 'runtime-log-archive-sink',
            error: 'retention_archive_unavailable: dependency runtime-log-archive-sink',
        }
        const status = runStatusModel(refused)
        expect(status.tone).toBe('fault')
        expect(status.word).toBe('Refused')
        expect(status.detail).toContain('runtime-log-archive-sink')
        expect(status.detail).toContain('nothing was deleted')
        const failed = runStatusModel({
            ...RUN,
            status: 'failed',
            error: 'archive write failed',
        })
        expect(failed.tone).toBe('fault')
        expect(failed.detail).toContain('archive write failed')
    })

    it('distinguishes dry-run from real enforcement and formats counts/checkpoint', () => {
        expect(runModeLabel(RUN)).toBe('Enforcement run')
        expect(runModeLabel({ ...RUN, trigger: 'dry_run', dryRun: true })).toBe(
            'Dry run (estimate only)'
        )
        expect(runCountsSummary(RUN)).toContain('2 eligible')
        expect(runCountsSummary(RUN)).toContain('2 deleted')
        expect(runCheckpointLabel(RUN)).toBe('No checkpoint')
        expect(
            runCheckpointLabel({
                ...RUN,
                status: 'partial',
                checkpoint: {
                    cursorOccurredAt: '2026-12-01T00:00:00.000Z',
                    cursorId: '55555555-5555-4555-8555-555555555555',
                },
            })
        ).toContain('2026-12-01T00:00:00.000Z')
    })

    it('orders the last-run timeline newest first and preserves refusal detail', () => {
        const older = {
            ...RUN,
            id: '66666666-6666-4666-8666-666666666666',
            startedAt: '2026-12-15T00:00:00.000Z',
            status: 'failed' as const,
            error: 'old failure',
        }
        const newer = {
            ...RUN,
            id: '77777777-7777-4777-8777-777777777777',
            startedAt: '2026-12-16T00:00:00.000Z',
            status: 'refused' as const,
            refusalCode: 'retention_archive_unavailable',
            dependency: 'runtime-log-archive-sink',
        }
        const timeline = lastRunTimeline([older, newer])
        expect(timeline.map((item) => item.id)).toEqual([newer.id, older.id])
        expect(timeline[0]?.status.tone).toBe('fault')
        expect(timeline[0]?.detail).toContain('runtime-log-archive-sink')
    })

    it('models archive availability without claiming healthy when unavailable', () => {
        expect(
            archiveStatusModel({
                available: true,
                dependency: 'runtime-log-archive-sink',
                manualPath: 'set env',
                detail: 'writable',
            })
        ).toMatchObject({ tone: 'live', word: 'Available' })
        const unavailable = archiveStatusModel({
            available: false,
            dependency: 'runtime-log-archive-sink',
            manualPath: 'Set RUNTIME_LOG_ARCHIVE_DIR',
            detail: 'not set',
        })
        expect(unavailable.tone).toBe('fault')
        expect(unavailable.detail).toContain('runtime-log-archive-sink')
        expect(unavailable.manualPath).toContain('Set RUNTIME_LOG_ARCHIVE_DIR')
    })
})

describe('runtime-log retention policy form model', () => {
    it('requires at least one positive integer limit', () => {
        expect(policyFormToInput(emptyRetentionPolicyForm())).toMatchObject({
            ok: false,
        })
        expect(
            policyFormToInput({
                ...emptyRetentionPolicyForm(),
                retentionDays: '0',
            })
        ).toMatchObject({ ok: false })
        expect(
            policyFormToInput({
                ...emptyRetentionPolicyForm(),
                maxBytes: '1.5',
            })
        ).toMatchObject({ ok: false })
        const parsed = policyFormToInput({
            ...emptyRetentionPolicyForm(),
            name: '  keep  ',
            projectId: PROJECT,
            serviceId: SERVICE,
            retentionDays: '14',
            archiveBeforeDelete: true,
        })
        expect(parsed).toEqual({
            ok: true,
            input: {
                name: 'keep',
                projectId: PROJECT,
                serviceId: SERVICE,
                enabled: true,
                retentionDays: 14,
                maxBytes: null,
                maxEntries: null,
                archiveBeforeDelete: true,
            },
        })
    })

    it('classifies typed refusal codes without inventing success', () => {
        expect(classifyRetentionError({ code: 'CONFLICT' }).detail).toContain(
            'in progress'
        )
        expect(
            classifyRetentionError({ code: 'FAILED_DEPENDENCY' }).detail
        ).toContain('dependency')
        expect(classifyRetentionError({ code: 'NOT_FOUND' }).detail).toContain(
            'no longer exists'
        )
        expect(
            classifyRetentionError({ code: 'BAD_REQUEST' }).detail
        ).toContain('limits')
    })
})
