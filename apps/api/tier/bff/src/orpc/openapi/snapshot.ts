import { createHash } from 'node:crypto'

import { emittedOperationIds } from './completeness'
import { EXCLUDED_PROCEDURES } from './exclusions'
import {
    GENERATOR_VERSION,
    OPENAPI_SNAPSHOT_VERSION,
    OPENAPI_VERSION_PIN,
    type OpenApiDocumentV1,
} from './snapshot-types'

export {
    GENERATOR_VERSION,
    OPENAPI_SNAPSHOT_VERSION,
    OPENAPI_VERSION_PIN,
    type OpenApiDocumentV1,
} from './snapshot-types'

/**
 * Versioned snapshot persistence, in its two writer paths.
 *
 * ── THE ARTIFACT (checked in, written by `scripts/generate-openapi.ts`) ─────
 * `buildSnapshotArtifact` wraps the document with its version, generator
 * identity, operation count, exclusions, and content hash. The script writes
 * that wrapper to `snapshot-v1.json` beside this module; the spec in this
 * directory regenerates the document and asserts the artifact is identical,
 * so the file cannot drift from the contract unnoticed.
 *
 * ── THE TABLE ROW (migration slot 0182) ─────────────────────────────────────
 * `toSnapshotRow` builds the `openapi_snapshots` row (see
 * `packages/schema/src/global/platform/openapi-snapshot.ts`). The BFF has the
 * database stack (drizzle + `@deployer/schema`) to insert it; the offline
 * script intentionally does not reach for a database — it prints the hash
 * and writes the artifact, and a service-side writer inserts the row with
 * the same builder so the two paths can never disagree about identity.
 * `id` is derived from version + content hash (not a random uuid) so
 * re-persisting the same document is idempotent, matching the unique index
 * on `(version, content_hash)`.
 *
 * ── HASHING ──────────────────────────────────────────────────────────────────
 * `contentHashOf` hashes a canonical serialization (object keys sorted
 * recursively, `undefined` dropped), so the hash is a property of the
 * document's content, not of the generator's incidental key order. The same
 * canonical form is used by the script's `--check`, the artifact test, and
 * the database row.
 */

/** Deterministic JSON: sorted object keys, arrays in order, no `undefined`. */
export function canonicalStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return value === undefined ||
            typeof value === 'function' ||
            typeof value === 'symbol'
            ? 'null'
            : JSON.stringify(value)
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalStringify(item)).join(',')}]`
    }
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries
        .map(
            ([key, entryValue]) =>
                `${JSON.stringify(key)}:${canonicalStringify(entryValue)}`
        )
        .join(',')}}`
}

/** `sha256:<hex>` of the document's canonical form. */
export function contentHashOf(document: unknown): string {
    const digest = createHash('sha256')
        .update(canonicalStringify(document))
        .digest('hex')
    return `sha256:${digest}`
}

export interface OpenApiSnapshotArtifact {
    readonly version: typeof OPENAPI_SNAPSHOT_VERSION
    readonly openapiVersion: typeof OPENAPI_VERSION_PIN
    readonly generatorVersion: typeof GENERATOR_VERSION
    readonly contentHash: string
    readonly operationCount: number
    readonly excludedProcedures: readonly {
        readonly procedurePath: string
        readonly reason: string
        readonly kind: string
    }[]
    readonly document: OpenApiDocumentV1
}

/** Wrap a generated document into its persistable/artifact form. */
export function buildSnapshotArtifact(
    document: OpenApiDocumentV1
): OpenApiSnapshotArtifact {
    return {
        version: OPENAPI_SNAPSHOT_VERSION,
        openapiVersion: OPENAPI_VERSION_PIN,
        generatorVersion: GENERATOR_VERSION,
        contentHash: contentHashOf(document),
        operationCount: emittedOperationIds(document).length,
        excludedProcedures: EXCLUDED_PROCEDURES.map((entry) => ({
            procedurePath: entry.procedurePath,
            reason: entry.reason,
            kind: entry.kind,
        })),
        document,
    }
}

/**
 * The `openapi_snapshots` row for an artifact.
 * Shape mirrors `NewOpenApiSnapshotRow` in `@deployer/schema` (kept local so
 * this module stays free of a schema-package import; the schema-side test
 * surface is the table definition itself).
 */
export interface OpenApiSnapshotRow {
    readonly id: string
    readonly version: typeof OPENAPI_SNAPSHOT_VERSION
    readonly contentHash: string
    readonly document: OpenApiDocumentV1
    readonly generatorVersion: typeof GENERATOR_VERSION
    readonly createdAt: Date
}

export function toSnapshotRow(
    artifact: OpenApiSnapshotArtifact,
    createdAt: Date = new Date()
): OpenApiSnapshotRow {
    return {
        id: `${artifact.version}:${artifact.contentHash}`,
        version: artifact.version,
        contentHash: artifact.contentHash,
        document: artifact.document,
        generatorVersion: artifact.generatorVersion,
        createdAt,
    }
}
