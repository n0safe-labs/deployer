import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
    ComplianceEvidenceBundleRow,
    DsarRequestRow,
} from '@deployer/nest-schema/global/platform/compliance'

import { ComplianceInvalidPeriodError } from '../compliance.invalid-period.error'
import {
    COMPLIANCE_ATTESTATION_LABEL,
    COMPLIANCE_BUNDLE_SCHEMA_VERSION,
    CONTROL_MAP_VERSION,
    sha256Hex,
    UNKEYED_SIGNATURE_CAVEAT,
} from '../domain/compliance.bundle'
import {
    bindControlPeriod,
    controlsForBundle,
    EVIDENCE_SELECTOR_KINDS,
    isEvidenceSelector,
    PERIOD_FROM_SENTINEL,
    PERIOD_TO_SENTINEL,
    assertControlMapComplete,
    type ControlDefinition,
} from '../domain/compliance.controls'

import { fakeRepository, runWith } from './compliance.fake-repository'
import {
    COMPLIANCE_SIGNING_KEY_ENV,
    ComplianceService,
    readComplianceSigningKey,
    toComplianceBundleView,
    toDsarRequestView,
} from './compliance.service'

import type { ComplianceAuditRecord } from './compliance.audit-recorder.port'

const REQUIRED_CONTROLS = [
    'SOC2-CC6.1',
    'SOC2-CC6.2',
    'SOC2-CC7.2',
    'SOC2-CC7.3',
    'SOC2-CC8.1',
    'GDPR-Art.5',
    'GDPR-Art.30',
    'GDPR-Art.32',
    'GDPR-Art.17',
] as const

const FROM = '2026-11-01T00:00:00.000Z'
const TO = '2026-11-30T23:59:59.000Z'

describe('the control map', () => {
    it('is complete according to its own build-time guard', () => {
        expect(() => {
            assertControlMapComplete()
        }).not.toThrow()
    })

    it('covers every required control', () => {
        const ids = controlsForBundle().map((control) => control.id)
        expect(ids).toEqual(expect.arrayContaining([...REQUIRED_CONTROLS]))
        expect(new Set(ids).size).toBe(ids.length)
    })

    it('gives every control at least one evidence selector', () => {
        for (const control of controlsForBundle()) {
            expect(control.evidence.length).toBeGreaterThan(0)
        }
    })

    it('only uses recognised selector shapes', () => {
        for (const control of controlsForBundle()) {
            for (const selector of control.evidence) {
                expect(isEvidenceSelector(selector)).toBe(true)
            }
        }
    })

    it('exercises every selector kind the map declares', () => {
        const used = new Set(
            controlsForBundle().flatMap((control) =>
                control.evidence.map((selector) => selector.kind)
            )
        )
        expect([...used].sort()).toEqual([...EVIDENCE_SELECTOR_KINDS].sort())
    })

    it('binds the period sentinels on every period-bearing selector', () => {
        for (const control of controlsForBundle()) {
            const bound = bindControlPeriod(control, FROM, TO)
            for (let index = 0; index < bound.evidence.length; index += 1) {
                const original = control.evidence[index]
                const selector = bound.evidence[index]
                if (original === undefined || selector === undefined) {
                    throw new Error('the binding changed the selector count')
                }
                if ('from' in original && 'to' in original) {
                    expect(original.from).toBe(PERIOD_FROM_SENTINEL)
                    expect(original.to).toBe(PERIOD_TO_SENTINEL)
                    expect(selector).toMatchObject({ from: FROM, to: TO })
                } else {
                    expect(selector).toEqual(original)
                }
            }
        }
    })

    it('rejects an empty evidence list (the build-time rule)', () => {
        const broken: ControlDefinition = {
            id: 'TEST-EMPTY',
            framework: 'SOC2',
            title: 'Broken control',
            requirement: 'This control has no evidence.',
            evidence: [],
        }
        expect(() => {
            assertControlMapComplete([broken])
        }).toThrow(/no evidence selector/)
    })

    it('rejects a duplicate control id', () => {
        const first = controlsForBundle()[0]
        if (first === undefined) throw new Error('the control map is empty')
        expect(() => {
            assertControlMapComplete([first, first])
        }).toThrow(/duplicate control id/)
    })

    it('rejects a malformed selector', () => {
        const first = controlsForBundle()[0]
        if (first === undefined) throw new Error('the control map is empty')
        const broken = {
            ...first,
            evidence: [{ kind: 'not-a-selector' }],
        } as unknown as ControlDefinition
        expect(() => {
            assertControlMapComplete([broken])
        }).toThrow(/malformed selector/)
    })
})

describe('readComplianceSigningKey', () => {
    it('treats a missing or blank variable as unkeyed', () => {
        expect(readComplianceSigningKey({})).toBeNull()
        expect(
            readComplianceSigningKey({ [COMPLIANCE_SIGNING_KEY_ENV]: '   ' })
        ).toBeNull()
    })

    it('trims a configured key', () => {
        expect(
            readComplianceSigningKey({
                [COMPLIANCE_SIGNING_KEY_ENV]: '  secret-key  ',
            })
        ).toBe('secret-key')
    })
})

describe('stored row → view mapping', () => {
    it('repeats the self-attestation label on the bundle view', () => {
        const row: ComplianceEvidenceBundleRow = {
            id: '11111111-1111-4111-8111-111111111111',
            organizationId: null,
            generatedBy: 'operator',
            generatedAt: new Date('2026-12-01T09:00:00.000Z'),
            periodFrom: new Date(FROM),
            periodTo: new Date(TO),
            schemaVersion: COMPLIANCE_BUNDLE_SCHEMA_VERSION,
            controlMapVersion: CONTROL_MAP_VERSION,
            payload: { attestation: COMPLIANCE_ATTESTATION_LABEL },
            payloadHash: 'a'.repeat(64),
            signature: 'b'.repeat(64),
            signatureAlgorithm: 'sha256-unkeyed',
            signingKeyId: null,
            summary: {
                controlsTotal: 9,
                controlsSatisfied: 7,
                controlsPartial: 1,
                controlsNotEvidenced: 1,
                evidenceItems: 18,
                evidenceUnavailable: 2,
                chainOk: true,
            },
            caveats: ['self-attestation only'],
            createdAt: new Date('2026-12-01T09:00:01.000Z'),
        }
        const view = toComplianceBundleView(row)
        expect(view.attestation).toBe(COMPLIANCE_ATTESTATION_LABEL)
        expect(view.generatedAt).toBe('2026-12-01T09:00:00.000Z')
        expect(view.periodFrom).toBe(FROM)
        expect(view.payloadHash).toBe('a'.repeat(64))
        expect(view.signatureAlgorithm).toBe('sha256-unkeyed')
        expect(view.summary.controlsTotal).toBe(9)
    })

    it('maps a DSAR row without inventing a completion instant', () => {
        const row: DsarRequestRow = {
            id: '22222222-2222-4222-8222-222222222222',
            organizationId: 'org-1',
            subjectUserId: 'user-1',
            subjectEmail: 'person@example.test',
            kind: 'erasure',
            status: 'refused',
            requestedBy: 'admin-1',
            reason: 'asked by email',
            refusalCode: 'legal-hold',
            refusalReason: 'hold h1 preserves evidence',
            sources: [],
            artifact: null,
            artifactHash: null,
            completedAt: null,
            createdAt: new Date('2026-12-01T09:00:00.000Z'),
            updatedAt: new Date('2026-12-01T09:00:02.000Z'),
        }
        const view = toDsarRequestView(row)
        expect(view.status).toBe('refused')
        expect(view.refusalCode).toBe('legal-hold')
        expect(view.completedAt).toBeNull()
        expect(view.createdAt).toBe('2026-12-01T09:00:00.000Z')
        expect(view.updatedAt).toBe('2026-12-01T09:00:02.000Z')
    })
})

describe('ComplianceService.generateEvidenceBundle', () => {
    afterEach(() => {
        vi.unstubAllEnvs()
    })

    it('generates, signs, persists and verifies an unkeyed bundle', async () => {
        const { repository, storedBundles } = fakeRepository()
        const audits: ComplianceAuditRecord[] = []
        const result = await runWith(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.generateEvidenceBundle({
                    from: new Date('2026-11-01T00:00:00.000Z'),
                    to: new Date('2026-11-30T23:59:59.000Z'),
                    generatedBy: 'operator-1',
                })
            }),
            repository,
            audits
        )

        expect(result.verification.ok).toBe(true)
        expect(result.bundle.attestation).toBe(COMPLIANCE_ATTESTATION_LABEL)
        expect(result.bundle.signatureAlgorithm).toBe('sha256-unkeyed')
        expect(result.bundle.signingKeyId).toBeNull()
        expect(result.bundle.caveats).toContain(UNKEYED_SIGNATURE_CAVEAT)
        expect(storedBundles).toHaveLength(1)
        expect(result.bundle.payload).toMatchObject({
            attestation: COMPLIANCE_ATTESTATION_LABEL,
        })
        expect(audits.map((audit) => audit.action)).toEqual([
            'evidence-bundle-generated',
        ])
    })

    it('uses HMAC and a truncated key id when the env key is configured', async () => {
        vi.stubEnv(COMPLIANCE_SIGNING_KEY_ENV, '  evidence-key  ')
        const { repository } = fakeRepository()
        const audits: ComplianceAuditRecord[] = []
        const result = await runWith(
            Effect.gen(function* () {
                const service = yield* ComplianceService
                return yield* service.generateEvidenceBundle({
                    from: new Date('2026-11-01T00:00:00.000Z'),
                    to: new Date('2026-11-30T23:59:59.000Z'),
                    generatedBy: 'operator-1',
                })
            }),
            repository,
            audits
        )
        expect(result.verification.ok).toBe(true)
        expect(result.bundle.signatureAlgorithm).toBe('hmac-sha256')
        expect(result.bundle.signingKeyId).toBe(
            sha256Hex('evidence-key').slice(0, 16)
        )
        expect(result.bundle.caveats).not.toContain(UNKEYED_SIGNATURE_CAVEAT)
    })

    it('refuses a period that ends in the future', async () => {
        const { repository } = fakeRepository()
        const audits: ComplianceAuditRecord[] = []
        const error = await runWith(
            Effect.flip(
                Effect.gen(function* () {
                    const service = yield* ComplianceService
                    return yield* service.generateEvidenceBundle({
                        from: new Date('2026-11-01T00:00:00.000Z'),
                        to: new Date('2999-01-01T00:00:00.000Z'),
                        generatedBy: 'operator-1',
                    })
                })
            ),
            repository,
            audits
        )
        expect(error).toBeInstanceOf(ComplianceInvalidPeriodError)
    })
})
