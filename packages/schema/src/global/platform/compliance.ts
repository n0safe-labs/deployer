import {
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
} from 'drizzle-orm/pg-core'

/**
 * Compliance evidence bundles and data-subject requests (`B07`).
 *
 * ── WHY THESE ARE PLATFORM TABLES ───────────────────────────────────────────
 * The platform audit trail is written by the BFF on the operator's behalf and
 * has no organization column. A bundle likewise describes what the INSTALLATION
 * can evidence; `organization_id` labels the audience, not a filter. A DSAR
 * request may arrive from a tenant admin, but the subject and the evidence that
 * surrounds the request are platform facts (a person can belong to more than
 * one organization, and the audit trail is shared), so both tables are owned by
 * `platform` in the table-ownership registry.
 *
 * ── WHY THE JSON COLUMNS ARE LOOSELY TYPED HERE ────────────────────────────
 * The AUTHORITATIVE shape of `payload` is the versioned document in
 * `compliance-evidence/v1` (`apps/api/tier/bff/src/modules/platform-audit/domain/compliance.bundle.ts`).
 * The schema package must not import the BFF, and the verifier must treat a
 * stored payload as untrusted input anyway — it re-parses and re-hashes what it
 * reads. `Record<string, unknown>` is therefore the honest storage type: the
 * format version inside decides how to read it.
 *
 * ── WHY THE HAND-MAINTAINED DDL AND THIS FILE MUST AGREE ───────────────────
 * The authoritative DDL is the platform baseline
 * `migrations/services/platform/20261214020000_0000_baseline/migration.sql` (the old
 * global migration was removed). Drizzle uses this file for typed queries. A column
 * that exists in one and not the other is a runtime failure that the compiler cannot
 * see, so every column, default and CHECK below has a counterpart in that baseline.
 */

/** What the list screen can render without parsing the full payload. */
export type ComplianceBundleSummary = {
    readonly controlsTotal: number
    readonly controlsSatisfied: number
    readonly controlsPartial: number
    readonly controlsNotEvidenced: number
    readonly evidenceItems: number
    readonly evidenceUnavailable: number
    readonly chainOk: boolean
}

/** The closed signature vocabulary; mirrors the CHECK in the platform baseline. */
export type ComplianceSignatureAlgorithm = 'hmac-sha256' | 'sha256-unkeyed'

/** One source recorded on a DSAR request: read, or explicitly unavailable. */
export type DsarSourceRecord = {
    readonly source: string
    readonly status: 'collected' | 'unavailable'
    readonly reason?: string
}

/** The closed erasure refusal vocabulary; mirrors the CHECK in the platform baseline. */
export type DsarRefusalCodeRecord =
    | 'legal-hold'
    | 'sole-organization-owner'
    | 'self-request'
    | 'open-access-review'

export const complianceEvidenceBundles = pgTable(
    'compliance_evidence_bundles',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Null is a platform-wide bundle; a value labels the audience, not a filter. */
        organizationId: text('organization_id'),
        /** The authenticated person or `system` that requested generation. */
        generatedBy: text('generated_by').notNull(),
        /** The instant the payload claims it was generated; covered by the signature. */
        generatedAt: timestamp('generated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        periodFrom: timestamp('period_from', { withTimezone: true }).notNull(),
        periodTo: timestamp('period_to', { withTimezone: true }).notNull(),
        schemaVersion: text('schema_version').notNull(),
        controlMapVersion: text('control_map_version').notNull(),
        /**
         * The full signed document. Its canonical JSON (not this column's byte
         * representation) is what `payload_hash` and `signature` cover, because
         * Postgres may normalise jsonb key order on storage.
         */
        payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
        /** SHA-256 hex of `canonicalJson(payload)`. */
        payloadHash: text('payload_hash').notNull(),
        /** HMAC-SHA256 over the canonical payload, or the payload hash when unkeyed. */
        signature: text('signature').notNull(),
        signatureAlgorithm: text('signature_algorithm')
            .$type<ComplianceSignatureAlgorithm>()
            .notNull(),
        /** SHA-256(key).slice(0, 16); never the key itself. Null for an unkeyed bundle. */
        signingKeyId: text('signing_key_id'),
        /** The small projection used by the evidence list. */
        summary: jsonb('summary').$type<ComplianceBundleSummary>().notNull(),
        /** Everything a reader must know before relying on the bundle. */
        caveats: jsonb('caveats')
            .$type<readonly string[]>()
            .notNull()
            .default([]),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('compliance_evidence_bundles_generated_at_idx').on(
            table.generatedAt.desc()
        ),
        index('compliance_evidence_bundles_org_generated_at_idx').on(
            table.organizationId,
            table.generatedAt.desc()
        ),
    ]
)

export const dsarRequests = pgTable(
    'dsar_requests',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The tenant that asked, when the request was tenant-scoped. */
        organizationId: text('organization_id'),
        /** Null when the request was made by email only and no account was found. */
        subjectUserId: text('subject_user_id'),
        /** The address as supplied; kept so an email-only request is still traceable. */
        subjectEmail: text('subject_email').notNull(),
        kind: text('kind').$type<'export' | 'erasure'>().notNull(),
        status: text('status')
            .$type<'completed' | 'refused' | 'failed'>()
            .notNull(),
        /** Who asked (an operator or admin), never the subject themselves for erasure. */
        requestedBy: text('requested_by').notNull(),
        /** The operator's stated reason; required for a refusal, useful elsewhere. */
        reason: text('reason'),
        /** Closed vocabulary so refusals can be grouped honestly. */
        refusalCode: text('refusal_code').$type<DsarRefusalCodeRecord>(),
        refusalReason: text('refusal_reason'),
        /**
         * Every source the export tried: `collected` or `unavailable` with a
         * reason. A source is never silently omitted.
         */
        sources: jsonb('sources')
            .$type<readonly DsarSourceRecord[]>()
            .notNull()
            .default([]),
        /** The artifact itself for an export; null for a refusal or failed attempt. */
        artifact: jsonb('artifact').$type<Record<string, unknown>>(),
        /** SHA-256 of the canonical artifact; lets a DPO prove it was not edited. */
        artifactHash: text('artifact_hash'),
        completedAt: timestamp('completed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('dsar_requests_subject_created_idx').on(
            table.subjectUserId,
            table.createdAt.desc()
        ),
        index('dsar_requests_status_created_idx').on(
            table.status,
            table.createdAt.desc()
        ),
    ]
)

export type ComplianceEvidenceBundleRow =
    typeof complianceEvidenceBundles.$inferSelect
export type NewComplianceEvidenceBundleRow =
    typeof complianceEvidenceBundles.$inferInsert

export type DsarRequestRow = typeof dsarRequests.$inferSelect
export type NewDsarRequestRow = typeof dsarRequests.$inferInsert
