/**
 * The versioned OpenAPI document surface of the BFF.
 *
 * `../openapi.ts` re-exports this barrel so existing imports
 * (`@/orpc/openapi`) keep working; new code should import from here directly
 * (relative imports, so the offline root script can load the same modules
 * without the `@/` alias).
 */
// `snapshot` re-exports `snapshot-types`, and `generate` consumes it —
// star-exporting `snapshot-types` (or generate's type re-export) as well
// would make those names ambiguous through this barrel.
export * from './completeness'
export * from './errors'
export * from './exclusions'
export * from './generate'
export * from './security-schemes'
export * from './snapshot'
