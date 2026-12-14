import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { environmentKindSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * ENVIRONMENT OVERRIDE MATRIX (E03-C).
 *
 * One project default per key, plus per-environment overrides, stated
 * explicitly per cell: `inherited` means the environment stores nothing for
 * that key and the runtime resolves the project default; `stored` means an
 * override row/value exists here. The effective value the UI shows is the
 * same value runtime resolution computes:
 *
 * - variables: `projects.settings.defaultEnvironmentVariables` (project
 *   default) < the environment-layer row in `environment_variables`
 *   (`environmentId` = env, `serviceId IS NULL`) — exactly the layering
 *   `resolveEnvironmentVariables` already applies at deploy time. A secret
 *   row never returns its clear value: the cell carries `value: null` and
 *   `effectiveDisplay: '***'`; `stored` still says whether a row exists.
 * - replicas: `projects.settings.defaultReplicas` (project default) <
 *   `projects.settings.environments.<environmentName>.replicas`, the map the
 *   runtime configuration accessor reads for per-environment replica bounds.
 *   `{}` (or absent) means inherit. The replica row's `defaultDisplay` is
 *   `"min..max"`; a stored cell's `value` is the JSON string of its bounds
 *   (null when inherited) and `effectiveDisplay` the effective `"min..max"`.
 *
 * Writes discriminate the value by `kind` at the service: a variable value
 * is a string, a replicas value is `{ min, max }`. `setOverride` and
 * `clearOverride` accept an OPTIONAL `kind` (inferred from the value/key
 * when omitted) so the documented `{ environmentId, key, value }` and
 * `{ environmentId, key }` bodies remain valid.
 *
 * The environment must belong to the project and a variable may only
 * override a key present in the project defaults; both refusals are typed
 * domain errors whose code rides in the public message (see the project
 * service's `environment-matrix.errors`). Replica rows are keyed by the
 * environment row itself (`key: 'replicas'`), so they never hit the
 * key-not-inherited refusal.
 */

export const environmentMatrixReplicaBoundsSchema = z
    .object({
        min: z.number().int().min(0).max(100),
        max: z.number().int().min(0).max(100),
    })
    .strict()
export type EnvironmentMatrixReplicaBounds = z.infer<
    typeof environmentMatrixReplicaBoundsSchema
>

export const environmentMatrixKindSchema = z.enum(['variable', 'replicas'])
export type EnvironmentMatrixKind = z.infer<typeof environmentMatrixKindSchema>

/** The environment this matrix row addresses, in the project's own order. */
export const environmentMatrixEnvironmentSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    kind: environmentKindSchema,
    /** `environments.isActive = false`: paused, no new deploys land here. */
    paused: z.boolean(),
})
export type EnvironmentMatrixEnvironment = z.infer<
    typeof environmentMatrixEnvironmentSchema
>

/**
 * One environment's answer for one row.
 *
 * - `inherited`: no override is stored (no environment row for a variable;
 *   no/`{}` replicas bounds for replicas) — the effective value IS the
 *   project default.
 * - `stored`: an override exists. It is the negation of `inherited` today,
 *   stated separately because a secret cell must say "a value is stored"
 *   without ever showing it.
 * - `value`: the stored override itself — the variable's clear string for a
 *   non-secret row, `null` for a secret row or an inherited cell; for
 *   replicas the JSON string of `{ min, max }`, or `null` when inherited.
 * - `effectiveDisplay`: what the runtime resolves for this environment —
 *   the override when stored, else the default; `'***'` for a secret row;
 *   `"min..max"` for replicas.
 */
export const environmentMatrixCellSchema = z.object({
    environmentId: z.uuid(),
    inherited: z.boolean(),
    value: z.string().nullable(),
    effectiveDisplay: z.string(),
    stored: z.boolean(),
})
export type EnvironmentMatrixCell = z.infer<typeof environmentMatrixCellSchema>

export const environmentMatrixRowSchema = z.object({
    key: z.string(),
    kind: environmentMatrixKindSchema,
    /** The project default, as displayed (`'***'` never applies here). */
    defaultDisplay: z.string(),
    cells: z.array(environmentMatrixCellSchema),
})
export type EnvironmentMatrixRow = z.infer<typeof environmentMatrixRowSchema>

export const environmentMatrixViewSchema = z.object({
    projectId: z.uuid(),
    defaults: z.object({
        variables: z.record(z.string(), z.string()),
        replicas: environmentMatrixReplicaBoundsSchema,
    }),
    environments: z.array(environmentMatrixEnvironmentSchema),
    rows: z.array(environmentMatrixRowSchema),
    generatedAt: z.string(),
})
export type EnvironmentMatrixView = z.infer<typeof environmentMatrixViewSchema>

/**
 * A matrix write value, discriminated by `kind` at the service: a string for
 * a variable, `{ min, max }` for replicas. The cross-field replica rule
 * (`max >= min`) is the service's typed refusal, not a schema refine, so
 * the refusal carries its machine-readable code.
 */
export const environmentMatrixValueSchema = z.union([
    z.string(),
    environmentMatrixReplicaBoundsSchema,
])
export type EnvironmentMatrixValue = z.infer<
    typeof environmentMatrixValueSchema
>

export const environmentMatrixSetDefaultInputSchema = z
    .object({
        key: z.string().min(1).max(256),
        kind: environmentMatrixKindSchema,
        value: environmentMatrixValueSchema,
    })
    .strict()
export type EnvironmentMatrixSetDefaultInput = z.infer<
    typeof environmentMatrixSetDefaultInputSchema
>

export const environmentMatrixSetOverrideInputSchema = z
    .object({
        environmentId: z.uuid(),
        key: z.string().min(1).max(256),
        kind: environmentMatrixKindSchema.optional(),
        value: environmentMatrixValueSchema,
    })
    .strict()
export type EnvironmentMatrixSetOverrideInput = z.infer<
    typeof environmentMatrixSetOverrideInputSchema
>

export const environmentMatrixClearOverrideInputSchema = z
    .object({
        environmentId: z.uuid(),
        key: z.string().min(1).max(256),
        kind: environmentMatrixKindSchema.optional(),
    })
    .strict()
export type EnvironmentMatrixClearOverrideInput = z.infer<
    typeof environmentMatrixClearOverrideInputSchema
>

const environmentMatrixOps = standard.zod(
    environmentMatrixViewSchema,
    'environmentMatrix'
)

/** GET /projects/{id}/environments/matrix — the whole matrix, refreshed. */
export const projectGetEnvironmentMatrixContract = environmentMatrixOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .input((b) => b.params((p) => p`/${p('id', z.uuid())}/environments/matrix`))
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 404 for an unknown project; 403 when the caller may only... read is right.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/** POST /projects/{id}/environments/matrix/defaults — write project default. */
export const projectSetEnvironmentMatrixDefaultContract = environmentMatrixOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/${p('id', z.uuid())}/environments/matrix/defaults`
            )
            .body(environmentMatrixSetDefaultInputSchema)
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 400 invalid key/value kind or replica range (typed codes in the
        // message); 404 unknown project; 403 read-only caller.
        ...standardDomainErrorContracts(e),
    ])
    .build()

/** POST /projects/{id}/environments/matrix/overrides — store an override. */
export const projectSetEnvironmentMatrixOverrideContract = environmentMatrixOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/${p('id', z.uuid())}/environments/matrix/overrides`
            )
            .body(environmentMatrixSetOverrideInputSchema)
    )
    .output((b) => b.entitySchema)
    .errors((e) => [
        // 400 key not in defaults / environment of another project /
        // invalid replica range (typed codes in the message).
        ...standardDomainErrorContracts(e),
    ])
    .build()

/** POST /projects/{id}/environments/matrix/overrides/clear — back to inherit. */
export const projectClearEnvironmentMatrixOverrideContract =
    environmentMatrixOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/${p('id', z.uuid())}/environments/matrix/overrides/clear`
                )
                .body(environmentMatrixClearOverrideInputSchema)
        )
        .output((b) => b.entitySchema)
        .errors((e) => [
            // 400 environment of another project (typed code in the message).
            ...standardDomainErrorContracts(e),
        ])
        .build()

/**
 * The four matrix procedures as one router, for the BFF's typed client
 * (`effectFor('project', projectEnvironmentMatrixContract)`). The primary
 * registers the same procedures on `projectContract` under
 * `getEnvironmentMatrix` / `setEnvironmentMatrixDefault` /
 * `setEnvironmentMatrixOverride` / `clearEnvironmentMatrixOverride`.
 */
export const projectEnvironmentMatrixContract = oc.router({
    getEnvironmentMatrix: projectGetEnvironmentMatrixContract,
    setEnvironmentMatrixDefault: projectSetEnvironmentMatrixDefaultContract,
    setEnvironmentMatrixOverride: projectSetEnvironmentMatrixOverrideContract,
    clearEnvironmentMatrixOverride:
        projectClearEnvironmentMatrixOverrideContract,
})

export type ProjectEnvironmentMatrixContract =
    typeof projectEnvironmentMatrixContract
