import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'

import { appContract } from '../app-contract'

import {
    assertCompleteness,
    collectContractProcedurePaths,
    emittedOperationIds,
} from './completeness'
import {
    applyStandardErrorResponses,
    platformErrorResponseBodySchema,
    PLATFORM_ERROR_STATUS_MAP,
} from './errors'
import { CONTRACT_EXCLUDED_PATHS, procedurePathKey } from './exclusions'
import { SECURITY_SCHEMES } from './security-schemes'
import { OPENAPI_VERSION_PIN, type OpenApiDocumentV1 } from './snapshot-types'

/**
 * The OpenAPI document of the composed API, at the pinned version.
 *
 * One function for both consumers: the live `/openapi.json` (and
 * `/openapi/v1.json`) endpoints and the offline `scripts/generate-openapi.ts`
 * snapshot writer, so a spec written to a file cannot differ from the one
 * the running BFF serves. It is built from `appContract`, so it describes
 * only what this process mounts.
 *
 * ── WHAT CHANGED FROM THE PREVIOUS GENERATOR ─────────────────────────────────
 * - Version pinned to OpenAPI 3.1.0 (the generator's types accept the pin and
 *   downgrade its internal 3.2 document; its `3.2.0` default is no longer
 *   inherited silently).
 * - Return is typed (`OpenApiDocumentV1`), not `Promise<unknown>`.
 * - Security schemes published in `components` (see `security-schemes.ts`).
 * - The exclusion list is applied as the generator `filter`, and afterwards
 *   completeness is asserted: contract paths vs emitted `operationId`s vs
 *   `exclusions.ts`. Any disagreement throws `OpenApiCompletenessError`
 *   instead of serving a holed document.
 * - Typed error responses use the platform status map and envelope schema
 *   (`errors.ts`), plus the documented fallback for statuses the generator
 *   cannot emit while contract error maps are not attached upstream.
 *
 * ── OPERATION IDS ────────────────────────────────────────────────────────────
 * The generator derives each `operationId` deterministically from the
 * procedure's dotted router path (`path.join(".")` in beta.46; no contract
 * in the composed surface overrides it through meta — the only `operationId`
 * occurrences in the contracts are zod schema fields). Rather than trusting
 * that derivation blindly, completeness asserts the emitted ids are exactly
 * the walked contract paths minus the exclusions, and unique. A generator
 * upgrade that changes the derivation fails here, in generation, not in a
 * client's generated SDK.
 *
 * ── EXAMPLES ─────────────────────────────────────────────────────────────────
 * The zod converter honours `.meta({ examples })` (verified against the
 * installed `@orpc/zod`: it forwards zod's `toJSONSchema`, which emits
 * `examples`). No schema in the composed contracts carries examples today,
 * so the document carries none — inventing per-operation examples here
 * would fabricate requests the contracts never declared.
 */
export async function generateOpenApiSpec(): Promise<OpenApiDocumentV1> {
    const document = await new OpenAPIGenerator({
        converters: [new ZodToJsonSchemaConverter()],
    }).generate(appContract, {
        version: OPENAPI_VERSION_PIN,
        filter: (_procedure, path) =>
            !CONTRACT_EXCLUDED_PATHS.has(procedurePathKey(path)),
        errorStatusMap: PLATFORM_ERROR_STATUS_MAP,
        customErrorResponseBodySchema: platformErrorResponseBodySchema,
        base: {
            // `info.version` is the API's version (unchanged); the snapshot
            // publication version (`v1`) lives on the serving path, the
            // artifact, and the `openapi_snapshots` row.
            info: { title: 'Deployer API', version: '1.0.0' },
            servers: [{ url: '/' }],
            components: { securitySchemes: SECURITY_SCHEMES },
        },
    })

    assertCompleteness({
        contractPaths: await collectContractProcedurePaths(appContract),
        emittedOperationIds: emittedOperationIds(document),
    })

    // Only statuses the generator did not emit (see errors.ts header).
    applyStandardErrorResponses(document)

    return document
}
