import { describe, expect, it } from 'vitest'

import {
    AUDIT_LEGAL_HOLD_LOCK_KEY,
    AUTH_AUDIT_RETENTION_LOCK_KEY,
    identityAuditAppendInputSchema,
    identityAuditAppendOutputSchema,
    identityAuthAuditLegalHoldReleaseInputSchema,
    identityAuthAuditLegalHoldReleaseOutputSchema,
    identityAuthAuditLegalHoldSchema,
    identityAuthzEpochSchema,
    identityInternalContract,
    identitySessionCredentialsSchema,
    identitySessionIntrospectionSchema,
} from '@deployer/identity-contracts'

/**
 * The internal session contract is peer-only and the workspace's vitest is the only
 * runner for it: the contracts package has no specs. These assertions pin the schema
 * bounds and the route the identity service serves.
 */

interface ParsedSchema {
    readonly safeParse: (input: unknown) => {
        readonly success: boolean
    }
}

interface OpenApiMeta {
    readonly path?: string
    readonly method?: string
}

interface BuiltContract {
    readonly '~orpc': {
        readonly inputSchemas?: readonly unknown[]
        readonly outputSchemas?: readonly unknown[]
        readonly meta?: { readonly '~openapi'?: OpenApiMeta }
    }
}

const introspect = identityInternalContract.introspect as unknown as BuiltContract
const appendAuditEvent =
    identityInternalContract.appendAuditEvent as unknown as BuiltContract
const resolveIncidentRows =
    identityInternalContract.resolveIncidentRows as unknown as BuiltContract
const acknowledgeIncidentEscalations =
    identityInternalContract.acknowledgeIncidentEscalations as unknown as BuiltContract
const resolveIncidentEscalations =
    identityInternalContract.resolveIncidentEscalations as unknown as BuiltContract
const createAuthAuditLegalHold =
    identityInternalContract.createAuthAuditLegalHold as unknown as BuiltContract
const releaseAuthAuditLegalHold =
    identityInternalContract.releaseAuthAuditLegalHold as unknown as BuiltContract
const authzEpoch =
    identityInternalContract.authzEpoch as unknown as BuiltContract

function schemaAt(
    contract: BuiltContract,
    part: 'inputSchemas' | 'outputSchemas'
): ParsedSchema {
    const schema = contract['~orpc'][part]?.[0] as ParsedSchema | undefined
    if (schema === undefined) {
        throw new Error(`the contract declares no ${part}`)
    }
    return schema
}

const VALID_OUTPUT = {
    session: {
        id: 'session-1',
        userId: 'user-1',
        expiresAt: '2026-12-14T12:00:00.000Z',
    },
    user: {
        id: 'user-1',
        role: 'admin',
        twoFactorEnabled: true,
        banned: false,
        impersonatedBy: null,
    },
    mfa: { totp: true, passkey: false },
    apiKey: {
        role: 'viewer',
        scope: { type: 'project', projectId: 'project-1' },
        permissions: ['project:read'],
    },
} as const

const ANONYMOUS_OUTPUT = {
    session: null,
    user: null,
    mfa: { totp: false, passkey: false },
    apiKey: null,
}

describe('internal identity session contract', () => {
    it('coerces an ISO expiry into a Date', () => {
        const parsed = identitySessionIntrospectionSchema.parse(VALID_OUTPUT)

        expect(parsed.session?.expiresAt).toBeInstanceOf(Date)
        expect(parsed.session?.expiresAt.toISOString()).toBe(
            '2026-12-14T12:00:00.000Z'
        )
    })

    it('accepts the anonymous answer', () => {
        expect(() =>
            identitySessionIntrospectionSchema.parse(ANONYMOUS_OUTPUT)
        ).not.toThrow()
    })

    it('rejects an answer without mfa', () => {
        const { mfa: _mfa, ...withoutMfa } = VALID_OUTPUT

        expect(
            identitySessionIntrospectionSchema.safeParse(withoutMfa).success
        ).toBe(false)
    })

    it('rejects an unknown API-key scope discriminant', () => {
        const wrongScope = {
            ...VALID_OUTPUT,
            apiKey: {
                ...VALID_OUTPUT.apiKey,
                scope: { type: 'workspace' },
            },
        }

        expect(
            identitySessionIntrospectionSchema.safeParse(wrongScope).success
        ).toBe(false)
    })

    it('enforces the credential input bounds at the contract boundary', () => {
        const input = schemaAt(introspect, 'inputSchemas')

        expect(
            input.safeParse({
                cookie: 'session=cookie-value',
                authorization: null,
                apiKey: null,
            }).success
        ).toBe(true)
        expect(
            input.safeParse({
                cookie: 'x'.repeat(16_385),
                authorization: null,
                apiKey: null,
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                cookie: null,
                authorization: null,
                apiKey: '',
            }).success
        ).toBe(false)
    })

    it('exposes the same bounds on the exported credential schema', () => {
        expect(
            identitySessionCredentialsSchema.safeParse({
                cookie: 'x'.repeat(16_385),
                authorization: null,
                apiKey: null,
            }).success
        ).toBe(false)
        expect(
            identitySessionCredentialsSchema.safeParse({
                cookie: null,
                authorization: null,
                apiKey: '',
            }).success
        ).toBe(false)
    })

    it('serves the introspection output schema and route identity implements', () => {
        const output = schemaAt(introspect, 'outputSchemas')
        const meta = introspect['~orpc'].meta?.['~openapi']

        expect(output.safeParse(VALID_OUTPUT).success).toBe(true)
        expect(meta?.path).toBe('/session/introspect')
        expect(meta?.method).toBe('POST')
    })

    it('accepts optional epoch and access token fields and rejects invalid ones', () => {
        const withToken = {
            ...VALID_OUTPUT,
            epoch: 3,
            accessToken: {
                token: 'header.payload.signature',
                expiresAt: '2026-12-14T12:01:00.000Z',
            },
        }

        const parsed = identitySessionIntrospectionSchema.parse(withToken)
        expect(parsed.epoch).toBe(3)
        expect(parsed.accessToken?.expiresAt).toBeInstanceOf(Date)
        expect(parsed.accessToken?.expiresAt.toISOString()).toBe(
            '2026-12-14T12:01:00.000Z'
        )
        expect(
            identitySessionIntrospectionSchema.safeParse({
                ...withToken,
                epoch: -1,
            }).success
        ).toBe(false)
        expect(
            identitySessionIntrospectionSchema.safeParse({
                ...withToken,
                accessToken: {
                    ...withToken.accessToken,
                    expiresAt: 'not-a-date',
                },
            }).success
        ).toBe(false)
        expect(
            identitySessionIntrospectionSchema.safeParse({
                ...withToken,
                accessToken: null,
                epoch: null,
            }).success
        ).toBe(true)
    })

    it('bounds the audit append input to the incident actions and exact row fields', () => {
        const input = schemaAt(appendAuditEvent, 'inputSchemas')

        expect(
            identityAuditAppendInputSchema.safeParse({
                action: 'incident-note',
                actorId: 'user-1',
                targetId: 'service:1@1',
                detail: { body: 'note', resourceKey: 'service:1' },
            }).success
        ).toBe(true)
        for (const action of [
            'incident-ack',
            'incident-close',
        ] as const) {
            expect(
                input.safeParse({
                    action,
                    actorId: 'user-1',
                    targetId: 'service:1@1',
                    detail: {},
                }).success
            ).toBe(true)
        }
        expect(
            input.safeParse({
                action: 'sign-in',
                actorId: 'user-1',
                targetId: 'service:1@1',
                detail: {},
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                action: 'incident-note',
                actorId: '',
                targetId: 'service:1@1',
                detail: {},
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                action: 'incident-note',
                actorId: 'user-1',
                targetId: 'x'.repeat(301),
                detail: {},
            }).success
        ).toBe(false)
    })

    it('serves the audit append output schema and route identity implements', () => {
        const output = schemaAt(appendAuditEvent, 'outputSchemas')
        const meta = appendAuditEvent['~orpc'].meta?.['~openapi']

        expect(output.safeParse({ id: 7 }).success).toBe(true)
        expect(output.safeParse({ id: '7' }).success).toBe(false)
        expect(identityAuditAppendOutputSchema.safeParse({ id: 0 }).success).toBe(
            false
        )
        expect(meta?.path).toBe('/audit/append')
        expect(meta?.method).toBe('POST')
    })
})

const VALID_UUID = '11111111-1111-4111-8111-111111111111'

const VALID_HOLD = {
    id: VALID_UUID,
    scope: 'auth_audit',
    actorUserId: 'user-1',
    resourceType: null,
    resourceId: null,
    projectId: null,
    windowFrom: '2026-01-01T00:00:00.000Z',
    windowTo: null,
    reason: 'litigation hold',
    createdBy: 'admin-1',
    releasedBy: null,
    releasedAt: null,
    createdAt: '2026-12-14T10:00:00.000Z',
}

describe('internal identity incident write contracts', () => {
    it('bounds resolveIncidentRows and serves its POST route', () => {
        const input = schemaAt(resolveIncidentRows, 'inputSchemas')
        const output = schemaAt(resolveIncidentRows, 'outputSchemas')
        const meta = resolveIncidentRows['~orpc'].meta?.['~openapi']

        expect(input.safeParse({ incidentRowIds: [VALID_UUID] }).success).toBe(
            true
        )
        expect(input.safeParse({ incidentRowIds: [] }).success).toBe(false)
        expect(
            input.safeParse({ incidentRowIds: ['not-a-uuid'] }).success
        ).toBe(false)
        expect(
            input.safeParse({
                incidentRowIds: Array.from({ length: 1_001 }, () => VALID_UUID),
            }).success
        ).toBe(false)
        expect(output.safeParse({ updated: 3 }).success).toBe(true)
        expect(output.safeParse({ updated: -1 }).success).toBe(false)
        expect(meta?.path).toBe('/incidents/resolve')
        expect(meta?.method).toBe('POST')
    })

    it('bounds acknowledgeIncidentEscalations and serves its POST route', () => {
        const input = schemaAt(acknowledgeIncidentEscalations, 'inputSchemas')
        const output = schemaAt(
            acknowledgeIncidentEscalations,
            'outputSchemas'
        )
        const meta =
            acknowledgeIncidentEscalations['~orpc'].meta?.['~openapi']

        expect(
            input.safeParse({
                resourceKey: 'service:1',
                userId: 'user-1',
                at: '2026-12-14T10:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            input.safeParse({
                resourceKey: '',
                userId: 'user-1',
                at: '2026-12-14T10:00:00.000Z',
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                resourceKey: 'service:1',
                userId: 'user-1',
                at: 'not-a-datetime',
            }).success
        ).toBe(false)
        expect(output.safeParse({ updated: 0 }).success).toBe(true)
        expect(output.safeParse({ updated: 1.5 }).success).toBe(false)
        expect(meta?.path).toBe('/incidents/escalations/acknowledge')
        expect(meta?.method).toBe('POST')
    })

    it('bounds resolveIncidentEscalations and serves its POST route', () => {
        const input = schemaAt(resolveIncidentEscalations, 'inputSchemas')
        const output = schemaAt(resolveIncidentEscalations, 'outputSchemas')
        const meta = resolveIncidentEscalations['~orpc'].meta?.['~openapi']

        expect(
            input.safeParse({
                resourceKey: 'service:1',
                at: '2026-12-14T10:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            input.safeParse({
                resourceKey: 'service:1',
                at: 'not-a-datetime',
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                resourceKey: '',
                at: '2026-12-14T10:00:00.000Z',
            }).success
        ).toBe(false)
        expect(output.safeParse({ updated: 2 }).success).toBe(true)
        expect(output.safeParse({ updated: -1 }).success).toBe(false)
        expect(meta?.path).toBe('/incidents/escalations/resolve')
        expect(meta?.method).toBe('POST')
    })
})

describe('internal identity auth-audit legal hold contracts', () => {
    it('exports the exact shared lock keys', () => {
        expect(AUDIT_LEGAL_HOLD_LOCK_KEY).toBe('audit_legal_holds')
        expect(AUTH_AUDIT_RETENTION_LOCK_KEY).toBe(
            'auth_audit_retention_enforcement'
        )
    })

    it('validates auth_audit legal hold create input and rejects non-auth scope/subject/window', () => {
        const input = schemaAt(createAuthAuditLegalHold, 'inputSchemas')
        const meta = createAuthAuditLegalHold['~orpc'].meta?.['~openapi']

        expect(
            input.safeParse({
                scope: 'auth_audit',
                actorUserId: 'user-1',
                reason: 'litigation hold',
                createdBy: 'admin-1',
            }).success
        ).toBe(true)
        expect(
            input.safeParse({
                scope: 'platform_audit',
                actorUserId: 'user-1',
                reason: 'litigation hold',
                createdBy: 'admin-1',
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                scope: 'auth_audit',
                reason: 'litigation hold',
                createdBy: 'admin-1',
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                scope: 'auth_audit',
                actorUserId: 'user-1',
                windowFrom: '2026-01-02T00:00:00.000Z',
                windowTo: '2026-01-01T00:00:00.000Z',
                reason: 'litigation hold',
                createdBy: 'admin-1',
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                scope: 'auth_audit',
                actorUserId: 'user-1',
                reason: '   ',
                createdBy: 'admin-1',
            }).success
        ).toBe(false)
        expect(meta?.path).toBe('/audit/legal-holds')
        expect(meta?.method).toBe('POST')
    })

    it('coerces legal hold output dates and serves the create route', () => {
        const output = schemaAt(createAuthAuditLegalHold, 'outputSchemas')
        const meta = createAuthAuditLegalHold['~orpc'].meta?.['~openapi']

        const parsed = identityAuthAuditLegalHoldSchema.parse(VALID_HOLD)
        expect(parsed.windowFrom).toBeInstanceOf(Date)
        expect(parsed.windowFrom?.toISOString()).toBe(
            '2026-01-01T00:00:00.000Z'
        )
        expect(parsed.windowTo).toBeNull()
        expect(parsed.releasedAt).toBeNull()
        expect(parsed.createdAt).toBeInstanceOf(Date)
        expect(output.safeParse(VALID_HOLD).success).toBe(true)
        expect(
            identityAuthAuditLegalHoldSchema.safeParse({
                ...VALID_HOLD,
                scope: 'platform_audit',
            }).success
        ).toBe(false)
        expect(
            identityAuthAuditLegalHoldSchema.safeParse({
                ...VALID_HOLD,
                id: 'not-a-uuid',
            }).success
        ).toBe(false)
        expect(meta?.path).toBe('/audit/legal-holds')
        expect(meta?.method).toBe('POST')
    })

    it('bounds legal hold release input and allows a nullable hold output', () => {
        const input = schemaAt(releaseAuthAuditLegalHold, 'inputSchemas')
        const output = schemaAt(releaseAuthAuditLegalHold, 'outputSchemas')
        const meta = releaseAuthAuditLegalHold['~orpc'].meta?.['~openapi']

        expect(
            input.safeParse({
                id: VALID_UUID,
                releasedBy: 'admin-2',
                releasedAt: '2026-12-14T11:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            input.safeParse({
                id: 'not-a-uuid',
                releasedBy: 'admin-2',
                releasedAt: '2026-12-14T11:00:00.000Z',
            }).success
        ).toBe(false)
        expect(
            input.safeParse({
                id: VALID_UUID,
                releasedBy: 'admin-2',
                releasedAt: 'not-a-datetime',
            }).success
        ).toBe(false)
        expect(
            identityAuthAuditLegalHoldReleaseInputSchema.safeParse({
                id: VALID_UUID,
                releasedBy: '',
                releasedAt: '2026-12-14T11:00:00.000Z',
            }).success
        ).toBe(false)
        expect(output.safeParse({ hold: VALID_HOLD }).success).toBe(true)
        expect(output.safeParse({ hold: null }).success).toBe(true)
        expect(output.safeParse({}).success).toBe(false)
        expect(
            identityAuthAuditLegalHoldReleaseOutputSchema.safeParse({
                hold: { ...VALID_HOLD, scope: 'platform_audit' },
            }).success
        ).toBe(false)
        expect(meta?.path).toBe('/audit/legal-holds/release')
        expect(meta?.method).toBe('POST')
    })
})

describe('internal identity authz epoch contract', () => {
    it('serves the authz epoch POST route and validates nullable non-negative output', () => {
        const input = schemaAt(authzEpoch, 'inputSchemas')
        const output = schemaAt(authzEpoch, 'outputSchemas')
        const meta = authzEpoch['~orpc'].meta?.['~openapi']

        expect(input.safeParse({}).success).toBe(true)
        expect(output.safeParse({ value: 0 }).success).toBe(true)
        expect(output.safeParse({ value: null }).success).toBe(true)
        expect(output.safeParse({ value: -1 }).success).toBe(false)
        expect(output.safeParse({}).success).toBe(false)
        expect(identityAuthzEpochSchema.safeParse({ value: 0 }).success).toBe(
            true
        )
        expect(meta?.path).toBe('/authz/epoch')
        expect(meta?.method).toBe('POST')
    })
})
