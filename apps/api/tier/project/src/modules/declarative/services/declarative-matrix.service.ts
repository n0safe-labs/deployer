import { Context, Effect } from 'effect'

import { DbError } from '@deployer/effect-infra'
import {
    hashSecretValue,
    parseSecretReference,
    validateMatrixRows,
    type DeclarativeDiagnostic,
    type MatrixCopyInput,
    type MatrixCopyResult,
    type MatrixPreview,
    type MatrixPreviewInput,
    type MatrixRowInput,
    type MatrixSaveInput,
} from '@deployer/project-contracts/modules/declarative/index'

import type { Actor } from '@project/core/utils/actor.utils'
import { ProjectDb } from '@project/core/database/project-db'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project.errors'
import { ProjectInfraFailure } from '@/modules/project/project.failures'
import { refuse, type AttemptFailure } from '@/modules/project/project-effects'
import { EnvironmentVariableStore } from '@/modules/project/repositories/environment-variable.repository'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import {
    EnvironmentPaused,
    environmentPausedBlock,
} from '../domain/declarative.errors'
import {
    buildMatrixView,
    matrixChanges,
    matrixRowsFromEnvironment,
    type MatrixEnvironmentFacts,
    type MatrixMetadataFacts,
    type MatrixSecretFacts,
    type MatrixVariableFacts,
} from '../domain/declarative-policy'
import {
    EnvironmentMatrixRepository,
    type EnvironmentMatrixWrite,
} from '../repositories/environment-matrix.repository'
import { SecretReferenceRepository } from '../repositories/secret-reference.repository'

/** The loaded grid facts every matrix operation starts from. */
type LoadedMatrix = {
    environments: MatrixEnvironmentFacts[]
    byId: Map<string, MatrixEnvironmentFacts>
    metadata: MatrixMetadataFacts[]
    variablesByEnv: Map<string, MatrixVariableFacts[]>
    secrets: Map<string, MatrixSecretFacts>
}

/** A preview plus the loaded facts the write paths still need. */
type ComputedPreview = {
    environmentId: string
    hash: string
    changes: MatrixPreview['changes']
    diagnostics: MatrixPreview['diagnostics']
    view: MatrixPreview['view']
    loaded: LoadedMatrix
    sanitized: MatrixRowInput[]
}

/** A `secret://` row carries no value into diff, hash or return — the registry resolves it. */
function maskSecretRefValue(row: MatrixRowInput): MatrixRowInput {
    return parseSecretReference(row.secretRef) === null
        ? row
        : { ...row, value: null }
}

/** A secret cell (ref or inline secret) never contributes plaintext to diff/hash/return. */
function maskSecretCell(row: MatrixRowInput): MatrixRowInput {
    return row.isSecret || parseSecretReference(row.secretRef) !== null
        ? { ...row, value: null }
        : row
}

/**
 * Save-time validation, scoped to the target environment's desired rows:
 * `validateMatrixRows` (required/type/allowed) plus the registry check the
 * pure validator cannot do — a `secret://` name with no present binding.
 * Stored secret values are never handed to the validator.
 */
function saveDiagnostics(
    rows: readonly MatrixRowInput[],
    variables: readonly MatrixVariableFacts[],
    secrets: ReadonlyMap<string, MatrixSecretFacts>
): DeclarativeDiagnostic[] {
    const cells = variables.map((variable) => ({
        key: variable.key,
        present: true,
        hasValue: variable.value.length > 0,
        value: variable.isSecret ? null : variable.value,
    }))
    const diagnostics = validateMatrixRows(rows, cells)
    for (const row of rows) {
        const parsed = parseSecretReference(row.secretRef)
        if (parsed === null) continue
        const facts = secrets.get(parsed.name)
        if (facts !== undefined && facts.present) continue
        diagnostics.push({
            path: `rows.${row.key}.secretRef`,
            code: 'secret_reference_missing',
            message: `Secret "secret://${parsed.name}" has no binding in this project; add it in the secrets screen before saving.`,
            severity: 'error',
        })
    }
    return diagnostics
}

function toPreview(computed: ComputedPreview): MatrixPreview {
    return {
        environmentId: computed.environmentId,
        hash: computed.hash,
        changes: computed.changes,
        diagnostics: computed.diagnostics,
        view: computed.view,
    }
}

/**
 * The environment × key grid.
 *
 * Read/preview are pure projections (`buildMatrixView` masks secret cells:
 * value null, hash only). Save re-computes the preview and refuses a stale
 * `expectedHash` (mirroring the plan hash), refuses a paused target
 * environment, validates, then persists in ONE transaction: declarations to
 * `environment_matrix_rows` (no value column by design) and plaintext values
 * ONLY through the sealed `EnvironmentVariableStore`. Delete-candidates are
 * reported by preview and deliberately not executed (removal never deletes,
 * like manifest apply); variable rows are never deleted here.
 */
export class DeclarativeMatrixServiceImpl {
    /** The masked grid for every environment of the project. */
    read(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const loaded = yield* this.loadMatrix(projectId)
            return buildMatrixView({
                projectId,
                environments: loaded.environments,
                metadata: loaded.metadata,
                variables: loaded.variablesByEnv,
                secrets: loaded.secrets,
            })
        })
    }

    /** Diff in, diff out — NO writes. The returned hash is what save must carry. */
    preview(projectId: string, input: MatrixPreviewInput) {
        return Effect.gen({ self: this }, function* () {
            const computed = yield* this.computePreview(
                projectId,
                input.environmentId,
                input.rows
            )
            return toPreview(computed)
        })
    }

    /**
     * Write the approved preview. Refusals, in order: paused target
     * (`environment_paused`), stale hash (`expectedHash` ≠ recomputed preview
     * hash), then validation (required/type/allowed/secret registry).
     */
    save(projectId: string, actor: Actor, input: MatrixSaveInput) {
        return Effect.gen({ self: this }, function* () {
            const computed = yield* this.computePreview(
                projectId,
                input.environmentId,
                input.rows
            )
            const target = computed.loaded.byId.get(input.environmentId)
            if (
                target !== undefined &&
                environmentPausedBlock(target) !== null
            ) {
                return yield* Effect.fail(
                    new EnvironmentPaused({
                        environmentId: target.id,
                        name: target.name,
                    })
                )
            }
            if (input.expectedHash !== computed.hash) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'The matrix changed since it was previewed (expectedHash mismatch); re-preview and approve the new grid.',
                    })
                )
            }
            const diagnostics = saveDiagnostics(
                computed.sanitized,
                computed.loaded.variablesByEnv.get(input.environmentId) ?? [],
                computed.loaded.secrets
            )
            if (diagnostics.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: diagnostics
                            .slice(0, 3)
                            .map(
                                (diagnostic) =>
                                    `${diagnostic.code}: ${diagnostic.message}`
                            )
                            .join('; '),
                    })
                )
            }

            yield* this.persistRows(
                projectId,
                actor.userId,
                input.environmentId,
                computed.sanitized
            )

            const fresh = yield* this.computePreview(
                projectId,
                input.environmentId,
                input.rows
            )
            return {
                ...toPreview(fresh),
                changes: computed.changes,
            } satisfies MatrixPreview
        })
    }

    /**
     * Copy declarations (and, through the sealed store, values) from one
     * environment to another of the same project. `dryRun` defaults to true:
     * a copy is a preview until the caller says otherwise. Secret cells are
     * masked before diff/hash/return; a `secret://` row's target declaration
     * simply re-points at the same project-wide registry binding, so no
     * decrypted secret value ever enters a row, a log, or the result.
     */
    copy(projectId: string, actor: Actor, input: MatrixCopyInput) {
        return Effect.gen({ self: this }, function* () {
            const dryRun = input.dryRun ?? true
            const loaded = yield* this.loadMatrix(projectId)
            if (!loaded.byId.has(input.fromEnvironmentId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: input.fromEnvironmentId,
                    })
                )
            }
            const target = loaded.byId.get(input.toEnvironmentId)
            if (target === undefined) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: input.toEnvironmentId,
                    })
                )
            }
            if (!dryRun && environmentPausedBlock(target) !== null) {
                return yield* Effect.fail(
                    new EnvironmentPaused({
                        environmentId: target.id,
                        name: target.name,
                    })
                )
            }

            const sourceRows = matrixRowsFromEnvironment(
                loaded.metadata.filter(
                    (row) => row.environmentId === input.fromEnvironmentId
                ),
                loaded.variablesByEnv.get(input.fromEnvironmentId) ?? []
            )
            const wanted =
                input.keys === undefined
                    ? sourceRows
                    : sourceRows.filter((row) => input.keys?.includes(row.key))

            const computed = yield* this.computePreview(
                projectId,
                input.toEnvironmentId,
                wanted.map(maskSecretCell)
            )

            if (!dryRun) {
                const diagnostics = saveDiagnostics(
                    computed.sanitized,
                    computed.loaded.variablesByEnv.get(input.toEnvironmentId) ??
                        [],
                    computed.loaded.secrets
                )
                if (diagnostics.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: diagnostics
                                .slice(0, 3)
                                .map(
                                    (diagnostic) =>
                                        `${diagnostic.code}: ${diagnostic.message}`
                                )
                                .join('; '),
                        })
                    )
                }
                // The unmasked rows write through the sealed store; secret
                // cells were masked above for diff/hash/return only, and
                // `secret://` rows write no value at all (see persistRows).
                yield* this.persistRows(
                    projectId,
                    actor.userId,
                    input.toEnvironmentId,
                    wanted
                )
            }

            const copied = computed.changes.filter(
                (change) =>
                    change.action === 'create' || change.action === 'update'
            ).length
            return { ...toPreview(computed), copied } satisfies MatrixCopyResult
        })
    }

    /** Load every fact the grid needs. Values stay in memory; secrets never leave hashed/masked. */
    private loadMatrix(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectStore
            const matrix = yield* EnvironmentMatrixRepository
            const variables = yield* EnvironmentVariableStore
            const registry = yield* SecretReferenceRepository

            const environments =
                yield* projects.findEnvironmentsByProject(projectId)
            const metadataRows = yield* matrix.listByProject(projectId)

            const variablesByEnv = new Map<string, MatrixVariableFacts[]>()
            for (const environment of environments) {
                const rows = yield* refuse(
                    variables.findByEnvironment(environment.id, null)
                )
                variablesByEnv.set(
                    environment.id,
                    rows.map((row) => ({
                        key: row.key,
                        value: row.value,
                        isSecret: row.isSecret,
                    }))
                )
            }

            const secrets = new Map<string, MatrixSecretFacts>()
            const bindings = yield* registry.listByProject(projectId)
            for (const binding of bindings) {
                const row = yield* refuse(
                    variables.findById(
                        binding.environmentId,
                        binding.variableId
                    )
                )
                secrets.set(
                    binding.name,
                    row === null
                        ? { hash: null, present: false }
                        : { hash: hashSecretValue(row.value), present: true }
                )
            }

            const environmentFacts: MatrixEnvironmentFacts[] = environments.map(
                (environment) => ({
                    id: environment.id,
                    name: environment.name,
                    isActive: environment.isActive,
                    kind: environment.kind,
                })
            )
            const metadata: MatrixMetadataFacts[] = metadataRows.map((row) => ({
                environmentId: row.environmentId,
                key: row.key,
                scope: row.scope,
                required: row.required,
                valueType: row.valueType,
                allowedValues: row.allowedValues,
                secretRef: row.secretRef,
                description: row.description,
            }))

            return {
                environments: environmentFacts,
                byId: new Map(
                    environmentFacts.map((fact) => [fact.id, fact] as const)
                ),
                metadata,
                variablesByEnv,
                secrets,
            } satisfies LoadedMatrix
        })
    }

    /** Preview computation shared by preview/save/copy; performs NO writes. */
    private computePreview(
        projectId: string,
        environmentId: string,
        desiredRows: readonly MatrixRowInput[]
    ) {
        return Effect.gen({ self: this }, function* () {
            const loaded = yield* this.loadMatrix(projectId)
            if (!loaded.byId.has(environmentId)) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            const sanitized = desiredRows.map(maskSecretRefValue)
            const view = buildMatrixView({
                projectId,
                environments: loaded.environments,
                metadata: loaded.metadata,
                variables: loaded.variablesByEnv,
                secrets: loaded.secrets,
                desired: { environmentId, rows: sanitized },
            })
            const changes = matrixChanges(
                sanitized,
                loaded.metadata.filter(
                    (row) => row.environmentId === environmentId
                ),
                loaded.variablesByEnv.get(environmentId) ?? []
            )
            return {
                environmentId,
                hash: view.hash,
                changes,
                diagnostics: view.diagnostics,
                view,
                loaded,
                sanitized,
            } satisfies ComputedPreview
        })
    }

    /**
     * One transaction: matrix declarations via the matrix repository (rows
     * only — there is no value column), then non-secret-ref values via the
     * sealed variable store. `secret://` rows write no value: the registry
     * binding resolves. An absent value leaves the stored variable untouched.
     */
    private persistRows(
        projectId: string,
        actorId: string,
        environmentId: string,
        rows: readonly MatrixRowInput[]
    ) {
        return Effect.gen({ self: this }, function* () {
            const matrix = yield* EnvironmentMatrixRepository
            const variables = yield* EnvironmentVariableStore
            const database = yield* ProjectDb

            const writes: EnvironmentMatrixWrite[] = rows.map((row) => ({
                key: row.key,
                scope: row.scope,
                required: row.required,
                valueType: row.valueType,
                allowedValues: [...row.allowedValues],
                secretRef: row.secretRef ?? null,
                description: row.description ?? null,
            }))
            const existingRows = yield* refuse(
                variables.findByScope(environmentId, null)
            )
            const byKey = new Map(
                existingRows.map((row) => [row.key, row] as const)
            )

            yield* database
                .transaction(
                    Effect.gen(function* () {
                        yield* matrix.replaceEnvironmentRows(
                            projectId,
                            environmentId,
                            writes,
                            actorId
                        )
                        for (const row of rows) {
                            if (parseSecretReference(row.secretRef) !== null) {
                                continue
                            }
                            if (
                                typeof row.value !== 'string' ||
                                row.value === ''
                            ) {
                                continue
                            }
                            const existing = byKey.get(row.key)
                            if (existing !== undefined) {
                                const updated = yield* variables.update(
                                    environmentId,
                                    existing.id,
                                    { value: row.value, isSecret: row.isSecret }
                                )
                                if (updated === null) {
                                    return yield* Effect.fail(
                                        new ProjectInvalid({
                                            reason: `Variable "${row.key}" could not be written.`,
                                        })
                                    )
                                }
                            } else {
                                const created = yield* variables.create(
                                    environmentId,
                                    {
                                        key: row.key,
                                        value: row.value,
                                        isSecret: row.isSecret,
                                        description: row.description ?? null,
                                    },
                                    actorId,
                                    null
                                )
                                if (created === null) {
                                    return yield* Effect.fail(
                                        new ProjectInvalid({
                                            reason: `Variable "${row.key}" could not be written.`,
                                        })
                                    )
                                }
                            }
                        }
                    })
                )
                .pipe(
                    Effect.mapError((cause): AttemptFailure =>
                        cause instanceof DbError
                            ? new ProjectInfraFailure({ cause })
                            : cause
                    )
                )
        })
    }
}

/** The service's public surface is exactly the implementation. */
export type DeclarativeMatrixServiceShape = DeclarativeMatrixServiceImpl

export class DeclarativeMatrixService extends Context.Service<
    DeclarativeMatrixService,
    DeclarativeMatrixServiceShape
>()('project/DeclarativeMatrixService') {
    static readonly live: DeclarativeMatrixServiceShape =
        new DeclarativeMatrixServiceImpl()
}
