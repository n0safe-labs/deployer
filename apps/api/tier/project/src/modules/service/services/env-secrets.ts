import type { EnvVariableScope } from '@deployer/contracts-entities'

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
 * that exist in `values` with a non-empty value — a secret name with no value
 * masks nothing (and masking it would hide that it is empty), and a renamed key
 * would otherwise come back as a phantom entry.
 */
export function normalizeSecretKeys(
    keys: readonly string[] | null | undefined,
    values: Record<string, string> | null
): string[] | null {
    if (keys === null || keys === undefined) return null
    const present = new Set(
        Object.entries(values ?? {})
            .filter(([, value]) => value !== '')
            .map(([key]) => key)
    )
    const kept = [...new Set(keys)].filter((key) => present.has(key)).sort()
    return kept.length > 0 ? kept : null
}

/**
 * Per-key audit of the last write to a secret: who and when. Never a value —
 * that is the whole point of keeping it beside an encrypted column.
 */
export type EnvironmentVariableAudit = Record<
    string,
    { readonly at: string; readonly by: string }
>

/**
 * Fold one write into the audit map (PROJ-021's "last changed by/at").
 *
 * A secret whose value actually changed — or that has no entry yet — records
 * `{ at, by }`; an unchanged secret keeps the entry it had; a key that is no
 * longer secret, or no longer present, leaves. Recording only secrets keeps the
 * map small and matches what the UI shows on a masked row.
 */
export function recordSecretChanges(input: {
    readonly previous: Record<string, string> | null
    readonly next: Record<string, string> | null
    readonly secretKeys: readonly string[] | null | undefined
    readonly previousAudit?: EnvironmentVariableAudit | null
    readonly by: string
    readonly at: string
}): EnvironmentVariableAudit | null {
    const audit: EnvironmentVariableAudit = {}
    for (const key of input.secretKeys ?? []) {
        const value = input.next?.[key]
        if (value === undefined) continue
        const prior = input.previousAudit?.[key]
        audit[key] =
            prior && input.previous?.[key] === value
                ? prior
                : { at: input.at, by: input.by }
    }
    return Object.keys(audit).length > 0 ? audit : null
}

export type EnvironmentUpdate = {
    /** The incoming map, or undefined when the caller did not touch it. */
    readonly environmentVariables?: Record<string, string> | null
    /** The incoming secret list, or undefined when the caller did not touch it. */
    readonly secretEnvironmentVariables?: string[] | null
    /** PROJ-025: the incoming `key → build|runtime|both` map. */
    readonly environmentVariableScopes?:
        | Readonly<Record<string, EnvVariableScope>>
        | null
    readonly current: Record<string, string> | null
    readonly currentSecretKeys?: readonly string[] | null
    readonly currentScopes?:
        | Readonly<Record<string, EnvVariableScope>>
        | null
}

export type MergedEnvironment = {
    environmentVariables?: Record<string, string> | null
    secretEnvironmentVariables?: string[] | null
    environmentVariableScopes?: Record<string, EnvVariableScope> | null
}

/**
 * PROJ-025: the scope map normalised against the values it describes — only keys
 * that have a value, `runtime` dropped because it IS the default, deterministic
 * order. A build-only key whose value was removed must not outlive it.
 */
export function normalizeVariableScopes(
    scopes: Readonly<Record<string, EnvVariableScope>> | null | undefined,
    values: Record<string, string> | null
): Record<string, EnvVariableScope> | null {
    if (scopes === null || scopes === undefined) return null
    const present = new Set(Object.keys(values ?? {}))
    const kept: [string, EnvVariableScope][] = []
    for (const [key, scope] of Object.entries(scopes)) {
        if (!present.has(key) || scope === 'runtime') continue
        kept.push([key, scope])
    }
    kept.sort(([a], [b]) => a.localeCompare(b))
    return kept.length > 0 ? Object.fromEntries(kept) : null
}

/**
 * Merge an update over what is stored: masked entries keep the stored value,
 * every other entry is written as sent. An empty value does not clear a stored
 * secret (the caller cannot see it; a `.env` export omits it) and never marks a
 * variable secret (masking a blank would hide it). Only fields the caller
 * addressed are returned, so an untouched column is not rewritten (and an
 * untouched secret list is not silently emptied).
 */
export function mergeEnvironmentUpdate(
    update: EnvironmentUpdate
): MergedEnvironment {
    const touchedValues = update.environmentVariables !== undefined
    const touchedSecrets = update.secretEnvironmentVariables !== undefined
    const touchedScopes = update.environmentVariableScopes !== undefined
    if (!touchedValues && !touchedSecrets && !touchedScopes) return {}

    const currentSecrets = new Set(update.currentSecretKeys ?? [])
    /** What the incoming entry means for the stored row. */
    const resolveEntry = (key: string, value: string): string | undefined => {
        // A masked value the row never had is not a value.
        if (value === MASKED_ENV_VALUE) return update.current?.[key]
        // An empty value is not a replacement for a value the caller cannot
        // see: a `.env` export writes a secret as omitted, and re-importing it
        // must not wipe the stored secret.
        if (value === '' && currentSecrets.has(key)) {
            return update.current?.[key]
        }
        return value
    }

    const written: Record<string, string> | null = !touchedValues
        ? update.current
        : update.environmentVariables === null
          ? null
          : Object.fromEntries(
                Object.entries(update.environmentVariables)
                    .map(([key, value]): [string, string | undefined] => [
                        key,
                        resolveEntry(key, value),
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
        written
    )

    const currentScopes = update.currentScopes ?? null
    const scopes = normalizeVariableScopes(
        touchedScopes ? update.environmentVariableScopes : currentScopes,
        written
    )

    return {
        ...(touchedValues ? { environmentVariables: written } : {}),
        // Rewritten whenever EITHER field moved: a value removed from the map
        // must leave the secret list too.
        secretEnvironmentVariables: secretKeys,
        // PROJ-025: the scope map follows the values it describes. Written when
        // the scopes were addressed or a stored scope had to be pruned with its
        // value; an untouched, empty column stays untouched.
        ...(touchedScopes || (touchedValues && currentScopes !== null)
            ? { environmentVariableScopes: scopes }
            : {}),
    }
}
