import { describe, expect, it } from 'vitest'

import type {
    RuntimeGovernanceAuditCheckpoint,
    RuntimeGovernanceAuditExport,
    RuntimeGovernanceAuditRetentionPolicy,
    RuntimeGovernanceAuditRetentionStats,
    RuntimeGovernanceAuditVerification,
    RuntimeGovernanceQuotaEffective,
    RuntimeGovernanceQuotaPolicy,
} from '@deployer/bff-contracts'

import {
    RUNTIME_GOVERNANCE_QUOTA_BOUNDS,
    RUNTIME_GOVERNANCE_QUOTA_DEFAULTS,
    RUNTIME_GOVERNANCE_SCOPE_OPTIONS,
    checkpointRows,
    createQuotaDraftDefaults,
    describeAuditExport,
    describeAuditVerification,
    describeEffectiveQuotaPolicy,
    describeGovernanceFailure,
    formatByteCount,
    quotaDraftFromPolicy,
    quotaDraftToLimits,
    quotaPolicySummary,
    quotaScopeLabel,
    retentionPolicyPreview,
    validateQuotaDraft,
} from './governance.model'

const ORG = '00000000-0000-4000-8000-000000000001'
const NOW_ISO = '2026-12-16T00:00:00.000Z'

const policy: RuntimeGovernanceQuotaPolicy = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: ORG,
    scopeKind: 'service',
    scopeRef: 'svc-api',
    projectId: null,
    environmentId: null,
    serviceId: 'svc-api',
    workloadId: null,
    limits: { ...RUNTIME_GOVERNANCE_QUOTA_DEFAULTS, requestMax: 20 },
    enabled: true,
    revision: 3,
    createdBy: 'user-1',
    updatedBy: 'user-2',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
}

const stats: RuntimeGovernanceAuditRetentionStats = {
    nodeId: 'node-a',
    eventCount: 120,
    bytes: 2048,
    oldestSeq: 1,
    newestSeq: 120,
    oldestOccurredAt: '2026-12-01T00:00:00.000Z',
    newestOccurredAt: '2026-12-15T00:00:00.000Z',
    checkpointCount: 4,
    prunedCount: 0,
}

const retentionPolicy: RuntimeGovernanceAuditRetentionPolicy = {
    id: '22222222-2222-4222-8222-222222222222',
    organizationId: ORG,
    nodeId: null,
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxEvents: 100,
    maxBytes: 1024,
    enabled: true,
    revision: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
}

describe('runtime governance quota model', () => {
    it('mirrors the server validation bounds and scope options', () => {
        expect(RUNTIME_GOVERNANCE_QUOTA_BOUNDS.requestWindowMs).toEqual({
            min: 1,
            max: 86_400_000,
        })
        expect(RUNTIME_GOVERNANCE_QUOTA_BOUNDS.leaseRetryAfterMs.min).toBe(0)
        expect(RUNTIME_GOVERNANCE_QUOTA_BOUNDS.leaseRetryAfterMs.max).toBe(
            300_000
        )
        expect(RUNTIME_GOVERNANCE_SCOPE_OPTIONS.map((o) => o.value)).toEqual([
            'organization',
            'project',
            'environment',
            'service',
            'workload',
        ])
    })

    it('starts from default limits and round-trips a policy into a draft', () => {
        const draft = createQuotaDraftDefaults()
        expect(validateQuotaDraft(draft)).toEqual([])
        expect(quotaDraftToLimits(draft)).toEqual(
            RUNTIME_GOVERNANCE_QUOTA_DEFAULTS
        )
        const fromPolicy = quotaDraftFromPolicy(policy)
        expect(fromPolicy).toMatchObject({
            scopeKind: 'service',
            serviceId: 'svc-api',
            projectId: '',
            requestMax: '20',
            revision: 3,
            enabled: true,
        })
        expect(validateQuotaDraft(fromPolicy)).toEqual([])
        expect(quotaDraftToLimits(fromPolicy)).toEqual(policy.limits)
    })

    it('validates scope coherence and numeric bounds', () => {
        const projectDraft = {
            ...createQuotaDraftDefaults('project'),
            projectId: '',
        }
        expect(validateQuotaDraft(projectDraft)).toContainEqual(
            expect.objectContaining({ field: 'projectId' })
        )
        expect(
            validateQuotaDraft({
                ...createQuotaDraftDefaults('organization'),
                serviceId: 'svc-api',
            })
        ).toContainEqual(expect.objectContaining({ field: 'serviceId' }))
        expect(
            validateQuotaDraft({
                ...createQuotaDraftDefaults(),
                requestMax: '0',
                leaseRetryAfterMs: '300001',
                maxConcurrency: 'abc',
            }).map((issue) => issue.field)
        ).toEqual(['requestMax', 'maxConcurrency', 'leaseRetryAfterMs'])
        expect(
            quotaDraftToLimits({
                ...createQuotaDraftDefaults(),
                requestMax: '-1',
            })
        ).toBeNull()
    })

    it('summarises and labels quota policies honestly', () => {
        expect(quotaPolicySummary(policy)).toContain('20 req/60000ms')
        expect(quotaPolicySummary({ ...policy, enabled: false })).toContain(
            'disabled'
        )
        expect(quotaScopeLabel(policy)).toBe('Service svc-api')
        expect(
            quotaScopeLabel({
                scopeKind: 'environment',
                scopeRef: 'env-1',
                projectId: null,
                environmentId: 'env-1',
                serviceId: null,
                workloadId: null,
            })
        ).toBe('Environment env-1')
    })

    it('shows effective policy source and revision, or runtime defaults honestly', () => {
        const effective: RuntimeGovernanceQuotaEffective = {
            config: policy.limits,
            source: 'policy',
            policyId: policy.id,
            scopeKind: 'service',
            scopeRef: 'svc-api',
            revision: 4,
        }
        expect(describeEffectiveQuotaPolicy(effective)).toMatchObject({
            source: 'policy',
            revisionLabel: 'Revision 4',
        })
        const fallback: RuntimeGovernanceQuotaEffective = {
            config: RUNTIME_GOVERNANCE_QUOTA_DEFAULTS,
            source: 'default',
            policyId: null,
            scopeKind: null,
            scopeRef: null,
            revision: null,
        }
        expect(describeEffectiveQuotaPolicy(fallback)).toMatchObject({
            source: 'default',
            revisionLabel: 'No policy revision',
            sourceLabel: 'Runtime defaults (no matching policy)',
        })
    })
})

describe('runtime governance audit model', () => {
    it('describes verified and tampered chain states explicitly', () => {
        const ok: RuntimeGovernanceAuditVerification = {
            nodeId: 'node-a',
            ok: true,
            checked: 12,
            headSeq: 12,
            headHash: 'a'.repeat(64),
            firstBroken: null,
        }
        expect(describeAuditVerification(ok)).toMatchObject({
            healthy: true,
            title: 'Audit chain verified',
            firstBroken: null,
        })
        expect(
            describeAuditVerification({
                ...ok,
                ok: false,
                firstBroken: { seq: 7, reason: 'anchor-mismatch' },
            })
        ).toMatchObject({
            healthy: false,
            title: 'Audit chain verification failed',
            firstBroken: 'seq 7 · anchor-mismatch',
        })
        expect(
            describeAuditVerification({
                ...ok,
                ok: false,
                firstBroken: { seq: 3, reason: 'hash-mismatch' },
            }).detail
        ).toContain('seq 3')
    })

    it('orders checkpoints newest-first with mirror metadata', () => {
        const checkpoints: RuntimeGovernanceAuditCheckpoint[] = [
            {
                checkpointId: 1,
                headSeq: 10,
                headHash: 'a'.repeat(64),
                digest: 'b'.repeat(64),
                createdAt: NOW_ISO,
                mirroredAt: NOW_ISO,
                actor: null,
            },
            {
                checkpointId: 2,
                headSeq: 25,
                headHash: 'c'.repeat(64),
                digest: 'd'.repeat(64),
                createdAt: NOW_ISO,
                mirroredAt: NOW_ISO,
                actor: 'user-1',
            },
        ]
        expect(checkpointRows(checkpoints).map((row) => row.heading)).toEqual([
            'Checkpoint #2 · head seq 25',
            'Checkpoint #1 · head seq 10',
        ])
        expect(checkpointRows(checkpoints)[0]?.detail).toContain('by user-1')
    })

    it('previews retention limits and never claims active retention without policy', () => {
        expect(
            retentionPolicyPreview(null, stats, new Date(NOW_ISO))
        ).toMatchObject({
            configured: false,
            active: false,
            exceedsLimit: null,
        })
        const preview = retentionPolicyPreview(
            retentionPolicy,
            stats,
            new Date(NOW_ISO)
        )
        expect(preview).toMatchObject({
            configured: true,
            active: true,
            exceedsLimit: true,
        })
        expect(preview.limitsSummary).toContain('keep ≤ 100 events')
        expect(preview.note).toContain('checkpoint anchor')
        expect(
            retentionPolicyPreview(
                { ...retentionPolicy, enabled: false },
                stats,
                new Date(NOW_ISO)
            )
        ).toMatchObject({ active: false, exceedsLimit: null })
        expect(formatByteCount(1024)).toBe('1.0 KiB')
        expect(formatByteCount(1536)).toBe('1.5 KiB')
    })

    it('summarises export metadata with hash and ordered JSONL hint', () => {
        const exported: RuntimeGovernanceAuditExport = {
            exportId: '33333333-3333-4333-8333-333333333333',
            nodeId: 'node-a',
            jsonl: '{"seq":1}',
            contentHash: 'a'.repeat(64),
            eventCount: 12,
            firstSeq: 1,
            lastSeq: 12,
            createdAt: NOW_ISO,
        }
        expect(describeAuditExport(exported)).toMatchObject({
            rangeLabel: 'seq 1–12',
            countLabel: '12 events · node node-a',
            hashLabel: `sha256 ${'a'.repeat(16)}…`,
        })
        expect(describeAuditExport(exported).downloadHint).toContain(
            'no trailing newline'
        )
    })

    it('maps typed unavailable/precondition/forbidden errors to honest refusal views', () => {
        expect(
            describeGovernanceFailure({
                code: 'RUNTIME_GOVERNANCE_DEPENDENCY_UNAVAILABLE',
                data: {
                    dependency: 'node-agent admin socket',
                    manualPath: 'Mount NODE_AGENT_ADMIN_SOCKET and retry.',
                    reason: 'admin_socket_missing',
                },
            })
        ).toMatchObject({
            kind: 'unavailable',
            title: 'Unavailable: node-agent admin socket',
            dependency: 'node-agent admin socket',
            manualPath: 'Mount NODE_AGENT_ADMIN_SOCKET and retry.',
        })
        expect(
            describeGovernanceFailure({
                code: 'RUNTIME_GOVERNANCE_PRECONDITION_FAILED',
                data: {
                    dependency: 'node-agent runtime audit chain',
                    reason: 'chain_invalid',
                    manualPath: 'Inspect the chain.',
                },
            })
        ).toMatchObject({ kind: 'precondition' })
        expect(describeGovernanceFailure({ code: 'FORBIDDEN' })).toMatchObject({
            kind: 'forbidden',
            title: 'Platform administrator role required',
        })
        expect(describeGovernanceFailure({ code: 'CONFLICT' }).kind).toBe(
            'conflict'
        )
        expect(describeGovernanceFailure({ code: 'NOT_FOUND' }).kind).toBe(
            'not_found'
        )
        expect(describeGovernanceFailure({ code: 'UNKNOWN' }).kind).toBe(
            'unknown'
        )
    })
})
