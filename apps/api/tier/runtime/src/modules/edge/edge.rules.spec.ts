import { describe, expect, it } from 'vitest'

import type { EdgeFunctionRow } from '@deployer/nest-schema/global/runtime/edge-function'

import {
    edgeSnapshotFrom,
    providerOutcomeOf,
    rollbackTargetIssue,
    snapshotsEqual,
    validateEnvRefs,
} from './edge.rules'

const row: EdgeFunctionRow = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-1',
    projectId: '22222222-2222-4222-8222-222222222222',
    serviceId: null,
    name: 'handler',
    slug: 'handler',
    runtime: 'javascript',
    route: '/handler',
    domain: 'api.example.com',
    sourceKind: 'inline',
    source: 'export default {}',
    envRefs: [{ key: 'API_URL', secretRef: null }],
    version: 3,
    deployedVersion: 2,
    deployedAt: new Date('2026-12-09T12:00:00.000Z'),
    rowVersion: 4,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: new Date('2026-12-09T10:00:00.000Z'),
    updatedAt: new Date('2026-12-09T11:00:00.000Z'),
}

describe('providerOutcomeOf', () => {
    it('maps a confirmed deploy to the live ledger vocabulary', () => {
        expect(
            providerOutcomeOf({
                status: 'deployed',
                detail: { statusCode: 200 },
            })
        ).toEqual({ outcome: 'deployed', reasonCode: null })
    })

    it('keeps a not-configured refusal distinct from a failure', () => {
        expect(
            providerOutcomeOf({
                status: 'refused',
                reasonCode: 'not_configured',
                detail: {},
            })
        ).toEqual({ outcome: 'refused', reasonCode: 'not_configured' })
    })

    it('keeps the provider failure reason', () => {
        expect(
            providerOutcomeOf({
                status: 'failed',
                reasonCode: 'provider_rejected',
                detail: { statusCode: 500 },
            })
        ).toEqual({ outcome: 'failed', reasonCode: 'provider_rejected' })
    })
})

describe('rollbackTargetIssue', () => {
    it('accepts a previously deployed version that is not newer than the current one', () => {
        expect(
            rollbackTargetIssue({
                version: 1,
                currentVersion: 3,
                deployedVersions: new Set([1, 2]),
            })
        ).toBeNull()
    })

    it('refuses a version newer than the current definition', () => {
        expect(
            rollbackTargetIssue({
                version: 4,
                currentVersion: 3,
                deployedVersions: new Set([1, 4]),
            })
        ).toContain('newer than the current version')
    })

    it('refuses a version the ledger never confirmed deployed', () => {
        expect(
            rollbackTargetIssue({
                version: 2,
                currentVersion: 3,
                deployedVersions: new Set([1]),
            })
        ).toContain('never deployed')
    })
})

describe('snapshots', () => {
    it('does not bump for a rename-only edit', () => {
        const next = edgeSnapshotFrom(row, {})
        expect(
            snapshotsEqual(
                {
                    runtime: row.runtime,
                    route: row.route,
                    domain: row.domain,
                    sourceKind: row.sourceKind,
                    source: row.source,
                    envRefs: row.envRefs,
                },
                next
            )
        ).toBe(true)
    })

    it('bumps when a secret reference changes even though the key does not', () => {
        const next = edgeSnapshotFrom(row, {
            envRefs: [{ key: 'API_URL', secretRef: 'prod/api-url' }],
        })
        expect(
            snapshotsEqual(
                {
                    runtime: row.runtime,
                    route: row.route,
                    domain: row.domain,
                    sourceKind: row.sourceKind,
                    source: row.source,
                    envRefs: row.envRefs,
                },
                next
            )
        ).toBe(false)
    })
})

describe('validateEnvRefs', () => {
    it('keeps names and references, normalizing an empty reference to null', () => {
        expect(
            validateEnvRefs([
                { key: 'DATABASE_URL', secretRef: '  ' },
                { key: 'API_URL', secretRef: 'prod/api-url' },
            ])
        ).toEqual({
            ok: true,
            refs: [
                { key: 'DATABASE_URL', secretRef: null },
                { key: 'API_URL', secretRef: 'prod/api-url' },
            ],
        })
    })

    it('refuses a duplicate environment name', () => {
        expect(
            validateEnvRefs([
                { key: 'API_URL', secretRef: null },
                { key: 'API_URL', secretRef: 'prod/api-url' },
            ])
        ).toEqual({
            ok: false,
            reason: "'API_URL' appears more than once",
        })
    })

    it('refuses a name that is not an environment identifier', () => {
        expect(
            validateEnvRefs([{ key: 'not a name', secretRef: null }])
        ).toEqual({
            ok: false,
            reason: "'not a name' is not a valid environment name",
        })
    })
})
