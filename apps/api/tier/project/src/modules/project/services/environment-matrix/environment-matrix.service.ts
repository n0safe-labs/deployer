import { Context, Effect } from 'effect'

import {
    MASKED_ENV_VALUE,
    envVariableKeySchema,
} from '@deployer/project-contracts/modules/project/environment-variables/shared'
import type {
    EnvironmentMatrixClearOverrideInput,
    EnvironmentMatrixKind,
    EnvironmentMatrixReplicaBounds,
    EnvironmentMatrixSetDefaultInput,
    EnvironmentMatrixSetOverrideInput,
    EnvironmentMatrixValue,
    EnvironmentMatrixView,
} from '@deployer/project-contracts/modules/project/environments/matrix'
import { scanSecrets } from '@deployer/shared/core/modules/secrets/scan'

import {
    ProjectConflict,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { refuse } from '../../project-effects'
import {
    EnvironmentVariableStore,
    type EnvironmentVariableRecord,
} from '../../repositories/environment-variable.repository'
import { ProjectStore } from '../../repositories/project.repository'

import { assertProjectAccess } from '../project-access'

import {
    EnvironmentOverrideEnvironmentMismatch,
    EnvironmentOverrideKeyInvalid,
    EnvironmentOverrideKeyNotInherited,
    EnvironmentOverrideReplicaRangeInvalid,
    EnvironmentOverrideSecretValueInvalid,
    EnvironmentOverrideValueKindMismatch,
    type EnvironmentMatrixFailure,
} from './environment-matrix.errors'

/**
 * ENVIRONMENT OVERRIDE MATRIX — one project default, per-environment
 * overrides, stated explicitly (E03-C).
 *
 * Storage is the platform's existing stores — this service adds no table
 * and no second copy of either layer:
 *
 * - Variables: the project default is
 *   `projects.settings.defaultEnvironmentVariables`; a per-environment
 *   override is the environment-layer row in `environment_variables`
 *   (`serviceId IS NULL`), encrypted by the schema codec. Deploy-time
 *   resolution already reads project default < environment row
 *   (`resolveEnvironmentVariables`), so the matrix writes and reads the
 *   very rows the runtime resolves.
 * - Replicas: the project default is `projects.settings.defaultReplicas`;
 *   a per-environment override is
 *   `projects.settings.environments.<environmentName>.replicas`, the map
 *   the runtime configuration accessor reads for replica bounds (`{}`
 *   means inherit).
 *
 * `setDefault` writes the owner scope, `setOverride` stores an override,
 * `clearOverride` deletes it (variable row gone / replicas `{}`) so the
 * cell returns to inherit. Every procedure answers the refreshed view, so
 * what the UI shows after a write is what the next read computes.
 *
 * Access goes through the canonical `assertProjectAccess`
 * (`../project-access`): `read` for the view, `manage` for writes. It
 * returns the project row, which the write paths reuse for the current
 * settings instead of re-reading.
 */

/** The row key the replicas axis is addressed by in every body. */
export const MATRIX_REPLICAS_KEY = 'replicas'

/** The bounds a project with no saved default resolves to (`{1,1}` rules default). */
export const FALLBACK_DEFAULT_REPLICAS: EnvironmentMatrixReplicaBounds = {
    min: 1,
    max: 1,
}

type StoredReplicaBounds = { min?: number; max?: number }

type MatrixSettings = {
    defaultEnvironmentVariables?: Record<string, string>
    defaultReplicas?: EnvironmentMatrixReplicaBounds
    environments?: Record<
        string,
        { replicas?: StoredReplicaBounds } & Record<string, unknown>
    >
}

type MatrixEnvironmentRow = {
    id: string
    name: string
    kind: 'stable' | 'preview' | 'ephemeral'
    isActive: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function matrixSettings(project: { settings: unknown }): MatrixSettings {
    return (project.settings as MatrixSettings | null | undefined) ?? {}
}

function storedBound(value: unknown): number | undefined {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 0 &&
        value <= 100
        ? value
        : undefined
}

/** The saved project default, or the `{1,1}` fallback when absent/invalid. */
function readDefaultReplicas(
    settings: MatrixSettings
): EnvironmentMatrixReplicaBounds {
    const raw = settings.defaultReplicas
    const min = raw ? storedBound(raw.min) : undefined
    const max = raw ? storedBound(raw.max) : undefined
    if (min === undefined || max === undefined || max < min) {
        return { ...FALLBACK_DEFAULT_REPLICAS }
    }
    return { min, max }
}

/**
 * One environment's stored replica bounds, or `undefined` when it stores
 * nothing usable (`{}` and partial-empty both mean inherit — the runtime
 * accessor reads a bound only when at least one of min/max is present).
 */
function readStoredEnvReplicas(
    settings: MatrixSettings,
    environmentName: string
): StoredReplicaBounds | undefined {
    const entry = settings.environments?.[environmentName]
    const raw = entry?.replicas
    if (!isRecord(raw)) return undefined
    const min = storedBound(raw.min)
    const max = storedBound(raw.max)
    if (min === undefined && max === undefined) return undefined
    return {
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max }),
    }
}

function formatBounds(bounds: EnvironmentMatrixReplicaBounds): string {
    return `${String(bounds.min)}..${String(bounds.max)}`
}

/** The value a stored row contributes: a dynamic row contributes its resolution. */
function scopedRowValue(row: EnvironmentVariableRecord): string {
    if (!row.isDynamic) return row.value
    return row.resolvedValue ?? row.value
}

/**
 * Whether a row's value must never leave the server: its own secret flag,
 * or a credential shape in an unmarked fixed value (the same redaction the
 * environment-variable read model applies).
 */
function rowIsSecret(row: EnvironmentVariableRecord): boolean {
    if (row.isSecret) return true
    return scanSecrets(scopedRowValue(row)).length > 0
}

/**
 * Build the matrix view from already-loaded stores (pure).
 *
 * Rows: every variable key in the defaults or in any environment's
 * environment-layer rows, sorted by key, then the single replicas row.
 * A secret row's clear value never appears: its cell is `value: null`,
 * `effectiveDisplay: '***'`, `stored: true`.
 */
export function buildEnvironmentMatrixView(input: {
    projectId: string
    settings: MatrixSettings
    environments: readonly MatrixEnvironmentRow[]
    /** Environment-layer rows (`serviceId IS NULL`) keyed by environment id. */
    rowsByEnvironmentId: ReadonlyMap<
        string,
        readonly EnvironmentVariableRecord[]
    >
    generatedAt: string
}): EnvironmentMatrixView {
    const defaults = input.settings.defaultEnvironmentVariables ?? {}
    const defaultReplicas = readDefaultReplicas(input.settings)
    const environments = [...input.environments].sort((a, b) =>
        a.name !== b.name
            ? a.name.localeCompare(b.name)
            : a.id.localeCompare(b.id)
    )

    const variableKeys = new Set(Object.keys(defaults))
    for (const rows of input.rowsByEnvironmentId.values()) {
        for (const row of rows) variableKeys.add(row.key)
    }
    const sortedKeys = [...variableKeys].sort((a, b) => a.localeCompare(b))

    const rows: EnvironmentMatrixView['rows'] = sortedKeys.map((key) => ({
        key,
        kind: 'variable' as const,
        defaultDisplay: defaults[key] ?? '',
        cells: environments.map((environment) => {
            const stored = (
                input.rowsByEnvironmentId.get(environment.id) ?? []
            ).find((row) => row.key === key)
            if (!stored) {
                return {
                    environmentId: environment.id,
                    inherited: true,
                    value: null,
                    effectiveDisplay: defaults[key] ?? '',
                    stored: false,
                }
            }
            if (rowIsSecret(stored)) {
                return {
                    environmentId: environment.id,
                    inherited: false,
                    value: null,
                    effectiveDisplay: MASKED_ENV_VALUE,
                    stored: true,
                }
            }
            const value = scopedRowValue(stored)
            return {
                environmentId: environment.id,
                inherited: false,
                value,
                effectiveDisplay: value,
                stored: true,
            }
        }),
    }))

    rows.push({
        key: MATRIX_REPLICAS_KEY,
        kind: 'replicas',
        defaultDisplay: formatBounds(defaultReplicas),
        cells: environments.map((environment) => {
            const bounds = readStoredEnvReplicas(
                input.settings,
                environment.name
            )
            if (!bounds) {
                return {
                    environmentId: environment.id,
                    inherited: true,
                    value: null,
                    effectiveDisplay: formatBounds(defaultReplicas),
                    stored: false,
                }
            }
            const effective: EnvironmentMatrixReplicaBounds = {
                min: bounds.min ?? defaultReplicas.min,
                max: bounds.max ?? defaultReplicas.max,
            }
            return {
                environmentId: environment.id,
                inherited: false,
                value: JSON.stringify(bounds),
                effectiveDisplay: formatBounds(effective),
                stored: true,
            }
        }),
    })

    return {
        projectId: input.projectId,
        defaults: {
            variables: { ...defaults },
            replicas: defaultReplicas,
        },
        environments: environments.map((environment) => ({
            id: environment.id,
            name: environment.name,
            kind: environment.kind,
            paused: !environment.isActive,
        })),
        rows,
        generatedAt: input.generatedAt,
    }
}

function effectiveKind(
    kind: EnvironmentMatrixKind | undefined,
    value: EnvironmentMatrixValue | undefined,
    key: string
): EnvironmentMatrixKind {
    if (kind !== undefined) return kind
    if (isRecord(value)) return 'replicas'
    if (value === undefined && key === MATRIX_REPLICAS_KEY) return 'replicas'
    return 'variable'
}

function assertVariableKey(
    key: string
): Effect.Effect<void, EnvironmentOverrideKeyInvalid> {
    return envVariableKeySchema.safeParse(key).success
        ? Effect.void
        : Effect.fail(
              new EnvironmentOverrideKeyInvalid({
                  code: 'environment_override_key_invalid',
                  key,
              })
          )
}

function replicaBoundsOrFail(
    value: EnvironmentMatrixValue
): Effect.Effect<
    EnvironmentMatrixReplicaBounds,
    | EnvironmentOverrideReplicaRangeInvalid
    | EnvironmentOverrideValueKindMismatch
> {
    if (!isRecord(value)) {
        return Effect.fail(
            new EnvironmentOverrideValueKindMismatch({
                code: 'environment_override_value_kind_mismatch',
                reason: `Replica bounds for "${MATRIX_REPLICAS_KEY}" must be an object { min, max }, not a string`,
            })
        )
    }
    const min = value.min
    const max = value.max
    if (
        typeof min !== 'number' ||
        typeof max !== 'number' ||
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        max < 0 ||
        min > 100 ||
        max > 100 ||
        max < min
    ) {
        return Effect.fail(
            new EnvironmentOverrideReplicaRangeInvalid({
                code: 'environment_override_replica_range_invalid',
                reason: `Replica bounds { min: ${String(min)}, max: ${String(max)} } must be integers with 0 <= min <= max <= 100`,
            })
        )
    }
    return Effect.succeed({ min, max })
}

function stringValueOrFail(
    value: EnvironmentMatrixValue,
    key: string
): Effect.Effect<string, EnvironmentOverrideValueKindMismatch> {
    return typeof value === 'string'
        ? Effect.succeed(value)
        : Effect.fail(
              new EnvironmentOverrideValueKindMismatch({
                  code: 'environment_override_value_kind_mismatch',
                  reason: `Variable "${key}" needs a string value, not replica bounds`,
              })
          )
}

/** Reload environments + environment-layer rows and rebuild the view. */
function loadMatrixView(projectId: string, project: { settings: unknown }) {
    return Effect.gen(function* () {
        const projects = yield* ProjectStore
        const store = yield* EnvironmentVariableStore
        const environments = yield* refuse(
            projects.findEnvironmentsByProject(projectId)
        )
        const rowsByEnvironmentId = new Map<
            string,
            EnvironmentVariableRecord[]
        >()
        for (const environment of environments) {
            const rows = yield* refuse(
                store.findByEnvironment(environment.id, null)
            )
            rowsByEnvironmentId.set(
                environment.id,
                rows.filter((row) => row.serviceId === null)
            )
        }
        return buildEnvironmentMatrixView({
            projectId,
            settings: matrixSettings(project),
            environments,
            rowsByEnvironmentId,
            generatedAt: new Date().toISOString(),
        })
    })
}

/** The matrix use cases over the project and environment-variable stores. */
export class EnvironmentMatrixServiceImpl {
    /** The whole matrix for one project (read access). */
    getMatrix(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'read'
            )
            return yield* loadMatrixView(projectId, project)
        })
    }

    /** Write the PROJECT default (the owner scope) for one key. */
    setDefault(
        projectId: string,
        requesterId: string,
        input: EnvironmentMatrixSetDefaultInput
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'manage'
            )
            const projects = yield* ProjectStore
            const settings = matrixSettings(project)

            if (input.kind === 'variable') {
                yield* assertVariableKey(input.key)
                const value = yield* stringValueOrFail(input.value, input.key)
                const merged = {
                    ...(settings.defaultEnvironmentVariables ?? {}),
                    [input.key]: value,
                }
                const updated = yield* refuse(
                    projects.patchSettings(projectId, {
                        defaultEnvironmentVariables: merged,
                    })
                )
                if (!updated) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Project',
                            id: projectId,
                        })
                    )
                }
                return yield* loadMatrixView(projectId, updated)
            }

            if (input.key !== MATRIX_REPLICAS_KEY) {
                return yield* Effect.fail(
                    new EnvironmentOverrideValueKindMismatch({
                        code: 'environment_override_value_kind_mismatch',
                        reason: `Replica bounds are addressed by the key "${MATRIX_REPLICAS_KEY}", not "${input.key}"`,
                    })
                )
            }
            const bounds = yield* replicaBoundsOrFail(input.value)
            const updated = yield* refuse(
                projects.patchSettings(projectId, {
                    defaultReplicas: bounds,
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            return yield* loadMatrixView(projectId, updated)
        })
    }

    /** Store (or replace) one environment's override for one key. */
    setOverride(
        projectId: string,
        requesterId: string,
        input: EnvironmentMatrixSetOverrideInput
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'manage'
            )
            const projects = yield* ProjectStore
            const store = yield* EnvironmentVariableStore
            const environments = yield* refuse(
                projects.findEnvironmentsByProject(projectId)
            )
            const environment = environments.find(
                (candidate) => candidate.id === input.environmentId
            )
            if (!environment) {
                return yield* Effect.fail(
                    new EnvironmentOverrideEnvironmentMismatch({
                        code: 'environment_override_environment_mismatch',
                        projectId,
                        environmentId: input.environmentId,
                    })
                )
            }
            const kind = effectiveKind(input.kind, input.value, input.key)
            const settings = matrixSettings(project)

            if (kind === 'variable') {
                yield* assertVariableKey(input.key)
                const value = yield* stringValueOrFail(input.value, input.key)
                const defaults = settings.defaultEnvironmentVariables ?? {}
                if (!Object.hasOwn(defaults, input.key)) {
                    return yield* Effect.fail(
                        new EnvironmentOverrideKeyNotInherited({
                            code: 'environment_override_key_not_inherited',
                            key: input.key,
                        })
                    )
                }
                const rows = yield* refuse(
                    store.findByEnvironment(environment.id, null)
                )
                const existing =
                    rows.find((row) => row.key === input.key) ?? null
                if (existing) {
                    // Preserve isSecret/dynamic/template/description: a matrix
                    // write changes the value only.
                    if (
                        existing.isSecret &&
                        (value === '' || value === MASKED_ENV_VALUE)
                    ) {
                        return yield* Effect.fail(
                            new EnvironmentOverrideSecretValueInvalid({
                                code: 'environment_override_secret_value_invalid',
                                key: input.key,
                                reason:
                                    value === ''
                                        ? `Secret "${input.key}" cannot be overridden with an empty value`
                                        : `Secret "${input.key}" cannot be overridden with the mask sentinel "${MASKED_ENV_VALUE}"; send the new value`,
                            })
                        )
                    }
                    yield* refuse(
                        store.update(environment.id, existing.id, { value })
                    )
                } else {
                    if (value === MASKED_ENV_VALUE) {
                        return yield* Effect.fail(
                            new EnvironmentOverrideSecretValueInvalid({
                                code: 'environment_override_secret_value_invalid',
                                key: input.key,
                                reason: `Variable "${input.key}" cannot be overridden with the mask sentinel "${MASKED_ENV_VALUE}"; the stored value would read back as a secret that does not exist`,
                            })
                        )
                    }
                    const created = yield* refuse(
                        store.create(
                            environment.id,
                            {
                                key: input.key,
                                value,
                                isSecret: false,
                                description: null,
                                isDynamic: false,
                                template: null,
                            },
                            requesterId,
                            null
                        )
                    )
                    if (!created) {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `Failed to store the override for "${input.key}"`,
                            })
                        )
                    }
                }
                return yield* loadMatrixView(projectId, project)
            }

            if (input.key !== MATRIX_REPLICAS_KEY) {
                return yield* Effect.fail(
                    new EnvironmentOverrideValueKindMismatch({
                        code: 'environment_override_value_kind_mismatch',
                        reason: `Replica bounds are addressed by the key "${MATRIX_REPLICAS_KEY}", not "${input.key}"`,
                    })
                )
            }
            const bounds = yield* replicaBoundsOrFail(input.value)
            const currentMap = settings.environments ?? {}
            const updated = yield* refuse(
                projects.patchSettings(projectId, {
                    environments: {
                        ...currentMap,
                        [environment.name]: {
                            ...(currentMap[environment.name] ?? {}),
                            replicas: bounds,
                        },
                    },
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            return yield* loadMatrixView(projectId, updated)
        })
    }

    /** Remove one environment's override; the cell returns to inherit. */
    clearOverride(
        projectId: string,
        requesterId: string,
        input: EnvironmentMatrixClearOverrideInput
    ) {
        return Effect.gen(function* () {
            const project = yield* assertProjectAccess(
                projectId,
                requesterId,
                'manage'
            )
            const projects = yield* ProjectStore
            const store = yield* EnvironmentVariableStore
            const environments = yield* refuse(
                projects.findEnvironmentsByProject(projectId)
            )
            const environment = environments.find(
                (candidate) => candidate.id === input.environmentId
            )
            if (!environment) {
                return yield* Effect.fail(
                    new EnvironmentOverrideEnvironmentMismatch({
                        code: 'environment_override_environment_mismatch',
                        projectId,
                        environmentId: input.environmentId,
                    })
                )
            }
            const kind = effectiveKind(input.kind, undefined, input.key)
            const settings = matrixSettings(project)

            if (kind === 'variable') {
                yield* assertVariableKey(input.key)
                const rows = yield* refuse(
                    store.findByEnvironment(environment.id, null)
                )
                const existing =
                    rows.find((row) => row.key === input.key) ?? null
                if (existing) {
                    yield* refuse(store.delete(environment.id, existing.id))
                }
                return yield* loadMatrixView(projectId, project)
            }

            if (input.key !== MATRIX_REPLICAS_KEY) {
                return yield* Effect.fail(
                    new EnvironmentOverrideValueKindMismatch({
                        code: 'environment_override_value_kind_mismatch',
                        reason: `Replica bounds are addressed by the key "${MATRIX_REPLICAS_KEY}", not "${input.key}"`,
                    })
                )
            }
            const currentMap = settings.environments ?? {}
            const updated = yield* refuse(
                projects.patchSettings(projectId, {
                    environments: {
                        ...currentMap,
                        [environment.name]: {
                            ...(currentMap[environment.name] ?? {}),
                            replicas: {},
                        },
                    },
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            return yield* loadMatrixView(projectId, updated)
        })
    }
}

export type EnvironmentMatrixServiceShape = EnvironmentMatrixServiceImpl

/** Every failure this service raises on purpose, plus the store failures. */
export type EnvironmentMatrixServiceFailure =
    EnvironmentMatrixFailure | ResourceNotFound | ProjectConflict

/** Effect key = NestJS token. */
export class EnvironmentMatrixService extends Context.Service<
    EnvironmentMatrixService,
    EnvironmentMatrixServiceShape
>()('project/EnvironmentMatrixService') {
    static readonly live: EnvironmentMatrixServiceShape =
        new EnvironmentMatrixServiceImpl()
}
