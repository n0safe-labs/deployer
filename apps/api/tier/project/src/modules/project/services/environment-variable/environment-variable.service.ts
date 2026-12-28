import { randomBytes } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { Context, Effect, Result } from 'effect'

import {
    MASKED_ENV_VALUE,
    type EnvironmentVariableCreateInput,
    type EnvironmentVariableEntry,
    type EnvironmentVariableRotateInput,
    type EnvironmentVariableUpdateInput,
    type UpdateEnvironmentVariablesInput,
} from '@deployer/project-contracts/modules/project/environment-variables/shared'
import type { ResolvedPreviewNode } from '@deployer/project-contracts/modules/service/preview-topology/resolve'
import { selectPreviewEnvironmentVariables } from '@deployer/shared/core/modules/deployment/preview/preview-env-scope/preview-env-scope'
import type { SelectedPreviewVariable } from '@deployer/shared/core/modules/deployment/preview/preview-env-scope/preview-env-scope'
import {
    applySecretScanPolicy,
    describeFindings,
    scanSecrets,
    type SecretFinding,
    type SecretScanPolicy,
} from '@deployer/shared/core/modules/secrets/scan'

import { projects } from '@deployer/schema/global/project/deployment'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'
import { projectStorage } from '@project/core/database/project-db'

import {
    resolveVariableTemplates,
    templateProblems,
    templateTokens,
    type TemplateScope,
    type TemplateScopeValue,
} from '../../domain/dynamic-variable-template/dynamic-variable-template'
import { resolveEnvironmentVariables } from '../../domain/environment-variable-resolution/environment-variable-resolution'
import {
    ProjectConflict,
    ProjectForbidden,
    ProjectInvalid,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { refuse, type AttemptFailure } from '../../project-effects'
import {
    EnvironmentVariableStore,
    type EnvironmentDependencyEdge,
    type EnvironmentVariableRecord,
    type EnvServiceRecord,
} from '../../repositories/environment-variable.repository'
import { ProjectStore } from '../../repositories/project.repository'
import {
    VariableGroupStore,
    type AttachedVariableGroup,
} from '../../repositories/variable-group.repository'

import {
    edgeTarget,
    resolveEnvironmentGraph,
    type EnvGraphNode,
    type EnvLayerEntry,
    type EnvLayers,
    type EnvResolveFailure,
} from '../env-resolver/env-resolver'
import { assertProjectAccess } from '../project-access'

function failureMessage(failure: EnvResolveFailure): string {
    switch (failure.code) {
        case 'missing_dependency':
            return `Missing dependency '${failure.service}' for '${failure.key || 'the graph'}': ${failure.detail}`
        case 'unknown_field':
            return `Unresolved reference in '${failure.key}': ${failure.detail}`
        case 'missing_project_variable':
            return `Unresolved project reference in '${failure.key}': ${failure.detail}`
        case 'dependency_cycle':
            return `Dependency cycle: ${failure.path.join(' → ')}`
        case 'unresolved_reference':
            return `Unresolved reference in '${failure.key}': ${failure.detail}`
        case 'missing_port':
            return `Cannot resolve '${failure.key}': ${failure.detail}`
    }
}

function toEntry(
    row: EnvironmentVariableRecord,
    secretByVariableId: ReadonlyMap<string, boolean> = new Map()
): EnvironmentVariableEntry {
    // The resolver reports a secret REFERENCE separately from the row's own
    // flag (`${secrets.KEY}` or a secret source value). A dynamic row can be
    // marked non-secret by its author and still expand to a credential, so the
    // mask must consider both; only the mask, never the resolved text.
    const resolvedIsSecret =
        row.isSecret || secretByVariableId.get(row.id) === true
    // A credential shape in a row that is NOT marked secret is still a secret
    // in fact. Legacy rows predate the write-time scan, so the read withholds
    // the value and reports what it found rather than echoing it. A marked
    // secret is expected to look like one; its findings live in the ledger.
    const findings = row.isSecret ? [] : scanSecrets(row.value)
    const valueRedacted = !row.isSecret && findings.length > 0
    return {
        id: row.id,
        serviceId: row.serviceId,
        key: row.key,
        isSecret: row.isSecret,
        value: row.isSecret || valueRedacted ? null : row.value,
        ref: `env:${row.id}`,
        masked: row.isSecret || valueRedacted ? '••••••' : row.value,
        hasValue: row.value.length > 0,
        description: row.description,
        // PROJ-034: the preview override. Write-only for a secret, exactly like
        // `value`, so a fork/untrusted reader cannot obtain it from a list.
        previewValue: row.isSecret ? null : row.previewValue,
        hasPreviewValue: row.previewValue !== null,
        isPreview: row.isPreview,
        // The editor's dynamic-variable read model. The resolved PLAINTEXT is
        // never one of these fields: `maskedResolved` is a display-only mask
        // (the actual text only when the row and its references are not secret),
        // and a secret keeps the fixed mask whatever its resolved value is.
        isDynamic: row.isDynamic,
        template: row.template,
        resolutionStatus: row.resolutionStatus,
        resolutionError: row.resolutionError,
        lastResolved: row.lastResolved?.toISOString() ?? null,
        references: row.references,
        maskedResolved:
            row.resolvedValue === null
                ? null
                : resolvedIsSecret
                  ? '••••••'
                  : row.resolvedValue,
        hasResolvedValue: row.resolvedValue !== null,
        secretVersion: row.secretVersion,
        previousVersion: row.previousVersion,
        hasPreviousValue: row.previousValue !== null,
        rotationPending: row.previousValue !== null,
        rotatedAt: row.rotatedAt?.toISOString() ?? null,
        scanFindings: findings.map((finding) => ({
            provider: finding.provider,
            label: finding.label,
            confidence: finding.confidence,
        })),
        valueRedacted,
    }
}

/**
 * Scan a value on the way INTO the store.
 *
 * A secret the operator marked is expected to be a credential: it is encrypted
 * at rest and masked on read, so the finding is recorded but never refused. An
 * unmarked value that looks like one is either a mistake (block) or is sealed
 * and flagged (redact) depending on the policy.
 */
function scanValueForWrite(
    value: string,
    isSecret: boolean,
    policy: SecretScanPolicy
): {
    value: string
    isSecret: boolean
    findings: readonly SecretFinding[]
    blocked: boolean
    redacted: boolean
} {
    if (isSecret) {
        return {
            value,
            isSecret,
            findings: scanSecrets(value),
            blocked: false,
            redacted: false,
        }
    }
    const outcome = applySecretScanPolicy(value, policy)
    return {
        value: outcome.value,
        isSecret: outcome.redacted ? true : isSecret,
        findings: outcome.findings,
        blocked: outcome.blocked,
        redacted: outcome.redacted,
    }
}

/**
 * Retire every previous secret generation whose scope has deployed since the
 * rotation.
 *
 * `latestSuccessfulDeploymentAt` is read at most once per service (the
 * environment layer shares one answer). A row with no `rotatedAt` or no
 * previous value costs nothing.
 */
function retirePreviousGenerations(
    environmentId: string,
    rows: readonly EnvironmentVariableRecord[]
): Effect.Effect<
    EnvironmentVariableRecord[],
    AttemptFailure,
    ProjectStore | EnvironmentVariableStore | DatabasePort
> {
    return Effect.gen(function* () {
        const pending = rows.filter(
            (row) => row.previousValue !== null && row.rotatedAt !== null
        )
        if (pending.length === 0) return [...rows]

        const projects = yield* ProjectStore
        const store = yield* EnvironmentVariableStore
        const deployedAt = new Map<string | null, Date | null>()
        const retired = new Map<string, EnvironmentVariableRecord>()

        for (const row of pending) {
            const scope = row.serviceId
            if (!deployedAt.has(scope)) {
                deployedAt.set(
                    scope,
                    yield* refuse(
                        projects.latestSuccessfulDeploymentAt(
                            environmentId,
                            scope
                        )
                    )
                )
            }
            const latest = deployedAt.get(scope) ?? null
            if (
                latest === null ||
                row.rotatedAt === null ||
                latest.getTime() <= row.rotatedAt.getTime()
            ) {
                continue
            }
            const updated = yield* refuse(
                store.clearPreviousGeneration(environmentId, row.id)
            )
            if (updated !== null) retired.set(row.id, updated)
        }

        return rows.map((row) => retired.get(row.id) ?? row)
    })
}

function projectDefaults(project: {
    settings: unknown
}): Record<string, string> | null {
    return (
        (
            project.settings as
                | { defaultEnvironmentVariables?: Record<string, string> }
                | null
                | undefined
        )?.defaultEnvironmentVariables ?? null
    )
}

/**
 * The value a row contributes to a scope.
 *
 * A resolved dynamic row contributes its RESOLVED value: the stored `value` is
 * only the literal fallback (usually empty) and a raw template must never be
 * substituted into another row. An unresolved row keeps its stored value, which
 * the caller then treats as empty (see `resolve()`): resolution of the other
 * rows still proceeds and reports the broken reference.
 */
function scopeValue(row: EnvironmentVariableRecord): string {
    if (!row.isDynamic) return row.value
    return row.resolvedValue ?? row.value
}

/**
 * The scope THIS tier can build: project defaults → environment rows → one
 * service's rows, last wins. It mirrors `resolveEnvironmentVariables`'s order.
 *
 * `services` is filled only for a SERVICE-scoped call, with the service's
 * declared dependencies one hop deep (`loadDependencyScope`); an environment-
 * wide call has no service and keeps it empty. Multi-hop resolution belongs to
 * the dependency-graph resolver, not this tier.
 */
function templateScopeFor(input: {
    environmentId: string
    projectId: string
    defaults: Record<string, string> | null
    rows: readonly EnvironmentVariableRecord[]
    /** DECLARED dependency values, one hop; see `loadDependencyScope`. */
    services?: ReadonlyMap<string, ReadonlyMap<string, TemplateScopeValue>>
    serviceIds?: ReadonlyMap<string, string>
}): TemplateScope {
    const self = new Map<
        string,
        { value: string; isSecret: boolean; id?: string }
    >()
    const project = new Map<string, { value: string; isSecret: boolean }>()

    for (const [key, value] of Object.entries(input.defaults ?? {})) {
        project.set(key, { value, isSecret: false })
        // Project defaults are the LOWEST layer: a row of the same key below
        // overwrites this entry.
        self.set(key, { value, isSecret: false })
    }
    for (const row of input.rows) {
        self.set(row.key, {
            value: scopeValue(row),
            isSecret: row.isSecret,
            id: row.id,
        })
    }

    return {
        self,
        project,
        services: input.services ?? new Map(),
        environmentId: input.environmentId,
        projectId: input.projectId,
        ...(input.serviceIds ? { serviceIds: input.serviceIds } : {}),
    }
}

/** The dependency names/ids a service-scoped template may reference. */
type DependencyScope = {
    services: ReadonlyMap<string, ReadonlyMap<string, TemplateScopeValue>>
    serviceIds: ReadonlyMap<string, string>
}

/**
 * The DECLARED dependencies of one service, as values.
 *
 * One hop only: an edge's target is read from the same environment (project
 * defaults → environment layer → that dependency's rows) and its own
 * `${{ … }}` templates are NOT re-resolved here — the dependency graph resolver
 * owns multi-hop resolution. A dependency's dynamic row contributes
 * `resolvedValue ?? value`, the honest one-hop view.
 *
 * Needed because the pure classifier treats `<service>.KEY` as an owned token
 * only when the name is a declared dependency; without this map every shorthand
 * reference would be copied through as foreign.
 */
const loadDependencyScope = (
    environmentId: string,
    defaults: Record<string, string> | null,
    environmentRows: readonly EnvironmentVariableRecord[],
    serviceId: string
): Effect.Effect<
    DependencyScope,
    AttemptFailure,
    DatabasePort | EnvironmentVariableStore
> =>
    Effect.gen(function* () {
        const store = yield* EnvironmentVariableStore
        const edges = yield* refuse(store.findDependencyEdges(serviceId))
        const services = new Map<
            string,
            ReadonlyMap<string, TemplateScopeValue>
        >()
        const serviceIds = new Map<string, string>()

        for (const edge of edges) {
            const dependency = yield* refuse(
                store.findService(edge.dependsOnServiceId)
            )
            if (!dependency) continue

            const values = new Map<string, TemplateScopeValue>()
            for (const [key, value] of Object.entries(defaults ?? {})) {
                values.set(key, { value, isSecret: false })
            }
            for (const row of environmentRows) {
                values.set(row.key, {
                    value: scopeValue(row),
                    isSecret: row.isSecret,
                    id: row.id,
                })
            }
            const dependencyRows = yield* refuse(
                store.findByScope(environmentId, dependency.id)
            )
            for (const row of dependencyRows) {
                values.set(row.key, {
                    value: scopeValue(row),
                    isSecret: row.isSecret,
                    id: row.id,
                })
            }

            services.set(dependency.name, values)
            serviceIds.set(dependency.name, dependency.id)
        }

        return { services, serviceIds }
    })

/**
 * True when a template reads a DEPENDENCY (`${dep.api.KEY}` / `${api.KEY}`).
 *
 * Such a token can only be judged against the deploy graph. The editor scope
 * has none, so its failure is not the row's fault: see `resolveDynamicRows`.
 */
function hasServiceToken(template: string): boolean {
    return templateTokens(template).some((token) => token.scope === 'service')
}

/**
 * The outcome of resolving one scope: the rows with their fresh status, plus
 * per-row secrecy for the read model.
 *
 * `secretByVariableId` exists because the resolver reports whether the VALUE it
 * produced is secret material (a `${secrets.KEY}` token or a secret source)
 * independently of the row's own `isSecret` flag. The flag is not a column of
 * its own, so it is carried to `toEntry` in memory; the stored `resolvedValue`
 * stays the real text, sealed by the codec.
 */
type DynamicResolution = {
    rows: EnvironmentVariableRecord[]
    secretByVariableId: Map<string, boolean>
}

/**
 * Resolve every dynamic row of a scope and persist the outcome.
 *
 * One `resolveVariableTemplates` call for the whole set: the pure module walks
 * the references as a DFS, so a row that reads another dynamic row sees the
 * other row's SUBSTITUTED value and a cycle fails every row on the path.
 *
 * A failed row is DATA, not an error. The editor must render "failed, missing
 * DB_PASS" so the operator can fix it; making this Effect fail would turn a
 * broken row into an unavailable Variables tab. The returned rows carry the
 * fresh status in memory, so the caller answers without a second read.
 *
 * A dependency reference is resolved against the deploy graph, which this scope
 * does not have; `pending` says "not judged yet", `failed` would accuse a
 * correct row. Syntax errors and missing self/project references are still
 * `failed`: this scope CAN see those.
 */
const resolveDynamicRows = (
    environmentId: string,
    rows: readonly EnvironmentVariableRecord[],
    scope: TemplateScope
): Effect.Effect<
    DynamicResolution,
    AttemptFailure,
    DatabasePort | EnvironmentVariableStore
> =>
    Effect.gen(function* () {
        const store = yield* EnvironmentVariableStore
        const secretByVariableId = new Map<string, boolean>()
        const dynamicRows = rows.filter(
            (row) => row.isDynamic && (row.template ?? '').length > 0
        )
        if (dynamicRows.length === 0) {
            return { rows: [...rows], secretByVariableId }
        }

        const resolutions = resolveVariableTemplates(
            dynamicRows.map((row) => ({
                key: row.key,
                template: row.template ?? '',
            })),
            scope
        )

        const resolved = new Map<string, EnvironmentVariableRecord>()
        for (const row of dynamicRows) {
            const resolution = resolutions.get(row.key)
            if (!resolution) continue

            const unjudged =
                resolution.status === 'failed' &&
                hasServiceToken(row.template ?? '')
            const outcome =
                resolution.status === 'resolved'
                    ? {
                          status: 'resolved' as const,
                          value: resolution.value,
                          error: null,
                          references: resolution.references,
                      }
                    : {
                          status: unjudged
                              ? ('pending' as const)
                              : ('failed' as const),
                          value: null,
                          error: unjudged ? null : resolution.error,
                          references: resolution.references,
                      }
            if (resolution.status === 'resolved' && resolution.secret) {
                secretByVariableId.set(row.id, true)
            }

            const updated = yield* refuse(
                store.updateResolution(environmentId, row.id, outcome)
            )
            resolved.set(
                row.id,
                updated ?? {
                    ...row,
                    resolutionStatus: outcome.status,
                    resolvedValue: outcome.value,
                    resolutionError: outcome.error,
                    lastResolved: null,
                    references: outcome.references,
                }
            )
        }

        return {
            rows: rows.map((row) => resolved.get(row.id) ?? row),
            secretByVariableId,
        }
    })

function serviceLayer(service: EnvServiceRecord): readonly EnvLayerEntry[] {
    const secrets = new Set(service.secretEnvironmentVariables ?? [])
    const scopes = service.environmentVariableScopes ?? {}
    return Object.entries(service.environmentVariables ?? {}).map(
        ([key, value]) => ({
            key,
            value,
            // PROJ-021: the service map's secret keys are masked by the same
            // rule as the per-environment rows, so this layer cannot leak.
            isSecret: secrets.has(key),
            // PROJ-025: the service layer is the only one that can be
            // build-scoped; the resolver drops a `build` entry from the runtime
            // projection.
            ...(scopes[key] ? { scope: scopes[key] } : {}),
        })
    )
}

/**
 * The environment, proven to belong to `projectId`.
 *
 * Every route names both ids, so a valid environment of ANOTHER project must
 * answer 404 instead of acting on the row it addresses.
 */
function requireEnvironment(projectId: string, environmentId: string) {
    return Effect.gen(function* () {
        const environments = yield* ProjectStore
        const environment =
            yield* environments.findEnvironmentById(environmentId)
        if (environment?.projectId !== projectId) {
            return yield* Effect.fail(
                new ResourceNotFound({
                    entity: 'Environment',
                    id: environmentId,
                })
            )
        }
        return environment
    })
}

/** Per-environment variable use cases, composed as Effects over the stores. */
export class EnvironmentVariableServiceImpl {
    /**
     * `block` refuses an unmarked credential at write time; `redact` seals it
     * and flips `isSecret`. Either way the finding is recorded. The default is
     * block because a silently redacted credential breaks the workload.
     */
    constructor(
        private readonly secretScanPolicy: SecretScanPolicy = 'block'
    ) {}

    /** The environment layer for one environment (secrets masked). */
    list(projectId: string, environmentId: string, requesterId: string) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const projects = yield* ProjectStore

            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = projectDefaults(project)

            const rows = yield* retirePreviousGenerations(
                environmentId,
                yield* refuse(store.findByEnvironment(environmentId))
            )
            const environmentRows = rows.filter((row) => row.serviceId === null)

            // Resolve BEFORE mapping: a row that references another row (or a
            // project default that just changed) is stored as `pending` and the
            // editor must see the outcome of THIS read, not yesterday's.
            // A service-scoped row resolves against its own service overrides,
            // so each service is its own group; the environment layer is shared.
            const groups = new Map<string | null, EnvironmentVariableRecord[]>()
            for (const row of rows) {
                const group = groups.get(row.serviceId) ?? []
                group.push(row)
                groups.set(row.serviceId, group)
            }

            const fresh = new Map<string, EnvironmentVariableRecord>()
            const secretByVariableId = new Map<string, boolean>()
            for (const [serviceId, group] of groups) {
                // A service-scoped row can name its DECLARED dependencies; the
                // environment-wide group has no service, so no graph at all.
                const dependencies =
                    serviceId === null
                        ? undefined
                        : yield* loadDependencyScope(
                              environmentId,
                              defaults,
                              environmentRows,
                              serviceId
                          )
                const scope = templateScopeFor({
                    environmentId,
                    projectId,
                    defaults,
                    rows:
                        serviceId === null
                            ? environmentRows
                            : [...environmentRows, ...group],
                    ...(dependencies
                        ? {
                              services: dependencies.services,
                              serviceIds: dependencies.serviceIds,
                          }
                        : {}),
                })
                const resolved = yield* resolveDynamicRows(
                    environmentId,
                    group,
                    scope
                )
                for (const row of resolved.rows) fresh.set(row.id, row)
                for (const [id, secret] of resolved.secretByVariableId) {
                    secretByVariableId.set(id, secret)
                }
            }

            return {
                environmentId,
                variables: rows.map((row) =>
                    toEntry(fresh.get(row.id) ?? row, secretByVariableId)
                ),
            }
        })
    }

    /** Replace the environment layer. */
    replace(
        projectId: string,
        environmentId: string,
        requesterId: string,
        input: UpdateEnvironmentVariablesInput
    ) {
        const policy = this.secretScanPolicy
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const projects = yield* ProjectStore
            const seen = new Set<string>()
            for (const variable of input.variables) {
                if (seen.has(variable.key)) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Duplicate environment variable '${variable.key}'`,
                        })
                    )
                }
                seen.add(variable.key)
                // Only SYNTAX is refused here. A reference that does not
                // resolve yet is legal: it is a forward reference, stored as
                // `failed` and shown in the editor until the other row exists.
                const problems = variable.isDynamic
                    ? templateProblems(variable.template ?? '')
                    : []
                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Dynamic environment variable '${variable.key}' has an invalid template: ${problems[0] ?? 'invalid template'}`,
                        })
                    )
                }
            }

            // A masked secret arrives with `value: null`: keep the stored value
            // for that key instead of overwriting it with an empty string. A
            // NEW key cannot be null — there is nothing to keep.
            // The bulk replace owns only the environment layer; a service
            // override with the same key is not this editor's row.
            const existingRows = yield* refuse(
                store.findByScope(environmentId, null)
            )
            const existingByKey = new Map(
                existingRows.map((row) => [row.key, row])
            )
            const findingsByKey = new Map<
                string,
                {
                    findings: readonly SecretFinding[]
                    policy: 'redacted' | 'recorded'
                }
            >()
            let blocked:
                { key: string; findings: readonly SecretFinding[] } | undefined
            const writes = input.variables.map((variable) => {
                const existing = existingByKey.get(variable.key)
                // A dynamic write's literal is unused (`''` is its normal
                // state); a fixed value is scanned before it is stored.
                const rawValue = variable.value ?? existing?.value ?? ''
                const scanned = variable.isDynamic
                    ? {
                          value: rawValue,
                          isSecret: variable.isSecret,
                          findings: [] as readonly SecretFinding[],
                          blocked: false,
                          redacted: false,
                      }
                    : scanValueForWrite(rawValue, variable.isSecret, policy)
                if (scanned.blocked && blocked === undefined) {
                    blocked = {
                        key: variable.key,
                        findings: scanned.findings,
                    }
                }
                if (scanned.findings.length > 0) {
                    findingsByKey.set(variable.key, {
                        findings: scanned.findings,
                        policy: scanned.redacted ? 'redacted' : 'recorded',
                    })
                }
                return {
                    key: variable.key,
                    value: scanned.value,
                    isSecret: scanned.isSecret,
                    // PROJ-034: `''` removes the preview override; `null` or an
                    // absent field keeps the stored one — the only way to keep a
                    // secret's, whose value is never returned to the client.
                    previewValue:
                        variable.previewValue === ''
                            ? null
                            : (variable.previewValue ??
                              existing?.previewValue ??
                              null),
                    isPreview: variable.isPreview,
                    description: variable.description ?? null,
                    isDynamic: variable.isDynamic,
                    template: variable.template ?? null,
                }
            })
            if (blocked !== undefined) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `'${blocked.key}' looks like ${describeFindings(blocked.findings)}; mark it secret or remove it`,
                    })
                )
            }
            const nullWithoutExisting = writes.find(
                (write, index) =>
                    input.variables[index]?.value === null &&
                    !existingByKey.has(write.key)
            )
            if (nullWithoutExisting) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `New environment variable '${nullWithoutExisting.key}' needs a value`,
                    })
                )
            }

            const rows = yield* refuse(
                store.replaceForEnvironment(environmentId, writes, requesterId)
            )
            for (const row of rows) {
                const finding = findingsByKey.get(row.key)
                if (finding === undefined) continue
                yield* refuse(
                    store.recordScanFindings(
                        environmentId,
                        { id: row.id, key: row.key, serviceId: row.serviceId },
                        finding.findings,
                        finding.policy,
                        'env-write'
                    )
                )
            }

            // The replace owns the ENVIRONMENT layer, so that is the scope that
            // is re-resolved: a bulk edit can satisfy (or break) a template in
            // the same payload.
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const scopeRows = yield* refuse(
                store.findByScope(environmentId, null)
            )
            const scope = templateScopeFor({
                environmentId,
                projectId,
                defaults: projectDefaults(project),
                rows: scopeRows,
            })
            const { rows: resolvedRows, secretByVariableId } =
                yield* resolveDynamicRows(environmentId, scopeRows, scope)
            const fresh = new Map(resolvedRows.map((row) => [row.id, row]))

            return {
                environmentId,
                variables: rows.map((row) =>
                    toEntry(fresh.get(row.id) ?? row, secretByVariableId)
                ),
            }
        })
    }

    /**
     * Add ONE row — the editor's unit of change.
     *
     * ponytail: the duplicate check is read-then-insert, so two concurrent
     * creates of the same key can both land. That renders an ambiguous table,
     * never corrupt data; make `(environment_id, key)` unique when the editor
     * gains concurrent writers and the constraint can migrate.
     */
    create(
        projectId: string,
        environmentId: string,
        requesterId: string,
        input: EnvironmentVariableCreateInput
    ) {
        const policy = this.secretScanPolicy
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const projects = yield* ProjectStore
            const serviceId = input.serviceId ?? null
            if (serviceId !== null) {
                const service = yield* refuse(store.findService(serviceId))
                if (service?.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: serviceId,
                        })
                    )
                }
            }

            // Refuse a template that can never parse; an unresolved reference is
            // NOT a syntax problem — it is saved, resolved to `failed`, and the
            // editor explains which token is missing.
            const template = input.template ?? null
            if (input.isDynamic) {
                const problems = templateProblems(template ?? '')
                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Dynamic environment variable '${input.key}' has an invalid template: ${problems[0] ?? 'invalid template'}`,
                        })
                    )
                }
            }

            const existing = yield* refuse(
                store.findByScope(environmentId, serviceId)
            )
            if (existing.some((row) => row.key === input.key)) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason:
                            serviceId === null
                                ? `'${input.key}' is already set in this environment`
                                : `'${input.key}' is already set for this service in this environment`,
                    })
                )
            }

            // Scan only a FIXED literal: a dynamic row's `value` is not the
            // credential, its template is, and that is not pasted material.
            const scanned = input.isDynamic
                ? {
                      value: input.value,
                      isSecret: input.isSecret,
                      findings: [] as readonly SecretFinding[],
                      blocked: false,
                      redacted: false,
                  }
                : scanValueForWrite(input.value, input.isSecret, policy)
            if (scanned.blocked) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `'${input.key}' looks like ${describeFindings(scanned.findings)}; mark it secret or remove it`,
                    })
                )
            }

            const created = yield* refuse(
                store.create(
                    environmentId,
                    {
                        key: input.key,
                        value: scanned.value,
                        isSecret: scanned.isSecret,
                        description: input.description ?? null,
                        isDynamic: input.isDynamic,
                        template,
                    },
                    requesterId,
                    serviceId
                )
            )
            if (!created) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create environment variable',
                    })
                )
            }
            if (scanned.findings.length > 0) {
                yield* refuse(
                    store.recordScanFindings(
                        environmentId,
                        {
                            id: created.id,
                            key: created.key,
                            serviceId: created.serviceId,
                        },
                        scanned.findings,
                        scanned.redacted ? 'redacted' : 'recorded',
                        'env-write'
                    )
                )
            }

            // Resolve the row's whole scope after the write: another row in the
            // same scope may have been waiting for this key.
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = projectDefaults(project)
            const scopeRows = yield* refuse(
                store.findByScope(environmentId, serviceId)
            )
            const environmentRows =
                serviceId === null
                    ? scopeRows
                    : yield* refuse(store.findByScope(environmentId, null))
            const dependencies =
                serviceId === null
                    ? undefined
                    : yield* loadDependencyScope(
                          environmentId,
                          defaults,
                          environmentRows,
                          serviceId
                      )
            const { rows: resolvedRows, secretByVariableId } =
                yield* resolveDynamicRows(
                    environmentId,
                    scopeRows,
                    templateScopeFor({
                        environmentId,
                        projectId,
                        defaults,
                        rows:
                            serviceId === null
                                ? scopeRows
                                : [...environmentRows, ...scopeRows],
                        ...(dependencies
                            ? {
                                  services: dependencies.services,
                                  serviceIds: dependencies.serviceIds,
                              }
                            : {}),
                    })
                )
            return toEntry(
                resolvedRows.find((row) => row.id === created.id) ?? created,
                secretByVariableId
            )
        })
    }

    /** Patch ONE row. An omitted field keeps the stored value. */
    update(
        projectId: string,
        environmentId: string,
        requesterId: string,
        variableId: string,
        input: EnvironmentVariableUpdateInput
    ) {
        const policy = this.secretScanPolicy
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const projects = yield* ProjectStore

            const current = yield* refuse(
                store.findById(environmentId, variableId)
            )
            if (!current) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }

            // Renaming onto another row's key would leave two rows the resolver
            // cannot order, so it is a conflict rather than last-wins.
            if (input.key !== undefined && input.key !== current.key) {
                const rows = yield* refuse(
                    store.findByScope(environmentId, current.serviceId)
                )
                if (rows.some((row) => row.key === input.key)) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `'${input.key}' is already set in this environment`,
                        })
                    )
                }
            }

            // `value: null` is the bulk API's "keep the stored one"; this row
            // API spells that as an absent field. The mask sentinel is never a
            // value a secret may be stored as.
            const isSecret = input.isSecret ?? current.isSecret
            // A dynamic row's literal `value` is unused — the template is the
            // source — so `''` is its correct wire state, whether the row is
            // already dynamic or this patch turns it dynamic. A blank
            // credential is only dangerous for a FIXED value.
            const dynamic = input.isDynamic ?? current.isDynamic
            if (isSecret && input.value === MASKED_ENV_VALUE) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'a secret cannot be the mask sentinel; omit `value` to keep the stored one',
                    })
                )
            }
            if (isSecret && !dynamic && input.value === '') {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'a secret cannot be empty; omit `value` to keep the stored one',
                    })
                )
            }

            const template = dynamic
                ? input.template !== undefined
                    ? input.template
                    : current.template
                : // Switching back to a fixed value must not keep the old
                  // template: a stored template on a fixed row is a half-applied
                  // switch no read path can explain.
                  null
            if (dynamic) {
                const problems = templateProblems(template ?? '')
                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Dynamic environment variable '${input.key ?? current.key}' has an invalid template: ${problems[0] ?? 'invalid template'}`,
                        })
                    )
                }
            }

            // A new fixed literal passes the same scan as create. A row that is
            // already secret is expected to carry a credential; the finding is
            // recorded but the write is allowed.
            const scanned =
                input.value !== undefined && !dynamic
                    ? scanValueForWrite(input.value, isSecret, policy)
                    : undefined
            if (scanned?.blocked === true) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `'${input.key ?? current.key}' looks like ${describeFindings(scanned.findings)}; mark it secret or remove it`,
                    })
                )
            }

            const updated = yield* refuse(
                store.update(environmentId, variableId, {
                    key: input.key,
                    value: scanned?.value ?? input.value,
                    isSecret: scanned?.isSecret ?? input.isSecret,
                    description: input.description,
                    isDynamic: input.isDynamic,
                    template:
                        input.isDynamic === undefined &&
                        input.template === undefined
                            ? undefined
                            : template,
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            if (scanned !== undefined && scanned.findings.length > 0) {
                yield* refuse(
                    store.recordScanFindings(
                        environmentId,
                        {
                            id: updated.id,
                            key: updated.key,
                            serviceId: updated.serviceId,
                        },
                        scanned.findings,
                        scanned.redacted ? 'redacted' : 'recorded',
                        'env-write'
                    )
                )
            }

            // Resolve the row's whole scope: a rename or a template change can
            // satisfy or break a sibling row that references it.
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = projectDefaults(project)
            const scopeRows = yield* refuse(
                store.findByScope(environmentId, current.serviceId)
            )
            const environmentRows =
                current.serviceId === null
                    ? scopeRows
                    : yield* refuse(store.findByScope(environmentId, null))
            const dependencies =
                current.serviceId === null
                    ? undefined
                    : yield* loadDependencyScope(
                          environmentId,
                          defaults,
                          environmentRows,
                          current.serviceId
                      )
            const { rows: resolvedRows, secretByVariableId } =
                yield* resolveDynamicRows(
                    environmentId,
                    scopeRows,
                    templateScopeFor({
                        environmentId,
                        projectId,
                        defaults,
                        rows:
                            current.serviceId === null
                                ? scopeRows
                                : [...environmentRows, ...scopeRows],
                        ...(dependencies
                            ? {
                                  services: dependencies.services,
                                  serviceIds: dependencies.serviceIds,
                              }
                            : {}),
                    })
                )
            return toEntry(
                resolvedRows.find((row) => row.id === updated.id) ?? updated,
                secretByVariableId
            )
        })
    }

    /**
     * Store a new secret generation.
     *
     * The previous value stays on the row (sealed like the active one) until
     * `retirePreviousGenerations` observes a successful deployment of the
     * row's scope. No deploy is triggered: the operator decides when to roll
     * the new generation out, and the editor keeps showing both versions.
     */
    rotate(
        projectId: string,
        environmentId: string,
        requesterId: string,
        variableId: string,
        input: EnvironmentVariableRotateInput
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const projects = yield* ProjectStore

            const current = yield* refuse(
                store.findById(environmentId, variableId)
            )
            if (!current) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            if (!current.isSecret || current.isDynamic) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `'${current.key}' is not a fixed secret, so it has no credential generation to rotate`,
                    })
                )
            }
            if (input.value === MASKED_ENV_VALUE) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'a rotated secret cannot be the mask sentinel',
                    })
                )
            }

            // The new value is expected to be a credential, so a finding is
            // recorded (for the audit trail) but never refused.
            const findings = scanSecrets(input.value)
            const updated = yield* refuse(
                store.rotate(environmentId, variableId, {
                    value: input.value,
                    keepPrevious: input.retirePrevious !== true,
                    rotatedAt: new Date(),
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            if (findings.length > 0) {
                yield* refuse(
                    store.recordScanFindings(
                        environmentId,
                        {
                            id: updated.id,
                            key: updated.key,
                            serviceId: updated.serviceId,
                        },
                        findings,
                        'recorded',
                        'env-rotate'
                    )
                )
            }

            // A rotation changes what every row in the scope that references it
            // resolves to, exactly like an edit.
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = projectDefaults(project)
            const scopeRows = yield* refuse(
                store.findByScope(environmentId, current.serviceId)
            )
            const environmentRows =
                current.serviceId === null
                    ? scopeRows
                    : yield* refuse(store.findByScope(environmentId, null))
            const dependencies =
                current.serviceId === null
                    ? undefined
                    : yield* loadDependencyScope(
                          environmentId,
                          defaults,
                          environmentRows,
                          current.serviceId
                      )
            const { rows: resolvedRows, secretByVariableId } =
                yield* resolveDynamicRows(
                    environmentId,
                    scopeRows,
                    templateScopeFor({
                        environmentId,
                        projectId,
                        defaults,
                        rows:
                            current.serviceId === null
                                ? scopeRows
                                : [...environmentRows, ...scopeRows],
                        ...(dependencies
                            ? {
                                  services: dependencies.services,
                                  serviceIds: dependencies.serviceIds,
                              }
                            : {}),
                    })
                )
            return toEntry(
                resolvedRows.find((row) => row.id === updated.id) ?? updated,
                secretByVariableId
            )
        })
    }

    /**
     * The scheduled/system path: rotate a fixed secret WITHOUT a user value.
     *
     * The scheduler has no person to generate a credential for it, so the
     * project generates one server-side. The same generation path is used as the
     * user-facing rotation (previous generation kept until the scope redeploys),
     * the same scan findings are recorded, and the caller gets only the key and
     * the instant — never the value.
     *
     * `assertProjectAccess` is deliberately absent: the caller is the platform's
     * signed system actor, not a project member. The existence, secret-type and
     * immutability checks stay, because those are facts about the row, not about
     * the caller.
     */
    rotateScheduled(
        projectId: string,
        environmentId: string,
        variableId: string,
        input: { retirePrevious?: boolean } = {}
    ) {
        return Effect.gen(function* () {
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore

            const current = yield* refuse(
                store.findById(environmentId, variableId)
            )
            if (!current) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            if (!current.isSecret || current.isDynamic) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `'${current.key}' is not a fixed secret, so it has no credential generation to rotate`,
                    })
                )
            }

            // 32 random bytes as base64url: 43 characters, no padding, safe in
            // JSON and in a POSIX environment value.
            const value = randomBytes(32).toString('base64url')
            const rotatedAt = new Date()
            const findings = scanSecrets(value)
            const updated = yield* refuse(
                store.rotate(environmentId, variableId, {
                    value,
                    keepPrevious: input.retirePrevious !== true,
                    rotatedAt,
                })
            )
            if (!updated) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            if (findings.length > 0) {
                yield* refuse(
                    store.recordScanFindings(
                        environmentId,
                        {
                            id: updated.id,
                            key: updated.key,
                            serviceId: updated.serviceId,
                        },
                        findings,
                        'recorded',
                        'env-rotate'
                    )
                )
            }

            return {
                variableId: updated.id,
                rotatedAt: rotatedAt.toISOString(),
                key: updated.key,
            }
        })
    }

    /** Remove ONE row. Resolution then falls back to a higher-precedence layer. */
    delete(
        projectId: string,
        environmentId: string,
        requesterId: string,
        variableId: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'manage')
            yield* requireEnvironment(projectId, environmentId)
            const store = yield* EnvironmentVariableStore
            const projects = yield* ProjectStore

            const current = yield* refuse(
                store.findById(environmentId, variableId)
            )
            if (!current) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'EnvironmentVariable',
                        id: variableId,
                    })
                )
            }
            yield* refuse(store.delete(environmentId, variableId))

            // Re-resolve the remaining rows of the SAME scope: a row that
            // referenced the deleted key must flip to `failed` now, not on the
            // next unrelated read. Removal is successful even so — the editor
            // reports the now-broken dependent row.
            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = projectDefaults(project)
            const scopeRows = yield* refuse(
                store.findByScope(environmentId, current.serviceId)
            )
            const environmentRows =
                current.serviceId === null
                    ? scopeRows
                    : yield* refuse(store.findByScope(environmentId, null))
            const dependencies =
                current.serviceId === null
                    ? undefined
                    : yield* loadDependencyScope(
                          environmentId,
                          defaults,
                          environmentRows,
                          current.serviceId
                      )
            yield* resolveDynamicRows(
                environmentId,
                scopeRows,
                templateScopeFor({
                    environmentId,
                    projectId,
                    defaults,
                    rows:
                        current.serviceId === null
                            ? scopeRows
                            : [...environmentRows, ...scopeRows],
                    ...(dependencies
                        ? {
                              services: dependencies.services,
                              serviceIds: dependencies.serviceIds,
                          }
                        : {}),
                })
            )
        })
    }

    /**
     * The ENVIRONMENT's own view: project defaults → environment rows → the
     * named service, one value per key with the layer that won.
     *
     * `serviceId` is optional; without it the answer is the environment alone
     * (project + environment). Secrets never leave with their plaintext here,
     * at any layer — that is the domain resolver's guarantee.
     */
    resolve(
        projectId: string,
        environmentId: string,
        requesterId: string,
        serviceId?: string
    ) {
        return Effect.gen(function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            yield* requireEnvironment(projectId, environmentId)
            const projects = yield* ProjectStore
            const store = yield* EnvironmentVariableStore

            const project = yield* projects.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }
            const defaults = projectDefaults(project)

            const allRows = yield* retirePreviousGenerations(
                environmentId,
                yield* refuse(store.findByEnvironment(environmentId))
            )
            // The environment view is the layer every service receives; a
            // service-scoped row belongs to its service, not to this screen.
            const rows = allRows.filter((row) => row.serviceId === null)

            let service: Record<string, string> | null = null
            if (serviceId !== undefined) {
                const record = yield* refuse(store.findService(serviceId))
                if (record?.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Service',
                            id: serviceId,
                        })
                    )
                }
                // This view's service layer is a plain map that cannot carry
                // `isSecret`, so a secret (or build-only) service value is OMITTED
                // instead of echoed in clear. The full matrix
                // (`resolveForService`) is where those become masked refs.
                service = Object.fromEntries(
                    serviceLayer(record)
                        .filter(
                            (entry) =>
                                !entry.isSecret && entry.scope !== 'build'
                        )
                        .map((entry) => [entry.key, entry.value] as const)
                )
            }

            const serviceRows =
                serviceId === undefined
                    ? []
                    : allRows.filter((row) => row.serviceId === serviceId)
            const scopeRows = [...rows, ...serviceRows]

            // Without a service there is no dependency map at all, so a
            // dependency token in an environment row cannot be judged: keep the
            // row's persisted outcome rather than accusing a correct row. With
            // a service id, its DECLARED dependencies are available one hop
            // (`loadDependencyScope`); a token into an undeclared name stays
            // foreign and a multi-hop chain stays B2's job.
            const judgeable =
                serviceId === undefined
                    ? rows.filter((row) => !hasServiceToken(row.template ?? ''))
                    : scopeRows
            const dependencies =
                serviceId === undefined
                    ? undefined
                    : yield* loadDependencyScope(
                          environmentId,
                          defaults,
                          rows,
                          serviceId
                      )
            const { rows: resolvedRows, secretByVariableId } =
                yield* resolveDynamicRows(
                    environmentId,
                    judgeable,
                    templateScopeFor({
                        environmentId,
                        projectId,
                        defaults,
                        rows: scopeRows,
                        ...(dependencies
                            ? {
                                  services: dependencies.services,
                                  serviceIds: dependencies.serviceIds,
                              }
                            : {}),
                    })
                )
            const fresh = new Map(resolvedRows.map((row) => [row.id, row]))
            const effectiveRows = scopeRows.map(
                (row) => fresh.get(row.id) ?? row
            )

            // A dynamic row's layer value is its RESOLVED value, never the
            // template. An unresolved row contributes an empty string to the
            // layer only so the key still wins the precedence and is then
            // nulled below — the response must not claim a value it does not
            // have.
            const layerValue = (row: EnvironmentVariableRecord): string =>
                row.isDynamic
                    ? row.resolutionStatus === 'resolved' &&
                      row.resolvedValue !== null
                        ? row.resolvedValue
                        : ''
                    : row.value

            const variables = resolveEnvironmentVariables({
                project: defaults,
                // Later rows win a duplicate key: the service-scoped row is
                // the more specific layer.
                environment: effectiveRows.map((row) => ({
                    key: row.key,
                    value: layerValue(row),
                    // A dynamic row that expanded secret material must be
                    // masked even when its own `isSecret` flag is false.
                    isSecret:
                        row.isSecret || secretByVariableId.get(row.id) === true,
                })),
                service,
            })

            // The domain resolver has no "unresolved" state for a non-secret
            // row (it only masks secrets). A failed/pending dynamic row must
            // answer `value: null`, so the caller cannot mistake the empty
            // placeholder for the value.
            const unresolvedKeys = new Set(
                effectiveRows
                    .filter(
                        (row) =>
                            row.isDynamic &&
                            (row.resolutionStatus !== 'resolved' ||
                                row.resolvedValue === null)
                    )
                    .map((row) => row.key)
            )
            return {
                variables: variables.map((entry) =>
                    unresolvedKeys.has(entry.key) && entry.value !== null
                        ? { ...entry, value: null }
                        : entry
                ),
            }
        })
    }

    /**
     * The resolved matrix for one service: one column per environment, with
     * the winning layer per key and the missing/required report. Secrets and
     * dependency links stay refs; the release manifest can store ref + hash.
     */
    // Dynamic rows are resolved with the full dependency graph (env-resolver); see resolveServiceEnvironmentDynamic.
    resolveForService(
        projectId: string,
        serviceId: string,
        requesterId: string,
        requiredKeys: readonly string[],
        previewNodes?: ReadonlyMap<string, ResolvedPreviewNode>
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, requesterId, 'read')
            return yield* this.resolveForServiceCore(
                projectId,
                serviceId,
                requiredKeys,
                previewNodes
            )
        })
    }

    /**
     * The workload-facing snapshot: identity comes from the verified signed
     * token, so there is no user session to check here.
     *
     * The token's project id is looked up across organizations to find the
     * project's tenant, then the shared graph resolution runs under
     * `runWithTenant` so every tenant-scoped store sees that organization even
     * when the mesh call carries no tenant header.
     */
    resolveForWorkload(input: {
        projectId: string
        serviceId: string
        environment: string
    }) {
        const { projectId, serviceId, environment } = input
        return Effect.gen({ self: this }, function* () {
            const projectStore = yield* ProjectStore
            const variableStore = yield* EnvironmentVariableStore
            const groupStore = yield* VariableGroupStore
            const databasePort = yield* DatabasePort

            const [projectRow] = yield* projectStorage((db) =>
                db
                    .select({ organizationId: projects.organizationId })
                    .from(projects)
                    .where(eq(projects.id, projectId))
                    .limit(1)
            )
            if (!projectRow) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }

            const context = Context.make(ProjectStore, projectStore).pipe(
                Context.add(EnvironmentVariableStore, variableStore),
                Context.add(VariableGroupStore, groupStore),
                Context.add(DatabasePort, databasePort)
            )

            const resolution = this.resolveForServiceCore(
                projectId,
                serviceId,
                [],
                undefined,
                environment
            )
            const result = yield* Effect.promise(() =>
                runWithTenant(projectRow.organizationId, () =>
                    Effect.runPromise(
                        resolution.pipe(
                            Effect.provideContext(context),
                            Effect.result
                        )
                    )
                )
            )
            if (Result.isFailure(result)) {
                return yield* Effect.fail(result.failure)
            }
            const target = result.success.environments[0]
            if (!target) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environment,
                    })
                )
            }
            return {
                environment: {
                    id: target.environmentId,
                    name: target.environmentName,
                    kind: target.environmentKind,
                },
                entries: target.entries.map((entry) => ({
                    key: entry.key,
                    source: entry.source,
                    scope: entry.scope,
                    isSecret: entry.isSecret,
                    value: entry.isSecret ? null : entry.value,
                })),
            }
        })
    }

    /**
     * The shared resolution core behind `resolveForService` and
     * `resolveForWorkload`: no caller-session check, so the workload path can
     * run it under the project's organization after validating the token.
     *
     * `environmentMatch` narrows the result to one environment (by name or id)
     * for a workload snapshot; absent means every environment of the project.
     */
    private resolveForServiceCore(
        projectId: string,
        serviceId: string,
        requiredKeys: readonly string[],
        /**
         * The preview engine's resolved hops, keyed by the DEPENDENCY's service
         * id. Optional: when the preview agent has not run, the edge's own
         * PROJ-164 policy decides. This resolver never re-implements preview
         * topology — it imports the type and reads the hop.
         */
        previewNodes?: ReadonlyMap<string, ResolvedPreviewNode>,
        environmentMatch?: string
    ) {
        return Effect.gen(function* () {
            const projectStore = yield* ProjectStore
            const variableStore = yield* EnvironmentVariableStore
            const groupStore = yield* VariableGroupStore

            const project = yield* projectStore.findById(projectId)
            if (!project) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Project', id: projectId })
                )
            }

            const service = yield* refuse(variableStore.findService(serviceId))
            if (service?.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }

            const environments =
                yield* projectStore.findEnvironmentsByProject(projectId)
            const links =
                yield* projectStore.findServiceEnvironmentLinksByProject(
                    projectId
                )
            const projectDefaults = (
                project.settings as
                    | { defaultEnvironmentVariables?: Record<string, string> }
                    | null
                    | undefined
            )?.defaultEnvironmentVariables

            const projectLayer: EnvLayerEntry[] = Object.entries(
                projectDefaults ?? {}
            ).map(([key, value]) => ({ key, value }))

            // Service + environment layer reads are memoized: a dependency
            // shared by several consumers costs one query.
            const serviceCache = new Map<string, EnvServiceRecord | null>()
            const edgeCache = new Map<string, EnvironmentDependencyEdge[]>()
            const variableCache = new Map<string, EnvironmentVariableRecord[]>()
            const groupCache = new Map<string, AttachedVariableGroup[]>()

            const loadService = (id: string) => {
                const cached = serviceCache.get(id)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(variableStore.findService(id)).pipe(
                    Effect.map((record) => {
                        serviceCache.set(id, record)
                        return record
                    })
                )
            }

            const loadEdges = (id: string) => {
                const cached = edgeCache.get(id)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(variableStore.findDependencyEdges(id)).pipe(
                    Effect.map((edges) => {
                        edgeCache.set(id, edges)
                        return edges
                    })
                )
            }

            const loadVariables = (environmentId: string) => {
                const cached = variableCache.get(environmentId)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(
                    variableStore.findByEnvironment(environmentId)
                ).pipe(
                    Effect.map((rows) => {
                        variableCache.set(environmentId, rows)
                        return rows
                    })
                )
            }

            /**
             * PROJ-026: groups attached to this service or to the target
             * environment, already ordered by priority then name, so a later
             * group wins a shared key inside the `group` layer.
             */
            const loadGroups = (
                serviceId: string,
                environmentId: string
            ): Effect.Effect<
                AttachedVariableGroup[],
                AttemptFailure,
                DatabasePort
            > => {
                const cacheKey = `${serviceId}:${environmentId}`
                const cached = groupCache.get(cacheKey)
                if (cached !== undefined) return Effect.succeed(cached)
                return refuse(
                    groupStore.findAttachedForTarget({
                        projectId,
                        serviceId,
                        environmentId,
                    })
                ).pipe(
                    Effect.map((groups) => {
                        groupCache.set(cacheKey, groups)
                        return groups
                    })
                )
            }

            const environmentByName = new Map(
                environments.map((environment) => [
                    environment.name,
                    environment,
                ])
            )
            const environmentById = new Map(
                environments.map((environment) => [environment.id, environment])
            )

            const targetEnvironment =
                environmentMatch === undefined
                    ? undefined
                    : environments.find(
                          (environment) =>
                              environment.name === environmentMatch ||
                              environment.id === environmentMatch
                      )
            if (
                environmentMatch !== undefined &&
                targetEnvironment === undefined
            ) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentMatch,
                    })
                )
            }
            const environmentsToResolve =
                targetEnvironment === undefined
                    ? environments
                    : [targetEnvironment]

            /** Build the node for `serviceId` as it resolves inside `environmentId`. */
            const buildNode = (
                record: EnvServiceRecord,
                environmentId: string
            ) =>
                Effect.gen(function* () {
                    const edges = (yield* loadEdges(record.id)).map((edge) => ({
                        ...edge,
                        previewNode: previewNodes?.get(edge.dependsOnServiceId),
                    }))
                    const rows = (yield* loadVariables(environmentId)).filter(
                        (row) =>
                            row.serviceId === null ||
                            row.serviceId === record.id
                    )
                    // PROJ-034: preview values and preview-only rows apply ONLY
                    // inside a preview environment. The primitive is the `kind`;
                    // a legacy environment created before the kind column still
                    // carries the name deploy resolves by.
                    const environment = environmentById.get(environmentId)
                    const previewScope =
                        environment?.kind === 'preview' ||
                        environment?.name === 'preview'
                    const selected = selectPreviewEnvironmentVariables(rows, {
                        preview: previewScope,
                    })
                    const groups = yield* loadGroups(record.id, environmentId)
                    const groupLayer: EnvLayerEntry[] = groups.flatMap(
                        (group) =>
                            group.variables.map((variable) => ({
                                key: variable.key,
                                value: variable.value,
                                isSecret: variable.isSecret,
                                ref: `groupvar:${variable.id}`,
                                description: variable.description,
                            }))
                    )
                    const toLayerEntry = (
                        entry: SelectedPreviewVariable<EnvironmentVariableRecord>
                    ): EnvLayerEntry => ({
                        key: entry.row.key,
                        value: entry.value,
                        isSecret: entry.row.isSecret,
                        ref: `env:${entry.row.id}`,
                        description: entry.row.description,
                    })
                    const layers: EnvLayers = {
                        project: projectLayer,
                        environment: selected
                            .filter((entry) => !entry.preview)
                            .map(toLayerEntry),
                        group: groupLayer,
                        service: serviceLayer(record),
                        // The highest layer: an override (or a preview-only row)
                        // beats every base value, and a stable environment never
                        // produces one.
                        preview: selected
                            .filter((entry) => entry.preview)
                            .map(toLayerEntry),
                    }
                    const node: EnvGraphNode = {
                        serviceId: record.id,
                        name: record.name,
                        port: record.port,
                        customDomains: record.customDomains,
                        edges,
                        layers,
                    }
                    return node
                })

            /**
             * Expand the graph for one target environment: every managed
             * dependency, its edge policy deciding WHICH environment's rows it
             * resolves against (`staging` → the named env, otherwise the same
             * env as the consumer). External targets are not loaded: a
             * reference into one must fail instead of inventing a value.
             */
            const buildGraph = (environmentId: string) =>
                Effect.gen(function* () {
                    const nodes = new Map<string, EnvGraphNode>()
                    const environment = environmentById.get(environmentId)
                    if (!environment) return nodes

                    const expand = (
                        record: EnvServiceRecord,
                        targetEnvironmentId: string
                    ): Effect.Effect<
                        void,
                        | ProjectForbidden
                        | ProjectInvalid
                        | ResourceNotFound
                        | AttemptFailure,
                        | DatabasePort
                        | ProjectStore
                        | EnvironmentVariableStore
                        | VariableGroupStore
                    > =>
                        Effect.gen(function* () {
                            if (nodes.has(record.id)) return
                            const node = yield* buildNode(
                                record,
                                targetEnvironmentId
                            )
                            nodes.set(record.id, node)

                            for (const edge of node.edges) {
                                const target = edgeTarget(edge)
                                if (target.kind === 'external') continue

                                const dependency = yield* loadService(
                                    edge.dependsOnServiceId
                                )
                                if (!dependency) continue

                                let dependencyEnvironmentId =
                                    targetEnvironmentId
                                if (target.name !== null) {
                                    const named = environmentByName.get(
                                        target.name
                                    )
                                    if (!named) {
                                        return yield* Effect.fail(
                                            new ProjectInvalid({
                                                reason: `Dependency '${dependency.name}' targets environment '${target.name}', which does not exist in this project`,
                                            })
                                        )
                                    }
                                    dependencyEnvironmentId = named.id
                                }
                                yield* expand(
                                    dependency,
                                    dependencyEnvironmentId
                                )
                            }
                        })

                    yield* expand(service, environmentId)
                    return nodes
                })

            const resolved = yield* Effect.forEach(
                environmentsToResolve,
                (environment) =>
                    Effect.gen(function* () {
                        const nodes = yield* buildGraph(environment.id)
                        const link = links.find(
                            (row) =>
                                row.serviceId === service.id &&
                                row.environmentId === environment.id
                        )
                        const resolution = resolveEnvironmentGraph(
                            service.id,
                            nodes,
                            requiredKeys
                        )
                        if (!resolution.ok) {
                            return yield* Effect.fail(
                                new ProjectInvalid({
                                    reason: failureMessage(resolution.failure),
                                })
                            )
                        }
                        return {
                            environmentId: environment.id,
                            environmentName: environment.name,
                            environmentKind: environment.kind,
                            linked: link !== undefined,
                            enabled: link?.isEnabled ?? false,
                            paused: !environment.isActive,
                            layers: [...resolution.layers],
                            entries: resolution.entries.map((entry) => ({
                                key: entry.key,
                                source: entry.source,
                                isSecret: entry.isSecret,
                                scope: entry.scope,
                                value: entry.value,
                                ref: entry.ref,
                                masked: entry.masked,
                                hash: entry.hash,
                                manifest: entry.manifest,
                            })),
                            missing: resolution.missing.map((missing) => ({
                                key: missing.key,
                                required: missing.required,
                                reason: missing.reason,
                                detail: missing.detail,
                            })),
                            hash: resolution.hash,
                        }
                    })
            )

            return { serviceId: service.id, environments: resolved }
        })
    }
}

/** The service's public surface is exactly the implementation's methods. */
export type EnvironmentVariableServiceShape = EnvironmentVariableServiceImpl

/** Effect key = NestJS token. */
export class EnvironmentVariableService extends Context.Service<
    EnvironmentVariableService,
    EnvironmentVariableServiceShape
>()('project/EnvironmentVariableService') {
    static readonly live: EnvironmentVariableServiceShape =
        new EnvironmentVariableServiceImpl()
}
