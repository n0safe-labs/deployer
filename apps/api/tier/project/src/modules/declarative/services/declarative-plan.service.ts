import { Cause, Context, Effect, Exit } from 'effect'

import {
    deployerManifestSchema,
    type DeployerManifest,
    type ManifestApplyResult,
    type ManifestChange,
    type ManifestDrift,
    type ManifestPlanSummary,
} from '@deployer/project-contracts'
import {
    collectSecretReferences,
    hashSecretValue,
    manifestIssueDiagnostic,
    parseSecretReference,
    type DeclarativeApplyResult,
    type DeclarativeApplyInput,
    type DeclarativeDiagnostic,
    type DeclarativeHistoryEntry,
    type DeclarativeHistoryPage,
    type DeclarativeHistoryQuery,
    type DeclarativePlan,
    type DeclarativePlanInput,
    type DeclarativeSecretDrift,
    type DeclarativeSecretReference,
} from '@deployer/project-contracts/modules/declarative/index'

import { ManifestService } from '@/modules/manifest/services/manifest.service'
import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'
import { refuse, type AttemptFailure } from '@/modules/project/project-effects'
import {
    EnvironmentVariableStore,
    type EnvironmentVariableRecord,
} from '@/modules/project/repositories/environment-variable.repository'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { ServiceService } from '@/modules/service/services/service/service.service'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'
import type { Actor } from '@deployer/shared/core/utils/actor.utils'

import {
    declarativePlanHash,
    diagnosticsHash,
    preprocessSecretReferences,
    secretReferenceUsages,
    zodDiagnostics,
    type SecretUsage,
} from '../domain/declarative-policy'
import {
    EnvironmentPaused,
    environmentPausedBlock,
} from '../domain/declarative.errors'
import {
    DeclarativePlanRepository,
    type DeclarativePlanInsert,
    type DeclarativePlanOperation,
    type DeclarativePlanRecord,
    type DeclarativePlanStatus,
} from '../repositories/declarative-plan.repository'
import { SecretReferenceRepository } from '../repositories/secret-reference.repository'

/** One `secret://<name>` after the registry was consulted. No value ever leaves. */
type ResolvedSecret = {
    name: string
    ref: string
    hash: string | null
    present: boolean
    usedBy: string[]
    usages: SecretUsage[]
}

type ResolvedSecretFacts = {
    hash: string | null
    present: boolean
}

type ComputedPlan = {
    plan: DeclarativePlan
    /** The document with `secret://` values replaced by `{ sync: false }`. */
    preprocessed: unknown
    /** The manifest planner's hash; apply keeps it so the writer's own stale check runs. */
    innerManifestPlanHash: string
    secrets: ResolvedSecret[]
}

function emptySummary(errors: number): ManifestPlanSummary {
    return {
        create: 0,
        update: 0,
        unchanged: 0,
        remove: 0,
        manual: 0,
        errors,
    }
}

function describeFailure(failure: unknown): string {
    if (failure instanceof Error && failure.message !== '') {
        return failure.message
    }
    return 'unexpected failure'
}

function secretUsagePath(usage: SecretUsage): string {
    return `services.${usage.service}.env.${usage.key}`
}

function historyInput(
    plan: DeclarativePlan,
    actorId: string | null,
    operation: DeclarativePlanOperation,
    status: DeclarativePlanStatus,
    options: { expectedPlanHash?: string | null } = {}
): DeclarativePlanInsert {
    return {
        projectId: plan.projectId,
        actorId,
        operation,
        status,
        manifestHash: plan.manifestHash,
        planHash: plan.planHash,
        expectedPlanHash: options.expectedPlanHash ?? null,
        summary: plan.summary,
        changes: plan.changes,
        diagnostics: plan.diagnostics,
        secretReferences: plan.secretReferences.map(
            ({ name, ref, hash, present }) => ({
                name,
                ref,
                hash,
                present,
            })
        ),
    }
}

/**
 * Declarative plan, apply and drift.
 *
 * The manifest module owns the diff and the transactional writer; this service
 * adds the secret registry and the durable history around them. A plan is a
 * pure read, and apply refuses a hash it did not compute.
 */
export class DeclarativePlanServiceImpl {
    plan(projectId: string, actor: Actor, input: DeclarativePlanInput) {
        return Effect.gen({ self: this }, function* () {
            const computed = yield* this.computePlan(projectId, actor, input)
            return yield* this.recordPlan(computed.plan, actor.userId)
        })
    }

    apply(projectId: string, actor: Actor, input: DeclarativeApplyInput) {
        return Effect.gen({ self: this }, function* () {
            const computed = yield* this.computePlan(projectId, actor, input)
            const plan = computed.plan
            const errors = plan.diagnostics.filter(
                (diagnostic) => diagnostic.severity === 'error'
            )
            if (errors.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: errors
                            .slice(0, 3)
                            .map(
                                (diagnostic) =>
                                    `${diagnostic.code}: ${diagnostic.message}`
                            )
                            .join('; '),
                    })
                )
            }

            const history = yield* DeclarativePlanRepository

            if (input.expectedPlanHash !== plan.planHash) {
                yield* history
                    .insert(
                        historyInput(plan, actor.userId, 'apply', 'refused', {
                            expectedPlanHash: input.expectedPlanHash,
                        })
                    )
                    .pipe(Effect.catch(() => Effect.void))
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'The plan changed since it was approved; re-run plan and approve the new diff.',
                    })
                )
            }

            // Pause gate (mirrors environment-link-policy's `environment_paused`
            // block): an apply naming a paused environment refuses before any
            // write. DEGRADED when the name does not resolve: the manifest may
            // declare that environment itself, and apply creates it active.
            if (input.environment !== undefined) {
                const projects = yield* ProjectStore
                const environments =
                    yield* projects.findEnvironmentsByProject(projectId)
                const target = environments.find(
                    (environment) => environment.name === input.environment
                )
                if (
                    target !== undefined &&
                    environmentPausedBlock(target) !== null
                ) {
                    yield* history
                        .insert(
                            historyInput(
                                plan,
                                actor.userId,
                                'apply',
                                'refused',
                                {
                                    expectedPlanHash: input.expectedPlanHash,
                                }
                            )
                        )
                        .pipe(Effect.catch(() => Effect.void))
                    return yield* Effect.fail(
                        new EnvironmentPaused({
                            environmentId: target.id,
                            name: target.name,
                        })
                    )
                }
            }

            // The row exists BEFORE the first write: a crash mid-apply leaves a
            // `running` entry an operator can see, never an unexplained change.
            const runningId = yield* history
                .insert(
                    historyInput(plan, actor.userId, 'apply', 'running', {
                        expectedPlanHash: input.expectedPlanHash,
                    })
                )
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (runningId === null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Could not record the apply in the declarative history; nothing was written.',
                    })
                )
            }

            const manifest = this.preprocessedManifest(computed)
            const outcome = yield* Effect.exit(
                (yield* ManifestService).apply(projectId, actor, {
                    manifest,
                    expectedPlanHash: computed.innerManifestPlanHash,
                    ...(input.environment === undefined
                        ? {}
                        : { environment: input.environment }),
                    ...(input.pullRequestNumber === undefined
                        ? {}
                        : { pullRequestNumber: input.pullRequestNumber }),
                    ...(input.branch === undefined
                        ? {}
                        : { branch: input.branch }),
                    ...(input.environmentVariables === undefined
                        ? {}
                        : { environmentVariables: input.environmentVariables }),
                })
            )
            if (Exit.isFailure(outcome)) {
                const failure = Cause.squash(outcome.cause)
                yield* history
                    .updateStatus(
                        runningId,
                        failure instanceof ProjectConflict
                            ? 'refused'
                            : 'failed'
                    )
                    .pipe(Effect.catch(() => Effect.void))
                return yield* Effect.fail(failure)
            }
            const applied = outcome.value

            if (
                computed.secrets.length > 0 &&
                input.environment !== undefined
            ) {
                const pointers = yield* Effect.exit(
                    this.writeSecretPointers(
                        projectId,
                        actor,
                        input.environment,
                        computed.secrets
                    )
                )
                if (Exit.isFailure(pointers)) {
                    yield* history
                        .updateStatus(runningId, 'failed')
                        .pipe(Effect.catch(() => Effect.void))
                    const failure = Cause.squash(pointers.cause)
                    return yield* Effect.fail(
                        failure instanceof ProjectInvalid
                            ? failure
                            : new ProjectInvalid({
                                  reason: `The manifest was applied, but the secret pointers could not be written: ${describeFailure(failure)}`,
                              })
                    )
                }
            }

            const diagnostics: DeclarativeDiagnostic[] = [
                ...plan.diagnostics,
                ...applied.issues.map(manifestIssueDiagnostic),
            ]
            const recorded = yield* Effect.match(
                history.updateStatus(runningId, 'applied', {
                    changes: appliedChanges(applied, plan.changes),
                    diagnostics,
                }),
                { onFailure: () => false, onSuccess: () => true }
            )
            if (!recorded) {
                diagnostics.push({
                    path: 'history',
                    code: 'history_write_failed',
                    message:
                        'The apply ran, but its history row could not be updated.',
                    severity: 'warning',
                })
            }

            return {
                ...applied,
                planHash: plan.planHash,
                diagnostics,
            } satisfies DeclarativeApplyResult
        })
    }

    drift(projectId: string, actor: Actor) {
        return Effect.gen({ self: this }, function* () {
            const manifests = yield* ManifestService
            const drift = yield* manifests.drift(projectId, actor)

            const diagnostics: DeclarativeDiagnostic[] = drift.changes.map(
                (
                    change: ManifestDrift['changes'][number]
                ): DeclarativeDiagnostic => ({
                    path: `${change.entity}.${change.name}`,
                    code: 'drift',
                    message: 'live state differs from the applied file',
                    severity: 'info',
                })
            )

            const history = yield* DeclarativePlanRepository
            const latest = yield* refuse(history.latestApplied(projectId))
            const secretDrift: DeclarativeSecretDrift[] = []
            for (const stored of latest?.secretReferences ?? []) {
                const name = stored.name
                if (typeof name !== 'string') continue
                const storedHash =
                    typeof stored.hash === 'string' ? stored.hash : null
                const current = yield* this.resolveSecret(projectId, name)
                secretDrift.push({
                    name,
                    ref: `secret://${name}`,
                    changed: current.hash !== storedHash,
                    hash: current.hash,
                })
            }

            return { ...drift, diagnostics, secretDrift }
        })
    }

    /**
     * The durable plan/apply log, newest first. Stored changes/diagnostics are
     * JSONB `Record<string, unknown>[]`, so they are re-shaped defensively:
     * only field NAMES survive a change (stored `from`/`to` may carry values
     * and are redacted to null), and malformed entries are dropped, never
     * passed through.
     */
    history(projectId: string, query: DeclarativeHistoryQuery) {
        return Effect.gen({ self: this }, function* () {
            const historyRepository = yield* DeclarativePlanRepository
            const page = yield* historyRepository.list(projectId, {
                limit: query.limit,
                offset: query.offset,
                ...(query.operation === undefined
                    ? {}
                    : { operation: query.operation }),
            })
            return {
                items: page.items.map(toHistoryEntry),
                total: page.total,
            } satisfies DeclarativeHistoryPage
        })
    }

    /** Plan + the artifacts apply needs; the only place the two paths can diverging is here. */
    private computePlan(
        projectId: string,
        actor: Actor,
        input: DeclarativePlanInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const parsed = deployerManifestSchema.safeParse(input.document)
            if (!parsed.success) {
                const diagnostics = zodDiagnostics(parsed.error.issues)
                const hash = diagnosticsHash(diagnostics)
                return {
                    plan: {
                        projectId,
                        manifestHash: hash,
                        planHash: hash,
                        noop: true,
                        summary: emptySummary(diagnostics.length),
                        changes: [],
                        issues: [],
                        resolvedConfig: { project: {}, services: {} },
                        dynamicEnvironment: [],
                        preview: null,
                        diagnostics,
                        secretReferences: [],
                        plannedAt: new Date().toISOString(),
                    } satisfies DeclarativePlan,
                    preprocessed: input.document,
                    innerManifestPlanHash: hash,
                    secrets: [],
                } satisfies ComputedPlan
            }

            const environment = input.environment ?? null
            const secrets = yield* this.resolveSecrets(
                projectId,
                input.document
            )
            const secretDiagnostics = secretPlanDiagnostics(
                secrets,
                environment
            )

            // Apply must NEVER write the reference (or a literal) as a service
            // value: the planner sees the manual form. The hash is computed over
            // that preprocessed document, so the approved hash matches what runs.
            const preprocessed = preprocessSecretReferences(input.document)
            const normalized = deployerManifestSchema.safeParse(preprocessed)
            const manifest = normalized.success ? normalized.data : parsed.data
            const manifests = yield* ManifestService
            const planned = yield* manifests.plan(projectId, actor, {
                manifest,
                ...(input.environment === undefined
                    ? {}
                    : { environment: input.environment }),
                ...(input.pullRequestNumber === undefined
                    ? {}
                    : { pullRequestNumber: input.pullRequestNumber }),
                ...(input.branch === undefined ? {} : { branch: input.branch }),
                ...(input.environmentVariables === undefined
                    ? {}
                    : { environmentVariables: input.environmentVariables }),
            })

            const issues = planned.issues.map(manifestIssueDiagnostic)
            const diagnostics = [...issues, ...secretDiagnostics]
            const references = secretReferences(secrets)
            return {
                plan: {
                    ...planned,
                    summary: {
                        ...planned.summary,
                        errors:
                            planned.summary.errors +
                            secretDiagnostics.filter(
                                (diagnostic) => diagnostic.severity === 'error'
                            ).length,
                    },
                    planHash: declarativePlanHash(planned.planHash, references),
                    diagnostics,
                    secretReferences: references,
                    plannedAt: new Date().toISOString(),
                } satisfies DeclarativePlan,
                preprocessed,
                innerManifestPlanHash: planned.planHash,
                secrets,
            } satisfies ComputedPlan
        })
    }

    private recordPlan(plan: DeclarativePlan, actorId: string) {
        return Effect.gen(function* () {
            const history = yield* DeclarativePlanRepository
            const stored = yield* Effect.match(
                history.insert(historyInput(plan, actorId, 'plan', 'planned')),
                { onFailure: () => false, onSuccess: (id) => id !== null }
            )
            if (stored) return plan
            return {
                ...plan,
                diagnostics: [
                    ...plan.diagnostics,
                    {
                        path: 'history',
                        code: 'history_write_failed',
                        message:
                            'The plan was computed, but its history row could not be written.',
                        severity: 'warning',
                    },
                ],
            } satisfies DeclarativePlan
        })
    }

    private preprocessedManifest(computed: ComputedPlan): DeployerManifest {
        const normalized = deployerManifestSchema.safeParse(
            computed.preprocessed
        )
        if (normalized.success) return normalized.data
        // The original document parsed, and the preprocessing only replaces a
        // string with the planner's own manual-env object, so this is a defect
        // rather than caller input. Parsing throws, which is the honest answer.
        return deployerManifestSchema.parse(computed.preprocessed)
    }

    private resolveSecrets(projectId: string, document: unknown) {
        return Effect.gen({ self: this }, function* () {
            const usages = secretReferenceUsages(document)
            const collected = collectSecretReferences(document)
            const resolved: ResolvedSecret[] = []
            for (const reference of collected) {
                const facts = yield* this.resolveSecret(
                    projectId,
                    reference.name
                )
                resolved.push({
                    name: reference.name,
                    ref: `secret://${reference.name}`,
                    hash: facts.hash,
                    present: facts.present,
                    usedBy: reference.usedBy,
                    usages: usages.filter(
                        (usage) => usage.name === reference.name
                    ),
                })
            }
            return resolved
        })
    }

    private resolveSecret(
        projectId: string,
        name: string
    ): Effect.Effect<
        ResolvedSecretFacts,
        AttemptFailure,
        | SecretReferenceRepository
        | EnvironmentVariableStore
        | DatabasePort
        | ProjectDb
    > {
        return Effect.gen(function* () {
            const registry = yield* SecretReferenceRepository
            const variables = yield* EnvironmentVariableStore
            const binding = yield* registry.findByName(projectId, name)
            if (binding === null) return { hash: null, present: false }
            const row: EnvironmentVariableRecord | null = yield* refuse(
                variables.findById(binding.environmentId, binding.variableId)
            )
            if (row === null) return { hash: null, present: false }
            return { hash: hashSecretValue(row.value), present: true }
        })
    }

    private writeSecretPointers(
        projectId: string,
        actor: Actor,
        environmentName: string,
        secrets: readonly ResolvedSecret[]
    ) {
        return Effect.gen(function* () {
            const projects = yield* ProjectStore
            const services = yield* ServiceService
            const variables = yield* EnvironmentVariableStore

            const environments = yield* refuse(
                projects.findEnvironmentsByProject(projectId)
            )
            const target = environments.find(
                (environment) => environment.name === environmentName
            )
            if (target === undefined) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `The manifest was applied, but the environment '${environmentName}' was not found; the secret pointers were not written.`,
                    })
                )
            }

            const page = yield* refuse(
                services.listServices(
                    {
                        filter: {
                            projectId: { operator: 'eq', value: projectId },
                        },
                        limit: 100,
                        offset: 0,
                    },
                    actor
                )
            )
            const serviceIdByName = new Map(
                page.data.map((service) => [service.name, service.id] as const)
            )

            for (const secret of secrets) {
                for (const usage of secret.usages) {
                    const serviceId = serviceIdByName.get(usage.service)
                    if (serviceId === undefined) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `The manifest was applied, but the service '${usage.service}' was not found; the pointer for '${usage.key}' was not written.`,
                            })
                        )
                    }
                    const pointer = `secret://deployer/${secret.name}`
                    const rows = yield* refuse(
                        variables.findByScope(target.id, serviceId)
                    )
                    const existing = rows.find((row) => row.key === usage.key)
                    const written =
                        existing === undefined
                            ? yield* refuse(
                                  variables.create(
                                      target.id,
                                      {
                                          key: usage.key,
                                          value: pointer,
                                          isSecret: true,
                                      },
                                      actor.userId,
                                      serviceId
                                  )
                              )
                            : yield* refuse(
                                  variables.update(target.id, existing.id, {
                                      value: pointer,
                                      isSecret: true,
                                  })
                              )
                    if (written === null) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: `The manifest was applied, but the pointer for '${usage.key}' (${pointer}) could not be written; the runtime cannot resolve this secret.`,
                            })
                        )
                    }
                }
            }
        })
    }
}

/**
 * Map manifest applied changes onto the history's change shape (field names
 * only).
 *
 * `ManifestApplyResult.applied` carries no fields, so field names are joined
 * from the approved plan's changes by entity+name. DEGRADED when an applied
 * change has no planned counterpart: `fields` stays empty rather than guessed.
 * Only the planned field NAMES are read — never `from`/`to`, which may carry
 * values.
 */
function appliedChanges(
    applied: ManifestApplyResult,
    planned: readonly ManifestChange[]
): Record<string, unknown>[] {
    return applied.applied.map((change) => {
        const plannedChange = planned.find(
            (candidate) =>
                candidate.entity === change.entity &&
                candidate.name === change.name
        )
        return {
            entity: change.entity,
            name: change.name,
            action: change.action,
            fields: (plannedChange?.fields ?? []).map((field) => ({
                field: field.field,
                from: null,
                to: null,
            })),
        }
    })
}

const HISTORY_ENTITIES = new Set([
    'project',
    'environment',
    'group',
    'service',
    'dependency',
    'release',
    'config',
    'lock',
    'domain',
])
const HISTORY_ACTIONS = new Set([
    'create',
    'update',
    'unchanged',
    'remove',
    'manual',
])
const HISTORY_SEVERITIES = new Set(['error', 'warning', 'info'])
const SUMMARY_KEYS = [
    'create',
    'update',
    'unchanged',
    'remove',
    'manual',
    'errors',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Stored changes → contract changes: field names only, `from`/`to` redacted. */
function historyChanges(
    changes: readonly Record<string, unknown>[]
): ManifestChange[] {
    const mapped: ManifestChange[] = []
    for (const change of changes) {
        if (!isRecord(change)) continue
        const entity = change.entity
        const name = change.name
        const action = change.action
        if (typeof entity !== 'string' || !HISTORY_ENTITIES.has(entity))
            continue
        if (typeof name !== 'string' || name === '') continue
        if (typeof action !== 'string' || !HISTORY_ACTIONS.has(action)) continue
        const fields: ManifestChange['fields'] = []
        if (Array.isArray(change.fields)) {
            for (const entry of change.fields) {
                if (typeof entry === 'string' && entry !== '') {
                    fields.push({ field: entry, from: null, to: null })
                } else if (isRecord(entry) && typeof entry.field === 'string') {
                    fields.push({ field: entry.field, from: null, to: null })
                }
            }
        }
        mapped.push({
            entity: entity as ManifestChange['entity'],
            name,
            action: action as ManifestChange['action'],
            fields,
        })
    }
    return mapped
}

function historyDiagnostics(
    diagnostics: readonly Record<string, unknown>[]
): DeclarativeDiagnostic[] {
    const mapped: DeclarativeDiagnostic[] = []
    for (const diagnostic of diagnostics) {
        if (!isRecord(diagnostic)) continue
        const { path, code, message, severity } = diagnostic
        if (
            typeof path !== 'string' ||
            typeof code !== 'string' ||
            typeof message !== 'string'
        ) {
            continue
        }
        mapped.push({
            path,
            code,
            message,
            severity:
                typeof severity === 'string' && HISTORY_SEVERITIES.has(severity)
                    ? (severity as DeclarativeDiagnostic['severity'])
                    : 'error',
        })
    }
    return mapped
}

function historySummary(
    summary: Readonly<Record<string, unknown>>
): ManifestPlanSummary {
    const mapped = {} as Record<(typeof SUMMARY_KEYS)[number], number>
    for (const key of SUMMARY_KEYS) {
        const value = summary[key]
        mapped[key] =
            typeof value === 'number' && Number.isFinite(value) ? value : 0
    }
    return mapped
}

function historySecretReferences(
    references: readonly Record<string, unknown>[]
): DeclarativeHistoryEntry['secretReferences'] {
    const mapped: DeclarativeHistoryEntry['secretReferences'] = []
    for (const reference of references) {
        if (!isRecord(reference)) continue
        const name = reference.name
        if (typeof name !== 'string') continue
        if (parseSecretReference(`secret://${name}`) === null) continue
        mapped.push({
            name,
            ref:
                typeof reference.ref === 'string' && reference.ref !== ''
                    ? reference.ref
                    : `secret://${name}`,
            hash: typeof reference.hash === 'string' ? reference.hash : null,
            present: reference.present === true,
        })
    }
    return mapped
}

function toHistoryEntry(
    record: DeclarativePlanRecord
): DeclarativeHistoryEntry {
    return {
        id: record.id,
        projectId: record.projectId,
        operation: record.operation,
        status: record.status,
        actorId: record.actorId,
        actorName: record.actorName,
        manifestHash: record.manifestHash,
        planHash: record.planHash,
        expectedPlanHash: record.expectedPlanHash,
        summary: historySummary(record.summary),
        changes: historyChanges(record.changes),
        diagnostics: historyDiagnostics(record.diagnostics),
        secretReferences: historySecretReferences(record.secretReferences),
        createdAt: record.createdAt,
    }
}

function secretReferences(
    secrets: readonly ResolvedSecret[]
): DeclarativeSecretReference[] {
    return secrets.map((secret) => ({
        name: secret.name,
        ref: secret.ref,
        hash: secret.hash,
        present: secret.present,
        usedBy: [...secret.usedBy],
    }))
}

function secretPlanDiagnostics(
    secrets: readonly ResolvedSecret[],
    environment: string | null
): DeclarativeDiagnostic[] {
    const diagnostics: DeclarativeDiagnostic[] = []
    for (const secret of secrets) {
        const paths =
            secret.usages.length === 0
                ? [`secret://${secret.name}`]
                : secret.usages.map(secretUsagePath)
        if (!secret.present) {
            for (const path of paths) {
                diagnostics.push({
                    path,
                    code: 'secret_reference_missing',
                    message: `Secret "secret://${secret.name}" has no binding in this project; add it in the secrets screen before applying.`,
                    severity: 'error',
                })
            }
        }
        if (environment === null) {
            diagnostics.push({
                path: paths[0] ?? `secret://${secret.name}`,
                code: 'secret_reference_environment_required',
                message: `"secret://${secret.name}" needs a named environment: apply writes the deployment pointer into that environment's service variables.`,
                severity: 'error',
            })
        }
        diagnostics.push({
            path: `secret://${secret.name}`,
            code: 'secret_reference_deploy_provider',
            message: `"secret://${secret.name}" becomes "secret://deployer/${secret.name}" for the workload; a deployment without a resolver for that provider is refused rather than handed the reference.`,
            severity: 'info',
        })
    }
    return diagnostics
}

/** The service's public surface is exactly the implementation. */
export type DeclarativePlanServiceShape = DeclarativePlanServiceImpl

export class DeclarativePlanService extends Context.Service<
    DeclarativePlanService,
    DeclarativePlanServiceShape
>()('project/DeclarativePlanService') {
    static readonly live: DeclarativePlanServiceShape =
        new DeclarativePlanServiceImpl()
}
