/**
 * Compatibility entry point.
 *
 * The generator now lives in `./openapi/**` (version pin, security schemes,
 * exclusions with completeness enforcement, typed error responses, snapshot
 * builder). This module re-exports that surface so existing imports
 * (`@/orpc/openapi` in the docs controller, the archived generate script's
 * consumers) keep working unchanged. `generateOpenApiSpec` keeps its name
 * and its contract — it now returns the typed `OpenApiDocumentV1` instead
 * of `Promise<unknown>`.
 */
export * from './openapi/index'
