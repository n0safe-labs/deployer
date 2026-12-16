import { describe, expect, it } from 'vitest'

import type {
    RuntimeAppWorkloadCredential,
    RuntimeAppWorkloadCredentialEvent,
    RuntimeAppWorkloadCredentialNodeSync,
} from '@deployer/bff-contracts/modules/runtime-app/workload-credentials'

import {
    auditSummary,
    credentialBadge,
    credentialExpiryCopy,
    credentialRefusalCopy,
    credentialRowView,
    credentialViewState,
    eventSummary,
    nodeSyncSummary,
    revokeAction,
    rotateAction,
    targetNodeSummary,
    tokenFingerprintLabel,
    validateRevokeReason,
    validateRotateReason,
} from './workload-credentials.model'

const NOW = Date.parse('2026-12-16T00:00:00.000Z')

const credential = (
    overrides: Partial<RuntimeAppWorkloadCredential> = {}
): RuntimeAppWorkloadCredential => ({
    credentialId: 'credential-1234567890',
    organizationId: 'org-1',
    projectId: 'project-1',
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    nodeId: 'node-a',
    targetNodeIds: ['node-a', 'node-b'],
    scopes: ['identity', 'discovery'],
    status: 'active',
    generation: 2,
    tokenHashPrefix: 'fixture-prefix',
    issuedAt: '2026-12-15T00:00:00.000Z',
    expiresAt: '2026-12-22T00:00:00.000Z',
    rotatedFrom: 'credential-prior',
    overlapExpiresAt: null,
    revokedAt: null,
    renewedAt: '2026-12-15T00:00:00.000Z',
    rotationReason: 'scheduled renewal',
    revokedBy: null,
    revokeReason: null,
    auditRequestId: 'req-1',
    ...overrides,
})

describe('workload credential status badges', () => {
    it('derives active, retiring, revoked, expired and overlap-expired states', () => {
        expect(credentialViewState(credential(), NOW)).toBe('active')
        expect(credentialBadge(credential(), NOW)).toMatchObject({
            label: 'Active',
            tone: 'success',
        })
        expect(
            credentialBadge(
                credential({
                    status: 'retiring',
                    overlapExpiresAt: '2026-12-16T12:00:00.000Z',
                }),
                NOW
            )
        ).toMatchObject({ state: 'retiring', tone: 'warning' })
        expect(
            credentialBadge(
                credential({
                    status: 'retiring',
                    overlapExpiresAt: '2026-12-15T23:59:59.000Z',
                }),
                NOW
            )
        ).toMatchObject({ state: 'overlap_expired', tone: 'neutral' })
        expect(
            credentialBadge(
                credential({
                    revokedAt: '2026-12-15T10:00:00.000Z',
                    status: 'revoked',
                }),
                NOW
            )
        ).toMatchObject({ state: 'revoked', tone: 'danger' })
        expect(
            credentialBadge(
                credential({ expiresAt: '2026-12-16T00:00:00.000Z' }),
                NOW
            )
        ).toMatchObject({ state: 'expired', tone: 'neutral' })
    })

    it('summarises multi-node targets and fingerprint without any token', () => {
        expect(targetNodeSummary(credential())).toBe('2 nodes: node-a, node-b')
        expect(
            targetNodeSummary(credential({ targetNodeIds: ['node-a'] }))
        ).toBe('1 node: node-a')
        expect(tokenFingerprintLabel(credential())).toBe(
            'sha256:fixture-prefix… (fingerprint only)'
        )
        const row = credentialRowView(credential(), NOW)
        expect(row).toMatchObject({
            shortId: 'credenti…',
            generation: 'g2',
            state: 'active',
            targets: '2 nodes: node-a, node-b',
            fingerprint: 'sha256:fixture-prefix… (fingerprint only)',
            renewalReason: 'scheduled renewal',
        })
        expect(JSON.stringify(row)).not.toContain('tokenHash')
        expect(JSON.stringify(row)).not.toContain('token:')
    })
})

describe('workload credential actions and validation', () => {
    it('allows rotate/revoke on active and retiring credentials but refuses revoked or busy', () => {
        expect(rotateAction(credential())).toEqual({
            allowed: true,
            reason: null,
        })
        expect(revokeAction(credential({ status: 'retiring' }))).toEqual({
            allowed: true,
            reason: null,
        })
        expect(rotateAction(credential({ status: 'revoked' }))).toMatchObject({
            allowed: false,
            reason: expect.stringContaining('revoked'),
        })
        expect(revokeAction(credential({ status: 'revoked' }))).toMatchObject({
            allowed: false,
            reason: expect.stringContaining('already revoked'),
        })
        expect(rotateAction(credential(), true)).toMatchObject({
            allowed: false,
            reason: expect.stringContaining('running'),
        })
    })

    it('validates rotation/revoke reason copy', () => {
        expect(validateRotateReason('')).toBeNull()
        expect(validateRotateReason('x'.repeat(501))).toContain('500')
        expect(validateRevokeReason('   ')).toContain('required')
        expect(validateRevokeReason('leaked token')).toBeNull()
        expect(validateRevokeReason('x'.repeat(501))).toContain('500')
    })

    it('explains expiry honestly', () => {
        expect(credentialExpiryCopy(credential(), NOW)).toBe('Expires in 6d')
        expect(
            credentialExpiryCopy(
                credential({ expiresAt: '2026-12-16T05:00:00.000Z' }),
                NOW
            )
        ).toBe('Expires in 5h')
        expect(
            credentialExpiryCopy(
                credential({ expiresAt: '2026-12-15T00:00:00.000Z' }),
                NOW
            )
        ).toBe('Expired')
    })
})

describe('workload credential audit and refusal copy', () => {
    it('summarises events, node syncs and audit lines', () => {
        const event: RuntimeAppWorkloadCredentialEvent = {
            id: 'event-1',
            credentialId: 'credential-1234567890',
            organizationId: 'org-1',
            nodeId: 'node-b',
            eventType: 'sync_failed',
            actor: 'admin-1',
            reason: 'timeout',
            generation: 2,
            metadata: { targetNodeId: 'node-b' },
            auditRequestId: 'req-1',
            occurredAt: '2026-12-16T00:00:00.000Z',
        }
        expect(eventSummary(event)).toBe(
            'Sync failed on node-b · g2 · by admin-1 — timeout'
        )
        const sync: RuntimeAppWorkloadCredentialNodeSync = {
            id: 'sync-1',
            credentialId: 'credential-1234567890',
            organizationId: 'org-1',
            nodeId: 'node-b',
            targetNodeId: 'node-b',
            status: 'failed',
            generation: 2,
            syncedAt: null,
            error: 'connection refused',
            attempt: 2,
            createdAt: '2026-12-16T00:00:00.000Z',
            updatedAt: '2026-12-16T00:00:00.000Z',
        }
        expect(nodeSyncSummary(sync)).toContain('failed')
        expect(
            nodeSyncSummary({ ...sync, status: 'synced', error: null })
        ).toBe('node-b: synced (attempt 2)')
        expect(
            auditSummary(
                credential({
                    status: 'revoked',
                    revokedBy: 'admin-1',
                    revokeReason: 'leaked',
                })
            )
        ).toBe('Revoked by admin-1: leaked')
        expect(auditSummary(credential())).toBe(
            'Renewal/rotation: scheduled renewal · request req-1'
        )
    })

    it('maps forbidden, not-found, unavailable and sync refusals without fake success', () => {
        expect(credentialRefusalCopy({ code: 'FORBIDDEN' })).toMatchObject({
            title: expect.stringContaining('Administrator'),
        })
        expect(credentialRefusalCopy({ code: 'UNAUTHORIZED' })).toMatchObject({
            title: 'Sign in required',
        })
        expect(
            credentialRefusalCopy({
                _tag: 'RuntimeAppWorkloadCredentialNotFoundError',
            })
        ).toMatchObject({
            title: expect.stringContaining('not found'),
        })
        expect(
            credentialRefusalCopy({
                _tag: 'RuntimeAppWorkloadCredentialSyncError',
            })
        ).toMatchObject({
            title: 'Node sync failed',
            body: expect.stringContaining('recorded'),
        })
        expect(credentialRefusalCopy(new Error('boom'))).toMatchObject({
            title: 'Workload credential operation failed',
        })
        expect(credentialRefusalCopy(null)).toMatchObject({
            title: 'Workload credential operation failed',
        })
    })
})
