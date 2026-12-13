import { createHash } from 'node:crypto'

import { hasBuiltinVariable } from '@deployer/contracts-entities/entities/configuration/deployer-variables'
import {
    deployerManifestSchema,
    releasePolicyProblems,
    releasePolicySchema,
    type DeployerManifest,
    type ManifestChange,
    type ManifestChangeField,
    type ManifestConfigValue,
    type ManifestDependency,
    type ManifestEnvEntry,
    type ManifestIssue,
    type ManifestPlan,
    type ManifestPreviewNode,
    type ManifestPreviewView,
    type ManifestResolvedConfig,
    type ManifestService,
    type ReleasePolicy,
    toReleasePolicyManifest,
} from '@deployer/project-contracts'

import {
    isFileManagedServiceMetadata,
    readManifestLockFromMetadata as readLockMetadata,
} from '@/modules/project/domain/managed'
import type { ProjectManifestLock } from '@/modules/project/services/project/project.service'
import { MASKED_ENV_VALUE } from '@/modules/service/services/env-secrets/env-secrets'
import type { TopologyServiceRecord } from '@/modules/service/services/preview-topology/preview-topology.resolver'
import { resolvePreviewTopology } from '@/modules/service/services/preview-topology/preview-topology.resolver'

// ─────────────────────────────────────────────────────────────────────────────
// Canonical values and hashing
// ─────────────────────────────────────────────────────────────────────────────

/** Deterministic JSON: object keys sorted, arrays kept in order. */
export function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value ?? null)
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
    }
    const record = value as Record<string, unknown>
    const keys = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
    return `{${keys
        .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
        .join(',')}}`
}

export function hashValue(value: unknown): string {
    return createHash('sha256').update(stableStringify(value)).digest('hex')
}

/** Hash of the normalized manifest — the "fingerprint" the lock stores. */
export function hashManifest(manifest: DeployerManifest): string {
    return hashValue(manifest)
}

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PROJ-164 stores the per-EDGE policy on the dependency row; the manifest
 * describes the same shape so apply writes it directly (no translation).
 */
export type ManifestTargetConfig = {
    mode: ManifestDependency['mode']
    environment: string | null
    link: Record<string, string>
    seed: ManifestDependency['seed']
    lifecycle: ManifestDependency['lifecycle']
}

export function toTargetConfig(
    dependency: ManifestDependency
): ManifestTargetConfig {
    return {
        mode: dependency.mode,
        environment: dependency.environment ?? null,
        link: dependency.link,
        seed: dependency.seed,
        lifecycle: dependency.lifecycle,
    }
}

export type ManifestStateDependency = {
    name: string
    id: string
    targetConfig?: ManifestTargetConfig | null
}

export type ManifestStateService = {
    id: string
    name: string
    /** The group row it sits in; null = the project's own group / unassigned. */
    groupId: string | null
    type: string
    description: string | null
    providerId: string
    providerConfig: Record<string, unknown> | null
    builderId: string
    builderConfig: Record<string, unknown> | null
    port: number | null
    environmentVariables: Record<string, string> | null
    resourceLimits: {
        memory?: string
        cpu?: string
        storage?: string
    } | null
    healthCheckPath: string | null
    healthCheckInterval: number | null
    healthCheckTimeout: number | null
    healthCheckRetries: number | null
    customDomains: string[] | null
    preview: unknown
    /** The saved release policy, when one exists; printed by `generateManifest`. */
    release?: ReleasePolicy | null
    metadata: Record<string, unknown> | null
    dependsOn: ManifestStateDependency[]
}

export type ManifestStateEnvironment = {
    id: string
    name: string
    kind: string
    description: string | null
}

/**
 * A group in the project's subtree. `parent: null` is the project's own group,
 * which the manifest never declares: the file describes what is BELOW it.
 */
export type ManifestStateGroup = {
    id: string
    name: string
    parent: string | null
    description: string | null
}

/** What plan/apply read from the project, in one shape (no Effect, no DB). */
export type ManifestState = {
    project: {
        name: string
        description: string | null
        baseDomain: string | null
        env: Record<string, string>
        /** The last applied manifest, when the project is file-managed. */
        lock: ManifestLock | null
    }
    environments: ManifestStateEnvironment[]
    /** Groups below the project's own group, keyed by name in the manifest. */
    groups: ManifestStateGroup[]
    /** The live root of the project's subtree; null until the tree is initialised. */
    projectGroupId: string | null
    services: ManifestStateService[]
    projectDomains: string[]
}

/**
 * The file-managed lock, stored in `projects.metadata.manifest` (JSONB — no
 * migration). It keeps the applied manifest itself so drift can be computed
 * against what was applied rather than against "roughly what is live".
 *
 * Declared beside the storage it uses (`ProjectService`), imported here as a
 * type only: the diff never writes.
 */
export type ManifestLock = ProjectManifestLock

// ─────────────────────────────────────────────────────────────────────────────
// Config levels (organization → project → service)
// ─────────────────────────────────────────────────────────────────────────────

export function mergeConfigLevels(
    levels: readonly Record<string, ManifestConfigValue>[]
): Record<string, ManifestConfigValue> {
    const merged = new Map<string, ManifestConfigValue>()
    for (const level of levels) {
        for (const [key, value] of Object.entries(level)) {
            if (value === null) merged.delete(key)
            else merged.set(key, value)
        }
    }
    return Object.fromEntries(merged)
}

export function resolveManifestConfig(
    manifest: DeployerManifest
): ManifestResolvedConfig {
    const project = mergeConfigLevels([
        manifest.config.organization,
        manifest.config.project,
    ])
    const services: ManifestResolvedConfig['services'] = {}
    for (const service of manifest.services) {
        services[service.name] = mergeConfigLevels([
            project,
            manifest.config.services[service.name] ?? {},
        ])
    }
    return { project, services }
}

// ─────────────────────────────────────────────────────────────────────────────
// Dependency policy → the EXISTING topology resolver shape
// ─────────────────────────────────────────────────────────────────────────────

/** `dependsOn` is the shorthand; a rich `dependencies` entry wins per service. */
export function effectiveDependencies(
    service: ManifestService
): ManifestDependency[] {
    const byName = new Map<string, ManifestDependency>()
    for (const name of service.dependsOn) {
        byName.set(name, {
            service: name,
            mode: 'shared',
            link: {},
            seed: 'none',
            lifecycle: 'destroy',
        })
    }
    for (const dependency of service.dependencies) {
        byName.set(dependency.service, dependency)
    }
    return [...byName.values()]
}

/**
 * Compile the manifest's per-dependency modes into the policy the existing
 * pure resolver consumes (`preview.backendResolution`).
 *
 * The resolver is per-CONSUMER today: one policy for all of a consumer's edges.
 * A manifest is per-EDGE, so when the modes disagree the plan reports it
 * (`PROJ-164` owns per-edge execution); it never invents a second resolver.
 */
export function compilePreviewPolicy(service: ManifestService): {
    policy: NonNullable<TopologyServiceRecord['preview']> | null
    mixed: boolean
} {
    if (service.preview) {
        return { policy: service.preview, mixed: false }
    }
    const deps = effectiveDependencies(service).filter(
        (dependency) => dependency.mode !== 'external'
    )
    if (deps.length === 0) return { policy: null, mixed: false }

    const fixed = deps.filter(
        (dependency) =>
            dependency.mode === 'staging' || dependency.mode === 'shared'
    )
    if (fixed.length === deps.length) {
        const first = fixed[0]
        if (!first) return { policy: null, mixed: false }
        const backendResolution: NonNullable<
            TopologyServiceRecord['preview']
        >['backendResolution'] =
            first.mode === 'staging'
                ? { mode: 'fixed', targetEnvironment: 'staging' }
                : first.environment === undefined
                  ? // `shared` without an explicit environment means the
                    // consumer's own environment; it is never production.
                    { mode: 'shared' }
                  : { mode: 'fixed', targetEnvironment: first.environment }
        return {
            policy: { backendResolution },
            mixed: false,
        }
    }
    return {
        policy: { backendResolution: { mode: 'linked-preview' } },
        mixed: fixed.length > 0,
    }
}

function buildPreviewView(
    manifest: DeployerManifest,
    input: {
        environment?: string | null
        pullRequestNumber?: number
        branch?: string
    }
): ManifestPreviewView | null {
    if (manifest.preview?.strategy === 'disabled') return null
    // A preview is resolved FOR an environment. With none requested there is
    // nothing to resolve against, so the plan reports no preview view.
    const environment = input.environment
    if (environment === undefined || environment === null) return null

    const services = new Map(
        manifest.services.map((service) => {
            const { policy } = compilePreviewPolicy(service)
            return [
                service.name,
                {
                    id: service.name,
                    name: service.name,
                    preview: policy,
                },
            ] as const
        })
    )
    const deps = new Map(
        manifest.services.map((service) => [
            service.name,
            effectiveDependencies(service).map((dependency) => ({
                serviceId: service.name,
                dependsOnServiceId: dependency.service,
                isRequired: true,
                // PROJ-070: each edge speaks for itself. Without its stored policy
                // the resolver would read the consumer's template for every hop and
                // the dry run would show `isolated` for a hop the manifest reuses.
                targetConfig: toTargetConfig(dependency),
            })),
        ])
    )

    const roots: ManifestPreviewView['roots'] = []
    for (const service of manifest.services) {
        if ((deps.get(service.name) ?? []).length === 0) continue
        const resolved = resolvePreviewTopology(service.name, {
            services,
            deps,
            contracts: {},
            input: {
                environment,
                pullRequestNumber: input.pullRequestNumber,
                branch: input.branch,
            },
        })
        roots.push({
            service: service.name,
            nodes: resolved.nodes.map((node): ManifestPreviewNode => ({
                service: node.serviceName,
                resolution: node.resolution,
                targetEnvironment: node.targetEnvironment,
                reason: node.reason,
                depth: node.depth,
                path: node.path,
            })),
        })
    }

    return {
        strategy: manifest.preview?.strategy ?? 'per-pr',
        ttlHours: manifest.preview?.ttlHours ?? 72,
        roots,
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Env refs
// ─────────────────────────────────────────────────────────────────────────────

type ResolvedEnv =
    | { kind: 'value'; value: string }
    | { kind: 'manual'; key: string }
    | { kind: 'unresolved'; reason: string }

function resolveEnvEntry(
    key: string,
    entry: ManifestEnvEntry,
    manifest: DeployerManifest,
    state: ManifestState,
    environmentVariables: Record<string, string>
): ResolvedEnv {
    if (typeof entry === 'string') return { kind: 'value', value: entry }
    if ('sync' in entry) return { kind: 'manual', key: entry.key ?? key }

    if (entry.ref === 'project') {
        const value = state.project.env[entry.key]
        return value === undefined
            ? {
                  kind: 'unresolved',
                  reason: `project value "${entry.key}" is not set`,
              }
            : { kind: 'value', value }
    }
    if (entry.ref === 'environment') {
        const value = environmentVariables[entry.key]
        return value === undefined
            ? {
                  kind: 'unresolved',
                  reason: `environment value "${entry.key}" was not supplied`,
              }
            : { kind: 'value', value }
    }
    if (!entry.service) {
        return {
            kind: 'unresolved',
            reason: 'env ref to a service must name the service',
        }
    }
    const source = manifest.services.find(
        (service) => service.name === entry.service
    )
    const fromManifest = source?.env?.[entry.key]
    if (typeof fromManifest === 'string') {
        return { kind: 'value', value: fromManifest }
    }
    const fromState = state.services.find(
        (service) => service.name === entry.service
    )?.environmentVariables?.[entry.key]
    return fromState === undefined
        ? {
              kind: 'unresolved',
              reason: `service "${entry.service}" does not define "${entry.key}"`,
          }
        : { kind: 'value', value: fromState }
}

// ─────────────────────────────────────────────────────────────────────────────
// Service writes (what apply will send, computed once)
// ─────────────────────────────────────────────────────────────────────────────

export type ServiceWrite = {
    name: string
    action: 'create' | 'update'
    /** Fields to write on an existing service (omitted = no change). */
    update: Record<string, unknown>
    /** For create: the base fields plus every computed value. */
    create?: {
        name: string
        type: string
        description: string | null
        providerId: string
        providerConfig: Record<string, unknown>
        builderId: string
        builderConfig: Record<string, unknown>
        port: number | null
        environmentVariables: Record<string, string> | null
        resourceLimits: ManifestStateService['resourceLimits']
        healthCheckPath: string | null
        healthCheckInterval: number | null
        healthCheckTimeout: number | null
        healthCheckRetries: number | null
        customDomains: string[]
        preview: unknown
        metadata: Record<string, unknown>
    }
    metadata: Record<string, unknown>
    /**
     * Desired group by NAME (`null` = the project root). Present when the
     * service is created or its group moves; apply resolves the name to an id
     * after the groups exist.
     */
    group?: string | null
}

/**
 * One release policy the file declares differently from the saved one.
 *
 * The policy is the FILE form with the stored webhook secrets merged back in
 * by hook id, so apply can write it without inventing a secret. It is a
 * separate write from `ServiceWrite` because a policy lives in its own table
 * (plus mirrors) and a release-only edit changes no service column; apply
 * writes it after the service row is resolvable by name.
 */
export type ReleaseWrite = {
    service: string
    policy: ReleasePolicy
    /**
     * What the PLAN sees: `create` when no readable saved policy exists,
     * `update` otherwise. Apply records this exact action, so the ledger and
     * the approved change cannot disagree about the release.
     */
    action: 'create' | 'update'
}

export type ManifestDiff = {
    view: ManifestPlan
    projectWrite: {
        name?: string
        description?: string | null
        baseDomain?: string | null
    } | null
    environmentWrites: {
        create: { name: string; kind: string; description: string | null }[]
        update: {
            name: string
            kind?: string
            description?: string | null
        }[]
    }
    groupWrites: {
        create: {
            name: string
            parent: string | null
            description: string | null
            depth: number
        }[]
        update: {
            id: string
            name: string
            parent: string | null
            description: string | null
        }[]
        /** Declared groups that already exist: the name → id map apply seeds. */
        existing: { name: string; id: string }[]
    }
    serviceWrites: ServiceWrite[]
    /** Release policies whose file declaration differs from the saved one. */
    releaseWrites: ReleaseWrite[]
    dependencyWrites: {
        add: {
            service: string
            dependsOn: string
            targetConfig: ManifestTargetConfig
        }[]
        update: {
            service: string
            dependsOn: string
            dependencyId: string
            targetConfig: ManifestTargetConfig
        }[]
        remove: { service: string; dependsOn: string; dependencyId: string }[]
    }
    resolvedConfig: ManifestResolvedConfig
    manifestHash: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Diff
// ─────────────────────────────────────────────────────────────────────────────

const asSet = (values: readonly string[]): string[] =>
    [...new Set(values)].sort((a, b) => a.localeCompare(b))

const same = (a: unknown, b: unknown): boolean =>
    stableStringify(a) === stableStringify(b)

function field(
    fieldName: string,
    from: unknown,
    to: unknown
): ManifestChangeField {
    return { field: fieldName, from: from ?? null, to: to ?? null }
}

function volumeToMount(volume: {
    source: string
    target: string
    readOnly?: boolean
}): string {
    return `${volume.source}:${volume.target}${volume.readOnly ? ':ro' : ''}`
}

export function mountToVolume(
    mount: string
): { source: string; target: string; readOnly?: boolean } | null {
    const parts = mount.split(':')
    if (parts.length < 2) return null
    const [source, target, mode] = parts
    if (!source || !target) return null
    return mode === 'ro'
        ? { source, target, readOnly: true }
        : { source, target }
}

function changed(
    entity: ManifestChange['entity'],
    name: string,
    fields: ManifestChangeField[]
): ManifestChange | null {
    return fields.length === 0
        ? null
        : { entity, name, action: 'update', fields }
}

function unchanged(
    entity: ManifestChange['entity'],
    name: string
): ManifestChange {
    return { entity, name, action: 'unchanged', fields: [] }
}

/**
 * The manifest-only part of an edge policy (`quota` has no column yet). Read
 * from the last applied file; the edge columns cover the rest.
 */
function appliedQuota(
    lock: ManifestLock | null,
    serviceName: string,
    dependencyName: string
): ManifestDependency['quota'] {
    if (!lock) return undefined
    const parsed = safeParseManifest(lock.manifest)
    const service = parsed?.services.find((entry) => entry.name === serviceName)
    const dependency = service
        ? effectiveDependencies(service).find(
              (entry) => entry.service === dependencyName
          )
        : undefined
    return dependency?.quota
}

function safeParseManifest(value: unknown): DeployerManifest | null {
    const result = deployerManifestSchema.safeParse(value)
    return result.success ? result.data : null
}

/**
 * Turn a file release policy into the storable one.
 *
 * A file never carries a webhook secret (`manifestReleasePolicySchema` omits
 * it), while the stored policy owns them. Keep a stored secret for the same
 * hook id so re-saving a manifest does not erase it; a NEW hook without a
 * stored secret stays secret-less and `releasePolicyProblems` reports it as a
 * plan error instead of the apply failing halfway.
 */
function resolveReleasePolicy(
    policy: NonNullable<ManifestService['release']>,
    saved: ReleasePolicy | null | undefined
): ReleasePolicy {
    const secrets = new Map(
        (saved?.webhooks ?? []).flatMap((hook) =>
            typeof hook.secret === 'string' && hook.secret !== ''
                ? [[hook.id, hook.secret] as const]
                : []
        )
    )
    return releasePolicySchema.parse({
        ...policy,
        webhooks: policy.webhooks.map((hook) => {
            const secret = secrets.get(hook.id)
            return secret === undefined ? hook : { ...hook, secret }
        }),
    })
}

/** The human-facing summary of a policy change: the trigger, not the document. */
function releaseChangeFields(
    before: ReturnType<typeof toReleasePolicyManifest> | null,
    after: ReturnType<typeof toReleasePolicyManifest>
): ManifestChangeField[] {
    const fields: ManifestChangeField[] = []
    if (before === null) {
        fields.push(field('mode', null, after.mode))
        if (after.branch !== '')
            fields.push(field('branch', null, after.branch))
        if (after.tag !== '') fields.push(field('tag', null, after.tag))
        return fields
    }
    if (before.mode !== after.mode) {
        fields.push(field('mode', before.mode, after.mode))
    }
    if (before.branch !== after.branch) {
        fields.push(field('branch', before.branch, after.branch))
    }
    if (before.tag !== after.tag) {
        fields.push(field('tag', before.tag, after.tag))
    }
    if (fields.length === 0) {
        // Something outside the trigger changed (freeze windows, approvals,
        // scripts, …). The plan still has to say the policy moved, and a hash
        // reports it without returning the document (or a webhook secret).
        fields.push(field('policy', hashValue(before), hashValue(after)))
    }
    return fields
}

export function diffManifest(
    state: ManifestState,
    manifest: DeployerManifest,
    context: {
        projectId: string
        /**
         * The environment the caller explicitly planned/applied for. Absent
         * means the diff is environment-agnostic (generate, drift, config-repo):
         * nothing is resolved to an environment and no default is invented.
         */
        environment?: string | null
        pullRequestNumber?: number
        branch?: string
        environmentVariables?: Record<string, string>
        /** The lock the live state carries (for policy/config comparisons). */
        lock: ManifestLock | null
    }
): ManifestDiff {
    const changes: ManifestChange[] = []
    const issues: ManifestIssue[] = []
    const manifestHash = hashManifest(manifest)
    const environmentVariables = context.environmentVariables ?? {}
    const lock = context.lock

    // ── project fields ──────────────────────────────────────────────────────
    const projectFields: ManifestChangeField[] = []
    if (state.project.name !== manifest.project.name) {
        projectFields.push(
            field('name', state.project.name, manifest.project.name)
        )
    }
    if (
        manifest.project.description !== undefined &&
        state.project.description !== (manifest.project.description ?? null)
    ) {
        projectFields.push(
            field(
                'description',
                state.project.description,
                manifest.project.description ?? null
            )
        )
    }
    if (
        manifest.project.baseDomain !== undefined &&
        state.project.baseDomain !== (manifest.project.baseDomain ?? null)
    ) {
        projectFields.push(
            field(
                'baseDomain',
                state.project.baseDomain,
                manifest.project.baseDomain ?? null
            )
        )
    }
    const projectChange = changed(
        'project',
        manifest.project.name,
        projectFields
    )
    changes.push(projectChange ?? unchanged('project', manifest.project.name))

    const projectWrite =
        projectFields.length === 0
            ? null
            : {
                  name: manifest.project.name,
                  ...(manifest.project.description !== undefined
                      ? { description: manifest.project.description ?? null }
                      : {}),
                  ...(manifest.project.baseDomain !== undefined
                      ? { baseDomain: manifest.project.baseDomain ?? null }
                      : {}),
              }

    // ── environments ────────────────────────────────────────────────────────
    const environmentByName = new Map(
        state.environments.map((environment) => [environment.name, environment])
    )
    const environmentWrites: ManifestDiff['environmentWrites'] = {
        create: [],
        update: [],
    }
    const declaredEnvironments = new Set<string>()
    for (const environment of manifest.environments) {
        declaredEnvironments.add(environment.name)
        const current = environmentByName.get(environment.name)
        if (!current) {
            environmentWrites.create.push({
                name: environment.name,
                kind: environment.kind,
                description: environment.description ?? null,
            })
            changes.push({
                entity: 'environment',
                name: environment.name,
                action: 'create',
                fields: [field('kind', null, environment.kind)],
            })
            continue
        }
        const fields: ManifestChangeField[] = []
        if (current.kind !== environment.kind) {
            fields.push(field('kind', current.kind, environment.kind))
        }
        if (
            environment.description !== undefined &&
            current.description !== (environment.description ?? null)
        ) {
            fields.push(
                field(
                    'description',
                    current.description,
                    environment.description ?? null
                )
            )
        }
        if (fields.length > 0) {
            environmentWrites.update.push({
                name: environment.name,
                kind: environment.kind,
                ...(environment.description !== undefined
                    ? { description: environment.description ?? null }
                    : {}),
            })
            changes.push({
                entity: 'environment',
                name: environment.name,
                action: 'update',
                fields,
            })
        } else {
            changes.push(unchanged('environment', environment.name))
        }
    }
    for (const environment of state.environments) {
        if (!declaredEnvironments.has(environment.name)) {
            changes.push({
                entity: 'environment',
                name: environment.name,
                action: 'remove',
                fields: [],
            })
            issues.push({
                path: `environments.${environment.name}`,
                message:
                    'Removal never deletes: the environment exists in live state but not in the manifest.',
                severity: 'info',
            })
        }
    }

    // ── groups ──────────────────────────────────────────────────────────────
    const currentGroupByName = new Map(
        state.groups.map((group) => [group.name, group])
    )
    const declaredGroupNames = new Set(
        manifest.groups.map((group) => group.name)
    )
    const groupParentByName = new Map(
        manifest.groups.map((group) => [group.name, group.parent ?? null])
    )
    const groupDepthByName = new Map<string, number>()
    const depthOfGroup = (name: string, seen = new Set<string>()): number => {
        const known = groupDepthByName.get(name)
        if (known !== undefined) return known
        if (seen.has(name)) return 0
        seen.add(name)
        const parent = groupParentByName.get(name) ?? null
        const depth = parent === null ? 1 : depthOfGroup(parent, seen) + 1
        groupDepthByName.set(name, depth)
        return depth
    }
    const groupWrites: ManifestDiff['groupWrites'] = {
        create: [],
        update: [],
        existing: [],
    }
    for (const group of manifest.groups) {
        const current = currentGroupByName.get(group.name)
        const parent = group.parent ?? null
        if (!current) {
            groupWrites.create.push({
                name: group.name,
                parent,
                description: group.description ?? null,
                depth: depthOfGroup(group.name),
            })
            changes.push({
                entity: 'group',
                name: group.name,
                action: 'create',
                fields: [
                    field('parent', null, parent),
                    field('description', null, group.description ?? null),
                ],
            })
            continue
        }
        groupWrites.existing.push({ name: group.name, id: current.id })
        const fields: ManifestChangeField[] = []
        if (current.parent !== parent) {
            fields.push(field('parent', current.parent, parent))
        }
        if (
            group.description !== undefined &&
            current.description !== (group.description ?? null)
        ) {
            fields.push(
                field(
                    'description',
                    current.description,
                    group.description ?? null
                )
            )
        }
        if (fields.length > 0) {
            groupWrites.update.push({
                id: current.id,
                name: group.name,
                parent,
                description:
                    group.description === undefined
                        ? current.description
                        : group.description,
            })
            changes.push({
                entity: 'group',
                name: group.name,
                action: 'update',
                fields,
            })
        } else {
            changes.push(unchanged('group', group.name))
        }
    }
    for (const group of state.groups) {
        if (declaredGroupNames.has(group.name)) continue
        const occupants = state.services.filter(
            (service) => service.groupId === group.id
        ).length
        changes.push({
            entity: 'group',
            name: group.name,
            action: 'remove',
            fields: [],
        })
        issues.push({
            path: `groups.${group.name}`,
            message:
                occupants > 0
                    ? `Removal never deletes: ${String(occupants)} service(s) still sit in this group. Move them before removing it from the file.`
                    : 'Removal never deletes: the group exists in live state but not in the manifest.',
            severity: occupants > 0 ? 'error' : 'info',
        })
    }

    // ── services ────────────────────────────────────────────────────────────
    const serviceByName = new Map(
        state.services.map((service) => [service.name, service])
    )
    const groupNameByLiveId = new Map(
        state.groups.map((group) => [group.id, group.name])
    )
    const currentGroupOf = (
        service: ManifestStateService | undefined
    ): string | null =>
        service?.groupId
            ? (groupNameByLiveId.get(service.groupId) ?? null)
            : null
    const serviceWrites: ServiceWrite[] = []
    const releaseWrites: ReleaseWrite[] = []
    const dependencyWrites: ManifestDiff['dependencyWrites'] = {
        add: [],
        update: [],
        remove: [],
    }
    const declaredServices = new Set<string>()

    for (const service of manifest.services) {
        declaredServices.add(service.name)
        const current = serviceByName.get(service.name)
        const previewPolicy = compilePreviewPolicy(service)
        if (previewPolicy.mixed) {
            issues.push({
                path: `services.${service.name}.dependencies`,
                message:
                    'The current resolver applies one preview policy per consumer; per-dependency modes are described here and owned by PROJ-164.',
                severity: 'warning',
            })
        }

        // ── release policy ─────────────────────────────────────────────
        // Omitting `release` means "not declared", never "delete the saved
        // policy": the file cannot distinguish an intentional clear from a
        // service document that has not adopted the block yet.
        if (service.release !== undefined) {
            const desired = resolveReleasePolicy(
                service.release,
                current?.release ?? null
            )
            const problems = releasePolicyProblems(desired)
            if (problems.length > 0) {
                issues.push({
                    path: `services.${service.name}.release`,
                    message:
                        problems.length === 1
                            ? (problems[0] ?? 'The release policy is invalid.')
                            : `The release policy has problems: ${problems.slice(0, 3).join(' ')}`,
                    severity: 'error',
                })
            } else {
                const before = current?.release
                    ? toReleasePolicyManifest(current.release)
                    : null
                const after = toReleasePolicyManifest(desired)
                if (before !== null && same(service.release, before)) {
                    changes.push(unchanged('release', service.name))
                } else {
                    releaseWrites.push({
                        service: service.name,
                        policy: desired,
                        action: before === null ? 'create' : 'update',
                    })
                    changes.push({
                        entity: 'release',
                        name: service.name,
                        action: before === null ? 'create' : 'update',
                        fields: releaseChangeFields(before, after),
                    })
                }
            }
        }

        // Resolve declared env against refs and manual entries.
        const env: Record<string, string> = {}
        const envFields: ManifestChangeField[] = []
        const manualIssues: ManifestIssue[] = []
        for (const [key, entry] of Object.entries(service.env ?? {})) {
            const resolved = resolveEnvEntry(
                key,
                entry,
                manifest,
                state,
                environmentVariables
            )
            if (resolved.kind === 'unresolved') {
                issues.push({
                    path: `services.${service.name}.env.${key}`,
                    message: resolved.reason,
                    severity: 'error',
                })
                continue
            }
            if (resolved.kind === 'manual') {
                const present = current?.environmentVariables?.[resolved.key]
                if (present === undefined) {
                    manualIssues.push({
                        path: `services.${service.name}.env.${key}`,
                        message: `"${resolved.key}" is manually owned (sync: false) and is not set; apply leaves it untouched.`,
                        severity: 'warning',
                    })
                    changes.push({
                        entity: 'service',
                        name: service.name,
                        action: 'manual',
                        fields: [field(`env.${key}`, null, 'manual')],
                    })
                }
                continue
            }
            env[key] = resolved.value
            if (current?.environmentVariables?.[key] !== resolved.value) {
                envFields.push(
                    field(
                        `env.${key}`,
                        current?.environmentVariables?.[key] ?? null,
                        resolved.value
                    )
                )
            }
        }
        issues.push(...manualIssues)

        const volumeMounts = asSet(service.volumes.map(volumeToMount))
        const currentMounts = asSet(
            (current?.builderConfig?.volumeMounts as string[] | undefined) ?? []
        )
        const domains = asSet(service.domains)
        const currentDomains = asSet(current?.customDomains ?? [])

        const desiredDependencies = effectiveDependencies(service)
        // `external` is still an EDGE (and stores its policy); it just has no
        // deployable node in the preview topology.
        const desiredDependencyNames = asSet(
            desiredDependencies.map((dependency) => dependency.service)
        )
        const currentDependencyNames = asSet(
            (current?.dependsOn ?? []).map((dependency) => dependency.name)
        )

        if (!current) {
            serviceWrites.push({
                name: service.name,
                action: 'create',
                update: {},
                create: {
                    name: service.name,
                    type: service.type,
                    description: service.description ?? null,
                    providerId: service.provider.id,
                    providerConfig: {
                        ...(service.provider.config ?? {}),
                    },
                    builderId: service.builder.id,
                    builderConfig: {
                        ...(service.builder.config ?? {}),
                        ...(volumeMounts.length > 0 ? { volumeMounts } : {}),
                    },
                    port: service.port ?? null,
                    environmentVariables:
                        Object.keys(env).length > 0 ? env : null,
                    resourceLimits: service.resourceLimits ?? null,
                    healthCheckPath: service.health?.path ?? null,
                    healthCheckInterval: service.health?.interval ?? null,
                    healthCheckTimeout: service.health?.timeout ?? null,
                    healthCheckRetries: service.health?.retries ?? null,
                    customDomains: domains,
                    preview: service.preview ?? previewPolicy.policy,
                    metadata: serviceManifestMetadata(null, manifestHash),
                },
                metadata: serviceManifestMetadata(null, manifestHash),
                group: service.group ?? null,
            })
            changes.push({
                entity: 'service',
                name: service.name,
                action: 'create',
                fields: [field('service', null, service.type)],
            })
            changes.push({
                entity: 'lock',
                name: `service:${service.name}`,
                action: 'create',
                fields: [],
            })
            for (const dependency of desiredDependencies) {
                dependencyWrites.add.push({
                    service: service.name,
                    dependsOn: dependency.service,
                    targetConfig: toTargetConfig(dependency),
                })
                if (dependency.mode === 'external') {
                    issues.push({
                        path: `services.${service.name}.dependencies.${dependency.service}`,
                        message:
                            'External dependencies are linked as env refs by the preview engine (PROJ-164); this slice records the edge policy.',
                        severity: 'info',
                    })
                }
            }
            continue
        }

        // Fields for an existing service.
        const fields: ManifestChangeField[] = []
        const update: Record<string, unknown> = {}
        const set = (name: string, from: unknown, to: unknown) => {
            fields.push(field(name, from, to))
            update[name] = to
        }

        const resolvedBuilderConfig = {
            ...(current.builderConfig ?? {}),
            ...(service.builder.config ?? {}),
            ...(volumeMounts.length > 0 ||
            ((current.builderConfig?.volumeMounts as string[] | undefined)
                ?.length ?? 0) > 0
                ? { volumeMounts }
                : {}),
        }
        const resolvedProviderConfig = {
            ...(current.providerConfig ?? {}),
            ...(service.provider.config ?? {}),
        }

        if (service.type !== current.type) {
            set('type', current.type, service.type)
        }
        if (
            service.description !== undefined &&
            (service.description ?? null) !== current.description
        ) {
            set('description', current.description, service.description ?? null)
        }
        if (service.provider.id !== current.providerId) {
            set('providerId', current.providerId, service.provider.id)
        }
        if (!same(resolvedProviderConfig, current.providerConfig ?? {})) {
            fields.push(
                field(
                    'providerConfig',
                    current.providerConfig ?? null,
                    resolvedProviderConfig
                )
            )
            update.providerConfig = resolvedProviderConfig
        }
        if (service.builder.id !== current.builderId) {
            set('builderId', current.builderId, service.builder.id)
        }
        if (!same(resolvedBuilderConfig, current.builderConfig ?? {})) {
            fields.push(
                field(
                    'builderConfig',
                    current.builderConfig ?? null,
                    resolvedBuilderConfig
                )
            )
            update.builderConfig = resolvedBuilderConfig
        }
        if ((service.port ?? null) !== current.port) {
            set('port', current.port, service.port ?? null)
        }
        fields.push(...envFields)
        if (!same(volumeMounts, currentMounts)) {
            fields.push(field('volumes', currentMounts, volumeMounts))
        }
        if (!same(domains, currentDomains)) {
            fields.push(field('domains', currentDomains, domains))
        }
        if (service.resourceLimits !== undefined) {
            if (!same(service.resourceLimits, current.resourceLimits)) {
                set(
                    'resourceLimits',
                    current.resourceLimits,
                    service.resourceLimits
                )
            }
        }
        if (service.health) {
            const checks: [
                string,
                number | string | null,
                number | string | null,
            ][] = [
                [
                    'healthCheckPath',
                    current.healthCheckPath,
                    service.health.path ?? current.healthCheckPath,
                ],
                [
                    'healthCheckInterval',
                    current.healthCheckInterval,
                    service.health.interval ?? current.healthCheckInterval,
                ],
                [
                    'healthCheckTimeout',
                    current.healthCheckTimeout,
                    service.health.timeout ?? current.healthCheckTimeout,
                ],
                [
                    'healthCheckRetries',
                    current.healthCheckRetries,
                    service.health.retries ?? current.healthCheckRetries,
                ],
            ]
            for (const [name, from, to] of checks) {
                if (from !== to) set(name, from, to)
            }
        }
        // Explicit template wins; otherwise the compiled dependency policy is
        // what the preview engine reads from the row.
        const desiredPreview =
            service.preview ?? previewPolicy.policy ?? undefined
        if (
            desiredPreview !== undefined &&
            !same(desiredPreview, current.preview)
        ) {
            set('preview', current.preview, desiredPreview)
        }

        // The lock marker is a write even when every config field matches.
        // A group move is a field diff on the service, so the service row is
        // written with the resolved group id by apply.
        const desiredGroup = service.group ?? null
        const previousGroup = currentGroupOf(current)
        const groupMoved = desiredGroup !== previousGroup
        if (groupMoved) {
            fields.push(field('group', previousGroup, desiredGroup))
        }

        const serviceManaged = isFileManagedService(current.metadata)
        const metadata = serviceManifestMetadata(current.metadata, manifestHash)
        if (!serviceManaged) {
            changes.push({
                entity: 'lock',
                name: `service:${service.name}`,
                action: 'create',
                fields: [],
            })
        } else {
            changes.push(unchanged('lock', `service:${service.name}`))
        }

        if (fields.length > 0 || !serviceManaged) {
            update.metadata = metadata
            serviceWrites.push({
                name: service.name,
                action: 'update',
                update,
                metadata,
                ...(groupMoved ? { group: desiredGroup } : {}),
            })
            changes.push(
                fields.length > 0
                    ? {
                          entity: 'service',
                          name: service.name,
                          action: 'update',
                          fields,
                      }
                    : unchanged('service', service.name)
            )
        } else {
            changes.push(unchanged('service', service.name))
        }

        // Dependency edges (names + their PROJ-164 policy).
        for (const dependency of desiredDependencies) {
            if (!currentDependencyNames.includes(dependency.service)) {
                dependencyWrites.add.push({
                    service: service.name,
                    dependsOn: dependency.service,
                    targetConfig: toTargetConfig(dependency),
                })
                changes.push({
                    entity: 'dependency',
                    name: `${service.name} -> ${dependency.service}`,
                    action: 'create',
                    fields: [
                        field('dependsOn', null, dependency.service),
                        field('mode', null, dependency.mode),
                    ],
                })
            }
        }
        for (const dependency of current.dependsOn) {
            if (!desiredDependencyNames.includes(dependency.name)) {
                dependencyWrites.remove.push({
                    service: service.name,
                    dependsOn: dependency.name,
                    dependencyId: dependency.id,
                })
                changes.push({
                    entity: 'dependency',
                    name: `${service.name} -> ${dependency.name}`,
                    action: 'remove',
                    fields: [field('dependsOn', dependency.name, null)],
                })
            }
        }

        // Edge policy (`PROJ-164`) lives ON THE ROW, so live state is the
        // comparison — the lock is consulted only for `quota`, which has no
        // column yet.
        for (const dependency of desiredDependencies) {
            const edge = current.dependsOn.find(
                (entry) => entry.name === dependency.service
            )
            if (!edge) continue // reported as `create` above
            const desired = toTargetConfig(dependency)
            const previous = edge.targetConfig ?? null
            const policyFields: ManifestChangeField[] = []
            for (const name of [
                'mode',
                'environment',
                'link',
                'seed',
                'lifecycle',
            ] as const) {
                const before = previous?.[name] ?? null
                const after = desired[name] ?? null
                if (!same(before, after)) {
                    policyFields.push(field(name, before, after))
                }
            }
            const quotaBefore = appliedQuota(
                lock,
                service.name,
                dependency.service
            )
            if (!same(quotaBefore ?? null, dependency.quota ?? null)) {
                policyFields.push(
                    field(
                        'quota',
                        quotaBefore ?? null,
                        dependency.quota ?? null
                    )
                )
            }
            if (policyFields.length > 0) {
                dependencyWrites.update.push({
                    service: service.name,
                    dependsOn: dependency.service,
                    dependencyId: edge.id,
                    targetConfig: desired,
                })
                changes.push({
                    entity: 'dependency',
                    name: `${service.name} -> ${dependency.service}`,
                    action: 'update',
                    fields: policyFields,
                })
            } else {
                changes.push(
                    unchanged(
                        'dependency',
                        `${service.name} -> ${dependency.service}`
                    )
                )
            }
        }
    }

    for (const service of state.services) {
        if (!declaredServices.has(service.name)) {
            changes.push({
                entity: 'service',
                name: service.name,
                action: 'remove',
                fields: [],
            })
            issues.push({
                path: `services.${service.name}`,
                message:
                    'Removal never deletes: the service exists in live state but not in the manifest.',
                severity: 'info',
            })
        }
    }

    // ── config levels ───────────────────────────────────────────────────────
    const resolvedConfig = resolveManifestConfig(manifest)
    if (lock) {
        const diffConfig = (
            name: string,
            previous: Record<string, ManifestConfigValue> | undefined,
            next: Record<string, ManifestConfigValue>
        ) => {
            const fields: ManifestChangeField[] = []
            for (const key of new Set([
                ...Object.keys(previous ?? {}),
                ...Object.keys(next),
            ])) {
                if (!same(previous?.[key] ?? null, next[key] ?? null)) {
                    fields.push(
                        field(key, previous?.[key] ?? null, next[key] ?? null)
                    )
                }
            }
            changes.push(
                fields.length > 0
                    ? { entity: 'config', name, action: 'update', fields }
                    : unchanged('config', name)
            )
        }
        const lockConfig = lock.resolvedConfig as ManifestResolvedConfig
        diffConfig('project', lockConfig.project, resolvedConfig.project)
        for (const service of manifest.services) {
            diffConfig(
                `service:${service.name}`,
                lockConfig.services[service.name],
                resolvedConfig.services[service.name] ?? {}
            )
        }
    } else {
        changes.push({
            entity: 'config',
            name: 'project',
            action: 'create',
            fields: [field('managedBy', null, manifest.config.managedBy)],
        })
    }

    // ── project domains (described, not applied in this slice) ──────────────
    for (const domain of manifest.domains) {
        if (!state.projectDomains.includes(domain)) {
            changes.push({
                entity: 'domain',
                name: domain,
                action: 'manual',
                fields: [],
            })
            issues.push({
                path: `domains.${domain}`,
                message:
                    'Project domains are described by the manifest; verification/provisioning is not part of this slice.',
                severity: 'info',
            })
        }
    }
    for (const domain of state.projectDomains) {
        if (!manifest.domains.includes(domain)) {
            changes.push({
                entity: 'domain',
                name: domain,
                action: 'remove',
                fields: [],
            })
        }
    }

    // ── lock ────────────────────────────────────────────────────────────────
    changes.push(
        lock
            ? lock.manifestHash === manifestHash
                ? unchanged('lock', 'project')
                : {
                      entity: 'lock',
                      name: 'project',
                      action: 'update',
                      fields: [
                          field(
                              'manifestHash',
                              lock.manifestHash,
                              manifestHash
                          ),
                      ],
                  }
            : {
                  entity: 'lock',
                  name: 'project',
                  action: 'create',
                  fields: [],
              }
    )

    const sortedChanges = [...changes].sort((a, b) =>
        `${a.entity}\u0000${a.name}\u0000${a.action}`.localeCompare(
            `${b.entity}\u0000${b.name}\u0000${b.action}`
        )
    )
    const summary = {
        create: sortedChanges.filter((change) => change.action === 'create')
            .length,
        update: sortedChanges.filter((change) => change.action === 'update')
            .length,
        unchanged: sortedChanges.filter(
            (change) => change.action === 'unchanged'
        ).length,
        remove: sortedChanges.filter((change) => change.action === 'remove')
            .length,
        manual: sortedChanges.filter((change) => change.action === 'manual')
            .length,
        errors: issues.filter((issue) => issue.severity === 'error').length,
    }
    const noop =
        summary.create === 0 && summary.update === 0 && summary.errors === 0
    // Values the platform resolves at DEPLOY time (a public URL, a linked service's
    // address). They are not literals the diff can compare: they follow the deployment,
    // so the plan lists them instead of flagging them as changed or missing.
    const dynamicEnvironment = manifest.services.flatMap((service) =>
        Object.entries(service.env ?? {}).flatMap(([key, entry]) =>
            typeof entry === 'string' && hasBuiltinVariable(entry)
                ? [{ service: service.name, key, template: entry }]
                : []
        )
    )
    const planHash = hashValue({
        manifestHash,
        changes: sortedChanges,
        resolvedConfig,
        dynamicEnvironment,
    })

    return {
        view: {
            projectId: context.projectId,
            manifestHash,
            planHash,
            noop,
            summary,
            changes: sortedChanges,
            issues,
            resolvedConfig,
            dynamicEnvironment,
            preview: buildPreviewView(manifest, {
                environment: context.environment,
                pullRequestNumber: context.pullRequestNumber,
                branch: context.branch,
            }),
        },
        projectWrite,
        environmentWrites,
        groupWrites,
        serviceWrites,
        releaseWrites: [...releaseWrites].sort((left, right) =>
            left.service.localeCompare(right.service)
        ),
        dependencyWrites,
        resolvedConfig,
        manifestHash,
    }
}

/**
 * Build a `deployer.yaml` from live state — the inverse of apply.
 *
 * `placeholder` (default) emits `{ sync: false }` for every env key, so a
 * generated file never carries a secret. `literal` is the explicit opt-in.
 */
export function generateManifest(
    state: ManifestState,
    envValues: 'placeholder' | 'literal'
): { manifest: DeployerManifest; issues: ManifestIssue[] } {
    const issues: ManifestIssue[] = []
    const lock = state.project.lock
    const applied = lock ? safeParseManifest(lock.manifest) : null
    if (!lock) {
        issues.push({
            path: 'manifest',
            message:
                'Generated from live state: no applied manifest exists, so config levels and repository metadata are empty.',
            severity: 'info',
        })
    }

    const groupNameById = new Map(
        state.groups.map((group) => [group.id, group.name])
    )
    // Names are the manifest's identity, so a duplicate live name cannot be
    // expressed: keep the first and say so instead of emitting an invalid file.
    const emittedGroupNames = new Set<string>()
    const groups: DeployerManifest['groups'] = []
    for (const group of state.groups) {
        if (emittedGroupNames.has(group.name)) {
            issues.push({
                path: `groups.${group.name}`,
                message:
                    'Two live groups share this name; the generated file keeps the first. Rename one in the tree.',
                severity: 'warning',
            })
            continue
        }
        emittedGroupNames.add(group.name)
        groups.push({
            name: group.name,
            ...(group.parent !== null ? { parent: group.parent } : {}),
            ...(group.description !== null
                ? { description: group.description }
                : {}),
        })
    }
    const groupOf = (service: ManifestStateService): string | null => {
        if (!service.groupId) return null
        const name = groupNameById.get(service.groupId) ?? null
        return name !== null && emittedGroupNames.has(name) ? name : null
    }

    const services: DeployerManifest['services'] = state.services.map(
        (service) => {
            const group = groupOf(service)
            const builderConfig = {
                ...(service.builderConfig ?? {}),
            }
            const mounts = Array.isArray(builderConfig.volumeMounts)
                ? (builderConfig.volumeMounts as unknown[]).filter(
                      (entry): entry is string => typeof entry === 'string'
                  )
                : []
            delete builderConfig.volumeMounts

            const env: Record<string, ManifestEnvEntry> = {}
            for (const [key, value] of Object.entries(
                service.environmentVariables ?? {}
            )) {
                // A masked value means the key is a secret: emitting the
                // sentinel as a literal would overwrite the real value on apply.
                env[key] =
                    envValues === 'literal' && value !== MASKED_ENV_VALUE
                        ? value
                        : { sync: false }
            }

            return {
                name: service.name,
                ...(group !== null ? { group } : {}),
                type: service.type as DeployerManifest['services'][number]['type'],
                ...(service.description !== null
                    ? { description: service.description }
                    : {}),
                provider: {
                    id: service.providerId as DeployerManifest['services'][number]['provider']['id'],
                    ...(service.providerConfig
                        ? { config: service.providerConfig }
                        : {}),
                },
                builder: {
                    id: service.builderId as DeployerManifest['services'][number]['builder']['id'],
                    ...(Object.keys(builderConfig).length > 0
                        ? { config: builderConfig }
                        : {}),
                },
                ...(service.port !== null ? { port: service.port } : {}),
                ...(Object.keys(env).length > 0 ? { env } : {}),
                volumes: mounts
                    .map(mountToVolume)
                    .filter(
                        (volume): volume is NonNullable<typeof volume> =>
                            volume !== null
                    ),
                dependsOn: [],
                ...(service.healthCheckPath !== null ||
                service.healthCheckInterval !== null ||
                service.healthCheckTimeout !== null ||
                service.healthCheckRetries !== null
                    ? {
                          health: {
                              ...(service.healthCheckPath !== null
                                  ? { path: service.healthCheckPath }
                                  : {}),
                              ...(service.healthCheckInterval !== null
                                  ? { interval: service.healthCheckInterval }
                                  : {}),
                              ...(service.healthCheckTimeout !== null
                                  ? { timeout: service.healthCheckTimeout }
                                  : {}),
                              ...(service.healthCheckRetries !== null
                                  ? { retries: service.healthCheckRetries }
                                  : {}),
                          },
                      }
                    : {}),
                dependencies: service.dependsOn.map((dependency) => {
                    const target = dependency.targetConfig
                    return {
                        service: dependency.name,
                        mode: target?.mode ?? 'shared',
                        ...(target?.environment
                            ? { environment: target.environment }
                            : {}),
                        link: target?.link ?? {},
                        seed: target?.seed ?? 'none',
                        lifecycle: target?.lifecycle ?? 'destroy',
                    }
                }),
                domains: service.customDomains ?? [],
                ...(service.release !== null && service.release !== undefined
                    ? {
                          release: toReleasePolicyManifest(service.release),
                      }
                    : {}),
                ...(service.preview
                    ? {
                          preview:
                              service.preview as DeployerManifest['services'][number]['preview'],
                      }
                    : {}),
                ...(service.resourceLimits
                    ? { resourceLimits: service.resourceLimits }
                    : {}),
            }
        }
    )

    const manifest = deployerManifestSchema.parse({
        apiVersion: 'deployer/v1',
        kind: 'Project',
        ...(applied?.repository ? { repository: applied.repository } : {}),
        project: {
            name: state.project.name,
            ...(state.project.description !== null
                ? { description: state.project.description }
                : {}),
            ...(state.project.baseDomain !== null
                ? { baseDomain: state.project.baseDomain }
                : {}),
        },
        environments: state.environments.map((environment) => ({
            name: environment.name,
            kind: environment.kind,
            ...(environment.description !== null
                ? { description: environment.description }
                : {}),
        })),
        ...(applied ? { config: applied.config } : {}),
        ...(applied?.preview ? { preview: applied.preview } : {}),
        domains: state.projectDomains,
        groups,
        services,
    })

    return { manifest, issues }
}

/** The per-service lock marker (`metadata.customData.manifest`). */
export function serviceManifestMetadata(
    metadata: Record<string, unknown> | null,
    manifestHash: string
): Record<string, unknown> {
    const customData =
        metadata &&
        typeof metadata.customData === 'object' &&
        metadata.customData
            ? (metadata.customData as Record<string, unknown>)
            : {}
    return {
        ...(metadata ?? {}),
        customData: {
            ...customData,
            manifest: { managed: true, manifestHash },
        },
    }
}

export function isFileManagedService(
    metadata: Record<string, unknown> | null | undefined
): boolean {
    return isFileManagedServiceMetadata(metadata)
}

/** The project-level lock, typed. */
export function readManifestLock(
    metadata: Record<string, unknown> | null | undefined
): ManifestLock | null {
    return readLockMetadata(metadata) as ManifestLock | null
}
