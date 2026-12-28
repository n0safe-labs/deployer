import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    identityEscalationPolicyNamesContract,
    identityFindIncidentRowsByResourceKeyContract,
    identityListAlertRulesContract,
    identityListEnabledEscalationPoliciesContract,
    identityListFailedNotificationDeliveriesContract,
    identityListIncidentAuditEntriesContract,
    identityListIncidentDeliveriesContract,
    identityListIncidentRowsContract,
} from './admin'

export * from './admin'

/**
 * The session facts a PEER PROCESS needs, answered by the only process that can answer them.
 *
 * ── WHY THIS CONTRACT EXISTS ────────────────────────────────────────────────
 * Better Auth is constructed from a process's own database, and the auth tables
 * (`user`, `session`, `apikey`, `passkey`, …) are identity-owned. Once a service
 * runs on its own database, it cannot verify a session itself: the rows are not
 * there. Identity holds the only Better Auth server; every other process asks it
 * through this contract instead of constructing a second, DB-less one.
 *
 * ── FAIL CLOSED, AND PEER WRITES ARE EXPLICIT ───────────────────────────────
 * Introspection and credential verification never write. A missing, expired,
 * malformed or unverifiable credential is answered with `null` session/user —
 * never with a session built from the cookie's claims. The session token,
 * password and password hash are never part of the answer: the caller gets the
 * facts it needs to build the same `UserSession` the identity process builds,
 * and nothing else.
 *
 * Peer writes are limited to identity-owned state:
 * - `appendAuditEvent` appends one exact incident note/ack/close row to
 *   `auth_audit_events`: no request IP/user-agent enrichment and no
 *   `detail.result` added.
 * - `resolveIncidentRows`, `acknowledgeIncidentEscalations` and
 *   `resolveIncidentEscalations` update identity-owned incident/escalation rows
 *   with the prior BFF semantics (the BFF no longer writes those tables).
 * - `createAuthAuditLegalHold` and `releaseAuthAuditLegalHold` write
 *   `auth_audit`-scope rows of the shared `audit_legal_holds` table, so identity
 *   serializes them with its own auth-audit prune. `platform_audit`-scope holds
 *   remain BFF-owned.
 *
 * Read-only admin reads serve the BFF's incident/notification/alert screens
 * from identity-owned rows: incident rows, deliveries, incident audit entries,
 * failed notification deliveries, alert rules and escalation-policy names.
 *
 * A storage failure propagates as a typed failure instead of falling back to a
 * peer write.
 *
 * ── WHY A POST ──────────────────────────────────────────────────────────────
 * The credential travels in the BODY, never in a query string: a URL is logged
 * by every hop, and these are bearer credentials.
 *
 * ── WHY IT IS NOT IN `identityContract` ─────────────────────────────────────
 * Every call needs a signed system-actor claim, so publishing it on the public
 * router would advertise an endpoint no session can reach.
 */

/** Bounded credential headers a peer forwards for one introspection. */
export const identitySessionCredentialsSchema = z.object({
    cookie: z.string().min(1).max(16_384).nullable(),
    authorization: z.string().min(1).max(8_192).nullable(),
    apiKey: z.string().min(1).max(1_024).nullable(),
})

export type IdentitySessionCredentials = z.infer<
    typeof identitySessionCredentialsSchema
>

/** The API key's resource ceiling, as recorded at mint time (`AUTH-056`). */
export const identitySessionScopeSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('platform') }),
    z.object({
        type: z.literal('project'),
        projectId: z.string().min(1),
    }),
    z.object({
        type: z.literal('environment'),
        projectId: z.string().min(1),
        environmentId: z.string().min(1),
    }),
])

/** The credential an API-key request carries: role ceiling, scope and recorded permissions. */
export const identitySessionApiKeySchema = z.object({
    role: z.string().min(1).nullable(),
    scope: identitySessionScopeSchema,
    permissions: z.array(z.string()).max(500),
    organizationId: z.string().min(1).max(64).nullable().optional(),
})

export type IdentitySessionApiKey = z.infer<typeof identitySessionApiKeySchema>

/** Short-lived EdDSA session token minted by identity for local verification. Never logged. */
export const identitySessionAccessTokenSchema = z.object({
    token: z.string().min(1).max(8_192),
    expiresAt: z.coerce.date(),
})

export type IdentitySessionAccessToken = z.infer<
    typeof identitySessionAccessTokenSchema
>

/**
 * What identity answers for one credential.
 *
 * `session` and `user` are both present or both `null`; a null answer is the
 * only "not authenticated" shape. `mfa` is the account's ENROLLED factors (the
 * organisation policy asks about enrollment, not this request's method), and
 * `apiKey` is null for a browser session.
 */
export const identitySessionIntrospectionSchema = z.object({
    session: z
        .object({
            id: z.string().min(1),
            userId: z.string().min(1),
            expiresAt: z.coerce.date(),
        })
        .nullable(),
    user: z
        .object({
            id: z.string().min(1),
            role: z.string().nullable(),
            twoFactorEnabled: z.boolean(),
            banned: z.boolean().nullable(),
            impersonatedBy: z.string().nullable(),
        })
        .nullable(),
    mfa: z.object({
        totp: z.boolean(),
        passkey: z.boolean(),
    }),
    apiKey: identitySessionApiKeySchema.nullable(),
    /** Effective organization; optional for rolling compatibility. */
    organizationId: z.string().min(1).max(64).nullable().optional(),
    /** Authorization epoch at mint time; optional for rolling compatibility. */
    epoch: z.number().int().nonnegative().nullable().optional(),
    /**
     * Short-lived EdDSA session token minted by identity for local verification;
     * optional for rolling compatibility; never logged.
     */
    accessToken: identitySessionAccessTokenSchema.nullable().optional(),
})

export type IdentitySessionIntrospection = z.infer<
    typeof identitySessionIntrospectionSchema
>

const introspectionOps = standard.zod(
    identitySessionIntrospectionSchema,
    'identitySessionIntrospect'
)

/**
 * Resolve one credential to its session facts.
 *
 * A peer signs `{source, aud:'identity'}` with the platform secret and forwards
 * the caller's own credential in the body. Identity never trusts the claim as a
 * session: the claim only proves a peer asked, and Better Auth still verifies
 * the cookie/API key it is handed.
 */
export const identitySessionIntrospectContract = introspectionOps
    .create()
    .path('/session/introspect')
    .input((b) => b.body(identitySessionCredentialsSchema))
    .output(identitySessionIntrospectionSchema)
    .tags('Session')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * An email/password pair a peer asks identity to VERIFY (not to sign in).
 *
 * This is the anti-abuse check behind fleet's app-instance registration: only a
 * real account holder may introduce a web instance. It answers `valid` and,
 * when valid, the account's id and role — never a session, token, cookie or
 * profile.
 */
export const identityCredentialVerifyInput = z.object({
    email: z.string().min(1).max(320),
    password: z.string().min(1).max(1_024),
})

export type IdentityCredentialVerifyInput = z.infer<
    typeof identityCredentialVerifyInput
>

/**
 * The answer is the SAME for "no such account", "wrong password" and "rate
 * limited": `valid: false` with null identity. A caller must not be able to
 * enumerate accounts from it.
 */
export const identityCredentialVerifyOutput = z.object({
    valid: z.boolean(),
    userId: z.string().min(1).nullable(),
    role: z.string().nullable(),
})

export type IdentityCredentialVerifyOutput = z.infer<
    typeof identityCredentialVerifyOutput
>

const verifyCredentialOps = standard.zod(
    identityCredentialVerifyOutput,
    'identityCredentialVerify'
)

export const identityCredentialVerifyContract = verifyCredentialOps
    .create()
    .path('/credential/verify')
    .input((b) => b.body(identityCredentialVerifyInput))
    .output(identityCredentialVerifyOutput)
    .tags('Session')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The incident actions the BFF appends to the identity-owned audit trail.
 *
 * They are not in the auth event catalog because identity does not produce them;
 * the BFF owns the incident workflow, identity owns the table it is recorded in.
 */
export const identityAuditAppendActionSchema = z.enum([
    'incident-note',
    'incident-ack',
    'incident-close',
])

export type IdentityAuditAppendAction = z.infer<
    typeof identityAuditAppendActionSchema
>

/** One exact audit row a peer asks identity to append. */
export const identityAuditAppendInputSchema = z.object({
    action: identityAuditAppendActionSchema,
    actorId: z.string().min(1).max(300),
    targetId: z.string().min(1).max(300),
    detail: z.record(z.string().min(1).max(128), z.unknown()),
})

export type IdentityAuditAppendInput = z.infer<
    typeof identityAuditAppendInputSchema
>

/** The inserted audit row's numeric id. */
export const identityAuditAppendOutputSchema = z.object({
    id: z.number().int().positive(),
})

export type IdentityAuditAppendOutput = z.infer<
    typeof identityAuditAppendOutputSchema
>

const appendAuditOps = standard.zod(
    identityAuditAppendOutputSchema,
    'identityAuditAppend'
)

/**
 * Append one exact audit row to the identity-owned `auth_audit_events` table.
 *
 * The peer supplies every stored field; identity writes the row once and answers
 * its id. A storage error fails the call — there is no peer fallback write.
 */
export const identityAuditAppendContract = appendAuditOps
    .create()
    .path('/audit/append')
    .input((b) => b.body(identityAuditAppendInputSchema))
    .output(identityAuditAppendOutputSchema)
    .tags('Audit')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Incident-state writes the BFF delegates to identity.
 *
 * Identity owns `notification_incidents` and `notification_incident_escalations`;
 * these operations preserve the exact predicates the BFF used to apply directly.
 */
export const identityIncidentResolveRowsInputSchema = z.object({
    incidentRowIds: z.array(z.uuid()).min(1).max(1_000),
})

export type IdentityIncidentResolveRowsInput = z.infer<
    typeof identityIncidentResolveRowsInputSchema
>

export const identityIncidentResolveRowsOutputSchema = z.object({
    updated: z.number().int().nonnegative(),
})

export type IdentityIncidentResolveRowsOutput = z.infer<
    typeof identityIncidentResolveRowsOutputSchema
>

export const identityIncidentEscalationAcknowledgeInputSchema = z.object({
    resourceKey: z.string().min(1).max(500),
    userId: z.string().min(1).max(300),
    at: z.iso.datetime(),
})

export type IdentityIncidentEscalationAcknowledgeInput = z.infer<
    typeof identityIncidentEscalationAcknowledgeInputSchema
>

export const identityIncidentEscalationResolveInputSchema = z.object({
    resourceKey: z.string().min(1).max(500),
    at: z.iso.datetime(),
})

export type IdentityIncidentEscalationResolveInput = z.infer<
    typeof identityIncidentEscalationResolveInputSchema
>

export const identityIncidentEscalationUpdateOutputSchema = z.object({
    updated: z.number().int().nonnegative(),
})

export type IdentityIncidentEscalationUpdateOutput = z.infer<
    typeof identityIncidentEscalationUpdateOutputSchema
>

const resolveIncidentRowsOps = standard.zod(
    identityIncidentResolveRowsOutputSchema,
    'identityIncidentResolveRows'
)

export const identityIncidentResolveRowsContract = resolveIncidentRowsOps
    .create()
    .path('/incidents/resolve')
    .input((b) => b.body(identityIncidentResolveRowsInputSchema))
    .output(identityIncidentResolveRowsOutputSchema)
    .tags('Incidents')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const acknowledgeIncidentEscalationsOps = standard.zod(
    identityIncidentEscalationUpdateOutputSchema,
    'identityIncidentAcknowledgeEscalations'
)

export const identityIncidentAcknowledgeEscalationsContract =
    acknowledgeIncidentEscalationsOps
        .create()
        .path('/incidents/escalations/acknowledge')
        .input((b) => b.body(identityIncidentEscalationAcknowledgeInputSchema))
        .output(identityIncidentEscalationUpdateOutputSchema)
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const resolveIncidentEscalationsOps = standard.zod(
    identityIncidentEscalationUpdateOutputSchema,
    'identityIncidentResolveEscalations'
)

export const identityIncidentResolveEscalationsContract =
    resolveIncidentEscalationsOps
        .create()
        .path('/incidents/escalations/resolve')
        .input((b) => b.body(identityIncidentEscalationResolveInputSchema))
        .output(identityIncidentEscalationUpdateOutputSchema)
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/**
 * Keys for the transaction-scoped advisory locks shared by the audit-hold and
 * auth-audit retention paths.
 */
export const AUDIT_LEGAL_HOLD_LOCK_KEY = 'audit_legal_holds'
export const AUTH_AUDIT_RETENTION_LOCK_KEY = 'auth_audit_retention_enforcement'

/**
 * `auth_audit`-scope legal holds are serialized by identity; `platform_audit`
 * holds stay BFF-owned on the shared `audit_legal_holds` table.
 */
export const identityAuthAuditLegalHoldSchema = z.object({
    id: z.uuid(),
    scope: z.literal('auth_audit'),
    actorUserId: z.string().nullable(),
    resourceType: z.string().nullable(),
    resourceId: z.string().nullable(),
    projectId: z.string().nullable(),
    windowFrom: z.coerce.date().nullable(),
    windowTo: z.coerce.date().nullable(),
    reason: z.string(),
    createdBy: z.string(),
    releasedBy: z.string().nullable(),
    releasedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})

export type IdentityAuthAuditLegalHold = z.infer<
    typeof identityAuthAuditLegalHoldSchema
>

export const identityAuthAuditLegalHoldCreateSchema = z
    .object({
        scope: z.literal('auth_audit'),
        actorUserId: z.string().trim().min(1).max(300).optional(),
        resourceType: z.string().trim().min(1).max(100).optional(),
        resourceId: z.string().trim().min(1).max(300).optional(),
        projectId: z.string().trim().min(1).max(300).optional(),
        windowFrom: z.iso.datetime().optional(),
        windowTo: z.iso.datetime().optional(),
        reason: z.string().trim().min(1).max(2_000),
        createdBy: z.string().trim().min(1).max(300),
    })
    .refine(
        (input) =>
            input.actorUserId !== undefined ||
            input.resourceId !== undefined ||
            input.projectId !== undefined,
        {
            message:
                'A legal hold must name an actor, a resource id or a project; a blanket hold is not implicit.',
            path: ['actorUserId'],
        }
    )
    .refine(
        (input) =>
            input.windowFrom === undefined ||
            input.windowTo === undefined ||
            new Date(input.windowTo).getTime() >=
                new Date(input.windowFrom).getTime(),
        {
            message: 'windowTo must be at or after windowFrom.',
            path: ['windowTo'],
        }
    )

export type IdentityAuthAuditLegalHoldCreate = z.infer<
    typeof identityAuthAuditLegalHoldCreateSchema
>

export const identityAuthAuditLegalHoldReleaseInputSchema = z.object({
    id: z.uuid(),
    releasedBy: z.string().trim().min(1).max(300),
    releasedAt: z.iso.datetime(),
})

export type IdentityAuthAuditLegalHoldReleaseInput = z.infer<
    typeof identityAuthAuditLegalHoldReleaseInputSchema
>

export const identityAuthAuditLegalHoldReleaseOutputSchema = z.object({
    hold: identityAuthAuditLegalHoldSchema.nullable(),
})

export type IdentityAuthAuditLegalHoldReleaseOutput = z.infer<
    typeof identityAuthAuditLegalHoldReleaseOutputSchema
>

const createAuthAuditLegalHoldOps = standard.zod(
    identityAuthAuditLegalHoldSchema,
    'identityAuthAuditLegalHoldCreate'
)

export const identityAuthAuditLegalHoldCreateContract =
    createAuthAuditLegalHoldOps
        .create()
        .path('/audit/legal-holds')
        .input((b) => b.body(identityAuthAuditLegalHoldCreateSchema))
        .output(identityAuthAuditLegalHoldSchema)
        .tags('Audit')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const releaseAuthAuditLegalHoldOps = standard.zod(
    identityAuthAuditLegalHoldReleaseOutputSchema,
    'identityAuthAuditLegalHoldRelease'
)

export const identityAuthAuditLegalHoldReleaseContract =
    releaseAuthAuditLegalHoldOps
        .create()
        .path('/audit/legal-holds/release')
        .input((b) => b.body(identityAuthAuditLegalHoldReleaseInputSchema))
        .output(identityAuthAuditLegalHoldReleaseOutputSchema)
        .tags('Audit')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const identityAuthzEpochSchema = z.object({
    value: z.number().int().nonnegative().nullable(),
})

export type IdentityAuthzEpoch = z.infer<typeof identityAuthzEpochSchema>

export const identityAuthzEpochContract = standard
    .zod(identityAuthzEpochSchema, 'identityAuthzEpoch')
    .create()
    .path('/authz/epoch')
    .input((b) => b.body(z.object({})))
    .output(identityAuthzEpochSchema)
    .tags('Session')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Supported locales accepted by identity's locale preference store (mirrors the DB CHECK). */
export const identityLocaleSchema = z.enum(['en', 'de'])

export type IdentityLocale = z.infer<typeof identityLocaleSchema>

export const identityLocalePreferenceSchema = z.object({
    locale: identityLocaleSchema.nullable(),
    updatedAt: z.string().nullable(),
})

export type IdentityLocalePreference = z.infer<
    typeof identityLocalePreferenceSchema
>

export const identityLocalePreferenceGetInputSchema = z.object({
    userId: z.string().min(1).max(300),
})

export type IdentityLocalePreferenceGetInput = z.infer<
    typeof identityLocalePreferenceGetInputSchema
>

export const identityLocalePreferenceSetInputSchema = z.object({
    userId: z.string().min(1).max(300),
    locale: identityLocaleSchema,
})

export type IdentityLocalePreferenceSetInput = z.infer<
    typeof identityLocalePreferenceSetInputSchema
>

export const identityLocalePreferenceUpdatedSchema = z.object({
    locale: identityLocaleSchema,
    updatedAt: z.string(),
})

export type IdentityLocalePreferenceUpdated = z.infer<
    typeof identityLocalePreferenceUpdatedSchema
>

const localePreferenceGetOps = standard.zod(
    identityLocalePreferenceSchema,
    'identityLocalePreferenceGet'
)

export const identityLocalePreferenceGetContract = localePreferenceGetOps
    .create()
    .path('/locale-preference')
    .input((b) => b.body(identityLocalePreferenceGetInputSchema))
    .output(identityLocalePreferenceSchema)
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const localePreferenceSetOps = standard.zod(
    identityLocalePreferenceUpdatedSchema,
    'identityLocalePreferenceSet'
)

export const identityLocalePreferenceSetContract = localePreferenceSetOps
    .create()
    .path('/locale-preference/set')
    .input((b) => b.body(identityLocalePreferenceSetInputSchema))
    .output(identityLocalePreferenceUpdatedSchema)
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Peer-only workload-identity store operations. The BFF owns the OIDC
 * verification/exchange workflow and the screen model, while identity owns
 * `oidc_workload_identities` rows and answers these exact reads/writes.
 */
export const identityWorkloadIdentityStatusSchema = z.enum([
    'active',
    'disabled',
    'revoked',
])

export const identityWorkloadIdentitySchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    issuer: z.string(),
    subject: z.string(),
    audience: z.string(),
    name: z.string(),
    projectId: z.string().nullable(),
    environmentId: z.string().nullable(),
    serviceId: z.string().nullable(),
    grantedRole: z.string(),
    allowedScopes: z.array(z.string()),
    maxTtlSeconds: z.number().int().nullable(),
    status: identityWorkloadIdentityStatusSchema,
    lastExchangedAt: z.date().nullable(),
    expiresAt: z.date().nullable(),
    revokedAt: z.date().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export type IdentityWorkloadIdentity = z.infer<
    typeof identityWorkloadIdentitySchema
>

export const identityWorkloadIdentityListInputSchema = z.object({
    organizationId: z.string().min(1).max(64),
})

export type IdentityWorkloadIdentityListInput = z.infer<
    typeof identityWorkloadIdentityListInputSchema
>

export const identityWorkloadIdentityListOutputSchema = z.object({
    items: z.array(identityWorkloadIdentitySchema),
})

export type IdentityWorkloadIdentityListOutput = z.infer<
    typeof identityWorkloadIdentityListOutputSchema
>

export const identityWorkloadIdentityFindInputSchema = z.object({
    id: z.string().min(1).max(200),
})

export type IdentityWorkloadIdentityFindInput = z.infer<
    typeof identityWorkloadIdentityFindInputSchema
>

export const identityWorkloadIdentityFindByIssuerSubjectInputSchema = z.object({
    issuer: z.string().min(1).max(512),
    subject: z.string().min(1).max(512),
})

export type IdentityWorkloadIdentityFindByIssuerSubjectInput = z.infer<
    typeof identityWorkloadIdentityFindByIssuerSubjectInputSchema
>

export const identityWorkloadIdentityFindByIssuerSubjectOutputSchema = z.object(
    {
        items: z.array(identityWorkloadIdentitySchema),
    }
)

export type IdentityWorkloadIdentityFindByIssuerSubjectOutput = z.infer<
    typeof identityWorkloadIdentityFindByIssuerSubjectOutputSchema
>

export const identityWorkloadIdentityAnyByIssuerInputSchema = z.object({
    issuer: z.string().min(1).max(512),
})

export type IdentityWorkloadIdentityAnyByIssuerInput = z.infer<
    typeof identityWorkloadIdentityAnyByIssuerInputSchema
>

export const identityWorkloadIdentityAnyByIssuerOutputSchema = z.object({
    exists: z.boolean(),
})

export type IdentityWorkloadIdentityAnyByIssuerOutput = z.infer<
    typeof identityWorkloadIdentityAnyByIssuerOutputSchema
>

export const identityWorkloadIdentityCreateInputSchema = z.object({
    organizationId: z.string().min(1).max(64),
    issuer: z.string().min(1).max(512),
    subject: z.string().min(1).max(512),
    audience: z.string().min(1).max(512),
    name: z.string().max(120),
    projectId: z.string().nullable(),
    environmentId: z.string().nullable(),
    serviceId: z.string().nullable(),
    grantedRole: z.string().min(1).max(64),
    allowedScopes: z.array(z.string()).max(100),
    maxTtlSeconds: z.number().int().nullable(),
    expiresAt: z.coerce.date().nullable(),
    createdBy: z.string().max(300).nullable(),
})

export type IdentityWorkloadIdentityCreateInput = z.infer<
    typeof identityWorkloadIdentityCreateInputSchema
>

export const identityWorkloadIdentityPatchSchema = z.object({
    name: z.string().max(120).optional(),
    issuer: z.string().max(512).optional(),
    subject: z.string().max(512).optional(),
    audience: z.string().max(512).optional(),
    projectId: z.string().nullable().optional(),
    environmentId: z.string().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    grantedRole: z.string().optional(),
    allowedScopes: z.array(z.string()).optional(),
    maxTtlSeconds: z.number().int().nullable().optional(),
    status: identityWorkloadIdentityStatusSchema.optional(),
    expiresAt: z.coerce.date().nullable().optional(),
    revokedAt: z.coerce.date().nullable().optional(),
    lastExchangedAt: z.coerce.date().nullable().optional(),
})

export type IdentityWorkloadIdentityPatch = z.infer<
    typeof identityWorkloadIdentityPatchSchema
>

export const identityWorkloadIdentityUpdateInputSchema = z.object({
    id: z.string().min(1).max(200),
    organizationId: z.string().min(1).max(64),
    patch: identityWorkloadIdentityPatchSchema,
})

export type IdentityWorkloadIdentityUpdateInput = z.infer<
    typeof identityWorkloadIdentityUpdateInputSchema
>

export const identityWorkloadIdentityTouchInputSchema = z.object({
    id: z.string().min(1).max(200),
    at: z.coerce.date(),
})

export type IdentityWorkloadIdentityTouchInput = z.infer<
    typeof identityWorkloadIdentityTouchInputSchema
>

export const identityWorkloadIdentityTouchOutputSchema = z.object({
    updated: z.boolean(),
})

export type IdentityWorkloadIdentityTouchOutput = z.infer<
    typeof identityWorkloadIdentityTouchOutputSchema
>

const workloadIdentityListOps = standard.zod(
    identityWorkloadIdentityListOutputSchema,
    'identityWorkloadIdentityList'
)

export const identityWorkloadIdentityListContract = workloadIdentityListOps
    .create()
    .path('/workload-identities/list')
    .input((b) => b.body(identityWorkloadIdentityListInputSchema))
    .output(identityWorkloadIdentityListOutputSchema)
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const workloadIdentityFindOps = standard.zod(
    identityWorkloadIdentitySchema,
    'identityWorkloadIdentityFind'
)

export const identityWorkloadIdentityFindContract = workloadIdentityFindOps
    .create()
    .path('/workload-identities/find')
    .input((b) => b.body(identityWorkloadIdentityFindInputSchema))
    .output(identityWorkloadIdentitySchema.nullable())
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const workloadIdentityFindByIssuerSubjectOps = standard.zod(
    identityWorkloadIdentityFindByIssuerSubjectOutputSchema,
    'identityWorkloadIdentityFindByIssuerSubject'
)

export const identityWorkloadIdentityFindByIssuerSubjectContract =
    workloadIdentityFindByIssuerSubjectOps
        .create()
        .path('/workload-identities/find-by-issuer-subject')
        .input((b) =>
            b.body(identityWorkloadIdentityFindByIssuerSubjectInputSchema)
        )
        .output(identityWorkloadIdentityFindByIssuerSubjectOutputSchema)
        .tags('Identity')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const workloadIdentityAnyByIssuerOps = standard.zod(
    identityWorkloadIdentityAnyByIssuerOutputSchema,
    'identityWorkloadIdentityAnyByIssuer'
)

export const identityWorkloadIdentityAnyByIssuerContract =
    workloadIdentityAnyByIssuerOps
        .create()
        .path('/workload-identities/any-by-issuer')
        .input((b) => b.body(identityWorkloadIdentityAnyByIssuerInputSchema))
        .output(identityWorkloadIdentityAnyByIssuerOutputSchema)
        .tags('Identity')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const workloadIdentityCreateOps = standard.zod(
    identityWorkloadIdentitySchema,
    'identityWorkloadIdentityCreate'
)

export const identityWorkloadIdentityCreateContract = workloadIdentityCreateOps
    .create()
    .path('/workload-identities/create')
    .input((b) => b.body(identityWorkloadIdentityCreateInputSchema))
    .output(identityWorkloadIdentitySchema)
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const workloadIdentityUpdateOps = standard.zod(
    identityWorkloadIdentitySchema,
    'identityWorkloadIdentityUpdate'
)

export const identityWorkloadIdentityUpdateContract = workloadIdentityUpdateOps
    .create()
    .path('/workload-identities/update')
    .input((b) => b.body(identityWorkloadIdentityUpdateInputSchema))
    .output(identityWorkloadIdentitySchema.nullable())
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const workloadIdentityTouchOps = standard.zod(
    identityWorkloadIdentityTouchOutputSchema,
    'identityWorkloadIdentityTouchExchange'
)

export const identityWorkloadIdentityTouchContract = workloadIdentityTouchOps
    .create()
    .path('/workload-identities/touch-exchange')
    .input((b) => b.body(identityWorkloadIdentityTouchInputSchema))
    .output(identityWorkloadIdentityTouchOutputSchema)
    .tags('Identity')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Peer-only operational-report store operations. The BFF renders SLO/incident
 * reports from evidence it composes, while identity owns the stored rows and
 * answers these exact reads/writes.
 */
export const identityOperationalReportKindSchema = z.enum(['slo', 'incident'])
export const identityOperationalReportFormatSchema = z.enum(['json', 'csv'])
export const identityOperationalReportStatusSchema = z.enum([
    'completed',
    'failed',
])

export const identityOperationalReportSchema = z.object({
    id: z.string(),
    kind: identityOperationalReportKindSchema,
    format: identityOperationalReportFormatSchema,
    status: identityOperationalReportStatusSchema,
    title: z.string(),
    periodStart: z.date(),
    periodEnd: z.date(),
    content: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    generatedBy: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.date(),
})

export type IdentityOperationalReport = z.infer<
    typeof identityOperationalReportSchema
>

export const identityOperationalReportListInputSchema = z.object({
    limit: z.number().int().positive().max(1_000),
})

export type IdentityOperationalReportListInput = z.infer<
    typeof identityOperationalReportListInputSchema
>

export const identityOperationalReportListOutputSchema = z.object({
    items: z.array(identityOperationalReportSchema),
})

export type IdentityOperationalReportListOutput = z.infer<
    typeof identityOperationalReportListOutputSchema
>

export const identityOperationalReportFindInputSchema = z.object({
    id: z.string().min(1).max(200),
})

export type IdentityOperationalReportFindInput = z.infer<
    typeof identityOperationalReportFindInputSchema
>

export const identityOperationalReportInsertInputSchema = z.object({
    kind: identityOperationalReportKindSchema,
    format: identityOperationalReportFormatSchema,
    status: identityOperationalReportStatusSchema,
    title: z.string(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    content: z.string().nullable(),
    sizeBytes: z.number().int().nullable(),
    generatedBy: z.string().nullable(),
    error: z.string().nullable(),
})

export type IdentityOperationalReportInsertInput = z.infer<
    typeof identityOperationalReportInsertInputSchema
>

export const identityOperationalReportDeleteInputSchema = z.object({
    id: z.string().min(1).max(200),
})

export type IdentityOperationalReportDeleteInput = z.infer<
    typeof identityOperationalReportDeleteInputSchema
>

export const identityOperationalReportDeleteOutputSchema = z.object({
    deleted: z.boolean(),
})

export type IdentityOperationalReportDeleteOutput = z.infer<
    typeof identityOperationalReportDeleteOutputSchema
>

const operationalReportListOps = standard.zod(
    identityOperationalReportListOutputSchema,
    'identityOperationalReportList'
)

export const identityOperationalReportListContract = operationalReportListOps
    .create()
    .path('/operational-reports/list')
    .input((b) => b.body(identityOperationalReportListInputSchema))
    .output(identityOperationalReportListOutputSchema)
    .tags('Analytics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const operationalReportFindOps = standard.zod(
    identityOperationalReportSchema,
    'identityOperationalReportFind'
)

export const identityOperationalReportFindContract = operationalReportFindOps
    .create()
    .path('/operational-reports/find')
    .input((b) => b.body(identityOperationalReportFindInputSchema))
    .output(identityOperationalReportSchema.nullable())
    .tags('Analytics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const operationalReportInsertOps = standard.zod(
    identityOperationalReportSchema,
    'identityOperationalReportInsert'
)

export const identityOperationalReportInsertContract =
    operationalReportInsertOps
        .create()
        .path('/operational-reports/insert')
        .input((b) => b.body(identityOperationalReportInsertInputSchema))
        .output(identityOperationalReportSchema)
        .tags('Analytics')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const operationalReportDeleteOps = standard.zod(
    identityOperationalReportDeleteOutputSchema,
    'identityOperationalReportDelete'
)

export const identityOperationalReportDeleteContract =
    operationalReportDeleteOps
        .create()
        .path('/operational-reports/delete')
        .input((b) => b.body(identityOperationalReportDeleteInputSchema))
        .output(identityOperationalReportDeleteOutputSchema)
        .tags('Analytics')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/**
 * Peer-only incident-postmortem store operations. The BFF composes the
 * postmortem editor; identity owns `incident_postmortems` and
 * `incident_postmortem_actions` rows and answers these exact reads/writes.
 */
export const identityPostmortemStatusSchema = z.enum([
    'draft',
    'in_review',
    'approved',
    'published',
])

export const identityPostmortemActionPrioritySchema = z.enum([
    'low',
    'medium',
    'high',
    'urgent',
])

export const identityPostmortemActionStatusSchema = z.enum([
    'open',
    'in_progress',
    'done',
    'cancelled',
])

export const identityPostmortemTimelineEntrySchema = z.object({
    at: z.string(),
    label: z.string(),
})

export const identityPostmortemRecordSchema = z.object({
    id: z.string(),
    incidentId: z.string(),
    resourceKey: z.string(),
    status: identityPostmortemStatusSchema,
    title: z.string().nullable(),
    summary: z.string().nullable(),
    rootCause: z.string().nullable(),
    impact: z.string().nullable(),
    detection: z.string().nullable(),
    contributingFactors: z.array(z.string()),
    lessons: z.array(z.string()),
    timeline: z.array(identityPostmortemTimelineEntrySchema),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    approvedBy: z.string().nullable(),
    approvedAt: z.string().nullable(),
    publishedAt: z.string().nullable(),
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export type IdentityPostmortemRecord = z.infer<
    typeof identityPostmortemRecordSchema
>

export const identityPostmortemActionRecordSchema = z.object({
    id: z.string(),
    postmortemId: z.string(),
    position: z.number().int(),
    title: z.string(),
    description: z.string().nullable(),
    ownerUserId: z.string().nullable(),
    ownerLabel: z.string().nullable(),
    priority: identityPostmortemActionPrioritySchema,
    status: identityPostmortemActionStatusSchema,
    dueAt: z.string().nullable(),
    completedAt: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})

export type IdentityPostmortemActionRecord = z.infer<
    typeof identityPostmortemActionRecordSchema
>

export const identityPostmortemFindInputSchema = z.object({
    incidentId: z.string().min(1).max(500),
})

export const identityPostmortemInsertInputSchema = z.object({
    incidentId: z.string().min(1).max(500),
    resourceKey: z.string().min(1).max(500),
    organizationId: z.string().nullable().optional(),
    title: z.string(),
    summary: z.string().optional(),
    rootCause: z.string().optional(),
    impact: z.string().optional(),
    detection: z.string().optional(),
    contributingFactors: z.array(z.string()).optional(),
    lessons: z.array(z.string()).optional(),
    timeline: z.array(identityPostmortemTimelineEntrySchema).optional(),
    createdBy: z.string().nullable(),
})

export type IdentityPostmortemInsertInput = z.infer<
    typeof identityPostmortemInsertInputSchema
>

export const identityPostmortemPatchSchema = z.object({
    title: z.string().optional(),
    summary: z.string().optional(),
    rootCause: z.string().optional(),
    impact: z.string().optional(),
    detection: z.string().optional(),
    contributingFactors: z.array(z.string()).optional(),
    lessons: z.array(z.string()).optional(),
    timeline: z.array(identityPostmortemTimelineEntrySchema).optional(),
    status: identityPostmortemStatusSchema.optional(),
    approvedBy: z.string().nullable().optional(),
    approvedAt: z.coerce.date().nullable().optional(),
    publishedAt: z.coerce.date().nullable().optional(),
    updatedBy: z.string().nullable().optional(),
})

export type IdentityPostmortemPatch = z.infer<
    typeof identityPostmortemPatchSchema
>

export const identityPostmortemUpdateInputSchema = z.object({
    id: z.string().min(1).max(200),
    patch: identityPostmortemPatchSchema,
    expectedRowVersion: z.number().int().positive(),
})

export type IdentityPostmortemUpdateInput = z.infer<
    typeof identityPostmortemUpdateInputSchema
>

export const identityPostmortemListActionsInputSchema = z.object({
    postmortemId: z.string().min(1).max(200),
})

export const identityPostmortemListActionsOutputSchema = z.object({
    actions: z.array(identityPostmortemActionRecordSchema),
})

export type IdentityPostmortemListActionsOutput = z.infer<
    typeof identityPostmortemListActionsOutputSchema
>

export const identityPostmortemActionInsertInputSchema = z.object({
    postmortemId: z.string().min(1).max(200),
    position: z.number().int().optional(),
    title: z.string(),
    description: z.string().optional(),
    ownerUserId: z.string().nullable().optional(),
    ownerLabel: z.string().nullable().optional(),
    priority: identityPostmortemActionPrioritySchema.optional(),
    dueAt: z.coerce.date().nullable().optional(),
    createdBy: z.string().nullable(),
})

export type IdentityPostmortemActionInsertInput = z.infer<
    typeof identityPostmortemActionInsertInputSchema
>

export const identityPostmortemActionPatchSchema = z.object({
    position: z.number().int().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    ownerUserId: z.string().nullable().optional(),
    ownerLabel: z.string().nullable().optional(),
    priority: identityPostmortemActionPrioritySchema.optional(),
    status: identityPostmortemActionStatusSchema.optional(),
    dueAt: z.coerce.date().nullable().optional(),
    completedAt: z.coerce.date().nullable().optional(),
})

export type IdentityPostmortemActionPatch = z.infer<
    typeof identityPostmortemActionPatchSchema
>

export const identityPostmortemActionUpdateInputSchema = z.object({
    postmortemId: z.string().min(1).max(200),
    actionId: z.string().min(1).max(200),
    patch: identityPostmortemActionPatchSchema,
})

export type IdentityPostmortemActionUpdateInput = z.infer<
    typeof identityPostmortemActionUpdateInputSchema
>

export const identityPostmortemActionDeleteInputSchema = z.object({
    postmortemId: z.string().min(1).max(200),
    actionId: z.string().min(1).max(200),
})

export type IdentityPostmortemActionDeleteInput = z.infer<
    typeof identityPostmortemActionDeleteInputSchema
>

export const identityPostmortemActionDeleteOutputSchema = z.object({
    deleted: z.boolean(),
})

export type IdentityPostmortemActionDeleteOutput = z.infer<
    typeof identityPostmortemActionDeleteOutputSchema
>

const incidentPostmortemFindOps = standard.zod(
    identityPostmortemRecordSchema,
    'identityIncidentPostmortemFind'
)

export const identityIncidentPostmortemFindContract = incidentPostmortemFindOps
    .create()
    .path('/incident-postmortems/find')
    .input((b) => b.body(identityPostmortemFindInputSchema))
    .output(identityPostmortemRecordSchema.nullable())
    .tags('Incidents')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const incidentPostmortemInsertOps = standard.zod(
    identityPostmortemRecordSchema,
    'identityIncidentPostmortemInsert'
)

export const identityIncidentPostmortemInsertContract =
    incidentPostmortemInsertOps
        .create()
        .path('/incident-postmortems/insert')
        .input((b) => b.body(identityPostmortemInsertInputSchema))
        .output(identityPostmortemRecordSchema)
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const incidentPostmortemUpdateOps = standard.zod(
    identityPostmortemRecordSchema,
    'identityIncidentPostmortemUpdate'
)

export const identityIncidentPostmortemUpdateContract =
    incidentPostmortemUpdateOps
        .create()
        .path('/incident-postmortems/update')
        .input((b) => b.body(identityPostmortemUpdateInputSchema))
        .output(identityPostmortemRecordSchema.nullable())
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const incidentPostmortemListActionsOps = standard.zod(
    identityPostmortemListActionsOutputSchema,
    'identityIncidentPostmortemListActions'
)

export const identityIncidentPostmortemListActionsContract =
    incidentPostmortemListActionsOps
        .create()
        .path('/incident-postmortems/actions/list')
        .input((b) => b.body(identityPostmortemListActionsInputSchema))
        .output(identityPostmortemListActionsOutputSchema)
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const incidentPostmortemActionInsertOps = standard.zod(
    identityPostmortemActionRecordSchema,
    'identityIncidentPostmortemActionInsert'
)

export const identityIncidentPostmortemActionInsertContract =
    incidentPostmortemActionInsertOps
        .create()
        .path('/incident-postmortems/actions/insert')
        .input((b) => b.body(identityPostmortemActionInsertInputSchema))
        .output(identityPostmortemActionRecordSchema)
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const incidentPostmortemActionUpdateOps = standard.zod(
    identityPostmortemActionRecordSchema,
    'identityIncidentPostmortemActionUpdate'
)

export const identityIncidentPostmortemActionUpdateContract =
    incidentPostmortemActionUpdateOps
        .create()
        .path('/incident-postmortems/actions/update')
        .input((b) => b.body(identityPostmortemActionUpdateInputSchema))
        .output(identityPostmortemActionRecordSchema.nullable())
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const incidentPostmortemActionDeleteOps = standard.zod(
    identityPostmortemActionDeleteOutputSchema,
    'identityIncidentPostmortemActionDelete'
)

export const identityIncidentPostmortemActionDeleteContract =
    incidentPostmortemActionDeleteOps
        .create()
        .path('/incident-postmortems/actions/delete')
        .input((b) => b.body(identityPostmortemActionDeleteInputSchema))
        .output(identityPostmortemActionDeleteOutputSchema)
        .tags('Incidents')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/**
 * Peer-only access-review store operations. The BFF composes the access-review
 * screen; identity owns `access_review_campaign`, `access_review_item` and
 * `access_review_event` rows and answers these exact reads/writes.
 */
export const identityAccessReviewScopeSchema = z.enum([
    'organization',
    'project',
])
export const identityAccessReviewStatusSchema = z.enum([
    'draft',
    'active',
    'completed',
    'cancelled',
])
export const identityAccessReviewRecurrenceSchema = z.enum([
    'none',
    'monthly',
    'quarterly',
    'annual',
])
export const identityAccessReviewDecisionSchema = z.enum([
    'keep',
    'revoke',
    'flag',
])
export const identityAccessReviewGrantKindSchema = z.enum([
    'organization_member',
    'role_grant',
])
export const identityAccessReviewEventKindSchema = z.enum([
    'campaign-created',
    'campaign-started',
    'decision-recorded',
    'applied',
    'apply-failed',
    'completed',
    'cancelled',
    'recurred',
])

export type IdentityAccessReviewEventKind = z.infer<
    typeof identityAccessReviewEventKindSchema
>

export const identityAccessReviewCampaignRowSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    name: z.string(),
    scope: identityAccessReviewScopeSchema,
    projectId: z.string().nullable(),
    status: identityAccessReviewStatusSchema,
    recurrence: identityAccessReviewRecurrenceSchema,
    dueAt: z.date().nullable(),
    reviewerUserIds: z.array(z.string()),
    createdBy: z.string(),
    startedAt: z.date().nullable(),
    completedAt: z.date().nullable(),
    previousCampaignId: z.uuid().nullable(),
    nextDueAt: z.date().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export type IdentityAccessReviewCampaignRow = z.infer<
    typeof identityAccessReviewCampaignRowSchema
>

export const identityAccessReviewItemRowSchema = z.object({
    id: z.uuid(),
    campaignId: z.uuid(),
    subjectUserId: z.string(),
    subjectLabel: z.string(),
    grantKind: identityAccessReviewGrantKindSchema,
    grantRef: z.record(z.string(), z.unknown()),
    grantSnapshot: z.record(z.string(), z.unknown()),
    grantKey: z.string(),
    decision: identityAccessReviewDecisionSchema.nullable(),
    decidedBy: z.string().nullable(),
    decidedAt: z.date().nullable(),
    note: z.string().nullable(),
    appliedAt: z.date().nullable(),
    applyError: z.string().nullable(),
    createdAt: z.date(),
})

export type IdentityAccessReviewItemRow = z.infer<
    typeof identityAccessReviewItemRowSchema
>

export const identityAccessReviewItemFactsRowSchema = z.object({
    campaignId: z.uuid(),
    decision: identityAccessReviewDecisionSchema.nullable(),
    appliedAt: z.date().nullable(),
    applyError: z.string().nullable(),
})

export type IdentityAccessReviewItemFactsRow = z.infer<
    typeof identityAccessReviewItemFactsRowSchema
>

export const identityAccessReviewCampaignInsertInputSchema = z.object({
    organizationId: z.string(),
    name: z.string(),
    scope: identityAccessReviewScopeSchema,
    projectId: z.string().nullable(),
    status: identityAccessReviewStatusSchema,
    recurrence: identityAccessReviewRecurrenceSchema,
    dueAt: z.coerce.date().nullable(),
    reviewerUserIds: z.array(z.string()),
    createdBy: z.string(),
    previousCampaignId: z.uuid().nullable(),
    nextDueAt: z.coerce.date().nullable(),
})

export type IdentityAccessReviewCampaignInsertInput = z.infer<
    typeof identityAccessReviewCampaignInsertInputSchema
>

export const identityAccessReviewCampaignPatchSchema = z.object({
    status: identityAccessReviewStatusSchema.optional(),
    startedAt: z.coerce.date().nullable().optional(),
    completedAt: z.coerce.date().nullable().optional(),
    nextDueAt: z.coerce.date().nullable().optional(),
    updatedAt: z.coerce.date().optional(),
})

export type IdentityAccessReviewCampaignPatch = z.infer<
    typeof identityAccessReviewCampaignPatchSchema
>

export const identityAccessReviewCampaignUpdateInputSchema = z.object({
    id: z.uuid(),
    patch: identityAccessReviewCampaignPatchSchema,
})

export type IdentityAccessReviewCampaignUpdateInput = z.infer<
    typeof identityAccessReviewCampaignUpdateInputSchema
>

export const identityAccessReviewListFilterSchema = z.object({
    organizationId: z.string(),
    status: identityAccessReviewStatusSchema.optional(),
    scope: identityAccessReviewScopeSchema.optional(),
    beforeId: z.uuid().optional(),
    limit: z.number().int().positive().max(1_000),
})

export type IdentityAccessReviewListFilter = z.infer<
    typeof identityAccessReviewListFilterSchema
>

export const identityAccessReviewCampaignPageSchema = z.object({
    rows: z.array(identityAccessReviewCampaignRowSchema),
    hasMore: z.boolean(),
})

export type IdentityAccessReviewCampaignPage = z.infer<
    typeof identityAccessReviewCampaignPageSchema
>

export const identityAccessReviewItemInsertInputSchema = z.object({
    subjectUserId: z.string(),
    subjectLabel: z.string(),
    grantKind: identityAccessReviewGrantKindSchema,
    grantRef: z.record(z.string(), z.unknown()),
    grantSnapshot: z.record(z.string(), z.unknown()),
    grantKey: z.string(),
})

export type IdentityAccessReviewItemInsertInput = z.infer<
    typeof identityAccessReviewItemInsertInputSchema
>

export const identityAccessReviewItemsInsertInputSchema = z.object({
    campaignId: z.uuid(),
    rows: z.array(identityAccessReviewItemInsertInputSchema),
})

export const identityAccessReviewItemsInsertOutputSchema = z.object({
    inserted: z.number().int().nonnegative(),
})

export const identityAccessReviewFindItemInputSchema = z.object({
    campaignId: z.uuid(),
    itemId: z.uuid(),
})

export const identityAccessReviewItemsListOutputSchema = z.object({
    items: z.array(identityAccessReviewItemRowSchema),
})

export const identityAccessReviewItemDecisionInputSchema = z.object({
    campaignId: z.uuid(),
    itemId: z.uuid(),
    decision: identityAccessReviewDecisionSchema,
    decidedBy: z.string(),
    decidedAt: z.coerce.date(),
    note: z.string().nullable(),
})

export type IdentityAccessReviewItemDecisionInput = z.infer<
    typeof identityAccessReviewItemDecisionInputSchema
>

export const identityAccessReviewItemAppliedInputSchema = z.object({
    itemId: z.uuid(),
    appliedAt: z.coerce.date(),
})

export type IdentityAccessReviewItemAppliedInput = z.infer<
    typeof identityAccessReviewItemAppliedInputSchema
>

export const identityAccessReviewItemFailedInputSchema = z.object({
    itemId: z.uuid(),
    error: z.string(),
})

export type IdentityAccessReviewItemFailedInput = z.infer<
    typeof identityAccessReviewItemFailedInputSchema
>

export const identityAccessReviewItemFactsInputSchema = z.object({
    campaignIds: z.array(z.uuid()),
})

export const identityAccessReviewItemFactsOutputSchema = z.object({
    facts: z.array(identityAccessReviewItemFactsRowSchema),
})

export const identityAccessReviewEventInsertInputSchema = z.object({
    campaignId: z.uuid(),
    itemId: z.uuid().nullable(),
    kind: identityAccessReviewEventKindSchema,
    actorUserId: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
})

export type IdentityAccessReviewEventInsertInput = z.infer<
    typeof identityAccessReviewEventInsertInputSchema
>

export const identityAccessReviewOkOutputSchema = z.object({
    ok: z.literal(true),
})

const accessReviewCampaignInsertOps = standard.zod(
    identityAccessReviewCampaignRowSchema,
    'identityAccessReviewCampaignInsert'
)

export const identityAccessReviewCampaignInsertContract =
    accessReviewCampaignInsertOps
        .create()
        .path('/access-review/campaigns/insert')
        .input((b) => b.body(identityAccessReviewCampaignInsertInputSchema))
        .output(identityAccessReviewCampaignRowSchema)
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewCampaignFindOps = standard.zod(
    identityAccessReviewCampaignRowSchema,
    'identityAccessReviewCampaignFind'
)

export const identityAccessReviewCampaignFindContract =
    accessReviewCampaignFindOps
        .create()
        .path('/access-review/campaigns/find')
        .input((b) => b.body(z.object({ id: z.uuid() })))
        .output(identityAccessReviewCampaignRowSchema.nullable())
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewCampaignFindByPreviousOps = standard.zod(
    identityAccessReviewCampaignRowSchema,
    'identityAccessReviewCampaignFindByPrevious'
)

export const identityAccessReviewCampaignFindByPreviousContract =
    accessReviewCampaignFindByPreviousOps
        .create()
        .path('/access-review/campaigns/find-by-previous')
        .input((b) => b.body(z.object({ previousCampaignId: z.uuid() })))
        .output(identityAccessReviewCampaignRowSchema.nullable())
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewCampaignListOps = standard.zod(
    identityAccessReviewCampaignPageSchema,
    'identityAccessReviewCampaignList'
)

export const identityAccessReviewCampaignListContract =
    accessReviewCampaignListOps
        .create()
        .path('/access-review/campaigns/list')
        .input((b) => b.body(identityAccessReviewListFilterSchema))
        .output(identityAccessReviewCampaignPageSchema)
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewCampaignUpdateOps = standard.zod(
    identityAccessReviewCampaignRowSchema,
    'identityAccessReviewCampaignUpdate'
)

export const identityAccessReviewCampaignUpdateContract =
    accessReviewCampaignUpdateOps
        .create()
        .path('/access-review/campaigns/update')
        .input((b) => b.body(identityAccessReviewCampaignUpdateInputSchema))
        .output(identityAccessReviewCampaignRowSchema.nullable())
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewItemsInsertOps = standard.zod(
    identityAccessReviewItemsInsertOutputSchema,
    'identityAccessReviewItemsInsert'
)

export const identityAccessReviewItemsInsertContract =
    accessReviewItemsInsertOps
        .create()
        .path('/access-review/items/insert')
        .input((b) => b.body(identityAccessReviewItemsInsertInputSchema))
        .output(identityAccessReviewItemsInsertOutputSchema)
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewItemsListOps = standard.zod(
    identityAccessReviewItemsListOutputSchema,
    'identityAccessReviewItemsList'
)

export const identityAccessReviewItemsListContract = accessReviewItemsListOps
    .create()
    .path('/access-review/items/list')
    .input((b) => b.body(z.object({ campaignId: z.uuid() })))
    .output(identityAccessReviewItemsListOutputSchema)
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const accessReviewItemFindOps = standard.zod(
    identityAccessReviewItemRowSchema,
    'identityAccessReviewItemFind'
)

export const identityAccessReviewItemFindContract = accessReviewItemFindOps
    .create()
    .path('/access-review/items/find')
    .input((b) => b.body(identityAccessReviewFindItemInputSchema))
    .output(identityAccessReviewItemRowSchema.nullable())
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const accessReviewItemDecisionOps = standard.zod(
    identityAccessReviewItemRowSchema,
    'identityAccessReviewItemSetDecision'
)

export const identityAccessReviewItemDecisionContract =
    accessReviewItemDecisionOps
        .create()
        .path('/access-review/items/decision')
        .input((b) => b.body(identityAccessReviewItemDecisionInputSchema))
        .output(identityAccessReviewItemRowSchema.nullable())
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewItemAppliedOps = standard.zod(
    identityAccessReviewOkOutputSchema,
    'identityAccessReviewItemMarkApplied'
)

export const identityAccessReviewItemAppliedContract =
    accessReviewItemAppliedOps
        .create()
        .path('/access-review/items/applied')
        .input((b) => b.body(identityAccessReviewItemAppliedInputSchema))
        .output(identityAccessReviewOkOutputSchema)
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewItemFailedOps = standard.zod(
    identityAccessReviewOkOutputSchema,
    'identityAccessReviewItemMarkFailed'
)

export const identityAccessReviewItemFailedContract = accessReviewItemFailedOps
    .create()
    .path('/access-review/items/failed')
    .input((b) => b.body(identityAccessReviewItemFailedInputSchema))
    .output(identityAccessReviewOkOutputSchema)
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const accessReviewItemFactsOps = standard.zod(
    identityAccessReviewItemFactsOutputSchema,
    'identityAccessReviewItemFacts'
)

export const identityAccessReviewItemFactsContract = accessReviewItemFactsOps
    .create()
    .path('/access-review/items/facts')
    .input((b) => b.body(identityAccessReviewItemFactsInputSchema))
    .output(identityAccessReviewItemFactsOutputSchema)
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const accessReviewEventInsertOps = standard.zod(
    identityAccessReviewOkOutputSchema,
    'identityAccessReviewEventInsert'
)

export const identityAccessReviewEventInsertContract =
    accessReviewEventInsertOps
        .create()
        .path('/access-review/events/insert')
        .input((b) => b.body(identityAccessReviewEventInsertInputSchema))
        .output(identityAccessReviewOkOutputSchema)
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const identityAccessReviewSignalSchema = z.object({
    campaignId: z.string(),
    name: z.string(),
    dueAt: z.string().nullable(),
    pending: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
})

export type IdentityAccessReviewSignal = z.infer<
    typeof identityAccessReviewSignalSchema
>

export const identityAccessReviewSignalsOutputSchema = z.object({
    signals: z.array(identityAccessReviewSignalSchema),
})

export const identityAccessReviewSummaryInputSchema = z.object({
    from: z.coerce.date(),
    to: z.coerce.date(),
})

export type IdentityAccessReviewSummaryInput = z.infer<
    typeof identityAccessReviewSummaryInputSchema
>

export const identityAccessReviewSummarySchema = z.object({
    campaignsInPeriod: z.number().int().nonnegative(),
    activeCampaigns: z.number().int().nonnegative(),
    itemsDecided: z.number().int().nonnegative(),
    outcomes: z.record(z.string(), z.number().int().nonnegative()),
    revocationsDecided: z.number().int().nonnegative(),
    revocationsApplied: z.number().int().nonnegative(),
})

export type IdentityAccessReviewSummary = z.infer<
    typeof identityAccessReviewSummarySchema
>

export const identityAccessReviewSubjectRowSchema = z.object({
    id: z.string(),
    campaignId: z.string(),
    campaignName: z.string(),
    campaignStatus: identityAccessReviewStatusSchema,
    subjectLabel: z.string(),
    grantKind: identityAccessReviewGrantKindSchema,
    grantRef: z.record(z.string(), z.unknown()),
    grantSnapshot: z.record(z.string(), z.unknown()),
    decision: identityAccessReviewDecisionSchema.nullable(),
    decidedBy: z.string().nullable(),
    decidedAt: z.string().nullable(),
    note: z.string().nullable(),
    appliedAt: z.string().nullable(),
    applyError: z.string().nullable(),
    createdAt: z.string(),
})

export type IdentityAccessReviewSubjectRow = z.infer<
    typeof identityAccessReviewSubjectRowSchema
>

export const identityAccessReviewSubjectRowsInputSchema = z.object({
    userId: z.string().min(1),
    limit: z.number().int().positive().max(500),
})

export const identityAccessReviewSubjectRowsOutputSchema = z.object({
    rows: z.array(identityAccessReviewSubjectRowSchema),
})

export const identityAccessReviewOpenInputSchema = z.object({
    userId: z.string().min(1),
})

export const identityAccessReviewOpenOutputSchema = z.object({
    open: z.boolean(),
})

const accessReviewSignalsOps = standard.zod(
    identityAccessReviewSignalsOutputSchema,
    'identityAccessReviewSignals'
)

export const identityAccessReviewSignalsContract = accessReviewSignalsOps
    .create()
    .path('/access-review/signals')
    .input((b) => b.body(z.object({})))
    .output(identityAccessReviewSignalsOutputSchema)
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const accessReviewSummaryOps = standard.zod(
    identityAccessReviewSummarySchema,
    'identityAccessReviewSummary'
)

export const identityAccessReviewSummaryContract = accessReviewSummaryOps
    .create()
    .path('/access-review/summary')
    .input((b) => b.body(identityAccessReviewSummaryInputSchema))
    .output(identityAccessReviewSummarySchema)
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const accessReviewSubjectRowsOps = standard.zod(
    identityAccessReviewSubjectRowsOutputSchema,
    'identityAccessReviewSubjectRows'
)

export const identityAccessReviewSubjectRowsContract =
    accessReviewSubjectRowsOps
        .create()
        .path('/access-review/subject-rows')
        .input((b) => b.body(identityAccessReviewSubjectRowsInputSchema))
        .output(identityAccessReviewSubjectRowsOutputSchema)
        .tags('Access review')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const accessReviewOpenOps = standard.zod(
    identityAccessReviewOpenOutputSchema,
    'identityAccessReviewOpen'
)

export const identityAccessReviewOpenContract = accessReviewOpenOps
    .create()
    .path('/access-review/open')
    .input((b) => b.body(identityAccessReviewOpenInputSchema))
    .output(identityAccessReviewOpenOutputSchema)
    .tags('Access review')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Peer-only attention-item store operations. The BFF composes the Inbox and
 * Board screens; identity owns `attention_items` rows and answers these exact
 * reads/writes.
 */
export const identityAttentionItemKindSchema = z.enum([
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
    'incident',
    'access_review',
    'delivery_failure',
    'service',
])

export type IdentityAttentionItemKind = z.infer<
    typeof identityAttentionItemKindSchema
>

export const identityAttentionItemSourceTypeSchema = z.enum([
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
    'incident',
    'access_review',
    'delivery_failure',
    'service',
])

export type IdentityAttentionItemSourceType = z.infer<
    typeof identityAttentionItemSourceTypeSchema
>

export const identityAttentionItemSeveritySchema = z.enum([
    'blocking',
    'action',
])

export type IdentityAttentionItemSeverity = z.infer<
    typeof identityAttentionItemSeveritySchema
>

export const identityAttentionRowSchema = z.object({
    userId: z.string().nullable(),
    conditionId: z.string(),
    fingerprint: z.string(),
    kind: identityAttentionItemKindSchema,
    sourceType: identityAttentionItemSourceTypeSchema,
    sourceId: z.string(),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    severity: identityAttentionItemSeveritySchema,
    title: z.string(),
    detail: z.string(),
    href: z.string(),
    ownerCapability: z.string(),
    firstSeenAt: z.string(),
    lastSeenAt: z.string(),
    seenAt: z.string().nullable(),
    snoozedUntil: z.string().nullable(),
    dismissedAt: z.string().nullable(),
    resolvedAt: z.string().nullable(),
})

export type IdentityAttentionItemRow = z.infer<
    typeof identityAttentionRowSchema
>

export const identityAttentionSharedWriteSchema = z.object({
    conditionId: z.string(),
    fingerprint: z.string(),
    kind: identityAttentionItemKindSchema,
    sourceType: identityAttentionItemSourceTypeSchema,
    sourceId: z.string(),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    severity: identityAttentionItemSeveritySchema,
    title: z.string(),
    detail: z.string(),
    href: z.string(),
    ownerCapability: z.string(),
    firstSeenAt: z.string(),
    lastSeenAt: z.string(),
    resolvedAt: z.string().nullable(),
})

export type IdentityAttentionSharedWrite = z.infer<
    typeof identityAttentionSharedWriteSchema
>

export const identityAttentionUserWriteSchema =
    identityAttentionSharedWriteSchema.extend({
        userId: z.string(),
        seenAt: z.string().nullable(),
        snoozedUntil: z.string().nullable(),
        dismissedAt: z.string().nullable(),
    })

export type IdentityAttentionUserWrite = z.infer<
    typeof identityAttentionUserWriteSchema
>

export const identityAttentionUserPatchSchema = z.object({
    seenAt: z.string().nullable().optional(),
    snoozedUntil: z.string().nullable().optional(),
    dismissedAt: z.string().nullable().optional(),
})

export type IdentityAttentionUserPatch = z.infer<
    typeof identityAttentionUserPatchSchema
>

export const identityAttentionRowsOutputSchema = z.object({
    rows: z.array(identityAttentionRowSchema),
})

export const identityAttentionListUserRowsInputSchema = z.object({
    userId: z.string().min(1),
})

export const identityAttentionFindSharedInputSchema = z.object({
    fingerprint: z.string().min(1),
})

export const identityAttentionUpsertSharedInputSchema = z.object({
    rows: z.array(identityAttentionSharedWriteSchema),
    reopen: z.boolean(),
})

export const identityAttentionUpsertOutputSchema = z.object({
    written: z.number().int().nonnegative(),
})

export const identityAttentionUpsertUserRowsInputSchema = z.object({
    rows: z.array(identityAttentionUserWriteSchema),
    patch: identityAttentionUserPatchSchema,
})

export const identityAttentionUpdateUserStateInputSchema = z.object({
    userId: z.string().min(1),
    fingerprint: z.string().min(1),
    patch: identityAttentionUserPatchSchema,
})

export const identityAttentionResolveAbsentInputSchema = z.object({
    fingerprints: z.array(z.string()),
    sourceTypes: z.array(identityAttentionItemSourceTypeSchema),
    at: z.coerce.date(),
})

export const identityAttentionResolveSourceInputSchema = z.object({
    sourceType: identityAttentionItemSourceTypeSchema,
    sourceId: z.string().min(1),
    at: z.coerce.date(),
})

export const identityAttentionResolveOutputSchema = z.object({
    resolved: z.number().int().nonnegative(),
})

export const identityAttentionOkOutputSchema = z.object({
    ok: z.literal(true),
})

const attentionSharedListOps = standard.zod(
    identityAttentionRowsOutputSchema,
    'identityAttentionSharedList'
)

export const identityAttentionSharedListContract = attentionSharedListOps
    .create()
    .path('/attention/shared/list')
    .input((b) => b.body(z.object({})))
    .output(identityAttentionRowsOutputSchema)
    .tags('Attention')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const attentionUserRowsListOps = standard.zod(
    identityAttentionRowsOutputSchema,
    'identityAttentionUserRowsList'
)

export const identityAttentionUserRowsListContract = attentionUserRowsListOps
    .create()
    .path('/attention/user-rows/list')
    .input((b) => b.body(identityAttentionListUserRowsInputSchema))
    .output(identityAttentionRowsOutputSchema)
    .tags('Attention')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const attentionSharedFindOps = standard.zod(
    identityAttentionRowSchema,
    'identityAttentionSharedFind'
)

export const identityAttentionSharedFindContract = attentionSharedFindOps
    .create()
    .path('/attention/shared/find')
    .input((b) => b.body(identityAttentionFindSharedInputSchema))
    .output(identityAttentionRowSchema.nullable())
    .tags('Attention')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const attentionSharedUpsertOps = standard.zod(
    identityAttentionUpsertOutputSchema,
    'identityAttentionSharedUpsert'
)

export const identityAttentionSharedUpsertContract = attentionSharedUpsertOps
    .create()
    .path('/attention/shared/upsert')
    .input((b) => b.body(identityAttentionUpsertSharedInputSchema))
    .output(identityAttentionUpsertOutputSchema)
    .tags('Attention')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const attentionUserRowsUpsertOps = standard.zod(
    identityAttentionOkOutputSchema,
    'identityAttentionUserRowsUpsert'
)

export const identityAttentionUserRowsUpsertContract =
    attentionUserRowsUpsertOps
        .create()
        .path('/attention/user-rows/upsert')
        .input((b) => b.body(identityAttentionUpsertUserRowsInputSchema))
        .output(identityAttentionOkOutputSchema)
        .tags('Attention')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const attentionUserStateUpdateOps = standard.zod(
    identityAttentionOkOutputSchema,
    'identityAttentionUserStateUpdate'
)

export const identityAttentionUserStateUpdateContract =
    attentionUserStateUpdateOps
        .create()
        .path('/attention/user-rows/update-state')
        .input((b) => b.body(identityAttentionUpdateUserStateInputSchema))
        .output(identityAttentionOkOutputSchema)
        .tags('Attention')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const attentionResolveAbsentOps = standard.zod(
    identityAttentionResolveOutputSchema,
    'identityAttentionResolveAbsent'
)

export const identityAttentionResolveAbsentContract = attentionResolveAbsentOps
    .create()
    .path('/attention/resolve-absent')
    .input((b) => b.body(identityAttentionResolveAbsentInputSchema))
    .output(identityAttentionResolveOutputSchema)
    .tags('Attention')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const attentionResolveSourceOps = standard.zod(
    identityAttentionResolveOutputSchema,
    'identityAttentionResolveSource'
)

export const identityAttentionResolveSourceContract = attentionResolveSourceOps
    .create()
    .path('/attention/resolve-source')
    .input((b) => b.body(identityAttentionResolveSourceInputSchema))
    .output(identityAttentionResolveOutputSchema)
    .tags('Attention')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Peer-only AI ledger store operations. The BFF composes the assistant; identity
 * owns `ai_runtime_control`, `ai_suggestions` and `ai_usage_events` rows and
 * answers these exact reads/writes.
 */
export const identityAiSuggestionKindSchema = z.enum([
    'incident_summary',
    'failure_explanation',
    'runbook_step',
])

export type IdentityAiSuggestionKind = z.infer<
    typeof identityAiSuggestionKindSchema
>

export const identityAiSuggestionInputKindSchema = z.enum([
    'incident',
    'release',
    'logs',
])

export type IdentityAiSuggestionInputKind = z.infer<
    typeof identityAiSuggestionInputKindSchema
>

export const identityAiSuggestionStatusSchema = z.enum([
    'succeeded',
    'refused',
    'failed',
])

export type IdentityAiSuggestionStatus = z.infer<
    typeof identityAiSuggestionStatusSchema
>

export const identityAiUsageOutcomeSchema = z.enum([
    'succeeded',
    'refused',
    'failed',
])

export type IdentityAiUsageOutcome = z.infer<
    typeof identityAiUsageOutcomeSchema
>

export const identityAiRuntimeControlRowSchema = z.object({
    id: z.string(),
    enabled: z.boolean(),
    reason: z.string().nullable(),
    updatedBy: z.string().nullable(),
    updatedAt: z.date(),
})

export type IdentityAiRuntimeControlRow = z.infer<
    typeof identityAiRuntimeControlRowSchema
>

export const identityAiSuggestionInputRefSchema = z.object({
    incidentId: z.string().optional(),
    releaseId: z.string().optional(),
    questionHash: z.string().nullable(),
    logExcerptChars: z.number().int().optional(),
    logExcerptHash: z.string().optional(),
    logExcerptTruncated: z.boolean().optional(),
})

export type IdentityAiSuggestionInputRef = z.infer<
    typeof identityAiSuggestionInputRefSchema
>

export const identityAiSuggestionEvidenceSchema = z.object({
    source: z.string(),
    label: z.string(),
    text: z.string(),
})

export type IdentityAiSuggestionEvidence = z.infer<
    typeof identityAiSuggestionEvidenceSchema
>

export const identityAiSuggestionRowSchema = z.object({
    id: z.uuid(),
    kind: identityAiSuggestionKindSchema,
    inputKind: identityAiSuggestionInputKindSchema,
    inputRef: identityAiSuggestionInputRefSchema,
    inputHash: z.string(),
    actorId: z.string(),
    provider: z.string(),
    model: z.string(),
    status: identityAiSuggestionStatusSchema,
    refusalCode: z.string().nullable(),
    suggestion: z.string().nullable(),
    evidence: z.array(identityAiSuggestionEvidenceSchema).nullable(),
    promptChars: z.number().int(),
    redactionCount: z.number().int(),
    truncated: z.boolean(),
    promptHash: z.string().nullable(),
    promptTokens: z.number().int().nullable(),
    completionTokens: z.number().int().nullable(),
    latencyMs: z.number().int(),
    costUsd: z.number().nullable(),
    createdAt: z.date(),
})

export type IdentityAiSuggestionRow = z.infer<
    typeof identityAiSuggestionRowSchema
>

export const identityAiUsageEventRowSchema = z.object({
    id: z.uuid(),
    suggestionId: z.uuid().nullable(),
    actorId: z.string(),
    kind: z.string(),
    provider: z.string(),
    model: z.string(),
    inputTokens: z.number().int().nullable(),
    outputTokens: z.number().int().nullable(),
    costUsd: z.number().nullable(),
    latencyMs: z.number().int(),
    outcome: identityAiUsageOutcomeSchema,
    refusalCode: z.string().nullable(),
    createdAt: z.date(),
})

export type IdentityAiUsageEventRow = z.infer<
    typeof identityAiUsageEventRowSchema
>

export const identityAiControlSetInputSchema = z.object({
    enabled: z.boolean(),
    reason: z.string().nullable(),
    updatedBy: z.string(),
})

export type IdentityAiControlSetInput = z.infer<
    typeof identityAiControlSetInputSchema
>

export const identityAiSuggestionCreateInputSchema = z.object({
    kind: identityAiSuggestionKindSchema,
    inputKind: identityAiSuggestionInputKindSchema,
    inputRef: identityAiSuggestionInputRefSchema,
    inputHash: z.string(),
    actorId: z.string(),
    provider: z.string(),
    model: z.string(),
    status: identityAiSuggestionStatusSchema,
    refusalCode: z.string().nullable(),
    suggestion: z.string().nullable(),
    evidence: z.array(identityAiSuggestionEvidenceSchema).nullable(),
    promptChars: z.number().int(),
    redactionCount: z.number().int(),
    truncated: z.boolean(),
    promptHash: z.string().nullable(),
    promptTokens: z.number().int().nullable(),
    completionTokens: z.number().int().nullable(),
    latencyMs: z.number().int(),
    costUsd: z.number().nullable(),
})

export type IdentityAiSuggestionCreateInput = z.infer<
    typeof identityAiSuggestionCreateInputSchema
>

export const identityAiSuggestionFindInputSchema = z.object({
    actorId: z.string().min(1),
    id: z.uuid(),
})

export const identityAiSuggestionListInputSchema = z.object({
    actorId: z.string().min(1),
    kind: identityAiSuggestionKindSchema.optional(),
    inputKind: identityAiSuggestionInputKindSchema.optional(),
    releaseId: z.string().optional(),
    incidentId: z.string().optional(),
    limit: z.number().int().positive().max(1_000),
    offset: z.number().int().nonnegative(),
})

export type IdentityAiSuggestionListInput = z.infer<
    typeof identityAiSuggestionListInputSchema
>

export const identityAiSuggestionPageSchema = z.object({
    rows: z.array(identityAiSuggestionRowSchema),
    total: z.number().int().nonnegative(),
})

export type IdentityAiSuggestionPage = z.infer<
    typeof identityAiSuggestionPageSchema
>

export const identityAiUsageEventCreateInputSchema = z.object({
    suggestionId: z.uuid().nullable(),
    actorId: z.string().min(1),
    kind: z.string(),
    provider: z.string(),
    model: z.string(),
    inputTokens: z.number().int().nullable(),
    outputTokens: z.number().int().nullable(),
    costUsd: z.number().nullable(),
    latencyMs: z.number().int(),
    outcome: identityAiUsageOutcomeSchema,
    refusalCode: z.string().nullable(),
})

export type IdentityAiUsageEventCreateInput = z.infer<
    typeof identityAiUsageEventCreateInputSchema
>

export const identityAiUsageWindowInputSchema = z.object({
    actorId: z.string().min(1),
    since: z.coerce.date(),
    limit: z.number().int().positive().max(1_000),
})

export const identityAiUsageWindowOutputSchema = z.object({
    rows: z.array(identityAiUsageEventRowSchema),
})

const aiControlGetOps = standard.zod(
    identityAiRuntimeControlRowSchema,
    'identityAiRuntimeControlGet'
)

export const identityAiRuntimeControlGetContract = aiControlGetOps
    .create()
    .path('/ai/runtime-control/get')
    .input((b) => b.body(z.object({})))
    .output(identityAiRuntimeControlRowSchema.nullable())
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const aiControlSetOps = standard.zod(
    identityAiRuntimeControlRowSchema,
    'identityAiRuntimeControlSet'
)

export const identityAiRuntimeControlSetContract = aiControlSetOps
    .create()
    .path('/ai/runtime-control/set')
    .input((b) => b.body(identityAiControlSetInputSchema))
    .output(identityAiRuntimeControlRowSchema)
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const aiSuggestionCreateOps = standard.zod(
    identityAiSuggestionRowSchema,
    'identityAiSuggestionCreate'
)

export const identityAiSuggestionCreateContract = aiSuggestionCreateOps
    .create()
    .path('/ai/suggestions/create')
    .input((b) => b.body(identityAiSuggestionCreateInputSchema))
    .output(identityAiSuggestionRowSchema)
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const aiSuggestionFindOps = standard.zod(
    identityAiSuggestionRowSchema,
    'identityAiSuggestionFindForActor'
)

export const identityAiSuggestionFindContract = aiSuggestionFindOps
    .create()
    .path('/ai/suggestions/find')
    .input((b) => b.body(identityAiSuggestionFindInputSchema))
    .output(identityAiSuggestionRowSchema.nullable())
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const aiSuggestionListOps = standard.zod(
    identityAiSuggestionPageSchema,
    'identityAiSuggestionList'
)

export const identityAiSuggestionListContract = aiSuggestionListOps
    .create()
    .path('/ai/suggestions/list')
    .input((b) => b.body(identityAiSuggestionListInputSchema))
    .output(identityAiSuggestionPageSchema)
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const aiUsageCreateOps = standard.zod(
    identityAiUsageEventRowSchema,
    'identityAiUsageEventCreate'
)

export const identityAiUsageEventCreateContract = aiUsageCreateOps
    .create()
    .path('/ai/usage/create')
    .input((b) => b.body(identityAiUsageEventCreateInputSchema))
    .output(identityAiUsageEventRowSchema)
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const aiUsageWindowOps = standard.zod(
    identityAiUsageWindowOutputSchema,
    'identityAiUsageWindow'
)

export const identityAiUsageWindowContract = aiUsageWindowOps
    .create()
    .path('/ai/usage/window')
    .input((b) => b.body(identityAiUsageWindowInputSchema))
    .output(identityAiUsageWindowOutputSchema)
    .tags('AI')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Peer-only notification-route store operations. The BFF composes the routes,
 * acks and digests screens; identity owns the four `notification_route_*`
 * tables and answers these exact reads/writes.
 */
export const identityNotificationSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
    'resolved',
])
export type IdentityNotificationSeverity = z.infer<
    typeof identityNotificationSeveritySchema
>

export const identityNotificationRouteScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'environment',
])
export type IdentityNotificationRouteScope = z.infer<
    typeof identityNotificationRouteScopeSchema
>

export const identityNotificationRouteRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    enabled: z.boolean(),
    scope: identityNotificationRouteScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environmentId: z.string().nullable(),
    eventTypes: z.array(z.string()),
    severities: z.array(identityNotificationSeveritySchema),
    channelIds: z.array(z.string()),
    cooldownSeconds: z.number().int(),
    escalationPolicyId: z.string().nullable(),
    acknowledgeWithinMinutes: z.number().int(),
    digestWindowMinutes: z.number().int(),
    createdBy: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type IdentityNotificationRouteRow = z.infer<
    typeof identityNotificationRouteRowSchema
>

export const identityNotificationRouteAlertRuleRowSchema = z.object({
    id: z.string(),
    routeId: z.string(),
    eventType: z.string(),
    alertRuleId: z.string().nullable(),
    createdAt: z.date(),
})
export type IdentityNotificationRouteAlertRuleRow = z.infer<
    typeof identityNotificationRouteAlertRuleRowSchema
>

export const identityNotificationRouteAckStateSchema = z.enum([
    'pending',
    'acknowledged',
    'cancelled',
])

export const identityNotificationRouteAckRowSchema = z.object({
    id: z.string(),
    routeId: z.string(),
    eventId: z.string(),
    resourceKey: z.string(),
    escalationPolicyId: z.string().nullable(),
    dueAt: z.date(),
    acknowledgedAt: z.date().nullable(),
    acknowledgedBy: z.string().nullable(),
    state: identityNotificationRouteAckStateSchema,
    createdAt: z.date(),
    updatedAt: z.date(),
})
export type IdentityNotificationRouteAckRow = z.infer<
    typeof identityNotificationRouteAckRowSchema
>

export const identityNotificationRouteAckViewRowSchema =
    identityNotificationRouteAckRowSchema.extend({
        routeName: z.string().nullable(),
        escalationPolicyName: z.string().nullable(),
    })
export type IdentityNotificationRouteAckViewRow = z.infer<
    typeof identityNotificationRouteAckViewRowSchema
>

export const identityNotificationRouteDigestStatusSchema = z.enum([
    'pending',
    'flushed',
    'failed',
    'not_configured',
    'suppressed',
])

export const identityNotificationRouteDigestRowSchema = z.object({
    id: z.string(),
    routeId: z.string(),
    eventId: z.string(),
    deliveryEventId: z.string(),
    eventType: z.string(),
    severity: identityNotificationSeveritySchema,
    title: z.string(),
    body: z.string(),
    resourceKey: z.string(),
    projectId: z.string().nullable(),
    link: z.string().nullable(),
    channelIds: z.array(z.string()),
    occurredAt: z.date(),
    dueAt: z.date(),
    status: identityNotificationRouteDigestStatusSchema,
    attempts: z.number().int(),
    lastError: z.string().nullable(),
    deliveredAt: z.date().nullable(),
    createdAt: z.date(),
})
export type IdentityNotificationRouteDigestRow = z.infer<
    typeof identityNotificationRouteDigestRowSchema
>

export const identityNotificationRouteDigestViewRowSchema =
    identityNotificationRouteDigestRowSchema.extend({
        routeName: z.string().nullable(),
    })
export type IdentityNotificationRouteDigestViewRow = z.infer<
    typeof identityNotificationRouteDigestViewRowSchema
>

export const identityNotificationRouteWriteSchema = z.object({
    name: z.string(),
    description: z.string().nullable(),
    enabled: z.boolean(),
    scope: identityNotificationRouteScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environmentId: z.string().nullable(),
    eventTypes: z.array(z.string()),
    severities: z.array(identityNotificationSeveritySchema),
    channelIds: z.array(z.string()),
    cooldownSeconds: z.number().int(),
    escalationPolicyId: z.string().nullable(),
    acknowledgeWithinMinutes: z.number().int(),
    digestWindowMinutes: z.number().int(),
    createdBy: z.string().nullable(),
})
export type IdentityNotificationRouteWrite = z.infer<
    typeof identityNotificationRouteWriteSchema
>

export const identityNotificationRoutePatchSchema = z.object({
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    enabled: z.boolean().optional(),
    scope: identityNotificationRouteScopeSchema.optional(),
    projectId: z.string().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    environmentId: z.string().nullable().optional(),
    eventTypes: z.array(z.string()).optional(),
    severities: z.array(identityNotificationSeveritySchema).optional(),
    channelIds: z.array(z.string()).optional(),
    cooldownSeconds: z.number().int().optional(),
    escalationPolicyId: z.string().nullable().optional(),
    acknowledgeWithinMinutes: z.number().int().optional(),
    digestWindowMinutes: z.number().int().optional(),
})
export type IdentityNotificationRoutePatch = z.infer<
    typeof identityNotificationRoutePatchSchema
>

export const identityNotificationRouteRuleLinkSchema = z.object({
    eventType: z.string(),
    alertRuleId: z.string().nullable(),
})
export type IdentityNotificationRouteRuleLink = z.infer<
    typeof identityNotificationRouteRuleLinkSchema
>

export const identityNotificationRouteAckWriteSchema = z.object({
    routeId: z.string(),
    eventId: z.string(),
    resourceKey: z.string(),
    escalationPolicyId: z.string().nullable(),
    dueAt: z.coerce.date(),
})
export type IdentityNotificationRouteAckWrite = z.infer<
    typeof identityNotificationRouteAckWriteSchema
>

export const identityNotificationRouteDigestWriteSchema = z.object({
    routeId: z.string(),
    eventId: z.string(),
    deliveryEventId: z.string(),
    eventType: z.string(),
    severity: identityNotificationSeveritySchema,
    title: z.string(),
    body: z.string(),
    resourceKey: z.string(),
    projectId: z.string().nullable(),
    link: z.string().nullable(),
    channelIds: z.array(z.string()),
    occurredAt: z.coerce.date(),
    dueAt: z.coerce.date(),
})
export type IdentityNotificationRouteDigestWrite = z.infer<
    typeof identityNotificationRouteDigestWriteSchema
>

export const identityNotificationRoutesOutputSchema = z.object({
    routes: z.array(identityNotificationRouteRowSchema),
})
export const identityNotificationRouteAlertRulesOutputSchema = z.object({
    rules: z.array(identityNotificationRouteAlertRuleRowSchema),
})
export const identityNotificationRouteAcksOutputSchema = z.object({
    acks: z.array(identityNotificationRouteAckViewRowSchema),
})
export const identityNotificationRouteDigestsOutputSchema = z.object({
    digests: z.array(identityNotificationRouteDigestViewRowSchema),
})
export const identityNotificationRouteDeleteOutputSchema = z.object({
    deleted: z.boolean(),
})
export const identityNotificationRouteCancelOutputSchema = z.object({
    cancelled: z.number().int().nonnegative(),
})
export const identityNotificationRouteOkOutputSchema = z.object({
    ok: z.literal(true),
})
export const identityAlertRuleEscalationBindingRowSchema = z.object({
    ruleId: z.string(),
    escalationPolicyId: z.string(),
})
export type IdentityAlertRuleEscalationBindingRow = z.infer<
    typeof identityAlertRuleEscalationBindingRowSchema
>
export const identityAlertRuleEscalationBindingsOutputSchema = z.object({
    bindings: z.array(identityAlertRuleEscalationBindingRowSchema),
})
export const identityAlertRuleEscalationBindingSetInputSchema = z.object({
    ruleId: z.string().min(1),
    escalationPolicyId: z.string().min(1).nullable(),
})
export type IdentityAlertRuleEscalationBindingSetInput = z.infer<
    typeof identityAlertRuleEscalationBindingSetInputSchema
>

export const identityChatopsConnectionScopeSchema = z.enum([
    'platform',
    'project',
])
export const identityChatopsProviderSchema = z.enum([
    'slack',
    'discord',
    'teams',
])
export const identityChatopsConnectionStatusSchema = z.enum([
    'not_configured',
    'unauthorized',
    'connected',
    'error',
    'disabled',
])
export const identityChatopsInvocationStatusSchema = z.enum([
    'received',
    'authorized',
    'running',
    'succeeded',
    'failed',
    'refused',
    'not_configured',
    'unauthorized',
])
export const identityChatopsUserMappingSchema = z.object({
    userId: z.string(),
    role: z.string(),
})
export const identityChatopsConnectionRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    scope: identityChatopsConnectionScopeSchema,
    projectId: z.string().nullable(),
    provider: identityChatopsProviderSchema,
    name: z.string(),
    workspaceId: z.string(),
    signingSecret: z.string().nullable(),
    botToken: z.string().nullable(),
    publicKey: z.string().nullable(),
    appId: z.string().nullable(),
    status: identityChatopsConnectionStatusSchema,
    capabilities: z.array(z.string()),
    userMappings: z.record(z.string(), identityChatopsUserMappingSchema),
    isEnabled: z.boolean(),
    lastVerifiedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityChatopsConnectionRow = z.infer<
    typeof identityChatopsConnectionRowSchema
>
export const identityChatopsInvocationRowSchema = z.object({
    id: z.string(),
    connectionId: z.string(),
    providerEventId: z.string(),
    command: z.string(),
    externalUserId: z.string().nullable(),
    channelId: z.string().nullable(),
    status: identityChatopsInvocationStatusSchema,
    resultSummary: z.string().nullable(),
    error: z.string().nullable(),
    invokedAt: z.coerce.date(),
})
export type IdentityChatopsInvocationRow = z.infer<
    typeof identityChatopsInvocationRowSchema
>
export const identityChatopsConnectionWriteSchema = z.object({
    organizationId: z.string(),
    scope: identityChatopsConnectionScopeSchema,
    projectId: z.string().nullable(),
    provider: identityChatopsProviderSchema,
    name: z.string(),
    workspaceId: z.string(),
    signingSecret: z.string().nullable(),
    botToken: z.string().nullable(),
    publicKey: z.string().nullable(),
    appId: z.string().nullable(),
    status: identityChatopsConnectionStatusSchema,
    capabilities: z.array(z.string()),
    userMappings: z.record(z.string(), identityChatopsUserMappingSchema),
    isEnabled: z.boolean(),
    createdBy: z.string().nullable(),
})
export type IdentityChatopsConnectionWrite = z.infer<
    typeof identityChatopsConnectionWriteSchema
>
export const identityChatopsConnectionPatchSchema = z.object({
    name: z.string().optional(),
    workspaceId: z.string().optional(),
    appId: z.string().nullable().optional(),
    signingSecret: z.string().nullable().optional(),
    botToken: z.string().nullable().optional(),
    publicKey: z.string().nullable().optional(),
    status: identityChatopsConnectionStatusSchema.optional(),
    capabilities: z.array(z.string()).optional(),
    userMappings: z
        .record(z.string(), identityChatopsUserMappingSchema)
        .optional(),
    isEnabled: z.boolean().optional(),
})
export type IdentityChatopsConnectionPatch = z.infer<
    typeof identityChatopsConnectionPatchSchema
>
export const identityChatopsInvocationWriteSchema = z.object({
    connectionId: z.string(),
    providerEventId: z.string(),
    command: z.string(),
    externalUserId: z.string().nullable(),
    channelId: z.string().nullable(),
    status: identityChatopsInvocationStatusSchema,
    payload: z.record(z.string(), z.unknown()).nullable(),
})
export type IdentityChatopsInvocationWrite = z.infer<
    typeof identityChatopsInvocationWriteSchema
>
export const identityChatopsInvocationPatchSchema = z.object({
    status: identityChatopsInvocationStatusSchema.optional(),
    resultSummary: z.string().nullable().optional(),
    error: z.string().nullable().optional(),
})
export type IdentityChatopsInvocationPatch = z.infer<
    typeof identityChatopsInvocationPatchSchema
>
export const identityChatopsConnectionsOutputSchema = z.object({
    connections: z.array(identityChatopsConnectionRowSchema),
})
export const identityChatopsInvocationsOutputSchema = z.object({
    invocations: z.array(identityChatopsInvocationRowSchema),
})

export const identityAlertRuleConditionKindSchema = z.enum([
    'metric',
    'health',
    'slo',
])
export const identityAlertRuleComparatorSchema = z.enum([
    'gt',
    'gte',
    'lt',
    'lte',
    'eq',
    'neq',
])
export const identityAlertRuleConditionRowSchema = z.object({
    id: z.string(),
    ruleId: z.string(),
    position: z.number().int(),
    kind: identityAlertRuleConditionKindSchema,
    metric: z.string(),
    comparator: identityAlertRuleComparatorSchema,
    threshold: z.number(),
    durationSeconds: z.number().int(),
    enabled: z.boolean(),
    createdAt: z.coerce.date(),
})
export type IdentityAlertRuleConditionRow = z.infer<
    typeof identityAlertRuleConditionRowSchema
>
export const identityAlertRuleConditionWriteSchema = z.object({
    kind: identityAlertRuleConditionKindSchema,
    metric: z.string(),
    comparator: identityAlertRuleComparatorSchema,
    threshold: z.number(),
    durationSeconds: z.number().int(),
    enabled: z.boolean(),
})
export const identityAlertRuleConditionStateRowSchema = z.object({
    id: z.string(),
    ruleId: z.string(),
    conditionId: z.string(),
    conditionSince: z.coerce.date(),
    lastValue: z.number().nullable(),
    lastSeenAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityAlertRuleConditionStateRow = z.infer<
    typeof identityAlertRuleConditionStateRowSchema
>
export const identityAlertRuleConditionObservationSchema = z.object({
    ruleId: z.string(),
    conditionId: z.string(),
    conditionSince: z.coerce.date(),
    lastValue: z.number().nullable(),
    lastSeenAt: z.coerce.date(),
})
export type IdentityAlertRuleConditionObservation = z.infer<
    typeof identityAlertRuleConditionObservationSchema
>
export const identityAlertEvaluatorRunResultSchema = z.object({
    owner: z.string(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date(),
    error: z.string().nullable(),
    evaluatedRules: z.number().int(),
    activeMatches: z.number().int(),
    lastMatches: z.array(z.unknown()),
})
export type IdentityAlertEvaluatorRunResult = z.infer<
    typeof identityAlertEvaluatorRunResultSchema
>
export const identityAlertEvaluatorStateRowSchema = z.object({
    id: z.string(),
    lastStartedAt: z.coerce.date().nullable(),
    lastFinishedAt: z.coerce.date().nullable(),
    lastSuccessAt: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    evaluatedRules: z.number().int(),
    activeMatches: z.number().int(),
    lastMatches: z.array(z.unknown()),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.coerce.date().nullable(),
    updatedAt: z.coerce.date(),
})
export type IdentityAlertEvaluatorStateRow = z.infer<
    typeof identityAlertEvaluatorStateRowSchema
>
export const identityAlertRuleConditionsOutputSchema = z.object({
    conditions: z.array(identityAlertRuleConditionRowSchema),
})
export const identityAlertRuleConditionStatesOutputSchema = z.object({
    states: z.array(identityAlertRuleConditionStateRowSchema),
})

export const identityStatusPageIncidentStatusSchema = z.enum([
    'investigating',
    'identified',
    'monitoring',
    'resolved',
])
export const identityStatusPageIncidentSeveritySchema = z.enum([
    'blocking',
    'action',
])
export const identityStatusPageIncidentUpdateKindSchema = z.enum([
    'investigating',
    'identified',
    'monitoring',
    'resolved',
    'note',
])
export const identityStatusPageSubscriberChannelSchema = z.enum([
    'email',
    'webhook',
])
export const identityStatusPageSubscriberStatusSchema = z.enum([
    'pending',
    'confirmed',
    'unsubscribed',
])
export const identityStatusPageRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    rootGroupId: z.string(),
    slug: z.string(),
    title: z.string(),
    message: z.string(),
    description: z.string(),
    isEnabled: z.boolean(),
    updatedAt: z.coerce.date(),
})
export type IdentityStatusPageRow = z.infer<typeof identityStatusPageRowSchema>
export const identityStatusPageComponentRowSchema = z.object({
    id: z.string(),
    statusPageId: z.string(),
    serviceId: z.string(),
    displayName: z.string().nullable(),
    sortOrder: z.number().int(),
    isShown: z.boolean(),
})
export type IdentityStatusPageComponentRow = z.infer<
    typeof identityStatusPageComponentRowSchema
>
export const identityStatusPageIncidentRowSchema = z.object({
    id: z.string(),
    statusPageId: z.string(),
    incidentKey: z.string(),
    title: z.string(),
    status: identityStatusPageIncidentStatusSchema,
    severity: identityStatusPageIncidentSeveritySchema,
    openedAt: z.coerce.date(),
})
export type IdentityStatusPageIncidentRow = z.infer<
    typeof identityStatusPageIncidentRowSchema
>
export const identityStatusPageIncidentUpdateRowSchema = z.object({
    id: z.string(),
    statusPageId: z.string(),
    incidentId: z.string().nullable(),
    incidentKey: z.string(),
    kind: identityStatusPageIncidentUpdateKindSchema,
    body: z.string(),
    authorUserId: z.string().nullable(),
    createdAt: z.coerce.date(),
})
export type IdentityStatusPageIncidentUpdateRow = z.infer<
    typeof identityStatusPageIncidentUpdateRowSchema
>
export const identityStatusPageIncidentWithUpdatesRowSchema =
    identityStatusPageIncidentRowSchema.extend({
        updates: z.array(identityStatusPageIncidentUpdateRowSchema),
    })
export type IdentityStatusPageIncidentWithUpdatesRow = z.infer<
    typeof identityStatusPageIncidentWithUpdatesRowSchema
>
export const identityStatusPageSubscriberRowSchema = z.object({
    id: z.string(),
    statusPageId: z.string(),
    channel: identityStatusPageSubscriberChannelSchema,
    address: z.string(),
    status: identityStatusPageSubscriberStatusSchema,
    confirmTokenHash: z.string(),
    unsubscribeTokenHash: z.string(),
    confirmExpiresAt: z.coerce.date(),
    confirmedAt: z.coerce.date().nullable(),
    unsubscribedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})
export type IdentityStatusPageSubscriberRow = z.infer<
    typeof identityStatusPageSubscriberRowSchema
>
export const identityStatusPageDeliveryRowSchema = z.object({
    id: z.string(),
    subscriberId: z.string(),
    incidentUpdateId: z.string().nullable(),
    attempt: z.number().int(),
    responseStatus: z.number().int().nullable(),
    error: z.string().nullable(),
    deliveredAt: z.coerce.date().nullable(),
})
export type IdentityStatusPageDeliveryRow = z.infer<
    typeof identityStatusPageDeliveryRowSchema
>
export const identityStatusPageEnsureForRootInputSchema = z.object({
    organizationId: z.string(),
    rootGroupId: z.string(),
    slug: z.string(),
    title: z.string(),
    message: z.string(),
})
export const identityStatusPageIncidentWriteSchema = z.object({
    statusPageId: z.string(),
    incidentKey: z.string(),
    title: z.string(),
    status: identityStatusPageIncidentStatusSchema,
    severity: identityStatusPageIncidentSeveritySchema,
})
export const identityStatusPageIncidentUpdateWriteSchema = z.object({
    statusPageId: z.string(),
    incidentId: z.string().nullable(),
    incidentKey: z.string(),
    kind: identityStatusPageIncidentUpdateKindSchema,
    body: z.string(),
    authorUserId: z.string().nullable(),
})
export const identityStatusPageSubscriberWriteSchema = z.object({
    statusPageId: z.string(),
    channel: identityStatusPageSubscriberChannelSchema,
    address: z.string(),
    confirmTokenHash: z.string(),
    unsubscribeTokenHash: z.string(),
    confirmExpiresAt: z.coerce.date(),
})
export const identityStatusPageSubscriberPatchSchema = z.object({
    status: identityStatusPageSubscriberStatusSchema,
    confirmedAt: z.coerce.date().nullable().optional(),
    unsubscribedAt: z.coerce.date().nullable().optional(),
})
export const identityStatusPageDeliveryWriteSchema = z.object({
    subscriberId: z.string(),
    incidentUpdateId: z.string().nullable(),
    attempt: z.number().int(),
    responseStatus: z.number().int().nullable(),
    error: z.string().nullable(),
    deliveredAt: z.coerce.date().nullable(),
})
export const identityStatusPagePublishedOutputSchema = z.object({
    page: identityStatusPageRowSchema,
    components: z.array(identityStatusPageComponentRowSchema),
})
export const identityStatusPageIncidentsOutputSchema = z.object({
    incidents: z.array(identityStatusPageIncidentRowSchema),
})
export const identityStatusPageIncidentsWithUpdatesOutputSchema = z.object({
    incidents: z.array(identityStatusPageIncidentWithUpdatesRowSchema),
})
export const identityStatusPageIncidentUpdatesOutputSchema = z.object({
    updates: z.array(identityStatusPageIncidentUpdateRowSchema),
})
export const identityStatusPageSubscribersOutputSchema = z.object({
    subscribers: z.array(identityStatusPageSubscriberRowSchema),
})
export const identityStatusPageDeliveryCountOutputSchema = z.object({
    count: z.number().int().nonnegative(),
})

export const identityMetricSourceSchema = z.enum([
    'docker',
    'system',
    'service',
])
export const identityMetricKindSchema = z.enum(['gauge', 'counter'])
export const identityDashboardPanelKindSchema = z.enum([
    'line',
    'stat',
    'table',
])
export const identityDashboardPanelAggregationSchema = z.enum([
    'avg',
    'min',
    'max',
    'sum',
])
export const identityMetricSampleWriteSchema = z.object({
    seriesKey: z.string(),
    source: identityMetricSourceSchema,
    serviceId: z.string().nullable(),
    metric: z.string(),
    kind: identityMetricKindSchema,
    value: z.number(),
    labels: z.record(z.string(), z.string()),
    observedAt: z.coerce.date(),
})
export const identityMetricSeriesBucketSchema = z.object({
    at: z.coerce.date(),
    min: z.number(),
    max: z.number(),
    avg: z.number(),
    sum: z.number(),
    samples: z.number().int(),
})
export const identityMetricSeriesQuerySchema = z.object({
    metric: z.string(),
    serviceId: z.string().nullable(),
    from: z.coerce.date(),
    to: z.coerce.date(),
    stepSeconds: z.number().int().positive(),
})
export const identityMetricRollupWindowSchema = z.object({
    bucketSeconds: z.number().int().positive(),
    from: z.coerce.date(),
    to: z.coerce.date(),
})
export const identityMetricCatalogEntrySchema = z.object({
    name: z.string(),
    kind: identityMetricKindSchema,
    seriesCount: z.number().int(),
    oldestAt: z.coerce.date().nullable(),
    newestAt: z.coerce.date().nullable(),
})
export const identityMetricIngestStateSchema = z.object({
    lastStartedAt: z.coerce.date().nullable(),
    lastFinishedAt: z.coerce.date().nullable(),
    lastSuccessAt: z.coerce.date().nullable(),
    lastError: z.string().nullable(),
    sampledContainers: z.number().int(),
    writtenSamples: z.number().int(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.coerce.date().nullable(),
})
export const identityMetricFinishIngestSchema = z.object({
    owner: z.string(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date(),
    success: z.boolean(),
    error: z.string().nullable(),
    sampledContainers: z.number().int(),
    writtenSamples: z.number().int(),
})
export const identityEvaluatorReadInputSchema = z.object({
    metrics: z.array(z.string()),
    serviceId: z.string().nullable(),
    at: z.coerce.date(),
    maxAgeMs: z.number(),
})
export const identityEvaluatorReadingSchema = z.object({
    metric: z.string(),
    value: z.number(),
    observedAt: z.coerce.date(),
})
export const identityDashboardPanelRowSchema = z.object({
    id: z.string(),
    title: z.string(),
    kind: identityDashboardPanelKindSchema,
    metric: z.string(),
    serviceId: z.string().nullable(),
    aggregation: identityDashboardPanelAggregationSchema,
    stepSeconds: z.number().int().nullable(),
    position: z.number().int(),
    options: z.record(z.string(), z.unknown()),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export const identityDashboardRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    timeRangeSeconds: z.number().int(),
    stepSeconds: z.number().int(),
    isDefault: z.boolean(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    panels: z.array(identityDashboardPanelRowSchema),
})
export const identityDashboardContentInputSchema = z.object({
    name: z.string(),
    description: z.string().nullable(),
    timeRangeSeconds: z.number().int(),
    stepSeconds: z.number().int(),
    isDefault: z.boolean(),
    createdBy: z.string().nullable(),
})
export const identityDashboardPatchSchema = z.object({
    name: z.string().optional(),
    description: z.string().nullable().optional(),
    timeRangeSeconds: z.number().int().optional(),
    stepSeconds: z.number().int().optional(),
    isDefault: z.boolean().optional(),
})
export const identityDashboardPanelWriteSchema = z.object({
    title: z.string(),
    kind: identityDashboardPanelKindSchema,
    metric: z.string(),
    serviceId: z.string().nullable(),
    aggregation: identityDashboardPanelAggregationSchema,
    stepSeconds: z.number().int().nullable(),
    position: z.number().int(),
    options: z.record(z.string(), z.unknown()),
})
export const identityMetricSamplesInsertOutputSchema = z.object({
    inserted: z.number().int().nonnegative(),
})
export const identityMetricSeriesOutputSchema = z.object({
    buckets: z.array(identityMetricSeriesBucketSchema),
})
export const identityMetricTimestampOutputSchema = z.object({
    at: z.coerce.date().nullable(),
})
export const identityMetricCatalogOutputSchema = z.object({
    entries: z.array(identityMetricCatalogEntrySchema),
})
export const identityMetricIngestStateOutputSchema = z.object({
    state: identityMetricIngestStateSchema.nullable(),
})
export const identityMetricIngestClaimOutputSchema = z.object({
    claimed: z.boolean(),
})
export const identityEvaluatorReadingsOutputSchema = z.object({
    readings: z.array(identityEvaluatorReadingSchema),
})
export const identityMetricDashboardsOutputSchema = z.object({
    dashboards: z.array(identityDashboardRowSchema),
})

export const identityBillingInvoiceStatusSchema = z.enum([
    'draft',
    'open',
    'past_due',
    'paid',
    'void',
    'uncollectible',
])
export const identityBillingTaxBehaviorSchema = z.enum([
    'exclusive',
    'inclusive',
])
export const identityBillingInvoiceActorSchema = z.enum([
    'manual',
    'webhook',
    'system',
])
export const identityBillingInvoiceLineKindSchema = z.enum([
    'usage',
    'subscription',
    'adjustment',
    'tax',
])
export const identityBillingInvoiceMetricSchema = z.enum([
    'cpu_core_seconds',
    'memory_byte_seconds',
    'egress_bytes',
    'storage_byte_seconds',
])
export const identityBillingDunningStatusSchema = z.enum([
    'scheduled',
    'attempted',
    'succeeded',
    'failed',
    'skipped',
])
export type IdentityBillingInvoiceStatus = z.infer<
    typeof identityBillingInvoiceStatusSchema
>
export type IdentityBillingTaxBehavior = z.infer<
    typeof identityBillingTaxBehaviorSchema
>
export type IdentityBillingInvoiceActor = z.infer<
    typeof identityBillingInvoiceActorSchema
>
export type IdentityBillingInvoiceLineKind = z.infer<
    typeof identityBillingInvoiceLineKindSchema
>
export type IdentityBillingInvoiceMetric = z.infer<
    typeof identityBillingInvoiceMetricSchema
>
export type IdentityBillingDunningStatus = z.infer<
    typeof identityBillingDunningStatusSchema
>
export const identityBillingInvoiceRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    billingAccountId: z.string(),
    number: z.string(),
    status: identityBillingInvoiceStatusSchema,
    currency: z.string(),
    subtotalMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    amountPaidMinor: z.number().int(),
    amountDueMinor: z.number().int(),
    taxRateBps: z.number().int(),
    taxBehavior: identityBillingTaxBehaviorSchema,
    taxReverseCharge: z.boolean(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    issuedAt: z.coerce.date().nullable(),
    dueAt: z.coerce.date().nullable(),
    paidAt: z.coerce.date().nullable(),
    voidedAt: z.coerce.date().nullable(),
    provider: z.enum(['manual', 'stripe']),
    providerInvoiceId: z.string().nullable(),
    priceSheetId: z.string().nullable(),
    notes: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBillingInvoiceRow = z.infer<
    typeof identityBillingInvoiceRowSchema
>
export const identityBillingInvoiceLineRowSchema = z.object({
    id: z.string(),
    invoiceId: z.string(),
    kind: identityBillingInvoiceLineKindSchema,
    description: z.string(),
    metric: identityBillingInvoiceMetricSchema.nullable(),
    quantity: z.number(),
    unit: z.string().nullable(),
    unitSize: z.number().nullable(),
    unitPriceMinor: z.number().nullable(),
    amountMinor: z.number(),
    currency: z.string(),
    projectId: z.string().nullable(),
    environment: z.string().nullable(),
    costCentreId: z.string().nullable(),
    priceSheetId: z.string().nullable(),
    priceSheetRateId: z.string().nullable(),
    createdAt: z.coerce.date(),
})
export type IdentityBillingInvoiceLineRow = z.infer<
    typeof identityBillingInvoiceLineRowSchema
>
export const identityBillingInvoiceEventRowSchema = z.object({
    id: z.number().int(),
    invoiceId: z.string(),
    fromStatus: identityBillingInvoiceStatusSchema.nullable(),
    toStatus: identityBillingInvoiceStatusSchema,
    actor: identityBillingInvoiceActorSchema,
    reason: z.string().nullable(),
    createdAt: z.coerce.date(),
})
export type IdentityBillingInvoiceEventRow = z.infer<
    typeof identityBillingInvoiceEventRowSchema
>
export const identityBillingDunningAttemptRowSchema = z.object({
    id: z.string(),
    invoiceId: z.string(),
    attemptNumber: z.number().int(),
    status: identityBillingDunningStatusSchema,
    scheduledFor: z.coerce.date().nullable(),
    attemptedAt: z.coerce.date().nullable(),
    nextRetryAt: z.coerce.date().nullable(),
    error: z.string().nullable(),
    providerErrorCode: z.string().nullable(),
    createdAt: z.coerce.date(),
})
export type IdentityBillingDunningAttemptRow = z.infer<
    typeof identityBillingDunningAttemptRowSchema
>
export const identityNewBillingInvoiceSchema = z.object({
    organizationId: z.string(),
    billingAccountId: z.string(),
    number: z.string(),
    status: identityBillingInvoiceStatusSchema,
    currency: z.string(),
    subtotalMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    amountPaidMinor: z.number().int(),
    amountDueMinor: z.number().int(),
    taxRateBps: z.number().int(),
    taxBehavior: identityBillingTaxBehaviorSchema,
    taxReverseCharge: z.boolean(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    provider: z.enum(['manual', 'stripe']),
    priceSheetId: z.string().nullable(),
    notes: z.string().nullable(),
})
export type IdentityNewBillingInvoice = z.infer<
    typeof identityNewBillingInvoiceSchema
>
export const identityNewBillingInvoiceLineSchema = z.object({
    kind: identityBillingInvoiceLineKindSchema,
    description: z.string(),
    metric: identityBillingInvoiceMetricSchema.nullable(),
    quantity: z.number(),
    unit: z.string().nullable(),
    unitSize: z.number().nullable(),
    unitPriceMinor: z.number().nullable(),
    amountMinor: z.number(),
    currency: z.string(),
    projectId: z.string().nullable(),
    environment: z.string().nullable(),
    costCentreId: z.string().nullable(),
    priceSheetId: z.string().nullable(),
    priceSheetRateId: z.string().nullable(),
})
export type IdentityNewBillingInvoiceLine = z.infer<
    typeof identityNewBillingInvoiceLineSchema
>
export const identityBillingInvoicePatchSchema = z.object({
    status: identityBillingInvoiceStatusSchema.optional(),
    amountPaidMinor: z.number().int().optional(),
    amountDueMinor: z.number().int().optional(),
    issuedAt: z.coerce.date().nullable().optional(),
    dueAt: z.coerce.date().nullable().optional(),
    paidAt: z.coerce.date().nullable().optional(),
    voidedAt: z.coerce.date().nullable().optional(),
    providerInvoiceId: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
})
export type IdentityBillingInvoicePatch = z.infer<
    typeof identityBillingInvoicePatchSchema
>
export const identityBillingInvoiceListFilterSchema = z.object({
    status: identityBillingInvoiceStatusSchema.nullable(),
    offset: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
})
export const identityBillingInvoicePageSchema = z.object({
    rows: z.array(identityBillingInvoiceRowSchema),
    total: z.number().int().nonnegative(),
})
export const identityNewBillingDunningAttemptSchema = z.object({
    invoiceId: z.string(),
    attemptNumber: z.number().int(),
    status: identityBillingDunningStatusSchema,
    scheduledFor: z.coerce.date().nullable(),
    attemptedAt: z.coerce.date().nullable(),
    nextRetryAt: z.coerce.date().nullable(),
    error: z.string().nullable(),
    providerErrorCode: z.string().nullable(),
})
export type IdentityNewBillingDunningAttempt = z.infer<
    typeof identityNewBillingDunningAttemptSchema
>
export const identityBillingDunningPatchSchema = z.object({
    status: identityBillingDunningStatusSchema.optional(),
    attemptedAt: z.coerce.date().nullable().optional(),
    nextRetryAt: z.coerce.date().nullable().optional(),
    error: z.string().nullable().optional(),
    providerErrorCode: z.string().nullable().optional(),
})
export const identityBillingInvoiceLinesOutputSchema = z.object({
    lines: z.array(identityBillingInvoiceLineRowSchema),
})
export const identityBillingInvoiceEventsOutputSchema = z.object({
    events: z.array(identityBillingInvoiceEventRowSchema),
})
export const identityBillingDunningListOutputSchema = z.object({
    attempts: z.array(identityBillingDunningAttemptRowSchema),
})
export const identityBillingDunningNumberOutputSchema = z.object({
    attemptNumber: z.number().int(),
})

export const identityBillingAccountStatusSchema = z.enum([
    'active',
    'suspended',
    'closed',
])
export const identityBillingProviderSchema = z.enum(['manual', 'stripe'])
export const identityBillingPaymentMethodTypeSchema = z.enum([
    'card',
    'bank_transfer',
    'manual',
])
export const identityBillingSubscriptionStatusSchema = z.enum([
    'incomplete',
    'trialing',
    'active',
    'past_due',
    'unpaid',
    'paused',
    'canceled',
])
export const identityBillingCheckoutStatusSchema = z.enum([
    'open',
    'completed',
    'expired',
    'canceled',
    'failed',
])
export const identityBillingWebhookStatusSchema = z.enum([
    'received',
    'processed',
    'ignored',
    'failed',
])
export const identityBillingAccountRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    displayName: z.string(),
    billingEmail: z.string().nullable(),
    currency: z.string(),
    status: identityBillingAccountStatusSchema,
    provider: identityBillingProviderSchema,
    providerCustomerId: z.string().nullable(),
    taxId: z.string().nullable(),
    taxRateBps: z.number().int(),
    taxExempt: z.boolean(),
    address: z.record(z.string(), z.unknown()),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBillingAccountRow = z.infer<
    typeof identityBillingAccountRowSchema
>
export const identityBillingPaymentMethodRowSchema = z.object({
    id: z.string(),
    billingAccountId: z.string(),
    provider: identityBillingProviderSchema,
    providerPaymentMethodId: z.string().nullable(),
    type: identityBillingPaymentMethodTypeSchema,
    brand: z.string().nullable(),
    last4: z.string().nullable(),
    expMonth: z.number().int().nullable(),
    expYear: z.number().int().nullable(),
    isDefault: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBillingPaymentMethodRow = z.infer<
    typeof identityBillingPaymentMethodRowSchema
>
export const identityBillingSubscriptionRowSchema = z.object({
    id: z.string(),
    billingAccountId: z.string(),
    organizationId: z.string(),
    planId: z.string(),
    status: identityBillingSubscriptionStatusSchema,
    provider: identityBillingProviderSchema,
    providerSubscriptionId: z.string().nullable(),
    quantity: z.number().int(),
    currentPeriodStart: z.coerce.date().nullable(),
    currentPeriodEnd: z.coerce.date().nullable(),
    cancelAtPeriodEnd: z.boolean(),
    canceledAt: z.coerce.date().nullable(),
    trialEndsAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBillingSubscriptionRow = z.infer<
    typeof identityBillingSubscriptionRowSchema
>
export const identityBillingCheckoutSessionRowSchema = z.object({
    id: z.string(),
    billingAccountId: z.string(),
    organizationId: z.string(),
    planId: z.string(),
    provider: identityBillingProviderSchema,
    providerSessionId: z.string().nullable(),
    status: identityBillingCheckoutStatusSchema,
    url: z.string().nullable(),
    amountMinor: z.number().int().nullable(),
    currency: z.string(),
    idempotencyKey: z.string(),
    expiresAt: z.coerce.date().nullable(),
    completedAt: z.coerce.date().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBillingCheckoutSessionRow = z.infer<
    typeof identityBillingCheckoutSessionRowSchema
>
export const identityBillingWebhookEventRowSchema = z.object({
    id: z.string(),
    provider: z.literal('stripe'),
    providerEventId: z.string(),
    eventType: z.string(),
    payload: z.record(z.string(), z.unknown()),
    signatureVerified: z.boolean(),
    status: identityBillingWebhookStatusSchema,
    error: z.string().nullable(),
    receivedAt: z.coerce.date(),
    processedAt: z.coerce.date().nullable(),
})
export type IdentityBillingWebhookEventRow = z.infer<
    typeof identityBillingWebhookEventRowSchema
>
export const identityNewBillingAccountSchema = z.object({
    displayName: z.string(),
    billingEmail: z.string().nullable(),
    currency: z.string(),
    provider: identityBillingProviderSchema,
    taxId: z.string().nullable(),
    taxRateBps: z.number().int(),
    taxExempt: z.boolean(),
    address: z.record(z.string(), z.unknown()),
    metadata: z.record(z.string(), z.unknown()),
})
export const identityBillingAccountPatchSchema = z.object({
    displayName: z.string().optional(),
    billingEmail: z.string().nullable().optional(),
    currency: z.string().optional(),
    status: identityBillingAccountStatusSchema.optional(),
    providerCustomerId: z.string().nullable().optional(),
    taxId: z.string().nullable().optional(),
    taxRateBps: z.number().int().optional(),
    taxExempt: z.boolean().optional(),
    address: z.record(z.string(), z.unknown()).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
})
export const identityNewBillingSubscriptionSchema = z.object({
    organizationId: z.string(),
    billingAccountId: z.string(),
    planId: z.string(),
    status: identityBillingSubscriptionStatusSchema,
    provider: identityBillingProviderSchema,
    providerSubscriptionId: z.string().nullable(),
    quantity: z.number().int(),
    currentPeriodStart: z.coerce.date().nullable(),
    currentPeriodEnd: z.coerce.date().nullable(),
    cancelAtPeriodEnd: z.boolean(),
    canceledAt: z.coerce.date().nullable(),
    trialEndsAt: z.coerce.date().nullable(),
})
export const identityBillingSubscriptionPatchSchema = z.object({
    planId: z.string().optional(),
    status: identityBillingSubscriptionStatusSchema.optional(),
    provider: identityBillingProviderSchema.optional(),
    providerSubscriptionId: z.string().nullable().optional(),
    quantity: z.number().int().optional(),
    currentPeriodStart: z.coerce.date().nullable().optional(),
    currentPeriodEnd: z.coerce.date().nullable().optional(),
    cancelAtPeriodEnd: z.boolean().optional(),
    canceledAt: z.coerce.date().nullable().optional(),
    trialEndsAt: z.coerce.date().nullable().optional(),
})
export const identityNewBillingCheckoutSchema = z.object({
    billingAccountId: z.string(),
    planId: z.string(),
    provider: identityBillingProviderSchema,
    providerSessionId: z.string().nullable(),
    status: identityBillingCheckoutStatusSchema,
    url: z.string().nullable(),
    amountMinor: z.number().int().nullable(),
    currency: z.string(),
    idempotencyKey: z.string(),
    expiresAt: z.coerce.date().nullable(),
    metadata: z.record(z.string(), z.unknown()),
})
export const identityBillingCheckoutPatchSchema = z.object({
    providerSessionId: z.string().nullable().optional(),
    status: identityBillingCheckoutStatusSchema.optional(),
    url: z.string().nullable().optional(),
    amountMinor: z.number().int().nullable().optional(),
    expiresAt: z.coerce.date().nullable().optional(),
    completedAt: z.coerce.date().nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
})
export const identityNewBillingPaymentMethodSchema = z.object({
    billingAccountId: z.string(),
    provider: identityBillingProviderSchema,
    providerPaymentMethodId: z.string().nullable(),
    type: identityBillingPaymentMethodTypeSchema,
    brand: z.string().nullable(),
    last4: z.string().nullable(),
    expMonth: z.number().int().nullable(),
    expYear: z.number().int().nullable(),
    isDefault: z.boolean(),
})
export const identityBillingPaymentMethodPatchSchema = z.object({
    brand: z.string().nullable().optional(),
    last4: z.string().nullable().optional(),
    expMonth: z.number().int().nullable().optional(),
    expYear: z.number().int().nullable().optional(),
    isDefault: z.boolean().optional(),
})
export const identityNewBillingWebhookEventSchema = z.object({
    provider: z.literal('stripe'),
    providerEventId: z.string(),
    eventType: z.string(),
    payload: z.record(z.string(), z.unknown()),
})
export const identityBillingPaymentMethodsOutputSchema = z.object({
    methods: z.array(identityBillingPaymentMethodRowSchema),
})
export const identityBillingWebhookEventRecordedSchema = z.object({
    row: identityBillingWebhookEventRowSchema,
    inserted: z.boolean(),
})

export const identityPriceSheetStatusSchema = z.enum([
    'draft',
    'active',
    'archived',
])
export const identityBillingPlanIntervalSchema = z.enum(['month', 'year'])
export const identityBudgetScopeSchema = z.enum([
    'organization',
    'project',
    'cost_centre',
])
export const identityBudgetPeriodSchema = z.enum([
    'monthly',
    'quarterly',
    'annual',
])
export const identityBudgetAlertStatusSchema = z.enum([
    'recorded',
    'acknowledged',
])
export const identityPriceSheetRowSchema = z.object({
    id: z.string(),
    version: z.number().int(),
    name: z.string(),
    currency: z.string(),
    status: identityPriceSheetStatusSchema,
    effectiveFrom: z.coerce.date(),
    effectiveTo: z.coerce.date().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityPriceSheetRow = z.infer<typeof identityPriceSheetRowSchema>
export const identityPriceSheetRateRowSchema = z.object({
    id: z.string(),
    priceSheetId: z.string(),
    metric: identityBillingInvoiceMetricSchema,
    unit: z.string(),
    unitSize: z.number().int(),
    priceMinor: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityPriceSheetRateRow = z.infer<
    typeof identityPriceSheetRateRowSchema
>
export const identityCostCentreRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    name: z.string(),
    code: z.string(),
    description: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityCostCentreRow = z.infer<typeof identityCostCentreRowSchema>
export const identityCostCentreAssignmentRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    costCentreId: z.string(),
    projectId: z.string(),
    environment: z.string(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityCostCentreAssignmentRow = z.infer<
    typeof identityCostCentreAssignmentRowSchema
>
export const identityBudgetRowSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    name: z.string(),
    scope: identityBudgetScopeSchema,
    projectId: z.string().nullable(),
    costCentreId: z.string().nullable(),
    environment: z.string().nullable(),
    amountMinor: z.number().int(),
    currency: z.string(),
    period: identityBudgetPeriodSchema,
    thresholds: z.array(z.number().int()),
    notifyEmails: z.array(z.string()),
    enabled: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBudgetRow = z.infer<typeof identityBudgetRowSchema>
export const identityBudgetAlertRowSchema = z.object({
    id: z.string(),
    budgetId: z.string(),
    organizationId: z.string(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    thresholdPercent: z.number().int(),
    observedAmountMinor: z.number().int(),
    currency: z.string(),
    status: identityBudgetAlertStatusSchema,
    acknowledgedBy: z.string().nullable(),
    acknowledgedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})
export type IdentityBudgetAlertRow = z.infer<
    typeof identityBudgetAlertRowSchema
>
export const identityBillingPlanPriceRowSchema = z.object({
    id: z.string(),
    planId: z.string(),
    currency: z.string(),
    amountMinor: z.number().int(),
    interval: identityBillingPlanIntervalSchema,
    active: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})
export type IdentityBillingPlanPriceRow = z.infer<
    typeof identityBillingPlanPriceRowSchema
>
export const identityPriceSheetWithRatesSchema = z.object({
    sheet: identityPriceSheetRowSchema,
    rates: z.array(identityPriceSheetRateRowSchema),
})
export const identityPriceSheetListFilterSchema = z.object({
    status: identityPriceSheetStatusSchema.nullable(),
    currency: z.string().nullable(),
})
export const identityNewPriceSheetSchema = z.object({
    version: z.number().int(),
    name: z.string(),
    currency: z.string(),
    effectiveFrom: z.coerce.date(),
    effectiveTo: z.coerce.date().nullable(),
    createdBy: z.string().nullable(),
    rates: z.array(
        z.object({
            metric: identityBillingInvoiceMetricSchema,
            unit: z.string(),
            unitSize: z.number().int(),
            priceMinor: z.number().int(),
        })
    ),
})
export const identityPriceSheetPatchSchema = z.object({
    name: z.string().optional(),
    effectiveFrom: z.coerce.date().optional(),
    effectiveTo: z.coerce.date().nullable().optional(),
})
export const identityCostCentrePatchSchema = z.object({
    name: z.string().optional(),
    code: z.string().optional(),
    description: z.string().nullable().optional(),
})
export const identityNewBudgetSchema = z.object({
    name: z.string(),
    scope: identityBudgetScopeSchema,
    projectId: z.string().nullable(),
    costCentreId: z.string().nullable(),
    environment: z.string().nullable(),
    amountMinor: z.number().int(),
    currency: z.string(),
    period: identityBudgetPeriodSchema,
    thresholds: z.array(z.number().int()),
    notifyEmails: z.array(z.string()),
    enabled: z.boolean(),
})
export const identityBudgetPatchSchema = z.object({
    name: z.string().optional(),
    environment: z.string().nullable().optional(),
    amountMinor: z.number().int().optional(),
    currency: z.string().optional(),
    period: identityBudgetPeriodSchema.optional(),
    thresholds: z.array(z.number().int()).optional(),
    notifyEmails: z.array(z.string()).optional(),
    enabled: z.boolean().optional(),
})
export const identityNewBudgetAlertSchema = z.object({
    budgetId: z.string(),
    organizationId: z.string(),
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
    thresholdPercent: z.number().int(),
    observedAmountMinor: z.number().int(),
    currency: z.string(),
})
export const identityRecordedBudgetAlertSchema = z.object({
    row: identityBudgetAlertRowSchema,
    inserted: z.boolean(),
})
export const identityPriceSheetsOutputSchema = z.object({
    sheets: z.array(identityPriceSheetWithRatesSchema),
})
export const identityCostCentresOutputSchema = z.object({
    rows: z.array(identityCostCentreRowSchema),
})
export const identityCostCentreAssignmentsOutputSchema = z.object({
    rows: z.array(identityCostCentreAssignmentRowSchema),
})
export const identityBudgetsOutputSchema = z.object({
    rows: z.array(identityBudgetRowSchema),
})
export const identityBudgetAlertsOutputSchema = z.object({
    rows: z.array(identityBudgetAlertRowSchema),
})
export const identityBillingPlanPricesOutputSchema = z.object({
    rows: z.array(identityBillingPlanPriceRowSchema),
})
export const identityBillingPlanVersionOutputSchema = z.object({
    version: z.number().int(),
})

const routeListOps = standard.zod(
    identityNotificationRoutesOutputSchema,
    'identityNotificationRouteList'
)
export const identityNotificationRouteListContract = routeListOps
    .create()
    .path('/notification-routes/list')
    .input((b) => b.body(z.object({})))
    .output(identityNotificationRoutesOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeFindOps = standard.zod(
    identityNotificationRouteRowSchema,
    'identityNotificationRouteFind'
)
export const identityNotificationRouteFindContract = routeFindOps
    .create()
    .path('/notification-routes/find')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(identityNotificationRouteRowSchema.nullable())
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeCreateOps = standard.zod(
    identityNotificationRouteRowSchema,
    'identityNotificationRouteCreate'
)
export const identityNotificationRouteCreateContract = routeCreateOps
    .create()
    .path('/notification-routes/create')
    .input((b) => b.body(identityNotificationRouteWriteSchema))
    .output(identityNotificationRouteRowSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeUpdateOps = standard.zod(
    identityNotificationRouteRowSchema,
    'identityNotificationRouteUpdate'
)
export const identityNotificationRouteUpdateContract = routeUpdateOps
    .create()
    .path('/notification-routes/update')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                patch: identityNotificationRoutePatchSchema,
            })
        )
    )
    .output(identityNotificationRouteRowSchema.nullable())
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeDeleteOps = standard.zod(
    identityNotificationRouteDeleteOutputSchema,
    'identityNotificationRouteDelete'
)
export const identityNotificationRouteDeleteContract = routeDeleteOps
    .create()
    .path('/notification-routes/delete')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(identityNotificationRouteDeleteOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeRulesListOps = standard.zod(
    identityNotificationRouteAlertRulesOutputSchema,
    'identityNotificationRouteRulesList'
)
export const identityNotificationRouteRulesListContract = routeRulesListOps
    .create()
    .path('/notification-routes/rules/list')
    .input((b) => b.body(z.object({ routeId: z.string().min(1) })))
    .output(identityNotificationRouteAlertRulesOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeRulesReplaceOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteRulesReplace'
)
export const identityNotificationRouteRulesReplaceContract =
    routeRulesReplaceOps
        .create()
        .path('/notification-routes/rules/replace')
        .input((b) =>
            b.body(
                z.object({
                    routeId: z.string().min(1),
                    links: z.array(identityNotificationRouteRuleLinkSchema),
                })
            )
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeBindingSetOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteBindingSet'
)
export const identityNotificationRouteBindingSetContract = routeBindingSetOps
    .create()
    .path('/notification-routes/escalation-bindings/set')
    .input((b) =>
        b.body(
            z.object({
                ruleId: z.string().min(1),
                escalationPolicyId: z.string().min(1),
                at: z.coerce.date(),
            })
        )
    )
    .output(identityNotificationRouteOkOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeBindingsDeleteOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteBindingsDelete'
)
export const identityNotificationRouteBindingsDeleteContract =
    routeBindingsDeleteOps
        .create()
        .path('/notification-routes/escalation-bindings/delete')
        .input((b) => b.body(z.object({ ruleIds: z.array(z.string()) })))
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeAckCreateOps = standard.zod(
    identityNotificationRouteAckRowSchema,
    'identityNotificationRouteAckCreate'
)
export const identityNotificationRouteAckCreateContract = routeAckCreateOps
    .create()
    .path('/notification-routes/acks/create')
    .input((b) => b.body(identityNotificationRouteAckWriteSchema))
    .output(identityNotificationRouteAckRowSchema.nullable())
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeAcksPendingOps = standard.zod(
    identityNotificationRouteAcksOutputSchema,
    'identityNotificationRouteAcksPending'
)
export const identityNotificationRouteAcksPendingContract = routeAcksPendingOps
    .create()
    .path('/notification-routes/acks/pending')
    .input((b) => b.body(z.object({ limit: z.number().int().positive() })))
    .output(identityNotificationRouteAcksOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeAckFindOps = standard.zod(
    identityNotificationRouteAckViewRowSchema,
    'identityNotificationRouteAckFind'
)
export const identityNotificationRouteAckFindContract = routeAckFindOps
    .create()
    .path('/notification-routes/acks/find')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(identityNotificationRouteAckViewRowSchema.nullable())
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeAckAcknowledgeOps = standard.zod(
    identityNotificationRouteAckViewRowSchema,
    'identityNotificationRouteAckAcknowledge'
)
export const identityNotificationRouteAckAcknowledgeContract =
    routeAckAcknowledgeOps
        .create()
        .path('/notification-routes/acks/acknowledge')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    acknowledgedBy: z.string(),
                    at: z.coerce.date(),
                })
            )
        )
        .output(identityNotificationRouteAckViewRowSchema.nullable())
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeAcksCancelOps = standard.zod(
    identityNotificationRouteCancelOutputSchema,
    'identityNotificationRouteAcksCancel'
)
export const identityNotificationRouteAcksCancelContract = routeAcksCancelOps
    .create()
    .path('/notification-routes/acks/cancel')
    .input((b) =>
        b.body(
            z.object({
                resourceKey: z.string().min(1),
                at: z.coerce.date(),
            })
        )
    )
    .output(identityNotificationRouteCancelOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeDigestCreateOps = standard.zod(
    identityNotificationRouteDigestRowSchema,
    'identityNotificationRouteDigestCreate'
)
export const identityNotificationRouteDigestCreateContract =
    routeDigestCreateOps
        .create()
        .path('/notification-routes/digests/create')
        .input((b) => b.body(identityNotificationRouteDigestWriteSchema))
        .output(identityNotificationRouteDigestRowSchema.nullable())
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeDigestsListOps = standard.zod(
    identityNotificationRouteDigestsOutputSchema,
    'identityNotificationRouteDigestsList'
)
export const identityNotificationRouteDigestsListContract = routeDigestsListOps
    .create()
    .path('/notification-routes/digests/list')
    .input((b) => b.body(z.object({ limit: z.number().int().positive() })))
    .output(identityNotificationRouteDigestsOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeDigestsDueOps = standard.zod(
    identityNotificationRouteDigestsOutputSchema,
    'identityNotificationRouteDigestsDue'
)
export const identityNotificationRouteDigestsDueContract = routeDigestsDueOps
    .create()
    .path('/notification-routes/digests/due')
    .input((b) =>
        b.body(
            z.object({
                routeId: z.string().nullable(),
                at: z.coerce.date(),
                limit: z.number().int().positive(),
            })
        )
    )
    .output(identityNotificationRouteDigestsOutputSchema)
    .tags('Notifications')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const routeDigestFlushedOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteDigestFlushed'
)
export const identityNotificationRouteDigestFlushedContract =
    routeDigestFlushedOps
        .create()
        .path('/notification-routes/digests/flushed')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    at: z.coerce.date(),
                })
            )
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeDigestFailedOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteDigestFailed'
)
export const identityNotificationRouteDigestFailedContract =
    routeDigestFailedOps
        .create()
        .path('/notification-routes/digests/failed')
        .input((b) =>
            b.body(z.object({ id: z.string().min(1), reason: z.string() }))
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeDigestNotConfiguredOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteDigestNotConfigured'
)
export const identityNotificationRouteDigestNotConfiguredContract =
    routeDigestNotConfiguredOps
        .create()
        .path('/notification-routes/digests/not-configured')
        .input((b) =>
            b.body(z.object({ id: z.string().min(1), reason: z.string() }))
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const routeDigestSuppressedOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityNotificationRouteDigestSuppressed'
)
export const identityNotificationRouteDigestSuppressedContract =
    routeDigestSuppressedOps
        .create()
        .path('/notification-routes/digests/suppressed')
        .input((b) =>
            b.body(z.object({ id: z.string().min(1), reason: z.string() }))
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertRuleEscalationBindingsListOps = standard.zod(
    identityAlertRuleEscalationBindingsOutputSchema,
    'identityAlertRuleEscalationBindingsList'
)
export const identityAlertRuleEscalationBindingsListContract =
    alertRuleEscalationBindingsListOps
        .create()
        .path('/alert-rule-escalation-bindings/list')
        .input((b) => b.body(z.object({})))
        .output(identityAlertRuleEscalationBindingsOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertRuleEscalationBindingSetOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityAlertRuleEscalationBindingSet'
)
export const identityAlertRuleEscalationBindingSetContract =
    alertRuleEscalationBindingSetOps
        .create()
        .path('/alert-rule-escalation-bindings/set')
        .input((b) => b.body(identityAlertRuleEscalationBindingSetInputSchema))
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsConnectionsListOps = standard.zod(
    identityChatopsConnectionsOutputSchema,
    'identityChatopsConnectionsList'
)
export const identityChatopsConnectionsListContract = chatopsConnectionsListOps
    .create()
    .path('/chatops/connections/list')
    .input((b) => b.body(z.object({ organizationId: z.string() })))
    .output(identityChatopsConnectionsOutputSchema)
    .tags('ChatOps')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const chatopsConnectionFindOps = standard.zod(
    identityChatopsConnectionRowSchema,
    'identityChatopsConnectionFind'
)
export const identityChatopsConnectionFindContract = chatopsConnectionFindOps
    .create()
    .path('/chatops/connections/find')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                organizationId: z.string(),
            })
        )
    )
    .output(identityChatopsConnectionRowSchema.nullable())
    .tags('ChatOps')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const chatopsConnectionFindByProviderWorkspaceOps = standard.zod(
    identityChatopsConnectionRowSchema,
    'identityChatopsConnectionFindByProviderWorkspace'
)
export const identityChatopsConnectionFindByProviderWorkspaceContract =
    chatopsConnectionFindByProviderWorkspaceOps
        .create()
        .path('/chatops/connections/find-by-provider-workspace')
        .input((b) =>
            b.body(
                z.object({
                    provider: identityChatopsProviderSchema,
                    workspaceId: z.string(),
                    preferredOrganizationId: z.string(),
                })
            )
        )
        .output(identityChatopsConnectionRowSchema.nullable())
        .tags('ChatOps')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsConnectionCreateOps = standard.zod(
    identityChatopsConnectionRowSchema,
    'identityChatopsConnectionCreate'
)
export const identityChatopsConnectionCreateContract =
    chatopsConnectionCreateOps
        .create()
        .path('/chatops/connections/create')
        .input((b) => b.body(identityChatopsConnectionWriteSchema))
        .output(identityChatopsConnectionRowSchema)
        .tags('ChatOps')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsConnectionUpdateOps = standard.zod(
    identityChatopsConnectionRowSchema,
    'identityChatopsConnectionUpdate'
)
export const identityChatopsConnectionUpdateContract =
    chatopsConnectionUpdateOps
        .create()
        .path('/chatops/connections/update')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    organizationId: z.string(),
                    patch: identityChatopsConnectionPatchSchema,
                })
            )
        )
        .output(identityChatopsConnectionRowSchema.nullable())
        .tags('ChatOps')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsInvocationCreateOps = standard.zod(
    identityChatopsInvocationRowSchema,
    'identityChatopsInvocationCreate'
)
export const identityChatopsInvocationCreateContract =
    chatopsInvocationCreateOps
        .create()
        .path('/chatops/invocations/create')
        .input((b) => b.body(identityChatopsInvocationWriteSchema))
        .output(identityChatopsInvocationRowSchema)
        .tags('ChatOps')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsInvocationFindByEventOps = standard.zod(
    identityChatopsInvocationRowSchema,
    'identityChatopsInvocationFindByEvent'
)
export const identityChatopsInvocationFindByEventContract =
    chatopsInvocationFindByEventOps
        .create()
        .path('/chatops/invocations/find-by-event')
        .input((b) =>
            b.body(
                z.object({
                    connectionId: z.string().min(1),
                    providerEventId: z.string(),
                })
            )
        )
        .output(identityChatopsInvocationRowSchema.nullable())
        .tags('ChatOps')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsInvocationUpdateOps = standard.zod(
    identityChatopsInvocationRowSchema,
    'identityChatopsInvocationUpdate'
)
export const identityChatopsInvocationUpdateContract =
    chatopsInvocationUpdateOps
        .create()
        .path('/chatops/invocations/update')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    patch: identityChatopsInvocationPatchSchema,
                })
            )
        )
        .output(identityChatopsInvocationRowSchema.nullable())
        .tags('ChatOps')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const chatopsInvocationsListOps = standard.zod(
    identityChatopsInvocationsOutputSchema,
    'identityChatopsInvocationsList'
)
export const identityChatopsInvocationsListContract = chatopsInvocationsListOps
    .create()
    .path('/chatops/invocations/list')
    .input((b) =>
        b.body(
            z.object({
                connectionId: z.string().nullable(),
                limit: z.number().int().positive(),
            })
        )
    )
    .output(identityChatopsInvocationsOutputSchema)
    .tags('ChatOps')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const alertRuleConditionsListOps = standard.zod(
    identityAlertRuleConditionsOutputSchema,
    'identityAlertRuleConditionsList'
)
export const identityAlertRuleConditionsListContract =
    alertRuleConditionsListOps
        .create()
        .path('/alert-rule-conditions/list')
        .input((b) => b.body(z.object({})))
        .output(identityAlertRuleConditionsOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertRuleConditionsListForOps = standard.zod(
    identityAlertRuleConditionsOutputSchema,
    'identityAlertRuleConditionsListFor'
)
export const identityAlertRuleConditionsListForContract =
    alertRuleConditionsListForOps
        .create()
        .path('/alert-rule-conditions/list-for')
        .input((b) => b.body(z.object({ ruleId: z.string().min(1) })))
        .output(identityAlertRuleConditionsOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertRuleConditionsReplaceOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityAlertRuleConditionsReplace'
)
export const identityAlertRuleConditionsReplaceContract =
    alertRuleConditionsReplaceOps
        .create()
        .path('/alert-rule-conditions/replace')
        .input((b) =>
            b.body(
                z.object({
                    ruleId: z.string().min(1),
                    conditions: z.array(identityAlertRuleConditionWriteSchema),
                })
            )
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertRuleConditionStatesListOps = standard.zod(
    identityAlertRuleConditionStatesOutputSchema,
    'identityAlertRuleConditionStatesList'
)
export const identityAlertRuleConditionStatesListContract =
    alertRuleConditionStatesListOps
        .create()
        .path('/alert-rule-condition-states/list')
        .input((b) =>
            b.body(z.object({ ruleIds: z.array(z.string()).nullable() }))
        )
        .output(identityAlertRuleConditionStatesOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertRuleConditionStatesReconcileOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityAlertRuleConditionStatesReconcile'
)
export const identityAlertRuleConditionStatesReconcileContract =
    alertRuleConditionStatesReconcileOps
        .create()
        .path('/alert-rule-condition-states/reconcile')
        .input((b) =>
            b.body(
                z.object({
                    ruleIds: z.array(z.string()),
                    active: z.array(
                        identityAlertRuleConditionObservationSchema
                    ),
                })
            )
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertEvaluatorStateReadOps = standard.zod(
    identityAlertEvaluatorStateRowSchema,
    'identityAlertEvaluatorStateRead'
)
export const identityAlertEvaluatorStateReadContract =
    alertEvaluatorStateReadOps
        .create()
        .path('/alert-evaluator/state')
        .input((b) => b.body(z.object({})))
        .output(identityAlertEvaluatorStateRowSchema.nullable())
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertEvaluatorLeaseClaimOutputSchema = z.object({
    claimed: z.boolean(),
})
const alertEvaluatorLeaseClaimOps = standard.zod(
    alertEvaluatorLeaseClaimOutputSchema,
    'identityAlertEvaluatorLeaseClaim'
)
export const identityAlertEvaluatorLeaseClaimContract =
    alertEvaluatorLeaseClaimOps
        .create()
        .path('/alert-evaluator/claim')
        .input((b) =>
            b.body(
                z.object({
                    owner: z.string(),
                    ttlMs: z.number().int().positive(),
                })
            )
        )
        .output(alertEvaluatorLeaseClaimOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const alertEvaluatorRunFinishOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityAlertEvaluatorRunFinish'
)
export const identityAlertEvaluatorRunFinishContract =
    alertEvaluatorRunFinishOps
        .create()
        .path('/alert-evaluator/finish')
        .input((b) => b.body(identityAlertEvaluatorRunResultSchema))
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Notifications')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageFindPublishedOps = standard.zod(
    identityStatusPagePublishedOutputSchema,
    'identityStatusPageFindPublished'
)
export const identityStatusPageFindPublishedContract =
    statusPageFindPublishedOps
        .create()
        .path('/status-pages/find-published')
        .input((b) => b.body(z.object({ slug: z.string() })))
        .output(identityStatusPagePublishedOutputSchema.nullable())
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageFindByRootOps = standard.zod(
    identityStatusPageRowSchema,
    'identityStatusPageFindByRootGroupId'
)
export const identityStatusPageFindByRootGroupIdContract =
    statusPageFindByRootOps
        .create()
        .path('/status-pages/find-by-root-group')
        .input((b) => b.body(z.object({ rootGroupId: z.string().min(1) })))
        .output(identityStatusPageRowSchema.nullable())
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageEnsureForRootOps = standard.zod(
    identityStatusPageRowSchema,
    'identityStatusPageEnsureForRoot'
)
export const identityStatusPageEnsureForRootContract =
    statusPageEnsureForRootOps
        .create()
        .path('/status-pages/ensure-for-root')
        .input((b) => b.body(identityStatusPageEnsureForRootInputSchema))
        .output(identityStatusPageRowSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageOpenIncidentsOps = standard.zod(
    identityStatusPageIncidentsOutputSchema,
    'identityStatusPageOpenIncidentsList'
)
export const identityStatusPageOpenIncidentsListContract =
    statusPageOpenIncidentsOps
        .create()
        .path('/status-pages/incidents/open')
        .input((b) => b.body(z.object({ statusPageId: z.string().min(1) })))
        .output(identityStatusPageIncidentsOutputSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageIncidentsListOps = standard.zod(
    identityStatusPageIncidentsWithUpdatesOutputSchema,
    'identityStatusPageIncidentsList'
)
export const identityStatusPageIncidentsListContract =
    statusPageIncidentsListOps
        .create()
        .path('/status-pages/incidents/list')
        .input((b) => b.body(z.object({ statusPageId: z.string().min(1) })))
        .output(identityStatusPageIncidentsWithUpdatesOutputSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageIncidentCreateOps = standard.zod(
    identityStatusPageIncidentRowSchema,
    'identityStatusPageIncidentCreate'
)
export const identityStatusPageIncidentCreateContract =
    statusPageIncidentCreateOps
        .create()
        .path('/status-pages/incidents/create')
        .input((b) => b.body(identityStatusPageIncidentWriteSchema))
        .output(identityStatusPageIncidentRowSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageIncidentFindByIdOps = standard.zod(
    identityStatusPageIncidentRowSchema,
    'identityStatusPageIncidentFindById'
)
export const identityStatusPageIncidentFindByIdContract =
    statusPageIncidentFindByIdOps
        .create()
        .path('/status-pages/incidents/find-by-id')
        .input((b) => b.body(z.object({ id: z.string().min(1) })))
        .output(identityStatusPageIncidentRowSchema.nullable())
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageIncidentFindByKeyOps = standard.zod(
    identityStatusPageIncidentRowSchema,
    'identityStatusPageIncidentFindByKey'
)
export const identityStatusPageIncidentFindByKeyContract =
    statusPageIncidentFindByKeyOps
        .create()
        .path('/status-pages/incidents/find-by-key')
        .input((b) =>
            b.body(
                z.object({
                    statusPageId: z.string().min(1),
                    incidentKey: z.string(),
                })
            )
        )
        .output(identityStatusPageIncidentRowSchema.nullable())
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageIncidentUpdateCreateOps = standard.zod(
    identityStatusPageIncidentUpdateRowSchema,
    'identityStatusPageIncidentUpdateCreate'
)
export const identityStatusPageIncidentUpdateCreateContract =
    statusPageIncidentUpdateCreateOps
        .create()
        .path('/status-pages/incidents/updates/create')
        .input((b) => b.body(identityStatusPageIncidentUpdateWriteSchema))
        .output(identityStatusPageIncidentUpdateRowSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageIncidentUpdatesListOps = standard.zod(
    identityStatusPageIncidentUpdatesOutputSchema,
    'identityStatusPageIncidentUpdatesList'
)
export const identityStatusPageIncidentUpdatesListContract =
    statusPageIncidentUpdatesListOps
        .create()
        .path('/status-pages/incidents/updates/list')
        .input((b) => b.body(z.object({ statusPageId: z.string().min(1) })))
        .output(identityStatusPageIncidentUpdatesOutputSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageSubscriberCreateOps = standard.zod(
    identityStatusPageSubscriberRowSchema,
    'identityStatusPageSubscriberCreate'
)
export const identityStatusPageSubscriberCreateContract =
    statusPageSubscriberCreateOps
        .create()
        .path('/status-pages/subscribers/create')
        .input((b) => b.body(identityStatusPageSubscriberWriteSchema))
        .output(identityStatusPageSubscriberRowSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageSubscriberFindByConfirmOps = standard.zod(
    identityStatusPageSubscriberRowSchema,
    'identityStatusPageSubscriberFindByConfirmHash'
)
export const identityStatusPageSubscriberFindByConfirmHashContract =
    statusPageSubscriberFindByConfirmOps
        .create()
        .path('/status-pages/subscribers/find-by-confirm-hash')
        .input((b) => b.body(z.object({ confirmTokenHash: z.string() })))
        .output(identityStatusPageSubscriberRowSchema.nullable())
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageSubscriberFindByUnsubscribeOps = standard.zod(
    identityStatusPageSubscriberRowSchema,
    'identityStatusPageSubscriberFindByUnsubscribeHash'
)
export const identityStatusPageSubscriberFindByUnsubscribeHashContract =
    statusPageSubscriberFindByUnsubscribeOps
        .create()
        .path('/status-pages/subscribers/find-by-unsubscribe-hash')
        .input((b) => b.body(z.object({ unsubscribeTokenHash: z.string() })))
        .output(identityStatusPageSubscriberRowSchema.nullable())
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageSubscriberStatusOps = standard.zod(
    identityStatusPageSubscriberRowSchema,
    'identityStatusPageSubscriberSetStatus'
)
export const identityStatusPageSubscriberSetStatusContract =
    statusPageSubscriberStatusOps
        .create()
        .path('/status-pages/subscribers/set-status')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    patch: identityStatusPageSubscriberPatchSchema,
                })
            )
        )
        .output(identityStatusPageSubscriberRowSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageConfirmedSubscribersOps = standard.zod(
    identityStatusPageSubscribersOutputSchema,
    'identityStatusPageConfirmedSubscribersList'
)
export const identityStatusPageConfirmedSubscribersListContract =
    statusPageConfirmedSubscribersOps
        .create()
        .path('/status-pages/subscribers/confirmed')
        .input((b) => b.body(z.object({ statusPageId: z.string().min(1) })))
        .output(identityStatusPageSubscribersOutputSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageDeliveryRecordOps = standard.zod(
    identityStatusPageDeliveryRowSchema,
    'identityStatusPageDeliveryRecord'
)
export const identityStatusPageDeliveryRecordContract =
    statusPageDeliveryRecordOps
        .create()
        .path('/status-pages/deliveries/record')
        .input((b) => b.body(identityStatusPageDeliveryWriteSchema))
        .output(identityStatusPageDeliveryRowSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const statusPageDeliveryCountOps = standard.zod(
    identityStatusPageDeliveryCountOutputSchema,
    'identityStatusPageDeliveryCount'
)
export const identityStatusPageDeliveryCountContract =
    statusPageDeliveryCountOps
        .create()
        .path('/status-pages/deliveries/count')
        .input((b) =>
            b.body(
                z.object({
                    subscriberId: z.string().min(1),
                    incidentUpdateId: z.string().nullable(),
                })
            )
        )
        .output(identityStatusPageDeliveryCountOutputSchema)
        .tags('Status pages')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const metricSamplesInsertOps = standard.zod(
    identityMetricSamplesInsertOutputSchema,
    'identityMetricSamplesInsert'
)
export const identityMetricSamplesInsertContract = metricSamplesInsertOps
    .create()
    .path('/metrics/samples/insert')
    .input((b) =>
        b.body(
            z.object({
                samples: z.array(identityMetricSampleWriteSchema),
            })
        )
    )
    .output(identityMetricSamplesInsertOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricRawSeriesOps = standard.zod(
    identityMetricSeriesOutputSchema,
    'identityMetricRawSeriesQuery'
)
export const identityMetricRawSeriesQueryContract = metricRawSeriesOps
    .create()
    .path('/metrics/series/raw')
    .input((b) => b.body(identityMetricSeriesQuerySchema))
    .output(identityMetricSeriesOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricRollupSeriesOps = standard.zod(
    identityMetricSeriesOutputSchema,
    'identityMetricRollupSeriesQuery'
)
export const identityMetricRollupSeriesQueryContract = metricRollupSeriesOps
    .create()
    .path('/metrics/series/rollup')
    .input((b) => b.body(identityMetricSeriesQuerySchema))
    .output(identityMetricSeriesOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricTimestampOps = (name: string, path: `/${string}`) => {
    const ops = standard.zod(identityMetricTimestampOutputSchema, name)
    return ops
        .create()
        .path(path)
        .input((b) => b.body(z.object({})))
        .output(identityMetricTimestampOutputSchema)
        .tags('Metrics')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
}
export const identityMetricOldestSampleContract = metricTimestampOps(
    'identityMetricOldestSample',
    '/metrics/samples/oldest'
)
export const identityMetricNewestSampleContract = metricTimestampOps(
    'identityMetricNewestSample',
    '/metrics/samples/newest'
)
export const identityMetricOldestRollupContract = metricTimestampOps(
    'identityMetricOldestRollup',
    '/metrics/rollups/oldest'
)

const metricCatalogOps = standard.zod(
    identityMetricCatalogOutputSchema,
    'identityMetricCatalogList'
)
export const identityMetricCatalogListContract = metricCatalogOps
    .create()
    .path('/metrics/catalog')
    .input((b) => b.body(z.object({})))
    .output(identityMetricCatalogOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricRollupsUpsertOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityMetricRollupsUpsert'
)
export const identityMetricRollupsUpsertContract = metricRollupsUpsertOps
    .create()
    .path('/metrics/rollups/upsert')
    .input((b) => b.body(identityMetricRollupWindowSchema))
    .output(identityNotificationRouteOkOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricPruneOps = (name: string, path: `/${string}`) => {
    const ops = standard.zod(identityNotificationRouteOkOutputSchema, name)
    return ops
        .create()
        .path(path)
        .input((b) => b.body(z.object({ before: z.coerce.date() })))
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Metrics')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()
}
export const identityMetricSamplesPruneContract = metricPruneOps(
    'identityMetricSamplesPrune',
    '/metrics/samples/prune'
)
export const identityMetricRollupsPruneContract = metricPruneOps(
    'identityMetricRollupsPrune',
    '/metrics/rollups/prune'
)

const metricIngestStateOps = standard.zod(
    identityMetricIngestStateOutputSchema,
    'identityMetricIngestStateRead'
)
export const identityMetricIngestStateReadContract = metricIngestStateOps
    .create()
    .path('/metrics/ingest/state')
    .input((b) => b.body(z.object({})))
    .output(identityMetricIngestStateOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricIngestClaimOps = standard.zod(
    identityMetricIngestClaimOutputSchema,
    'identityMetricIngestClaim'
)
export const identityMetricIngestClaimContract = metricIngestClaimOps
    .create()
    .path('/metrics/ingest/claim')
    .input((b) =>
        b.body(
            z.object({
                owner: z.string(),
                ttlMs: z.number().int().positive(),
            })
        )
    )
    .output(identityMetricIngestClaimOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricIngestFinishOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityMetricIngestFinish'
)
export const identityMetricIngestFinishContract = metricIngestFinishOps
    .create()
    .path('/metrics/ingest/finish')
    .input((b) => b.body(identityMetricFinishIngestSchema))
    .output(identityNotificationRouteOkOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const evaluatorMetricsOps = standard.zod(
    identityEvaluatorReadingsOutputSchema,
    'identityEvaluatorMetricsRead'
)
export const identityEvaluatorMetricsReadContract = evaluatorMetricsOps
    .create()
    .path('/metrics/evaluator/read')
    .input((b) => b.body(identityEvaluatorReadInputSchema))
    .output(identityEvaluatorReadingsOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricDashboardsListOps = standard.zod(
    identityMetricDashboardsOutputSchema,
    'identityMetricDashboardsList'
)
export const identityMetricDashboardsListContract = metricDashboardsListOps
    .create()
    .path('/metrics/dashboards/list')
    .input((b) => b.body(z.object({})))
    .output(identityMetricDashboardsOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricDashboardCreateOps = standard.zod(
    identityDashboardRowSchema,
    'identityMetricDashboardCreate'
)
export const identityMetricDashboardCreateContract = metricDashboardCreateOps
    .create()
    .path('/metrics/dashboards/create')
    .input((b) =>
        b.body(
            z.object({
                input: identityDashboardContentInputSchema,
                panels: z.array(identityDashboardPanelWriteSchema),
            })
        )
    )
    .output(identityDashboardRowSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricDashboardUpdateOps = standard.zod(
    identityDashboardRowSchema,
    'identityMetricDashboardUpdate'
)
export const identityMetricDashboardUpdateContract = metricDashboardUpdateOps
    .create()
    .path('/metrics/dashboards/update')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                input: identityDashboardPatchSchema,
                panels: z.array(identityDashboardPanelWriteSchema).nullable(),
            })
        )
    )
    .output(identityDashboardRowSchema.nullable())
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const metricDashboardDeleteOps = standard.zod(
    identityNotificationRouteDeleteOutputSchema,
    'identityMetricDashboardDelete'
)
export const identityMetricDashboardDeleteContract = metricDashboardDeleteOps
    .create()
    .path('/metrics/dashboards/delete')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(identityNotificationRouteDeleteOutputSchema)
    .tags('Metrics')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingInvoiceListOps = standard.zod(
    identityBillingInvoicePageSchema,
    'identityBillingInvoiceList'
)
export const identityBillingInvoiceListContract = billingInvoiceListOps
    .create()
    .path('/billing/invoices/list')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                filter: identityBillingInvoiceListFilterSchema,
            })
        )
    )
    .output(identityBillingInvoicePageSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingInvoiceFindOps = standard.zod(
    identityBillingInvoiceRowSchema,
    'identityBillingInvoiceFind'
)
export const identityBillingInvoiceFindContract = billingInvoiceFindOps
    .create()
    .path('/billing/invoices/find')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                organizationId: z.string().min(1),
            })
        )
    )
    .output(identityBillingInvoiceRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingInvoiceFindLiveOps = standard.zod(
    identityBillingInvoiceRowSchema,
    'identityBillingInvoiceFindLiveForPeriod'
)
export const identityBillingInvoiceFindLiveForPeriodContract =
    billingInvoiceFindLiveOps
        .create()
        .path('/billing/invoices/find-live')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    billingAccountId: z.string().min(1),
                    periodStart: z.coerce.date(),
                    periodEnd: z.coerce.date(),
                })
            )
        )
        .output(identityBillingInvoiceRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingInvoiceFindByProviderOps = standard.zod(
    identityBillingInvoiceRowSchema,
    'identityBillingInvoiceFindByProviderId'
)
export const identityBillingInvoiceFindByProviderIdContract =
    billingInvoiceFindByProviderOps
        .create()
        .path('/billing/invoices/find-by-provider')
        .input((b) =>
            b.body(z.object({ providerInvoiceId: z.string().min(1) }))
        )
        .output(identityBillingInvoiceRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingInvoiceInsertOps = standard.zod(
    identityBillingInvoiceRowSchema,
    'identityBillingInvoiceInsertWithLines'
)
export const identityBillingInvoiceInsertWithLinesContract =
    billingInvoiceInsertOps
        .create()
        .path('/billing/invoices/insert-with-lines')
        .input((b) =>
            b.body(
                z.object({
                    invoice: identityNewBillingInvoiceSchema,
                    lines: z.array(identityNewBillingInvoiceLineSchema),
                    actor: identityBillingInvoiceActorSchema,
                    reason: z.string(),
                })
            )
        )
        .output(identityBillingInvoiceRowSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingInvoiceUpdateOps = standard.zod(
    identityBillingInvoiceRowSchema,
    'identityBillingInvoiceUpdate'
)
export const identityBillingInvoiceUpdateContract = billingInvoiceUpdateOps
    .create()
    .path('/billing/invoices/update')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                patch: identityBillingInvoicePatchSchema,
            })
        )
    )
    .output(identityBillingInvoiceRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingInvoiceLinesOps = standard.zod(
    identityBillingInvoiceLinesOutputSchema,
    'identityBillingInvoiceLinesList'
)
export const identityBillingInvoiceLinesListContract = billingInvoiceLinesOps
    .create()
    .path('/billing/invoices/lines')
    .input((b) => b.body(z.object({ invoiceId: z.string().min(1) })))
    .output(identityBillingInvoiceLinesOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingInvoiceEventsOps = standard.zod(
    identityBillingInvoiceEventsOutputSchema,
    'identityBillingInvoiceEventsList'
)
export const identityBillingInvoiceEventsListContract = billingInvoiceEventsOps
    .create()
    .path('/billing/invoices/events')
    .input((b) => b.body(z.object({ invoiceId: z.string().min(1) })))
    .output(identityBillingInvoiceEventsOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingInvoiceEventInsertOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityBillingInvoiceEventInsert'
)
export const identityBillingInvoiceEventInsertContract =
    billingInvoiceEventInsertOps
        .create()
        .path('/billing/invoices/events/insert')
        .input((b) =>
            b.body(
                z.object({
                    invoiceId: z.string().min(1),
                    fromStatus: identityBillingInvoiceStatusSchema.nullable(),
                    toStatus: identityBillingInvoiceStatusSchema,
                    actor: identityBillingInvoiceActorSchema,
                    reason: z.string().nullable(),
                })
            )
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingDunningListOps = standard.zod(
    identityBillingDunningListOutputSchema,
    'identityBillingDunningList'
)
export const identityBillingDunningListContract = billingDunningListOps
    .create()
    .path('/billing/dunning/list')
    .input((b) => b.body(z.object({ invoiceId: z.string().min(1) })))
    .output(identityBillingDunningListOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingDunningNextNumberOps = standard.zod(
    identityBillingDunningNumberOutputSchema,
    'identityBillingDunningNextNumber'
)
export const identityBillingDunningNextNumberContract =
    billingDunningNextNumberOps
        .create()
        .path('/billing/dunning/next-number')
        .input((b) => b.body(z.object({ invoiceId: z.string().min(1) })))
        .output(identityBillingDunningNumberOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingDunningInsertOps = standard.zod(
    identityBillingDunningAttemptRowSchema,
    'identityBillingDunningInsert'
)
export const identityBillingDunningInsertContract = billingDunningInsertOps
    .create()
    .path('/billing/dunning/insert')
    .input((b) => b.body(identityNewBillingDunningAttemptSchema))
    .output(identityBillingDunningAttemptRowSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingDunningUpdateOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityBillingDunningUpdate'
)
export const identityBillingDunningUpdateContract = billingDunningUpdateOps
    .create()
    .path('/billing/dunning/update')
    .input((b) =>
        b.body(
            z.object({
                invoiceId: z.string().min(1),
                fromStatuses: z.array(identityBillingDunningStatusSchema),
                patch: identityBillingDunningPatchSchema,
            })
        )
    )
    .output(identityNotificationRouteOkOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingAccountFindOps = standard.zod(
    identityBillingAccountRowSchema,
    'identityBillingAccountFind'
)
export const identityBillingAccountFindContract = billingAccountFindOps
    .create()
    .path('/billing/account/find')
    .input((b) => b.body(z.object({ organizationId: z.string().min(1) })))
    .output(identityBillingAccountRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingAccountFindByIdOps = standard.zod(
    identityBillingAccountRowSchema,
    'identityBillingAccountFindById'
)
export const identityBillingAccountFindByIdContract = billingAccountFindByIdOps
    .create()
    .path('/billing/account/find-by-id')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(identityBillingAccountRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingAccountFindByCustomerOps = standard.zod(
    identityBillingAccountRowSchema,
    'identityBillingAccountFindByProviderCustomerId'
)
export const identityBillingAccountFindByProviderCustomerIdContract =
    billingAccountFindByCustomerOps
        .create()
        .path('/billing/account/find-by-provider-customer')
        .input((b) =>
            b.body(
                z.object({
                    provider: identityBillingProviderSchema,
                    customerId: z.string(),
                })
            )
        )
        .output(identityBillingAccountRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingAccountInsertOps = standard.zod(
    identityBillingAccountRowSchema,
    'identityBillingAccountInsert'
)
export const identityBillingAccountInsertContract = billingAccountInsertOps
    .create()
    .path('/billing/account/insert')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                input: identityNewBillingAccountSchema,
            })
        )
    )
    .output(identityBillingAccountRowSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingAccountUpdateOps = standard.zod(
    identityBillingAccountRowSchema,
    'identityBillingAccountUpdate'
)
export const identityBillingAccountUpdateContract = billingAccountUpdateOps
    .create()
    .path('/billing/account/update')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                organizationId: z.string().min(1),
                patch: identityBillingAccountPatchSchema,
            })
        )
    )
    .output(identityBillingAccountRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingAccountUpdateByIdOps = standard.zod(
    identityBillingAccountRowSchema,
    'identityBillingAccountUpdateById'
)
export const identityBillingAccountUpdateByIdContract =
    billingAccountUpdateByIdOps
        .create()
        .path('/billing/account/update-by-id')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    patch: identityBillingAccountPatchSchema,
                })
            )
        )
        .output(identityBillingAccountRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingPaymentMethodsListOps = standard.zod(
    identityBillingPaymentMethodsOutputSchema,
    'identityBillingPaymentMethodsList'
)
export const identityBillingPaymentMethodsListContract =
    billingPaymentMethodsListOps
        .create()
        .path('/billing/payment-methods/list')
        .input((b) => b.body(z.object({ billingAccountId: z.string().min(1) })))
        .output(identityBillingPaymentMethodsOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingPaymentMethodFindOps = standard.zod(
    identityBillingPaymentMethodRowSchema,
    'identityBillingPaymentMethodFindByProviderRef'
)
export const identityBillingPaymentMethodFindByProviderRefContract =
    billingPaymentMethodFindOps
        .create()
        .path('/billing/payment-methods/find-by-provider-ref')
        .input((b) =>
            b.body(
                z.object({
                    provider: identityBillingProviderSchema,
                    providerPaymentMethodId: z.string(),
                })
            )
        )
        .output(identityBillingPaymentMethodRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingPaymentMethodInsertOps = standard.zod(
    identityBillingPaymentMethodRowSchema,
    'identityBillingPaymentMethodInsert'
)
export const identityBillingPaymentMethodInsertContract =
    billingPaymentMethodInsertOps
        .create()
        .path('/billing/payment-methods/insert')
        .input((b) => b.body(identityNewBillingPaymentMethodSchema))
        .output(identityBillingPaymentMethodRowSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingPaymentMethodUpdateOps = standard.zod(
    identityBillingPaymentMethodRowSchema,
    'identityBillingPaymentMethodUpdate'
)
export const identityBillingPaymentMethodUpdateContract =
    billingPaymentMethodUpdateOps
        .create()
        .path('/billing/payment-methods/update')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    patch: identityBillingPaymentMethodPatchSchema,
                })
            )
        )
        .output(identityBillingPaymentMethodRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingPaymentMethodDeleteOps = standard.zod(
    identityNotificationRouteDeleteOutputSchema,
    'identityBillingPaymentMethodDeleteByProviderRef'
)
export const identityBillingPaymentMethodDeleteByProviderRefContract =
    billingPaymentMethodDeleteOps
        .create()
        .path('/billing/payment-methods/delete-by-provider-ref')
        .input((b) =>
            b.body(
                z.object({
                    provider: identityBillingProviderSchema,
                    providerPaymentMethodId: z.string(),
                })
            )
        )
        .output(identityNotificationRouteDeleteOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingSubscriptionFindCurrentOps = standard.zod(
    identityBillingSubscriptionRowSchema,
    'identityBillingSubscriptionFindCurrent'
)
export const identityBillingSubscriptionFindCurrentContract =
    billingSubscriptionFindCurrentOps
        .create()
        .path('/billing/subscriptions/current')
        .input((b) => b.body(z.object({ organizationId: z.string().min(1) })))
        .output(identityBillingSubscriptionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingSubscriptionFindLatestOps = standard.zod(
    identityBillingSubscriptionRowSchema,
    'identityBillingSubscriptionFindLatest'
)
export const identityBillingSubscriptionFindLatestContract =
    billingSubscriptionFindLatestOps
        .create()
        .path('/billing/subscriptions/latest')
        .input((b) => b.body(z.object({ organizationId: z.string().min(1) })))
        .output(identityBillingSubscriptionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingSubscriptionFindForAccountOps = standard.zod(
    identityBillingSubscriptionRowSchema,
    'identityBillingSubscriptionFindForAccount'
)
export const identityBillingSubscriptionFindForAccountContract =
    billingSubscriptionFindForAccountOps
        .create()
        .path('/billing/subscriptions/for-account')
        .input((b) => b.body(z.object({ billingAccountId: z.string().min(1) })))
        .output(identityBillingSubscriptionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingSubscriptionFindByProviderOps = standard.zod(
    identityBillingSubscriptionRowSchema,
    'identityBillingSubscriptionFindByProviderId'
)
export const identityBillingSubscriptionFindByProviderIdContract =
    billingSubscriptionFindByProviderOps
        .create()
        .path('/billing/subscriptions/find-by-provider')
        .input((b) =>
            b.body(
                z.object({
                    provider: identityBillingProviderSchema,
                    providerSubscriptionId: z.string(),
                })
            )
        )
        .output(identityBillingSubscriptionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingSubscriptionInsertOps = standard.zod(
    identityBillingSubscriptionRowSchema,
    'identityBillingSubscriptionInsert'
)
export const identityBillingSubscriptionInsertContract =
    billingSubscriptionInsertOps
        .create()
        .path('/billing/subscriptions/insert')
        .input((b) => b.body(identityNewBillingSubscriptionSchema))
        .output(identityBillingSubscriptionRowSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingSubscriptionUpdateOps = standard.zod(
    identityBillingSubscriptionRowSchema,
    'identityBillingSubscriptionUpdate'
)
export const identityBillingSubscriptionUpdateContract =
    billingSubscriptionUpdateOps
        .create()
        .path('/billing/subscriptions/update')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    patch: identityBillingSubscriptionPatchSchema,
                })
            )
        )
        .output(identityBillingSubscriptionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingCheckoutFindByIdOps = standard.zod(
    identityBillingCheckoutSessionRowSchema,
    'identityBillingCheckoutFindById'
)
export const identityBillingCheckoutFindByIdContract =
    billingCheckoutFindByIdOps
        .create()
        .path('/billing/checkout/find-by-id')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    organizationId: z.string().min(1),
                })
            )
        )
        .output(identityBillingCheckoutSessionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingCheckoutFindByIdempotencyOps = standard.zod(
    identityBillingCheckoutSessionRowSchema,
    'identityBillingCheckoutFindByIdempotencyKey'
)
export const identityBillingCheckoutFindByIdempotencyKeyContract =
    billingCheckoutFindByIdempotencyOps
        .create()
        .path('/billing/checkout/find-by-idempotency-key')
        .input((b) =>
            b.body(
                z.object({
                    idempotencyKey: z.string(),
                    organizationId: z.string().min(1),
                })
            )
        )
        .output(identityBillingCheckoutSessionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingCheckoutFindByProviderOps = standard.zod(
    identityBillingCheckoutSessionRowSchema,
    'identityBillingCheckoutFindByProviderSessionId'
)
export const identityBillingCheckoutFindByProviderSessionIdContract =
    billingCheckoutFindByProviderOps
        .create()
        .path('/billing/checkout/find-by-provider-session')
        .input((b) =>
            b.body(
                z.object({
                    provider: identityBillingProviderSchema,
                    providerSessionId: z.string(),
                })
            )
        )
        .output(identityBillingCheckoutSessionRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingCheckoutInsertOps = standard.zod(
    identityBillingCheckoutSessionRowSchema,
    'identityBillingCheckoutInsert'
)
export const identityBillingCheckoutInsertContract = billingCheckoutInsertOps
    .create()
    .path('/billing/checkout/insert')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                input: identityNewBillingCheckoutSchema,
            })
        )
    )
    .output(identityBillingCheckoutSessionRowSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingCheckoutUpdateOps = standard.zod(
    identityBillingCheckoutSessionRowSchema,
    'identityBillingCheckoutUpdate'
)
export const identityBillingCheckoutUpdateContract = billingCheckoutUpdateOps
    .create()
    .path('/billing/checkout/update')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                patch: identityBillingCheckoutPatchSchema,
            })
        )
    )
    .output(identityBillingCheckoutSessionRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingWebhookEventInsertOps = standard.zod(
    identityBillingWebhookEventRecordedSchema,
    'identityBillingWebhookEventInsert'
)
export const identityBillingWebhookEventInsertContract =
    billingWebhookEventInsertOps
        .create()
        .path('/billing/webhooks/insert')
        .input((b) => b.body(identityNewBillingWebhookEventSchema))
        .output(identityBillingWebhookEventRecordedSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingWebhookEventFindOps = standard.zod(
    identityBillingWebhookEventRowSchema,
    'identityBillingWebhookEventFind'
)
export const identityBillingWebhookEventFindContract =
    billingWebhookEventFindOps
        .create()
        .path('/billing/webhooks/find')
        .input((b) =>
            b.body(
                z.object({
                    provider: z.literal('stripe'),
                    providerEventId: z.string(),
                })
            )
        )
        .output(identityBillingWebhookEventRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const billingWebhookEventMarkOps = standard.zod(
    identityNotificationRouteOkOutputSchema,
    'identityBillingWebhookEventMark'
)
export const identityBillingWebhookEventMarkContract =
    billingWebhookEventMarkOps
        .create()
        .path('/billing/webhooks/mark')
        .input((b) =>
            b.body(
                z.object({
                    id: z.string().min(1),
                    status: identityBillingWebhookStatusSchema,
                    error: z.string().nullable(),
                })
            )
        )
        .output(identityNotificationRouteOkOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const priceSheetListOps = standard.zod(
    identityPriceSheetsOutputSchema,
    'identityPriceSheetList'
)
export const identityPriceSheetListContract = priceSheetListOps
    .create()
    .path('/billing/price-sheets/list')
    .input((b) =>
        b.body(z.object({ filter: identityPriceSheetListFilterSchema }))
    )
    .output(identityPriceSheetsOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetFindOps = standard.zod(
    identityPriceSheetWithRatesSchema,
    'identityPriceSheetFind'
)
export const identityPriceSheetFindContract = priceSheetFindOps
    .create()
    .path('/billing/price-sheets/find')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(identityPriceSheetWithRatesSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetFindActiveOps = standard.zod(
    identityPriceSheetWithRatesSchema,
    'identityPriceSheetFindActive'
)
export const identityPriceSheetFindActiveContract = priceSheetFindActiveOps
    .create()
    .path('/billing/price-sheets/find-active')
    .input((b) => b.body(z.object({ currency: z.string() })))
    .output(identityPriceSheetWithRatesSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetMaxVersionOps = standard.zod(
    identityBillingPlanVersionOutputSchema,
    'identityPriceSheetMaxVersion'
)
export const identityPriceSheetMaxVersionContract = priceSheetMaxVersionOps
    .create()
    .path('/billing/price-sheets/max-version')
    .input((b) => b.body(z.object({})))
    .output(identityBillingPlanVersionOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetInsertOps = standard.zod(
    identityPriceSheetWithRatesSchema,
    'identityPriceSheetInsert'
)
export const identityPriceSheetInsertContract = priceSheetInsertOps
    .create()
    .path('/billing/price-sheets/insert')
    .input((b) => b.body(identityNewPriceSheetSchema))
    .output(identityPriceSheetWithRatesSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetUpdateOps = standard.zod(
    identityPriceSheetWithRatesSchema,
    'identityPriceSheetUpdate'
)
export const identityPriceSheetUpdateContract = priceSheetUpdateOps
    .create()
    .path('/billing/price-sheets/update')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                patch: identityPriceSheetPatchSchema,
            })
        )
    )
    .output(identityPriceSheetWithRatesSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetSetStatusOps = standard.zod(
    identityPriceSheetWithRatesSchema,
    'identityPriceSheetSetStatus'
)
export const identityPriceSheetSetStatusContract = priceSheetSetStatusOps
    .create()
    .path('/billing/price-sheets/set-status')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1),
                status: identityPriceSheetStatusSchema,
                effectiveTo: z.coerce.date().nullable(),
            })
        )
    )
    .output(identityPriceSheetWithRatesSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const priceSheetActivateOps = standard.zod(
    identityPriceSheetWithRatesSchema,
    'identityPriceSheetActivate'
)
export const identityPriceSheetActivateContract = priceSheetActivateOps
    .create()
    .path('/billing/price-sheets/activate')
    .input((b) =>
        b.body(z.object({ id: z.string().min(1), at: z.coerce.date() }))
    )
    .output(identityPriceSheetWithRatesSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreListOps = standard.zod(
    identityCostCentresOutputSchema,
    'identityCostCentreList'
)
export const identityCostCentreListContract = costCentreListOps
    .create()
    .path('/billing/cost-centres/list')
    .input((b) => b.body(z.object({ organizationId: z.string().min(1) })))
    .output(identityCostCentresOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreFindOps = standard.zod(
    identityCostCentreRowSchema,
    'identityCostCentreFind'
)
export const identityCostCentreFindContract = costCentreFindOps
    .create()
    .path('/billing/cost-centres/find')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                id: z.string().min(1),
            })
        )
    )
    .output(identityCostCentreRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreFindByCodeOps = standard.zod(
    identityCostCentreRowSchema,
    'identityCostCentreFindByCode'
)
export const identityCostCentreFindByCodeContract = costCentreFindByCodeOps
    .create()
    .path('/billing/cost-centres/find-by-code')
    .input((b) =>
        b.body(
            z.object({ organizationId: z.string().min(1), code: z.string() })
        )
    )
    .output(identityCostCentreRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreInsertOps = standard.zod(
    identityCostCentreRowSchema,
    'identityCostCentreInsert'
)
export const identityCostCentreInsertContract = costCentreInsertOps
    .create()
    .path('/billing/cost-centres/insert')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                input: z.object({
                    name: z.string(),
                    code: z.string(),
                    description: z.string().nullable(),
                }),
            })
        )
    )
    .output(identityCostCentreRowSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreUpdateOps = standard.zod(
    identityCostCentreRowSchema,
    'identityCostCentreUpdate'
)
export const identityCostCentreUpdateContract = costCentreUpdateOps
    .create()
    .path('/billing/cost-centres/update')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                id: z.string().min(1),
                patch: identityCostCentrePatchSchema,
            })
        )
    )
    .output(identityCostCentreRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreDeleteOps = standard.zod(
    identityNotificationRouteDeleteOutputSchema,
    'identityCostCentreDelete'
)
export const identityCostCentreDeleteContract = costCentreDeleteOps
    .create()
    .path('/billing/cost-centres/delete')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                id: z.string().min(1),
            })
        )
    )
    .output(identityNotificationRouteDeleteOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const costCentreAssignmentListOps = standard.zod(
    identityCostCentreAssignmentsOutputSchema,
    'identityCostCentreAssignmentList'
)
export const identityCostCentreAssignmentListContract =
    costCentreAssignmentListOps
        .create()
        .path('/billing/cost-centre-assignments/list')
        .input((b) => b.body(z.object({ organizationId: z.string().min(1) })))
        .output(identityCostCentreAssignmentsOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const costCentreAssignmentListForCentreOps = standard.zod(
    identityCostCentreAssignmentsOutputSchema,
    'identityCostCentreAssignmentListForCentre'
)
export const identityCostCentreAssignmentListForCentreContract =
    costCentreAssignmentListForCentreOps
        .create()
        .path('/billing/cost-centre-assignments/list-for-centre')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    costCentreId: z.string().min(1),
                })
            )
        )
        .output(identityCostCentreAssignmentsOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const costCentreAssignmentFindOps = standard.zod(
    identityCostCentreAssignmentRowSchema,
    'identityCostCentreAssignmentFind'
)
export const identityCostCentreAssignmentFindContract =
    costCentreAssignmentFindOps
        .create()
        .path('/billing/cost-centre-assignments/find')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    id: z.string().min(1),
                })
            )
        )
        .output(identityCostCentreAssignmentRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const costCentreAssignmentFindByProjectEnvironmentOps = standard.zod(
    identityCostCentreAssignmentRowSchema,
    'identityCostCentreAssignmentFindByProjectEnvironment'
)
export const identityCostCentreAssignmentFindByProjectEnvironmentContract =
    costCentreAssignmentFindByProjectEnvironmentOps
        .create()
        .path('/billing/cost-centre-assignments/find-by-project-environment')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    projectId: z.string().min(1),
                    environment: z.string(),
                })
            )
        )
        .output(identityCostCentreAssignmentRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const costCentreAssignmentUpsertOps = standard.zod(
    identityCostCentreAssignmentRowSchema,
    'identityCostCentreAssignmentUpsert'
)
export const identityCostCentreAssignmentUpsertContract =
    costCentreAssignmentUpsertOps
        .create()
        .path('/billing/cost-centre-assignments/upsert')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    input: z.object({
                        costCentreId: z.string(),
                        projectId: z.string(),
                        environment: z.string(),
                    }),
                })
            )
        )
        .output(identityCostCentreAssignmentRowSchema.nullable())
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const costCentreAssignmentDeleteOps = standard.zod(
    identityNotificationRouteDeleteOutputSchema,
    'identityCostCentreAssignmentDelete'
)
export const identityCostCentreAssignmentDeleteContract =
    costCentreAssignmentDeleteOps
        .create()
        .path('/billing/cost-centre-assignments/delete')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    id: z.string().min(1),
                })
            )
        )
        .output(identityNotificationRouteDeleteOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const budgetListOps = standard.zod(
    identityBudgetsOutputSchema,
    'identityBudgetList'
)
export const identityBudgetListContract = budgetListOps
    .create()
    .path('/billing/budgets/list')
    .input((b) => b.body(z.object({ organizationId: z.string().min(1) })))
    .output(identityBudgetsOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetFindOps = standard.zod(
    identityBudgetRowSchema,
    'identityBudgetFind'
)
export const identityBudgetFindContract = budgetFindOps
    .create()
    .path('/billing/budgets/find')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                id: z.string().min(1),
            })
        )
    )
    .output(identityBudgetRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetFindByNameOps = standard.zod(
    identityBudgetRowSchema,
    'identityBudgetFindByName'
)
export const identityBudgetFindByNameContract = budgetFindByNameOps
    .create()
    .path('/billing/budgets/find-by-name')
    .input((b) =>
        b.body(
            z.object({ organizationId: z.string().min(1), name: z.string() })
        )
    )
    .output(identityBudgetRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetInsertOps = standard.zod(
    identityBudgetRowSchema,
    'identityBudgetInsert'
)
export const identityBudgetInsertContract = budgetInsertOps
    .create()
    .path('/billing/budgets/insert')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                input: identityNewBudgetSchema,
            })
        )
    )
    .output(identityBudgetRowSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetUpdateOps = standard.zod(
    identityBudgetRowSchema,
    'identityBudgetUpdate'
)
export const identityBudgetUpdateContract = budgetUpdateOps
    .create()
    .path('/billing/budgets/update')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                id: z.string().min(1),
                patch: identityBudgetPatchSchema,
            })
        )
    )
    .output(identityBudgetRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetDeleteOps = standard.zod(
    identityNotificationRouteDeleteOutputSchema,
    'identityBudgetDelete'
)
export const identityBudgetDeleteContract = budgetDeleteOps
    .create()
    .path('/billing/budgets/delete')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                id: z.string().min(1),
            })
        )
    )
    .output(identityNotificationRouteDeleteOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetListForCostCentreOps = standard.zod(
    identityBudgetsOutputSchema,
    'identityBudgetListForCostCentre'
)
export const identityBudgetListForCostCentreContract =
    budgetListForCostCentreOps
        .create()
        .path('/billing/budgets/for-cost-centre')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    costCentreId: z.string().min(1),
                })
            )
        )
        .output(identityBudgetsOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const budgetAlertListForPeriodOps = standard.zod(
    identityBudgetAlertsOutputSchema,
    'identityBudgetAlertListForPeriod'
)
export const identityBudgetAlertListForPeriodContract =
    budgetAlertListForPeriodOps
        .create()
        .path('/billing/budget-alerts/for-period')
        .input((b) =>
            b.body(
                z.object({
                    organizationId: z.string().min(1),
                    periodStart: z.coerce.date(),
                })
            )
        )
        .output(identityBudgetAlertsOutputSchema)
        .tags('Billing')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

const budgetAlertListSinceOps = standard.zod(
    identityBudgetAlertsOutputSchema,
    'identityBudgetAlertListSince'
)
export const identityBudgetAlertListSinceContract = budgetAlertListSinceOps
    .create()
    .path('/billing/budget-alerts/since')
    .input((b) =>
        b.body(
            z.object({
                organizationId: z.string().min(1),
                since: z.coerce.date(),
                limit: z.number().int().positive(),
            })
        )
    )
    .output(identityBudgetAlertsOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const budgetAlertRecordOps = standard.zod(
    identityRecordedBudgetAlertSchema,
    'identityBudgetAlertRecord'
)
export const identityBudgetAlertRecordContract = budgetAlertRecordOps
    .create()
    .path('/billing/budget-alerts/record')
    .input((b) => b.body(identityNewBudgetAlertSchema))
    .output(identityRecordedBudgetAlertSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingPlanPriceListOps = standard.zod(
    identityBillingPlanPricesOutputSchema,
    'identityBillingPlanPriceList'
)
export const identityBillingPlanPriceListContract = billingPlanPriceListOps
    .create()
    .path('/billing/plan-prices/list')
    .input((b) => b.body(z.object({})))
    .output(identityBillingPlanPricesOutputSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingPlanPriceFindOps = standard.zod(
    identityBillingPlanPriceRowSchema,
    'identityBillingPlanPriceFind'
)
export const identityBillingPlanPriceFindContract = billingPlanPriceFindOps
    .create()
    .path('/billing/plan-prices/find')
    .input((b) =>
        b.body(
            z.object({
                planId: z.string(),
                currency: z.string(),
                interval: identityBillingPlanIntervalSchema,
            })
        )
    )
    .output(identityBillingPlanPriceRowSchema.nullable())
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const billingPlanPriceUpsertOps = standard.zod(
    identityBillingPlanPriceRowSchema,
    'identityBillingPlanPriceUpsert'
)
export const identityBillingPlanPriceUpsertContract = billingPlanPriceUpsertOps
    .create()
    .path('/billing/plan-prices/upsert')
    .input((b) =>
        b.body(
            z.object({
                planId: z.string(),
                currency: z.string(),
                amountMinor: z.number().int(),
                interval: identityBillingPlanIntervalSchema,
            })
        )
    )
    .output(identityBillingPlanPriceRowSchema)
    .tags('Billing')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Peer-only. Callers sign a system-actor claim addressed to `identity`; the only
 * writes are explicit identity-owned audit/incident/legal-hold operations.
 */
export const identityInternalContract = oc
    .meta(
        openapi({
            tags: ['Identity (internal)'],
            prefix: '/internal/identity',
        })
    )
    .router({
        introspect: identitySessionIntrospectContract,
        verifyCredential: identityCredentialVerifyContract,
        appendAuditEvent: identityAuditAppendContract,
        resolveIncidentRows: identityIncidentResolveRowsContract,
        acknowledgeIncidentEscalations:
            identityIncidentAcknowledgeEscalationsContract,
        resolveIncidentEscalations: identityIncidentResolveEscalationsContract,
        createAuthAuditLegalHold: identityAuthAuditLegalHoldCreateContract,
        releaseAuthAuditLegalHold: identityAuthAuditLegalHoldReleaseContract,
        authzEpoch: identityAuthzEpochContract,
        listIncidentRows: identityListIncidentRowsContract,
        findIncidentRowsByResourceKey:
            identityFindIncidentRowsByResourceKeyContract,
        listIncidentDeliveries: identityListIncidentDeliveriesContract,
        listIncidentAuditEntries: identityListIncidentAuditEntriesContract,
        listFailedNotificationDeliveries:
            identityListFailedNotificationDeliveriesContract,
        listAlertRules: identityListAlertRulesContract,
        listEnabledEscalationPolicies:
            identityListEnabledEscalationPoliciesContract,
        escalationPolicyNames: identityEscalationPolicyNamesContract,
        getLocalePreference: identityLocalePreferenceGetContract,
        setLocalePreference: identityLocalePreferenceSetContract,
        listWorkloadIdentities: identityWorkloadIdentityListContract,
        findWorkloadIdentity: identityWorkloadIdentityFindContract,
        findWorkloadIdentitiesByIssuerSubject:
            identityWorkloadIdentityFindByIssuerSubjectContract,
        anyWorkloadIdentityByIssuer:
            identityWorkloadIdentityAnyByIssuerContract,
        createWorkloadIdentity: identityWorkloadIdentityCreateContract,
        updateWorkloadIdentity: identityWorkloadIdentityUpdateContract,
        touchWorkloadIdentityExchange: identityWorkloadIdentityTouchContract,
        listOperationalReports: identityOperationalReportListContract,
        findOperationalReport: identityOperationalReportFindContract,
        insertOperationalReport: identityOperationalReportInsertContract,
        deleteOperationalReport: identityOperationalReportDeleteContract,
        findIncidentPostmortem: identityIncidentPostmortemFindContract,
        insertIncidentPostmortem: identityIncidentPostmortemInsertContract,
        updateIncidentPostmortem: identityIncidentPostmortemUpdateContract,
        listIncidentPostmortemActions:
            identityIncidentPostmortemListActionsContract,
        insertIncidentPostmortemAction:
            identityIncidentPostmortemActionInsertContract,
        updateIncidentPostmortemAction:
            identityIncidentPostmortemActionUpdateContract,
        deleteIncidentPostmortemAction:
            identityIncidentPostmortemActionDeleteContract,
        insertAccessReviewCampaign: identityAccessReviewCampaignInsertContract,
        findAccessReviewCampaign: identityAccessReviewCampaignFindContract,
        findAccessReviewCampaignByPrevious:
            identityAccessReviewCampaignFindByPreviousContract,
        listAccessReviewCampaigns: identityAccessReviewCampaignListContract,
        updateAccessReviewCampaign: identityAccessReviewCampaignUpdateContract,
        insertAccessReviewItems: identityAccessReviewItemsInsertContract,
        findAccessReviewItems: identityAccessReviewItemsListContract,
        findAccessReviewItem: identityAccessReviewItemFindContract,
        setAccessReviewItemDecision: identityAccessReviewItemDecisionContract,
        markAccessReviewItemApplied: identityAccessReviewItemAppliedContract,
        markAccessReviewItemFailed: identityAccessReviewItemFailedContract,
        accessReviewItemFacts: identityAccessReviewItemFactsContract,
        insertAccessReviewEvent: identityAccessReviewEventInsertContract,
        accessReviewSignals: identityAccessReviewSignalsContract,
        accessReviewSummary: identityAccessReviewSummaryContract,
        accessReviewSubjectRows: identityAccessReviewSubjectRowsContract,
        accessReviewOpen: identityAccessReviewOpenContract,
        listAttentionShared: identityAttentionSharedListContract,
        listAttentionUserRows: identityAttentionUserRowsListContract,
        findAttentionShared: identityAttentionSharedFindContract,
        upsertAttentionShared: identityAttentionSharedUpsertContract,
        upsertAttentionUserRows: identityAttentionUserRowsUpsertContract,
        updateAttentionUserState: identityAttentionUserStateUpdateContract,
        resolveAbsentAttentionItems: identityAttentionResolveAbsentContract,
        resolveAttentionSource: identityAttentionResolveSourceContract,
        getAiRuntimeControl: identityAiRuntimeControlGetContract,
        setAiRuntimeControl: identityAiRuntimeControlSetContract,
        createAiSuggestion: identityAiSuggestionCreateContract,
        findAiSuggestionForActor: identityAiSuggestionFindContract,
        listAiSuggestions: identityAiSuggestionListContract,
        createAiUsageEvent: identityAiUsageEventCreateContract,
        listAiUsageWindow: identityAiUsageWindowContract,
        listNotificationRoutes: identityNotificationRouteListContract,
        findNotificationRoute: identityNotificationRouteFindContract,
        createNotificationRoute: identityNotificationRouteCreateContract,
        updateNotificationRoute: identityNotificationRouteUpdateContract,
        deleteNotificationRoute: identityNotificationRouteDeleteContract,
        listNotificationRouteAlertRules:
            identityNotificationRouteRulesListContract,
        replaceNotificationRouteAlertRules:
            identityNotificationRouteRulesReplaceContract,
        setNotificationRouteEscalationBinding:
            identityNotificationRouteBindingSetContract,
        deleteNotificationRouteEscalationBindings:
            identityNotificationRouteBindingsDeleteContract,
        createNotificationRouteAck: identityNotificationRouteAckCreateContract,
        listPendingNotificationRouteAcks:
            identityNotificationRouteAcksPendingContract,
        findNotificationRouteAck: identityNotificationRouteAckFindContract,
        acknowledgeNotificationRouteAck:
            identityNotificationRouteAckAcknowledgeContract,
        cancelPendingNotificationRouteAcks:
            identityNotificationRouteAcksCancelContract,
        createNotificationRouteDigest:
            identityNotificationRouteDigestCreateContract,
        listNotificationRouteDigests:
            identityNotificationRouteDigestsListContract,
        listDueNotificationRouteDigests:
            identityNotificationRouteDigestsDueContract,
        markNotificationRouteDigestFlushed:
            identityNotificationRouteDigestFlushedContract,
        markNotificationRouteDigestFailed:
            identityNotificationRouteDigestFailedContract,
        markNotificationRouteDigestNotConfigured:
            identityNotificationRouteDigestNotConfiguredContract,
        markNotificationRouteDigestSuppressed:
            identityNotificationRouteDigestSuppressedContract,
        listAlertRuleEscalationBindings:
            identityAlertRuleEscalationBindingsListContract,
        setAlertRuleEscalationBinding:
            identityAlertRuleEscalationBindingSetContract,
        listChatopsConnections: identityChatopsConnectionsListContract,
        findChatopsConnection: identityChatopsConnectionFindContract,
        findChatopsConnectionByProviderWorkspace:
            identityChatopsConnectionFindByProviderWorkspaceContract,
        createChatopsConnection: identityChatopsConnectionCreateContract,
        updateChatopsConnection: identityChatopsConnectionUpdateContract,
        createChatopsInvocation: identityChatopsInvocationCreateContract,
        findChatopsInvocationByEvent:
            identityChatopsInvocationFindByEventContract,
        updateChatopsInvocation: identityChatopsInvocationUpdateContract,
        listChatopsInvocations: identityChatopsInvocationsListContract,
        listAlertRuleConditions: identityAlertRuleConditionsListContract,
        listAlertRuleConditionsFor: identityAlertRuleConditionsListForContract,
        replaceAlertRuleConditions: identityAlertRuleConditionsReplaceContract,
        listAlertRuleConditionStates:
            identityAlertRuleConditionStatesListContract,
        reconcileAlertRuleConditionStates:
            identityAlertRuleConditionStatesReconcileContract,
        readAlertEvaluatorState: identityAlertEvaluatorStateReadContract,
        claimAlertEvaluatorLease: identityAlertEvaluatorLeaseClaimContract,
        finishAlertEvaluatorRun: identityAlertEvaluatorRunFinishContract,
        findStatusPageBySlug: identityStatusPageFindPublishedContract,
        findStatusPageByRootGroupId:
            identityStatusPageFindByRootGroupIdContract,
        ensureStatusPageForRoot: identityStatusPageEnsureForRootContract,
        listOpenStatusPageIncidents:
            identityStatusPageOpenIncidentsListContract,
        listStatusPageIncidents: identityStatusPageIncidentsListContract,
        createStatusPageIncident: identityStatusPageIncidentCreateContract,
        findStatusPageIncidentById: identityStatusPageIncidentFindByIdContract,
        findStatusPageIncidentByKey:
            identityStatusPageIncidentFindByKeyContract,
        createStatusPageIncidentUpdate:
            identityStatusPageIncidentUpdateCreateContract,
        listStatusPageIncidentUpdates:
            identityStatusPageIncidentUpdatesListContract,
        createStatusPageSubscriber: identityStatusPageSubscriberCreateContract,
        findStatusPageSubscriberByConfirmHash:
            identityStatusPageSubscriberFindByConfirmHashContract,
        findStatusPageSubscriberByUnsubscribeHash:
            identityStatusPageSubscriberFindByUnsubscribeHashContract,
        updateStatusPageSubscriberStatus:
            identityStatusPageSubscriberSetStatusContract,
        listConfirmedStatusPageSubscribers:
            identityStatusPageConfirmedSubscribersListContract,
        recordStatusPageDelivery: identityStatusPageDeliveryRecordContract,
        countStatusPageDeliveries: identityStatusPageDeliveryCountContract,
        insertMetricSamples: identityMetricSamplesInsertContract,
        queryRawMetricSeries: identityMetricRawSeriesQueryContract,
        queryRollupMetricSeries: identityMetricRollupSeriesQueryContract,
        oldestMetricSampleAt: identityMetricOldestSampleContract,
        newestMetricSampleAt: identityMetricNewestSampleContract,
        oldestMetricRollupAt: identityMetricOldestRollupContract,
        listMetricCatalog: identityMetricCatalogListContract,
        upsertMetricRollups: identityMetricRollupsUpsertContract,
        pruneMetricSamples: identityMetricSamplesPruneContract,
        pruneMetricRollups: identityMetricRollupsPruneContract,
        readMetricIngestState: identityMetricIngestStateReadContract,
        claimMetricIngestLease: identityMetricIngestClaimContract,
        finishMetricIngest: identityMetricIngestFinishContract,
        readEvaluatorMetrics: identityEvaluatorMetricsReadContract,
        listMetricDashboards: identityMetricDashboardsListContract,
        createMetricDashboard: identityMetricDashboardCreateContract,
        updateMetricDashboard: identityMetricDashboardUpdateContract,
        deleteMetricDashboard: identityMetricDashboardDeleteContract,
        listBillingInvoices: identityBillingInvoiceListContract,
        findBillingInvoice: identityBillingInvoiceFindContract,
        findLiveBillingInvoiceForPeriod:
            identityBillingInvoiceFindLiveForPeriodContract,
        findBillingInvoiceByProviderId:
            identityBillingInvoiceFindByProviderIdContract,
        insertBillingInvoiceWithLines:
            identityBillingInvoiceInsertWithLinesContract,
        updateBillingInvoice: identityBillingInvoiceUpdateContract,
        listBillingInvoiceLines: identityBillingInvoiceLinesListContract,
        listBillingInvoiceEvents: identityBillingInvoiceEventsListContract,
        insertBillingInvoiceEvent: identityBillingInvoiceEventInsertContract,
        listBillingDunning: identityBillingDunningListContract,
        nextBillingDunningAttemptNumber:
            identityBillingDunningNextNumberContract,
        insertBillingDunning: identityBillingDunningInsertContract,
        updateBillingDunning: identityBillingDunningUpdateContract,
        findBillingAccount: identityBillingAccountFindContract,
        findBillingAccountById: identityBillingAccountFindByIdContract,
        findBillingAccountByProviderCustomerId:
            identityBillingAccountFindByProviderCustomerIdContract,
        insertBillingAccount: identityBillingAccountInsertContract,
        updateBillingAccount: identityBillingAccountUpdateContract,
        updateBillingAccountById: identityBillingAccountUpdateByIdContract,
        listBillingPaymentMethods: identityBillingPaymentMethodsListContract,
        findBillingPaymentMethodByProviderRef:
            identityBillingPaymentMethodFindByProviderRefContract,
        insertBillingPaymentMethod: identityBillingPaymentMethodInsertContract,
        updateBillingPaymentMethod: identityBillingPaymentMethodUpdateContract,
        deleteBillingPaymentMethodByProviderRef:
            identityBillingPaymentMethodDeleteByProviderRefContract,
        findCurrentBillingSubscription:
            identityBillingSubscriptionFindCurrentContract,
        findLatestBillingSubscription:
            identityBillingSubscriptionFindLatestContract,
        findBillingSubscriptionForAccount:
            identityBillingSubscriptionFindForAccountContract,
        findBillingSubscriptionByProviderId:
            identityBillingSubscriptionFindByProviderIdContract,
        insertBillingSubscription: identityBillingSubscriptionInsertContract,
        updateBillingSubscription: identityBillingSubscriptionUpdateContract,
        findBillingCheckoutById: identityBillingCheckoutFindByIdContract,
        findBillingCheckoutByIdempotencyKey:
            identityBillingCheckoutFindByIdempotencyKeyContract,
        findBillingCheckoutByProviderSessionId:
            identityBillingCheckoutFindByProviderSessionIdContract,
        insertBillingCheckout: identityBillingCheckoutInsertContract,
        updateBillingCheckout: identityBillingCheckoutUpdateContract,
        insertBillingWebhookEvent: identityBillingWebhookEventInsertContract,
        findBillingWebhookEvent: identityBillingWebhookEventFindContract,
        markBillingWebhookEvent: identityBillingWebhookEventMarkContract,
        listPriceSheets: identityPriceSheetListContract,
        findPriceSheet: identityPriceSheetFindContract,
        findActivePriceSheet: identityPriceSheetFindActiveContract,
        maxPriceSheetVersion: identityPriceSheetMaxVersionContract,
        insertPriceSheet: identityPriceSheetInsertContract,
        updatePriceSheet: identityPriceSheetUpdateContract,
        setPriceSheetStatus: identityPriceSheetSetStatusContract,
        activatePriceSheet: identityPriceSheetActivateContract,
        listCostCentres: identityCostCentreListContract,
        findCostCentre: identityCostCentreFindContract,
        findCostCentreByCode: identityCostCentreFindByCodeContract,
        insertCostCentre: identityCostCentreInsertContract,
        updateCostCentre: identityCostCentreUpdateContract,
        deleteCostCentre: identityCostCentreDeleteContract,
        listCostCentreAssignments: identityCostCentreAssignmentListContract,
        listCostCentreAssignmentsForCentre:
            identityCostCentreAssignmentListForCentreContract,
        findCostCentreAssignment: identityCostCentreAssignmentFindContract,
        findCostCentreAssignmentByProjectEnvironment:
            identityCostCentreAssignmentFindByProjectEnvironmentContract,
        upsertCostCentreAssignment: identityCostCentreAssignmentUpsertContract,
        deleteCostCentreAssignment: identityCostCentreAssignmentDeleteContract,
        listBudgets: identityBudgetListContract,
        findBudget: identityBudgetFindContract,
        findBudgetByName: identityBudgetFindByNameContract,
        insertBudget: identityBudgetInsertContract,
        updateBudget: identityBudgetUpdateContract,
        deleteBudget: identityBudgetDeleteContract,
        listBudgetsForCostCentre: identityBudgetListForCostCentreContract,
        listBudgetAlertsForPeriod: identityBudgetAlertListForPeriodContract,
        listBudgetAlertsSince: identityBudgetAlertListSinceContract,
        recordBudgetAlert: identityBudgetAlertRecordContract,
        listBillingPlanPrices: identityBillingPlanPriceListContract,
        findBillingPlanPrice: identityBillingPlanPriceFindContract,
        upsertBillingPlanPrice: identityBillingPlanPriceUpsertContract,
    })

export type IdentityInternalContract = typeof identityInternalContract
