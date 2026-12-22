import { describe, expect, it } from 'vitest'

import {
    EMPTY_CLUSTER_SPEC_FORM,
    buildReviseSpecInput,
    canIssueJoinCode,
    canPreviewJoinCode,
    canReviseSpec,
    canRevokeJoinCode,
    clusterSetupFailureOf,
    clusterSpecFormFrom,
    clusterSpecSummary,
    compareRevisions,
    formatFounderAddresses,
    formatJoinCodeExpiry,
    isMissingSpecFailure,
    isStaleRevision,
    joinCodeRemainingMinutes,
    parseFounderAddresses,
    parseJoinCodeTtlMs,
    roleCapLabel,
    sortRevisionsDescending,
    type ClusterSpecRevision,
} from './model'

function revision(
    overrides: Partial<ClusterSpecRevision> = {}
): ClusterSpecRevision {
    return {
        clusterId: 'cluster-1',
        revision: 2,
        spec: {
            clusterId: 'cluster-1',
            name: 'edge',
            founderAddrs: [
                '/ip4/203.0.113.10/tcp/4001',
                '/ip4/203.0.113.11/tcp/4001',
            ],
            databaseMode: 'managed',
            dashboardEnabled: true,
            rolePolicy: { allowManagerJoins: false },
        },
        specHash: 'sha256:abc123',
        signedAt: '2026-12-22T10:00:00.000Z',
        signature: 'sig',
        ...overrides,
    }
}

describe('cluster spec form helpers', () => {
    it('parses comma and newline separated founder addresses', () => {
        expect(
            parseFounderAddresses(
                ' /ip4/203.0.113.10/tcp/4001,\n /ip4/203.0.113.11/tcp/4001 \n , '
            )
        ).toEqual(['/ip4/203.0.113.10/tcp/4001', '/ip4/203.0.113.11/tcp/4001'])
        expect(parseFounderAddresses(' , \n ')).toEqual([])
        expect(formatFounderAddresses(['a', 'b'])).toBe('a\nb')
    })

    it('maps a revision into a form draft and back', () => {
        const draft = revision()
        const form = clusterSpecFormFrom(draft)
        expect(form).toEqual({
            name: 'edge',
            founderAddrsText:
                '/ip4/203.0.113.10/tcp/4001\n/ip4/203.0.113.11/tcp/4001',
            databaseMode: 'managed',
            dashboardEnabled: true,
            allowManagerJoins: false,
        })
        expect(buildReviseSpecInput(form, draft)).toEqual({
            clusterId: 'cluster-1',
            expectedRevision: 2,
            name: 'edge',
            founderAddrs: [
                '/ip4/203.0.113.10/tcp/4001',
                '/ip4/203.0.113.11/tcp/4001',
            ],
            databaseMode: 'managed',
            dashboardEnabled: true,
            rolePolicy: { allowManagerJoins: false },
        })
    })

    it('omits CAS fields when no spec exists and refuses an incomplete draft', () => {
        expect(
            buildReviseSpecInput(
                {
                    ...EMPTY_CLUSTER_SPEC_FORM,
                    name: ' edge ',
                    founderAddrsText: '/ip4/203.0.113.10/tcp/4001',
                },
                null
            )
        ).toEqual({
            name: 'edge',
            founderAddrs: ['/ip4/203.0.113.10/tcp/4001'],
            databaseMode: 'managed',
            dashboardEnabled: true,
            rolePolicy: { allowManagerJoins: true },
        })
        expect(
            buildReviseSpecInput(
                { ...EMPTY_CLUSTER_SPEC_FORM, name: ' ' },
                null
            )
        ).toBeNull()
        expect(
            buildReviseSpecInput(
                { ...EMPTY_CLUSTER_SPEC_FORM, name: 'edge' },
                revision()
            )
        ).toBeNull()
    })
})

describe('spec summaries and revisions', () => {
    it('summarises a signed revision without exposing the signature', () => {
        expect(clusterSpecSummary(revision())).toEqual({
            clusterId: 'cluster-1',
            name: 'edge',
            revision: 2,
            founderAddrs: [
                '/ip4/203.0.113.10/tcp/4001',
                '/ip4/203.0.113.11/tcp/4001',
            ],
            databaseMode: 'managed',
            dashboardEnabled: true,
            allowManagerJoins: false,
            specHash: 'sha256:abc123',
            signedAt: '2026-12-22T10:00:00.000Z',
            signaturePresent: true,
        })
        expect(
            clusterSpecSummary(revision({ signature: '   ' })).signaturePresent
        ).toBe(false)
    })

    it('compares and sorts revisions newest first and detects stale CAS revisions', () => {
        expect(compareRevisions({ revision: 1 }, { revision: 3 })).toBeLessThan(
            0
        )
        expect(
            sortRevisionsDescending([
                revision({ revision: 1 }),
                revision({ revision: 4 }),
                revision({ revision: 2 }),
            ]).map((entry) => entry.revision)
        ).toEqual([4, 2, 1])
        expect(isStaleRevision(2, 3)).toBe(true)
        expect(isStaleRevision(2, 2)).toBe(false)
        expect(isStaleRevision(2, null)).toBe(false)
        expect(isStaleRevision(2, undefined)).toBe(false)
    })
})

describe('join code helpers', () => {
    it('formats expiry in UTC, preserving invalid input', () => {
        expect(formatJoinCodeExpiry('2026-12-22T10:15:30.000Z')).toBe(
            '2026-12-22 10:15:30 UTC'
        )
        expect(formatJoinCodeExpiry('not-a-date')).toBe('not-a-date')
    })

    it('computes remaining minutes honestly', () => {
        const now = Date.parse('2026-12-22T10:00:00.000Z')
        expect(joinCodeRemainingMinutes('2026-12-22T10:15:00.000Z', now)).toBe(
            15
        )
        expect(joinCodeRemainingMinutes('2026-12-22T10:00:00.000Z', now)).toBe(
            0
        )
        expect(joinCodeRemainingMinutes('2026-12-22T10:01:01.000Z', now)).toBe(
            2
        )
        expect(joinCodeRemainingMinutes('bad', now)).toBeNull()
    })

    it('parses optional whole-minute TTLs within bounds', () => {
        expect(parseJoinCodeTtlMs('')).toEqual({ ok: true, ttlMs: undefined })
        expect(parseJoinCodeTtlMs('  ')).toEqual({ ok: true, ttlMs: undefined })
        expect(parseJoinCodeTtlMs('15')).toEqual({
            ok: true,
            ttlMs: 900_000,
        })
        expect(parseJoinCodeTtlMs('60')).toEqual({
            ok: true,
            ttlMs: 3_600_000,
        })
        expect(parseJoinCodeTtlMs('0')).toEqual({ ok: false })
        expect(parseJoinCodeTtlMs('61')).toEqual({ ok: false })
        expect(parseJoinCodeTtlMs('1.5')).toEqual({ ok: false })
        expect(parseJoinCodeTtlMs('abc')).toEqual({ ok: false })
    })

    it('labels role caps with the caller-supplied words', () => {
        const labels = { worker: 'Worker', manager: 'Manager' }
        expect(roleCapLabel('worker', labels)).toBe('Worker')
        expect(roleCapLabel('manager', labels)).toBe('Manager')
    })
})

describe('capability gates', () => {
    it('requires operator capability for writes and only non-empty input for reads', () => {
        expect(canReviseSpec(true)).toBe(true)
        expect(canReviseSpec(false)).toBe(false)
        expect(canIssueJoinCode(true, 'worker')).toBe(true)
        expect(canIssueJoinCode(true, 'manager')).toBe(true)
        expect(canIssueJoinCode(false, 'worker')).toBe(false)
        expect(canIssueJoinCode(true, 'admin')).toBe(false)
        expect(canPreviewJoinCode('v1.code')).toBe(true)
        expect(canPreviewJoinCode('  ')).toBe(false)
        expect(canRevokeJoinCode(true, 'jti-1')).toBe(true)
        expect(canRevokeJoinCode(false, 'jti-1')).toBe(false)
        expect(canRevokeJoinCode(true, ' ')).toBe(false)
    })
})

describe('typed failure extraction', () => {
    it('extracts a refused payload and recognizes the missing-spec initial state', () => {
        const failure = clusterSetupFailureOf({
            code: 'CLUSTER_SETUP_REFUSED',
            status: 424,
            data: {
                code: 'cluster_spec_missing',
                dependency: 'clusterSpec',
                reason: 'No signed cluster spec is stored yet',
                manualPath: 'docs/feature-wave/I06-integration.md#setup',
            },
        })
        expect(failure).toMatchObject({
            kind: 'refused',
            status: 424,
            code: 'cluster_spec_missing',
            dependency: 'clusterSpec',
            reason: 'No signed cluster spec is stored yet',
            manualPath: 'docs/feature-wave/I06-integration.md#setup',
            currentRevision: null,
        })
        expect(isMissingSpecFailure(failure)).toBe(true)
        expect(
            isMissingSpecFailure(
                clusterSetupFailureOf({
                    code: 'CLUSTER_SETUP_REFUSED',
                    status: 424,
                    data: {
                        code: 'signing_key_missing',
                        dependency: 'signingKey',
                        reason: 'No signing key',
                        manualPath: 'docs/x.md',
                    },
                })
            )
        ).toBe(false)
    })

    it('extracts a CAS conflict with its current revision', () => {
        const failure = clusterSetupFailureOf({
            code: 'CLUSTER_SETUP_CONFLICT',
            status: 409,
            data: {
                code: 'revision_conflict',
                reason: 'Expected revision 2, current is 3',
                currentRevision: 3,
            },
        })
        expect(failure).toMatchObject({
            kind: 'conflict',
            status: 409,
            code: 'revision_conflict',
            reason: 'Expected revision 2, current is 3',
            currentRevision: 3,
        })
        expect(isMissingSpecFailure(failure)).toBe(false)
    })

    it('classifies a 403 as forbidden and keeps generic error messages', () => {
        expect(
            clusterSetupFailureOf({ status: 403, code: 'FORBIDDEN' })
        ).toMatchObject({ kind: 'forbidden', status: 403, code: 'FORBIDDEN' })
        expect(clusterSetupFailureOf(new Error('network down'))).toMatchObject({
            kind: 'error',
            message: 'network down',
        })
        expect(clusterSetupFailureOf(null)).toMatchObject({
            kind: 'error',
            status: null,
            code: null,
            reason: null,
            message: '',
        })
        expect(clusterSetupFailureOf('plain failure').message).toBe(
            'plain failure'
        )
    })
})
