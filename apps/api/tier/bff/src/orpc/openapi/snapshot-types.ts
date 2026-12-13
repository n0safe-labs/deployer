import type { OpenAPIDocument } from '@orpc/openapi'

/**
 * Version constants shared by the generator, the snapshot artifact, the
 * serving route, and the persistence row — kept in one dependency-free
 * module so every consumer names the same version.
 */

/**
 * The OpenAPI specification version this document is pinned to.
 *
 * The installed generator (`@orpc/openapi@2.0.0-beta.46`) builds an OpenAPI
 * 3.2 document internally and downgrades it to the requested version; its
 * `generate` options type accepts any `3.1.x` literal and stamps that exact
 * version into the output. Pinning `3.1.0` here (instead of accepting the
 * generator's `3.2.0` default) is what makes the served document, the
 * checked-in artifact, and the database snapshot the same versioned thing.
 * No procedure in the composed contract uses the 3.2-only `QUERY` method
 * (verified by walking the contract), so the pin loses nothing.
 */
export const OPENAPI_VERSION_PIN = '3.1.0' as const

/** The generated document type at the pinned version. */
export type OpenApiDocumentV1 = OpenAPIDocument<typeof OPENAPI_VERSION_PIN>

/**
 * Minimal structural view of a generated operation — only the members this
 * package reads or writes. The generator's type package is not resolvable
 * in this install (`@openapi-spec/types` ships no `dist/`), so
 * `OpenAPIDocument` falls back to `any`; consumers narrow `document.paths`
 * to these types from `unknown` at the boundary instead of depending on
 * that resolution (which also keeps working when the real types appear).
 */
export interface OpenApiMediaTypeObject {
    schema?: unknown
}

export interface OpenApiResponseObject {
    description?: string
    content?: Record<string, OpenApiMediaTypeObject>
}

export interface OpenApiOperation {
    operationId?: string
    responses?: Record<string, OpenApiResponseObject>
}

/** HTTP method keys an OpenAPI path item can carry an operation under (3.1). */
export interface OpenApiPathItem {
    get?: OpenApiOperation
    put?: OpenApiOperation
    post?: OpenApiOperation
    delete?: OpenApiOperation
    options?: OpenApiOperation
    head?: OpenApiOperation
    patch?: OpenApiOperation
    trace?: OpenApiOperation
}

/**
 * Snapshot (artifact / serving path / DB row) version of the document.
 * Distinct from the OpenAPI spec version above: `v1` is *our* publication
 * version of the document, served at `GET /openapi/v1.json`.
 */
export const OPENAPI_SNAPSHOT_VERSION = 'v1' as const

/**
 * Identity of the generator that produced the document, stored on every
 * snapshot row. Bump together with the `catalog:orpc` pin in the root
 * `package.json` (currently `@orpc/openapi` / `@orpc/zod` 2.0.0-beta.46);
 * the snapshot test recomputes the artifact from the installed generator,
 * so a stale value here shows up as a content mismatch, not silently.
 */
export const GENERATOR_VERSION =
    '@orpc/openapi@2.0.0-beta.46 (OpenAPIGenerator + ZodToJsonSchemaConverter)' as const
