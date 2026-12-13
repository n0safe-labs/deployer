import {
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { buildAttempts } from './build-attempt'

/**
 * C05: the ARTIFACT record of one build attempt — image, digest and the
 * evidence beside it (SBOM, provenance, signature).
 *
 * One row per attempt (`attempt_id` is unique): a build produces one image, or
 * none (compose addresses a project by name). `digest_state` is the honest
 * answer to "can this artifact be pinned?": `recorded` carries the digest,
 * `missing` carries the typed reason instead of a guessed tag. Missing evidence
 * is a typed status too — an SBOM that syft could not produce is
 * `unavailable` WITH the command an operator runs, never an invented document.
 */
export const buildArtifacts = pgTable(
    'build_artifacts',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        attemptId: uuid('attempt_id')
            .notNull()
            .references(() => buildAttempts.id, { onDelete: 'cascade' }),
        deploymentId: uuid('deployment_id'),
        serviceId: uuid('service_id'),
        projectId: uuid('project_id'),
        image: text('image').notNull(),
        digest: text('digest'),
        /** recorded | missing. */
        digestState: text('digest_state').notNull(),
        digestFailureReason: text('digest_failure_reason'),
        /** generated | unavailable | skipped. */
        sbomStatus: text('sbom_status').notNull(),
        sbomFormat: text('sbom_format'),
        sbomGenerator: text('sbom_generator'),
        sbomPackageCount: integer('sbom_package_count'),
        /** SHA-256 of the stored document; null when nothing was stored. */
        sbomDocumentSha256: text('sbom_document_sha256'),
        sbomReason: text('sbom_reason'),
        /** The exact `syft …` command an operator can run. */
        sbomManualCommand: text('sbom_manual_command'),
        sbomDocument: jsonb('sbom_document').$type<Record<string, unknown>>(),
        /** attested | missing | skipped. */
        provenanceStatus: text('provenance_status').notNull(),
        provenancePredicateType: text('provenance_predicate_type'),
        provenanceDocumentSha256: text('provenance_document_sha256'),
        provenanceBuilder: text('provenance_builder'),
        provenanceReason: text('provenance_reason'),
        provenanceManualCommand: text('provenance_manual_command'),
        provenanceDocument: jsonb('provenance_document').$type<
            Record<string, unknown>
        >(),
        /** verified | failed | skipped | unavailable. */
        signatureStatus: text('signature_status').notNull().default('skipped'),
        signatureDetail: text('signature_detail'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        // One artifact per attempt: a build produces one image or none.
        uniqueIndex('build_artifacts_attempt_uidx').on(table.attemptId),
        index('build_artifacts_project_created_idx').on(
            table.projectId,
            table.createdAt
        ),
        index('build_artifacts_service_created_idx').on(
            table.serviceId,
            table.createdAt
        ),
        // Digest lookups: which artifact produced these exact bytes.
        index('build_artifacts_digest_idx').on(table.digest),
    ]
)

export type BuildArtifactRow = typeof buildArtifacts.$inferSelect
