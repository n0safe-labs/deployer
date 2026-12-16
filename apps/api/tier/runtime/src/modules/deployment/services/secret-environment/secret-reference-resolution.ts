import { and, eq, inArray } from 'drizzle-orm'
import { Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { environmentVariables } from '@deployer/schema/global/project/environment'
import {
    parseSecretReferenceValue,
    secretReferenceText,
    secretReferences,
} from '@deployer/schema/global/project/secret-reference'

import {
    RuntimeDb,
    RuntimeDatabasePort,
} from '../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../core/runtime.errors'

/**
 * Deploy-time resolution of whole-value secret references (E07).
 *
 * A FIXED (non-dynamic) runtime variable whose entire value is
 * `${{secrets.NAME}}` names a `secret_references` binding in the service's
 * project (NAME → sealed `environment_variables` row, the declarative secret
 * registry). The stored service row keeps ONLY the reference; the plaintext
 * behind the binding is substituted here, in memory, at the moment the
 * runtime environment map is assembled for the runner — after the build/runtime
 * split, so a build-scoped key never reaches this resolver. Build-time
 * registry references are unsupported by design: the build-secrets map is
 * sealed for the builder without registry resolution (see the
 * `resolveSecretEnvironment` build call site in the deployment service).
 *
 * ── NOT DYNAMIC TEMPLATES ────────────────────────────────────────────────────
 * A dynamic row's `template` may contain `${secrets.KEY}` / `${{secrets.KEY}}`
 * tokens with same-scope lookup semantics (project tier's
 * `dynamic-variable-template` module). Those are resolved when the row is
 * SAVED and never reach this module as a registry reference: this resolver
 * only sees the assembled runtime map, only whole-value matches count, and a
 * token embedded in larger text is left exactly as written.
 *
 * ── NEVER LOGGED, NEVER READ BACK ────────────────────────────────────────────
 * The resolved plaintext exists only in the returned map. Nothing here logs a
 * value, and no read path calls this module: reads return the literal
 * reference text. A missing binding, or a bound row that is missing or empty,
 * refuses the deployment — a workload started with the reference literal or
 * a blank token would fail later and pretend the secret was configured.
 */

type DbRequirements = RuntimeDb | RuntimeDatabasePort

/**
 * The stable machine-readable token for this refusal. `RuntimeInvalid` (the
 * error class every other secret-environment refusal uses) carries only a
 * `reason` sentence — there is no `code` field to set — so the code travels
 * as the message prefix, which is also what the screen shows.
 */
export const SECRET_REFERENCE_UNRESOLVED_CODE = 'SECRET_REFERENCE_UNRESOLVED'

/** The refusal sentence: env key, literal reference and secret name — never a value. */
export function secretReferenceUnresolvedMessage(input: {
    readonly key: string
    readonly name: string
    readonly detail: string
}): string {
    return (
        `${SECRET_REFERENCE_UNRESOLVED_CODE}: Environment variable '${input.key}' ` +
        `references '${secretReferenceText(input.name)}' (secret '${input.name}'), ` +
        `which cannot be resolved: ${input.detail}`
    )
}

function unresolved(input: {
    key: string
    name: string
    detail: string
}): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: secretReferenceUnresolvedMessage(input),
    })
}

/**
 * Substitute already-loaded plaintexts into the whole-value references of
 * `values`. Pure apart from the refusal: a reference whose name is absent
 * from `resolved`, or present with an empty value, throws
 * {@link SECRET_REFERENCE_UNRESOLVED_CODE}. Values that are not whole-value
 * references pass through untouched, and a map with no reference is returned
 * as-is (same object), matching `resolveSecretEnvironment`'s no-op contract.
 */
export type SecretReferenceClassification = 'secret' | 'non-secret' | 'sealed'

function referenceKeyResolvable(
    key: string,
    classification?: Readonly<Record<string, SecretReferenceClassification>>
): boolean {
    return classification?.[key] !== 'non-secret'
}

export function substituteSecretReferences(
    values: Record<string, string>,
    resolved: ReadonlyMap<string, string>,
    classification?: Readonly<Record<string, SecretReferenceClassification>>
): Record<string, string> {
    let out: Record<string, string> | null = null
    for (const [key, value] of Object.entries(values)) {
        if (!referenceKeyResolvable(key, classification)) continue
        const name = parseSecretReferenceValue(value)
        if (name === null) continue
        const plaintext = resolved.get(name)
        if (plaintext === undefined) {
            throw unresolved({
                key,
                name,
                detail: `no secret named '${name}' is bound in this project. Bind it in the project's secret registry, then redeploy.`,
            })
        }
        if (plaintext === '') {
            throw unresolved({
                key,
                name,
                detail: `secret '${name}' is bound but its value is empty. Set a value for it, then redeploy.`,
            })
        }
        out ??= { ...values }
        out[key] = plaintext
    }
    return out ?? values
}

/** Resolve a bound secret's plaintext by registry name; null when unbound. */
export type SecretReferenceLookup = (name: string) => Promise<string | null>

/**
 * Async form of {@link substituteSecretReferences} over an injected lookup —
 * the seam specs use, and the shape a caller without a database needs. Each
 * distinct name is loaded once.
 */
export async function resolveSecretReferenceValues(
    values: Record<string, string>,
    lookup: SecretReferenceLookup,
    classification?: Readonly<Record<string, SecretReferenceClassification>>
): Promise<Record<string, string>> {
    const names = new Set<string>()
    for (const [key, value] of Object.entries(values)) {
        if (!referenceKeyResolvable(key, classification)) continue
        const name = parseSecretReferenceValue(value)
        if (name !== null) names.add(name)
    }
    if (names.size === 0) return values

    const resolved = new Map<string, string>()
    for (const name of names) {
        const plaintext = await lookup(name)
        if (plaintext !== null) resolved.set(name, plaintext)
    }
    return substituteSecretReferences(values, resolved, classification)
}

/**
 * The deploy-time resolver: read the project's bindings for exactly the
 * names the runtime map references, and substitute their sealed values.
 *
 * The join selects `environment_variables.value` through its encrypted-text
 * codec (the same column the secrets-provider reference index reads), so the
 * plaintext exists only in this process's memory and in the returned map.
 * Scoped by `projectId`: a binding from another project is indistinguishable
 * from a missing one, and refuses the same way.
 */
export function resolveSecretReferencesInEnvironment(
    values: Record<string, string>,
    projectId: string,
    classification?: Readonly<Record<string, SecretReferenceClassification>>
): Effect.Effect<
    Record<string, string>,
    DbError | RuntimeInvalid,
    DbRequirements
> {
    return Effect.gen(function* () {
        const names = new Set<string>()
        for (const [key, value] of Object.entries(values)) {
            if (!referenceKeyResolvable(key, classification)) continue
            const name = parseSecretReferenceValue(value)
            if (name !== null) names.add(name)
        }
        if (names.size === 0) return values

        const database = yield* RuntimeDb
        const rows = yield* database.use((db) =>
            db
                .select({
                    name: secretReferences.name,
                    value: environmentVariables.value,
                })
                .from(secretReferences)
                .innerJoin(
                    environmentVariables,
                    eq(environmentVariables.id, secretReferences.variableId)
                )
                .where(
                    and(
                        eq(secretReferences.projectId, projectId),
                        inArray(secretReferences.name, [...names])
                    )
                )
        )
        const resolved = new Map<string, string>()
        for (const row of rows) resolved.set(row.name, row.value)

        return yield* Effect.try({
            try: () =>
                substituteSecretReferences(values, resolved, classification),
            catch: (error) =>
                error instanceof RuntimeInvalid
                    ? error
                    : unresolved({
                          key: '(unknown)',
                          name: '(unknown)',
                          detail: 'the secret registry could not be read.',
                      }),
        })
    })
}
