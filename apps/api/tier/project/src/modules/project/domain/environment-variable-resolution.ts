import type { ResolvedEnvironmentVariable } from '@deployer/project-contracts'

/**
 * ENVIRONMENT VARIABLE RESOLUTION — one value per key, and the layer that won.
 *
 * The platform stores environment variables in three places:
 *
 * 1. `projects.settings.defaultEnvironmentVariables` — project defaults;
 * 2. `environment_variables` rows — this environment;
 * 3. `services.environmentVariables` — the service being deployed.
 *
 * Precedence is the same order, last wins, which matches what the deploy path has
 * always done by hand. The point of this function is that the UI can answer "why
 * does QA differ from production?" without re-deriving that order: every row
 * carries its source.
 *
 * A secret's plaintext is never part of the answer (`value: null`, `isSecret: true`),
 * in any layer, so no caller can leak one by rendering a resolution table. Revealing
 * is a separate step-up action, never a side effect of a read.
 *
 * Pure on purpose: the layer inputs are values, so the rule is testable without a
 * database and cannot drift between callers.
 */
export type EnvironmentVariableLayer = {
    key: string
    value: string
    isSecret?: boolean
}

export type EnvironmentVariableLayers = {
    project?: Readonly<Record<string, string>> | null
    environment?: readonly EnvironmentVariableLayer[]
    service?: Readonly<Record<string, string>> | null
}

export function resolveEnvironmentVariables(
    layers: EnvironmentVariableLayers
): ResolvedEnvironmentVariable[] {
    const resolved = new Map<string, ResolvedEnvironmentVariable>()

    for (const [key, value] of Object.entries(layers.project ?? {})) {
        resolved.set(key, { key, value, isSecret: false, source: 'project' })
    }

    for (const row of layers.environment ?? []) {
        const isSecret = row.isSecret ?? false
        resolved.set(row.key, {
            key: row.key,
            value: isSecret ? null : row.value,
            isSecret,
            source: 'environment',
        })
    }

    for (const [key, value] of Object.entries(layers.service ?? {})) {
        resolved.set(key, { key, value, isSecret: false, source: 'service' })
    }

    // Deterministic order: the table renders sorted by key, not by insertion.
    return [...resolved.values()].sort((a, b) => a.key.localeCompare(b.key))
}

/**
 * A stored row as it may leave the service.
 *
 * A secret's plaintext is NEVER serialized. The row keeps `hasValue: true` so the
 * UI can say "set" and offer "replace", without the response carrying the material.
 * Revealing is a separate step-up action; it must not be a side effect of a list.
 */
export function maskEnvironmentVariable(row: {
    id: string
    key: string
    value: string
    isSecret: boolean
    description: string | null
    category: string | null
    updatedAt: Date
}): {
    id: string
    key: string
    value: string | null
    isSecret: boolean
    hasValue: boolean
    description: string | null
    category: string | null
    updatedAt: string
} {
    return {
        id: row.id,
        key: row.key,
        value: row.isSecret ? null : row.value,
        isSecret: row.isSecret,
        hasValue: row.value.length > 0,
        description: row.description,
        category: row.category,
        updatedAt: row.updatedAt.toISOString(),
    }
}
