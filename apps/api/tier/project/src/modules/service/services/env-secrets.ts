import { MASKED_ENV_VALUE } from '@deployer/project-contracts/modules/project/environment-variables/shared'

/**
 * Secret semantics for the service environment store (PROJ-021).
 *
 * `services.environment_variables` holds `{ KEY: value }` and is encrypted at
 * rest (PROJ-020); `secret_environment_variables` names the KEYS whose value must
 * never leave the server. This module is the ONLY policy about those two
 * columns: it masks on read and merges write-only on update.
 *
 * WHY A SENTINEL AND NOT A SEPARATE "unchanged" FLAG
 * A client round-trips what it read: it sends back `***` for a secret it did not
 * edit. Treating the sentinel as "keep the stored value" is what makes an update
 * idempotent without the API having to track per-key intent. A masked value with
 * no stored counterpart is dropped — there is nothing to keep, and storing the
 * mask itself would destroy a real variable one write later.
 *
 * The sentinel itself is owned by the contract (`MASKED_ENV_VALUE`) so the wire
 * shape and the merge policy cannot drift.
 */
export { MASKED_ENV_VALUE }

/** Mask the values of `secretKeys`, leaving every other key readable. */
export function maskEnvValues(
    values: Record<string, string> | null | undefined,
    secretKeys: readonly string[] | null | undefined
): Record<string, string> | null {
    if (values === null || values === undefined) return null
    const secrets = new Set(secretKeys ?? [])
    return Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
            key,
            secrets.has(key) ? MASKED_ENV_VALUE : value,
        ])
    )
}

/** Drop entries whose value is the mask: a create/import has nothing to keep. */
export function stripMaskedEnvValues(
    values: Record<string, string> | null | undefined
): Record<string, string> | null {
    if (values === null || values === undefined) return null
    return Object.fromEntries(
        Object.entries(values).filter(([, value]) => value !== MASKED_ENV_VALUE)
    )
}

/**
 * The secret list, normalised: no duplicates, deterministic order, and only keys
 * that exist in `values` — a secret name with no value masks nothing and would
 * come back as a phantom entry after a rename.
 */
export function normalizeSecretKeys(
    keys: readonly string[] | null | undefined,
    values: Record<string, string> | null
): string[] | null {
    if (keys === null || keys === undefined) return null
    const present = new Set(Object.keys(values ?? {}))
    const kept = [...new Set(keys)].filter((key) => present.has(key)).sort()
    return kept.length > 0 ? kept : null
}

export type EnvironmentUpdate = {
    /** The incoming map, or undefined when the caller did not touch it. */
    readonly environmentVariables?: Record<string, string> | null
    /** The incoming secret list, or undefined when the caller did not touch it. */
    readonly secretEnvironmentVariables?: string[] | null
    readonly current: Record<string, string> | null
    readonly currentSecretKeys?: readonly string[] | null
}

export type MergedEnvironment = {
    environmentVariables?: Record<string, string> | null
    secretEnvironmentVariables?: string[] | null
}

/**
 * Merge an update over what is stored: masked entries keep the stored value,
 * every other entry is written as sent. Only fields the caller addressed are
 * returned, so an untouched column is not rewritten (and an untouched secret
 * list is not silently emptied).
 */
export function mergeEnvironmentUpdate(
    update: EnvironmentUpdate
): MergedEnvironment {
    const touchedValues = update.environmentVariables !== undefined
    const touchedSecrets = update.secretEnvironmentVariables !== undefined
    if (!touchedValues && !touchedSecrets) return {}

    const merged: Record<string, string> | null = !touchedValues
        ? update.current
        : update.environmentVariables === null
          ? null
          : Object.fromEntries(
                Object.entries(update.environmentVariables)
                    .map(([key, value]): [string, string | undefined] => [
                        key,
                        // A masked value the row never had is not a value.
                        value === MASKED_ENV_VALUE
                            ? update.current?.[key]
                            : value,
                    ])
                    .filter(
                        (entry): entry is [string, string] =>
                            entry[1] !== undefined
                    )
            )

    const secretKeys = normalizeSecretKeys(
        touchedSecrets
            ? update.secretEnvironmentVariables
            : update.currentSecretKeys,
        merged
    )

    return {
        ...(touchedValues ? { environmentVariables: merged } : {}),
        // Rewritten whenever EITHER field moved: a value removed from the map
        // must leave the secret list too.
        secretEnvironmentVariables: secretKeys,
    }
}
