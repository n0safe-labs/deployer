import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import {
    classifyEnvImportItems,
    parseEnvImport,
} from '@deployer/project-contracts/modules/service/env-import'
import {
    applySecretScanPolicy,
    describeFindings,
    scanSecrets,
    type SecretFinding,
} from '@deployer/shared/core/modules/secrets/scan'

import { templateTokens } from '@/modules/project/domain/dynamic-variable-template/dynamic-variable-template'
import {
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { refuse } from '@/modules/project/project-effects'

import {
    EnvImportRepository,
    type EnvImportRepositoryImpl,
    type EnvImportVariableRow,
} from '../../repositories/env-import.repository'

/**
 * Bulk-delete refusal. A distinct domain-error TYPE so a caller can branch
 * on WHY; the wire code is the standard `CONFLICT`, the tag is
 * `VariableReferenced`, and the message starts `VARIABLE_REFERENCED:` and
 * names every referrer (the only channel the domain-error mapper carries).
 * `publicData()` additionally exposes the code + blocked list server-side
 * for logs. Nothing is deleted when this is raised: the whole request is
 * refused before the transaction opens.
 */
export class VariableReferenced extends domainError(
    'VariableReferenced',
    'conflict'
)<{
    readonly reason: string
    readonly blocked: readonly {
        readonly key: string
        readonly referrers: readonly {
            readonly serviceName: string
            readonly key: string
        }[]
    }[]
}>() {
    override publicData() {
        return { code: 'VARIABLE_REFERENCED', blocked: this.blocked }
    }
    override publicMessage() {
        return this.reason
    }
}

export type EnvImportReferrer = {
    serviceName: string
    serviceId: string | null
    key: string
}

export type EnvImportDeletePreviewItem = {
    id: string
    key: string
    blocked: boolean
    referrers: EnvImportReferrer[]
}

type ReferrerRow = {
    id: string
    key: string
    serviceId: string | null
    isDynamic: boolean
    template: string | null
    references: EnvImportVariableRow['references']
}

/**
 * Who references `target`, if anyone — PURE, so the matching rule is testable
 * without a database. Candidates are prefiltered by the repository (dynamic
 * rows + `references @>` probes); this function is the precise filter.
 *
 * A remaining row R (not itself selected for deletion, not the target)
 * references the target when ANY of these hold, using the resolver's real
 * writes (`dynamic-variable-template.ts`):
 *
 * 1. Persisted references: an entry with `id === target.id` (a self/env
 *    reference whose lookup carried the row id); or, for a service reference,
 *    `id === target.serviceId` (the resolver stores the service ID when it
 *    knows it) with `property === target.key`; or the entry's `id` is the
 *    target service's NAME (the resolver's fallback) with the same property;
 *    or its `path` is `<service>.<key>` / `dep.<service>.<key>` naming the
 *    target's service with `property === target.key`.
 * 2. The environment-id fallback: a `type: 'environment'` entry whose id is
 *    the environment id and whose property is the target key, where the
 *    target is the EFFECTIVE row for R's scope (its own service override
 *    shadows the shared row, and vice versa — the resolver's layering).
 * 3. R's template (even if its persisted references are stale or empty):
 *    a self/`env.`/`secrets.` token resolving to the target as R's
 *    effective row, or a `dep.<service>.`/`<service>.` token naming the
 *    target's service whose effective row for that service is the target.
 *    The shorthand form is counted lexically: a two-segment token whose
 *    head is a service of this project is treated as a reference even
 *    before the dependency graph confirms it — that over-blocks (the safe
 *    direction: a refusal the operator can clear by removing the
 *    reference), never under-blocks.
 *
 * `project`-type references name project defaults, not environment rows,
 * and never match. Rows in OTHER environments are out of scope by
 * construction: a reference is resolved inside one environment, so a row
 * in another environment can only ever read that environment's own row
 * for the same service/key, never this target row.
 */
export function referrersForTarget(input: {
    target: { id: string; key: string; serviceId: string | null }
    candidates: readonly ReferrerRow[]
    /** Every row of the environment, for effective-row (shadowing) checks. */
    environmentRows: readonly ReferrerRow[]
    environmentId: string
    serviceNameById: ReadonlyMap<string, string>
    excludedIds: ReadonlySet<string>
}): EnvImportReferrer[] {
    const {
        target,
        candidates,
        environmentRows,
        environmentId,
        serviceNameById,
        excludedIds,
    } = input

    const envRowByKey = new Map<string, ReferrerRow>()
    const serviceRowByServiceAndKey = new Map<string, ReferrerRow>()
    for (const row of environmentRows) {
        if (row.serviceId === null) envRowByKey.set(row.key, row)
        else
            serviceRowByServiceAndKey.set(
                `${row.serviceId}\u0000${row.key}`,
                row
            )
    }
    // The row a scope actually reads for `key`: its own service row, else the
    // shared environment row. `null` scope = the environment layer itself.
    const effectiveIdFor = (
        scopeServiceId: string | null,
        key: string
    ): string | null => {
        if (scopeServiceId !== null) {
            const own = serviceRowByServiceAndKey.get(
                `${scopeServiceId}\u0000${key}`
            )
            if (own) return own.id
        }
        return envRowByKey.get(key)?.id ?? null
    }

    const serviceIdByName = new Map<string, string>()
    for (const [id, name] of serviceNameById) serviceIdByName.set(name, id)
    const targetServiceName =
        target.serviceId === null
            ? null
            : (serviceNameById.get(target.serviceId) ?? null)

    const servicePathServiceId = (path: string | undefined): string | null => {
        if (path === undefined) return null
        const segments = path.split('.')
        // `<service>.KEY` or `dep.<service>.KEY`
        const head =
            segments[0] === 'dep'
                ? segments[1]
                : segments.length === 3
                  ? null
                  : segments[0]
        if (head === undefined || head === null) return null
        return serviceIdByName.get(head) ?? null
    }

    const referencesTarget = (row: ReferrerRow): boolean => {
        for (const entry of row.references) {
            if (entry.id === target.id) return true
            if (entry.property !== target.key) continue
            if (entry.type === 'service') {
                if (
                    target.serviceId !== null &&
                    (entry.id === target.serviceId ||
                        entry.id === targetServiceName)
                ) {
                    return true
                }
                const pathServiceId = servicePathServiceId(entry.path)
                if (pathServiceId !== null) {
                    if (
                        target.serviceId !== null &&
                        pathServiceId === target.serviceId
                    ) {
                        return true
                    }
                    if (
                        effectiveIdFor(pathServiceId, target.key) === target.id
                    ) {
                        return true
                    }
                }
                continue
            }
            if (entry.type === 'environment' && entry.id === environmentId) {
                if (effectiveIdFor(row.serviceId, target.key) === target.id) {
                    return true
                }
            }
        }
        return false
    }

    const templateReferencesTarget = (row: ReferrerRow): boolean => {
        if (!row.isDynamic || row.template === null || row.template === '') {
            return false
        }
        for (const token of templateTokens(row.template)) {
            if (token.scope === 'self') {
                if (
                    token.key === target.key &&
                    effectiveIdFor(row.serviceId, token.key) === target.id
                ) {
                    return true
                }
                continue
            }
            if (token.scope === 'service') {
                if (token.key !== target.key || token.service === undefined)
                    continue
                const serviceId = serviceIdByName.get(token.service)
                if (serviceId === undefined) continue
                if (effectiveIdFor(serviceId, token.key) === target.id)
                    return true
            }
        }
        return false
    }

    const found = new Map<string, EnvImportReferrer>()
    for (const row of candidates) {
        if (row.id === target.id || excludedIds.has(row.id)) continue
        if (!referencesTarget(row) && !templateReferencesTarget(row)) continue
        found.set(row.id, {
            serviceName:
                row.serviceId === null
                    ? 'Environment'
                    : (serviceNameById.get(row.serviceId) ?? row.serviceId),
            serviceId: row.serviceId,
            key: row.key,
        })
    }
    return [...found.values()].sort(
        (a, b) =>
            a.serviceName.localeCompare(b.serviceName) ||
            a.key.localeCompare(b.key)
    )
}

/**
 * The service layer for E07 feature 3. Every method first proves the service
 * and environment belong together (a valid environment of another project
 * answers 404, never acts), then works against the repository.
 */
export class EnvImportServiceImpl {
    private requireServiceAndEnvironment(
        repository: EnvImportRepositoryImpl,
        serviceId: string,
        environmentId: string
    ) {
        return Effect.gen(function* () {
            const service = yield* refuse(repository.findService(serviceId))
            if (service === null) {
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Service', id: serviceId })
                )
            }
            const environmentProjectId = yield* refuse(
                repository.findEnvironmentProjectId(environmentId)
            )
            if (environmentProjectId !== service.projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            return service
        })
    }

    /** Dry-run: parse + classify against decrypted stored rows. Writes NOTHING. */
    previewImport(serviceId: string, environmentId: string, text: string) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* EnvImportRepository
            yield* this.requireServiceAndEnvironment(
                repository,
                serviceId,
                environmentId
            )
            const parsed = parseEnvImport(text)
            const rows = yield* refuse(
                repository.findLayerRows(environmentId, serviceId)
            )
            const classified = classifyEnvImportItems(
                parsed.items,
                rows.map((row) => ({
                    key: row.key,
                    id: row.id,
                    serviceId: row.serviceId,
                    value: row.value,
                    isSecret: row.isSecret,
                    isDynamic: row.isDynamic,
                    template: row.template,
                })),
                { storedValuesArePlaintext: true }
            )
            const count = (state: string) =>
                classified.filter((item) => item.state === state).length
            return {
                items: classified.map((item) => ({
                    key: item.key,
                    line: item.line,
                    state: item.state,
                    isSecret: item.isSecret,
                    existingId: item.existingId,
                    existingScope: item.existingScope,
                })),
                invalid: parsed.invalid,
                duplicates: parsed.duplicates,
                summary: {
                    total: classified.length,
                    new: count('new'),
                    changed: count('changed'),
                    unchanged: count('unchanged'),
                    invalid: parsed.invalid.length,
                },
            }
        })
    }

    /**
     * Apply ONLY the confirmed keys, in one transaction. A confirmed key
     * missing from the re-parsed blob (invalid line or absent) refuses the
     * whole request by name — never silently dropped. Unchanged confirmed
     * keys are `skipped` (counted, not rewritten).
     */
    applyImport(
        serviceId: string,
        environmentId: string,
        actorId: string,
        input: { text: string; keys: readonly string[] }
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* EnvImportRepository
            yield* this.requireServiceAndEnvironment(
                repository,
                serviceId,
                environmentId
            )
            const parsed = parseEnvImport(input.text)
            const parsedByKey = new Map(
                parsed.items.map((item) => [item.key, item])
            )
            const confirmed = [...new Set(input.keys)]
            const missing = confirmed.filter((key) => !parsedByKey.has(key))
            if (missing.length > 0) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Confirmed key(s) not found in the pasted .env (invalid line or absent): ${missing.join(', ')}`,
                    })
                )
            }

            const rows = yield* refuse(
                repository.findLayerRows(environmentId, serviceId)
            )
            const classified = classifyEnvImportItems(
                parsed.items.filter((item) => confirmed.includes(item.key)),
                rows.map((row) => ({
                    key: row.key,
                    id: row.id,
                    serviceId: row.serviceId,
                    value: row.value,
                    isSecret: row.isSecret,
                    isDynamic: row.isDynamic,
                    template: row.template,
                })),
                { storedValuesArePlaintext: true }
            )
            const serviceRowIdByKey = new Map(
                rows
                    .filter((row) => row.serviceId === serviceId)
                    .map((row) => [row.key, row.id])
            )

            // Same write scan as the environment-variable service: a marked
            // secret is recorded, an unmarked credential-shaped value
            // BLOCKS the whole import before anything is written.
            const findingsByKey = new Map<
                string,
                { findings: readonly SecretFinding[]; policy: 'recorded' }
            >()
            let blocked: string | undefined
            for (const item of classified) {
                const scanned = item.isSecret
                    ? { findings: scanSecrets(item.value), blocked: false }
                    : applySecretScanPolicy(item.value, 'block')
                if (scanned.blocked && blocked === undefined) {
                    blocked = `'${item.key}' looks like ${describeFindings(scanned.findings)}; mark it secret or remove it`
                }
                if (scanned.findings.length > 0) {
                    findingsByKey.set(item.key, {
                        findings: scanned.findings,
                        policy: 'recorded',
                    })
                }
            }
            if (blocked !== undefined) {
                return yield* Effect.fail(
                    new ProjectInvalid({ reason: blocked })
                )
            }

            let skipped = 0
            const writes = classified.flatMap((item) => {
                if (item.state === 'unchanged') {
                    skipped += 1
                    return []
                }
                return [
                    {
                        key: item.key,
                        value: item.value,
                        isSecret: item.isSecret,
                        existingServiceRowId:
                            serviceRowIdByKey.get(item.key) ?? null,
                    },
                ]
            })
            const added = writes.filter(
                (write) => write.existingServiceRowId === null
            ).length
            const updated = writes.length - added

            const applied = yield* refuse(
                repository.applyImport(
                    environmentId,
                    serviceId,
                    actorId,
                    writes
                )
            )
            for (const row of applied) {
                const finding = findingsByKey.get(row.key)
                if (finding === undefined) continue
                yield* refuse(
                    repository.recordScanFindings(
                        environmentId,
                        { id: row.id, key: row.key, serviceId: row.serviceId },
                        finding.findings,
                        finding.policy,
                        'env-write'
                    )
                )
            }
            return { added, updated, skipped }
        })
    }

    private loadDeletePreview(
        serviceId: string,
        environmentId: string,
        variableIds: readonly string[]
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* EnvImportRepository
            yield* this.requireServiceAndEnvironment(
                repository,
                serviceId,
                environmentId
            )
            const ids = [...new Set(variableIds)]
            const targets = yield* refuse(
                repository.findRowsByIds(environmentId, ids)
            )
            const byId = new Map(targets.map((row) => [row.id, row]))
            const orderedTargets: EnvImportVariableRow[] = []
            for (const id of ids) {
                const target = byId.get(id)
                if (target === undefined) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'EnvironmentVariable',
                            id,
                        })
                    )
                }
                orderedTargets.push(target)
            }
            const foreign = targets.find((row) => row.serviceId !== serviceId)
            if (foreign !== undefined) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `'${foreign.key}' is not a variable of this service in this environment; a service bulk delete only removes its own rows`,
                    })
                )
            }

            const candidates = yield* refuse(
                repository.findReferrerCandidates(environmentId, targets)
            )
            const environmentRows = yield* refuse(
                repository.findEnvironmentRows(environmentId)
            )
            const serviceIds = [
                ...new Set(
                    [
                        ...candidates.map((row) => row.serviceId),
                        ...targets.map((row) => row.serviceId),
                        ...environmentRows.map((row) => row.serviceId),
                    ].filter((id): id is string => id !== null)
                ),
            ]
            const services = yield* refuse(
                repository.findServicesByIds(serviceIds)
            )
            const serviceNameById = new Map(
                services.map((service) => [service.id, service.name])
            )
            const excludedIds = new Set(ids)

            const items: EnvImportDeletePreviewItem[] = orderedTargets.map(
                (target) => {
                    const referrers = referrersForTarget({
                        target,
                        candidates,
                        environmentRows,
                        environmentId,
                        serviceNameById,
                        excludedIds,
                    })
                    return {
                        id: target.id,
                        key: target.key,
                        blocked: referrers.length > 0,
                        referrers,
                    }
                }
            )
            return { items, targets }
        })
    }

    /** Preview a bulk delete: what would go, and who still references it. */
    previewDelete(
        serviceId: string,
        environmentId: string,
        variableIds: readonly string[]
    ) {
        return Effect.gen({ self: this }, function* () {
            const { items } = yield* this.loadDeletePreview(
                serviceId,
                environmentId,
                variableIds
            )
            return { items }
        })
    }

    /**
     * Delete in one transaction — or refuse the WHOLE request when any
     * selected key is still referenced, naming every referrer. No partial
     * deletion: the check runs before the transaction opens.
     */
    deleteVariables(
        serviceId: string,
        environmentId: string,
        variableIds: readonly string[]
    ) {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* EnvImportRepository
            const { items, targets } = yield* this.loadDeletePreview(
                serviceId,
                environmentId,
                variableIds
            )
            const blocked = items.filter((item) => item.blocked)
            if (blocked.length > 0) {
                const naming = blocked
                    .map(
                        (item) =>
                            `${item.key} is referenced by ${item.referrers
                                .map((r) => `${r.serviceName} (${r.key})`)
                                .join(', ')}`
                    )
                    .join('; ')
                return yield* Effect.fail(
                    new VariableReferenced({
                        reason: `VARIABLE_REFERENCED: cannot delete ${blocked
                            .map((item) => item.key)
                            .join(
                                ', '
                            )} — ${naming}. Remove the reference first; nothing was deleted.`,
                        blocked: blocked.map((item) => ({
                            key: item.key,
                            referrers: item.referrers,
                        })),
                    })
                )
            }
            yield* refuse(
                repository.deleteVariables(
                    environmentId,
                    targets.map((row) => row.id)
                )
            )
            return {
                deleted: targets.length,
                keys: targets.map((row) => row.key),
            }
        })
    }
}

export type EnvImportServiceShape = EnvImportServiceImpl

/** Effect key = NestJS token. */
export class EnvImportService extends Context.Service<
    EnvImportService,
    EnvImportServiceShape
>()('project/EnvImportService') {
    static readonly live: EnvImportServiceShape = new EnvImportServiceImpl()
}
