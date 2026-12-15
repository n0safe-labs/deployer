import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'


import {
    fakeRepository,
    runWith,
    runWithErasure,
    runWithRead,
} from '../services/compliance.fake-repository'
import { ComplianceService } from '../services/compliance.service'

import {
    decideDsarErasure,
    DSAR_EXPORT_SOURCES,
    isDsarExportSource,
    planDsarExport,
    planErasureRedactions,
    type DsarErasureDecisionInput,
} from './compliance.dsar'

import type { ComplianceAuditRecord } from '../services/compliance.audit-recorder.port'

const baseDecision: DsarErasureDecisionInput = {
    subjectUserId: 'user-1',
    subjectEmail: 'person@example.test',
    requestedBy: 'admin-1',
    isSelf: false,
    holds: [],
    isSoleOrganizationOwner: false,
    hasOpenAccessReview: false,
}

describe('planDsarExport', () => {
    it('reports every source and is complete when all were collected', () => {
        const plan = planDsarExport([...DSAR_EXPORT_SOURCES], [])
        expect(plan.complete).toBe(true)
        expect(plan.caveats).toEqual([])
        expect(plan.sources).toHaveLength(DSAR_EXPORT_SOURCES.length)
        expect(
            plan.sources.every((source) => source.status === 'collected')
        ).toBe(true)
    })

    it('marks an unavailable source and makes the export incomplete', () => {
        const plan = planDsarExport(
            DSAR_EXPORT_SOURCES.filter((source) => source !== 'sessions'),
            [
                {
                    source: 'sessions',
                    reason: 'identity client is not wired',
                },
            ]
        )
        expect(plan.complete).toBe(false)
        expect(plan.caveats[0]).toContain('incomplete')
        expect(
            plan.sources.find((source) => source.source === 'sessions')
        ).toEqual({
            source: 'sessions',
            status: 'unavailable',
            reason: 'identity client is not wired',
        })
    })

    it('never silently omits a source no reader reported', () => {
        const plan = planDsarExport(['memberships'], [])
        expect(plan.complete).toBe(false)
        const missing = plan.sources.find(
            (source) => source.source === 'sessions'
        )
        expect(missing?.status).toBe('unavailable')
        expect(missing?.reason).toContain('No reader reported')
    })

    it('lets unavailability win over a conflicting collected report', () => {
        const plan = planDsarExport(
            ['memberships'],
            [{ source: 'memberships', reason: 'read failed halfway' }]
        )
        expect(
            plan.sources.find((source) => source.source === 'memberships')
        ).toMatchObject({
            status: 'unavailable',
            reason: 'read failed halfway',
        })
    })

    it('recognises only the closed source vocabulary', () => {
        expect(isDsarExportSource('platform-audit')).toBe(true)
        expect(isDsarExportSource('someone-elses-table')).toBe(false)
    })
})

describe('decideDsarErasure', () => {
    it('allows an ordinary request when every guard passes', () => {
        expect(decideDsarErasure(baseDecision)).toEqual({ allowed: true })
    })

    it('refuses on a legal hold and names the holds', () => {
        const decision = decideDsarErasure({
            ...baseDecision,
            holds: [
                { id: 'hold-1', reason: 'litigation', scope: 'platform_audit' },
            ],
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'legal-hold',
            holdIds: ['hold-1'],
        })
        if (!decision.allowed) {
            expect(decision.reason).toContain('litigation')
        }
    })

    it('refuses a sole organization owner', () => {
        expect(
            decideDsarErasure({
                ...baseDecision,
                isSoleOrganizationOwner: true,
            })
        ).toMatchObject({
            allowed: false,
            code: 'sole-organization-owner',
        })
    })

    it('refuses a self-request', () => {
        expect(
            decideDsarErasure({ ...baseDecision, isSelf: true })
        ).toMatchObject({ allowed: false, code: 'self-request' })
    })

    it('refuses while an access review is open', () => {
        expect(
            decideDsarErasure({
                ...baseDecision,
                hasOpenAccessReview: true,
            })
        ).toMatchObject({ allowed: false, code: 'open-access-review' })
    })

    it('applies the documented priority: legal hold, sole owner, self, review', () => {
        const everything: DsarErasureDecisionInput = {
            ...baseDecision,
            holds: [{ id: 'h1', reason: 'hold', scope: 'platform_audit' }],
            isSoleOrganizationOwner: true,
            isSelf: true,
            hasOpenAccessReview: true,
        }
        expect(decideDsarErasure(everything)).toMatchObject({
            code: 'legal-hold',
        })
        expect(
            decideDsarErasure({
                ...everything,
                holds: [],
            })
        ).toMatchObject({ code: 'sole-organization-owner' })
        expect(
            decideDsarErasure({
                ...everything,
                holds: [],
                isSoleOrganizationOwner: false,
            })
        ).toMatchObject({ code: 'self-request' })
        expect(
            decideDsarErasure({
                ...everything,
                holds: [],
                isSoleOrganizationOwner: false,
                isSelf: false,
            })
        ).toMatchObject({ code: 'open-access-review' })
    })
})

describe('planErasureRedactions', () => {
    it('names the credential tables as delete and the user row as anonymise', () => {
        const plan = planErasureRedactions('user-1')
        expect(plan.subjectUserId).toBe('user-1')
        const byTable = new Map(
            plan.redactions.map((redaction) => [redaction.table, redaction])
        )
        expect(byTable.get('user')?.strategy).toBe('anonymise')
        expect(byTable.get('user')?.fields).toEqual(['email', 'name', 'image'])
        for (const table of [
            'session',
            'apikey',
            'passkey',
            'organization_member',
        ] as const) {
            expect(byTable.get(table)?.strategy).toBe('delete')
        }
    })

    it('retains the audit trails, the DSAR log and the access-review history with a legal basis', () => {
        const plan = planErasureRedactions('user-1')
        const retained = new Set(plan.retained.map((entry) => entry.table))
        expect(retained).toEqual(
            new Set([
                'platform_audit_events',
                'auth_audit_events',
                'dsar_requests',
                'access_review_items',
            ])
        )
        for (const entry of plan.retained) {
            expect(entry.legalBasis.length).toBeGreaterThan(0)
        }
    })

    it('describes the deterministic anonymised email rather than a deletion of the user id', () => {
        const plan = planErasureRedactions('user-42')
        const user = plan.redactions.find(
            (redaction) => redaction.table === 'user'
        )
        expect(user?.note).toContain('deleted-user-42@invalid.example')
    })
})

describe('ComplianceService.requestDsarErasure', () => {
    const erasureInput = {
        subjectUserId: 'user-1',
        subjectEmail: 'person@example.test',
        requestedBy: 'admin-1',
        isSelf: false,
        reason: 'subject asked by email',
    }

    it('persists a legal-hold refusal and records the decision', async () => {
        const { repository, persistedDsar } = fakeRepository({
            legalHolds: () =>
                Effect.succeed({
                    available: true as const,
                    value: [
                        {
                            id: 'hold-1',
                            scope: 'platform_audit',
                            actorUserId: 'user-1',
                            resourceType: null,
                            resourceId: null,
                            projectId: null,
                            windowFrom: null,
                            windowTo: null,
                            reason: 'litigation',
                            createdBy: 'dpo-1',
                            createdAt: null,
                        },
                    ],
                }),
        })
        const audits: ComplianceAuditRecord[] = []
        const result = await runWith(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.requestDsarErasure(erasureInput)
            }),
            repository,
            audits
        )
        expect(result.request.status).toBe('refused')
        expect(result.decision).toMatchObject({
            allowed: false,
            code: 'legal-hold',
        })
        expect(result.redactions).toBeNull()
        expect(persistedDsar[0]?.refusalCode).toBe('legal-hold')
        expect(audits.map((audit) => audit.action)).toEqual([
            'dsar-erasure-refused',
        ])
    })

    it('fails closed when the access-review source cannot be read', async () => {
        const { repository, persistedDsar } = fakeRepository({
            dsarOpenReview: () =>
                Effect.succeed({
                    available: false as const,
                    open: false,
                    reason: 'access_review_items is missing',
                }),
        })
        const audits: ComplianceAuditRecord[] = []
        const result = await runWith(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.requestDsarErasure(erasureInput)
            }),
            repository,
            audits
        )
        expect(result.request.status).toBe('failed')
        expect(result.request.reason).toContain('could not be ruled out')
        expect(result.decision).toBeNull()
        expect(persistedDsar[0]?.status).toBe('failed')
        expect(audits).toEqual([])
    })

    it('records failed, never completed, when the erasure port is not wired', async () => {
        const { repository, persistedDsar } = fakeRepository()
        const audits: ComplianceAuditRecord[] = []
        const result = await runWith(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.requestDsarErasure(erasureInput)
            }),
            repository,
            audits
        )
        expect(result.decision).toEqual({ allowed: true })
        expect(result.request.status).toBe('failed')
        expect(result.request.reason).toContain('not wired')
        expect(result.request.completedAt).toBeNull()
        expect(persistedDsar[0]?.status).toBe('failed')
        expect(audits).toEqual([])
    })

    it('completes only when the erasure port reports what it applied', async () => {
        const { repository, persistedDsar } = fakeRepository()
        const audits: ComplianceAuditRecord[] = []
        const result = await runWithErasure(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.requestDsarErasure(erasureInput)
            }),
            repository,
            audits,
            {
                erase: () =>
                    Effect.succeed({
                        applied: planErasureRedactions('user-1').redactions,
                        erasedAt: '2026-12-01T11:00:00.000Z',
                    }),
            }
        )
        expect(result.request.status).toBe('completed')
        expect(result.request.completedAt).toBe('2026-12-01T11:00:00.000Z')
        expect(result.request.artifactHash).toMatch(/^[0-9a-f]{64}$/)
        expect(persistedDsar[0]?.status).toBe('completed')
        expect(audits.map((audit) => audit.action)).toEqual([
            'dsar-erasure-completed',
        ])
    })
})

describe('ComplianceService.exportDsar', () => {
    it('persists an artifact and admits an incomplete export', async () => {
        const { repository, persistedDsar } = fakeRepository()
        const audits: ComplianceAuditRecord[] = []
        const result = await runWithRead(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.exportDsar({
                    subjectUserId: 'user-1',
                    subjectEmail: 'person@example.test',
                    requestedBy: 'admin-1',
                })
            }),
            repository,
            audits,
            {
                read: () =>
                    Effect.succeed({
                        reads: [
                            {
                                source: 'memberships' as const,
                                rows: [
                                    {
                                        organizationId: 'org-1',
                                        role: 'owner',
                                    },
                                ],
                            },
                        ],
                        unavailable: [
                            {
                                source: 'sessions' as const,
                                reason: 'identity client is not wired',
                            },
                        ],
                    }),
            }
        )
        expect(result.plan.complete).toBe(false)
        expect(result.request.status).toBe('completed')
        expect(result.request.artifactHash).toMatch(/^[0-9a-f]{64}$/)
        expect(result.request.sources).toEqual(
            expect.arrayContaining([
                {
                    source: 'sessions',
                    status: 'unavailable',
                    reason: 'identity client is not wired',
                },
            ])
        )
        expect(persistedDsar[0]?.artifact).toMatchObject({
            complete: false,
        })
        expect(audits.map((audit) => audit.action)).toEqual(['dsar-exported'])
    })
})
