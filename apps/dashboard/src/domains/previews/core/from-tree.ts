import type { ReleasePreview } from '@deployer/bff-contracts'

import { visibleEnvironments } from '../../tree/environments/environments'
import { serviceById } from '../../tree/core/path'
import {
    previewSafeMode,
    resolveBaseline,
    resolvePreviewDefaults,
} from '../../tree/settings-previews/previews'
import { resolveSetting } from '../../tree/settings-previews/settings'

import { defaultGroupProvides, defaultProvides, basePolicy } from './defaults'
import { groupKeyFor } from './plan'
import { parseProvides, parseTriggerRules } from './settings'

import type {
    Access,
    EnvRef,
    PreviewContext,
    PreviewDeployment,
    PreviewGroup,
    PreviewPolicy,
    PreviewState,
    ServiceRef,
} from './types'
import type { PreviewTtl } from '../../tree/settings-previews/previews'
import type { ServiceNode, TreeState } from '../../tree/core/types'

/**
 * The bridge from the tree's persisted settings to the pure preview model.
 *
 * A policy is not a second store: every field comes from `resolveSetting` on the service (which
 * may inherit from a group above it), and the two documents are the `previews.triggers` and
 * `previews.provides` settings. Service dependencies come from the real port bindings in the
 * tree, so the simulator plans against what the deployment graph actually says.
 */

export interface PreviewTreeOptions {
    /** Real previews of the project, used as "already running" so update/destroy can be planned. */
    existing?: readonly ReleasePreview[]
    now?: string
}

function expiresFromTtl(ttl: PreviewTtl): PreviewPolicy['lifecycle']['expiry'] {
    if (ttl === 'merged') return { mode: 'until-merged' }
    const hours =
        ttl === '6h' ? 6 : ttl === '24h' ? 24 : ttl === '3d' ? 72 : 168
    return { mode: 'absolute', hours }
}

function kindOf(service: ServiceNode): ServiceRef['kind'] {
    const type = (service.type ?? '').toLowerCase()
    if (
        type.includes('database') ||
        type.includes('cache') ||
        type.includes('queue') ||
        type.includes('storage') ||
        type.includes('search')
    )
        return 'database'
    if (type.includes('worker')) return 'worker'
    if (type.includes('job')) return 'job'
    if (type.includes('tool')) return 'tool'
    if (type.includes('proxy')) return 'proxy'
    return 'app'
}

function isStateful(kind: ServiceRef['kind']): boolean {
    return kind === 'database'
}

/** The services a service talks to, from the real bindings: consumer → provider port → provider. */
function dependenciesOf(state: TreeState, serviceId: string): string[] {
    const out = new Set<string>()
    for (const binding of state.bindings) {
        if (binding.consumerId !== serviceId) continue
        const port = state.ports.find(
            (entry) => entry.id === binding.providerPortId
        )
        if (port === undefined || port.serviceId === serviceId) continue
        out.add(port.serviceId)
    }
    return [...out]
}

/** The environments a service opted into, by name; all it can see when it has not chosen. */
function environmentIdsOf(state: TreeState, serviceId: string): string[] {
    const visible = visibleEnvironments(state, serviceId)
    if (visible.length === 0)
        return [...new Set(state.environments.map((entry) => entry.name))]
    const chosen = state.serviceEnvironments[serviceId] ?? []
    if (chosen.length === 0) return visible.map((entry) => entry.name)
    const picked = visible.filter((entry) =>
        entry.declarationIds.some((id) => chosen.includes(id))
    )
    return (picked.length === 0 ? visible : picked).map((entry) => entry.name)
}

function providesOf(
    state: TreeState,
    serviceId: string,
    kind: ServiceRef['kind']
): ServiceRef['provides'] {
    const parsed = parseProvides(
        resolveSetting(state, serviceId, 'previews.provides')?.value
    )
    return parsed.provides ?? defaultProvides(kind, isStateful(kind))
}

function policyOf(state: TreeState, serviceId: string): PreviewPolicy {
    const defaults = resolvePreviewDefaults(state, serviceId)
    const baseline = resolveBaseline(state, serviceId)
    const safe = previewSafeMode(state, serviceId)
    const access: Access = safe?.access ?? defaults.access.value
    const policy = basePolicy(baseline.environment?.name ?? null)
    const triggers = parseTriggerRules(
        resolveSetting(state, serviceId, 'previews.triggers')?.value
    ).rules
    return {
        ...policy,
        enabled: defaults.enabled.value,
        triggers: triggers ?? policy.triggers,
        defaultBaselineId: baseline.environment?.name ?? null,
        approval: { required: defaults.approval.value, unless: null },
        dependencies: [
            {
                dependencyId: '*',
                rules: [],
                otherwise: {
                    kind: 'baseline',
                    access,
                    namespace: access === 'namespaced' ? 'schema' : null,
                },
            },
        ],
        traffic: {
            ...policy.traffic,
            urlPattern: defaults.urlPattern.value,
            protection: safe?.protection ?? defaults.protection.value,
        },
        lifecycle: {
            ...policy.lifecycle,
            expiry: expiresFromTtl(defaults.ttl.value),
        },
        limits: {
            ...policy.limits,
            maxConcurrent: defaults.maxConcurrent.value,
        },
        secrets: {
            ...policy.secrets,
            source: safe?.secrets ?? defaults.secrets.value,
            inheritance:
                (safe?.secrets ?? defaults.secrets.value) === 'inherit-baseline'
                    ? { mode: 'all', allowKeys: [] }
                    : { mode: 'none', allowKeys: [] },
        },
    }
}

function environmentRefs(state: TreeState): EnvRef[] {
    const byName = new Map<string, EnvRef>()
    for (const declaration of state.environments) {
        if (!byName.has(declaration.name))
            byName.set(declaration.name, {
                id: declaration.name,
                name: declaration.name,
                kind: declaration.kind,
            })
    }
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function prNumberFrom(preview: ReleasePreview): number | null {
    if (preview.pullRequestUrl !== null) {
        const fromUrl = /\/pull\/(\d+)/.exec(preview.pullRequestUrl)?.[1]
        if (fromUrl !== undefined) return Number(fromUrl)
    }
    const fromBranch = /(?:^|[^0-9])pr[-/]?(\d+)/i.exec(
        preview.branch ?? ''
    )?.[1]
    return fromBranch === undefined ? null : Number(fromBranch)
}

function contextForExisting(
    branch: string,
    prNumber: number | null,
    now: string
): PreviewContext {
    return {
        event: 'pr_updated',
        repo: '',
        branch,
        baseBranch: null,
        commit: '',
        prNumber,
        title: '',
        author: '',
        teams: [],
        labels: [],
        draft: false,
        fork: false,
        changedPaths: [],
        comment: null,
        linkedRefs: [],
        now,
    }
}

/** Real previews as existing deployments, grouped by the same PR/branch key the policy uses. */
function existingDeployments(
    state: TreeState,
    services: readonly ServiceRef[],
    previews: readonly ReleasePreview[],
    now: string
): { deployments: PreviewDeployment[]; groups: PreviewGroup[] } {
    const deployments: PreviewDeployment[] = []
    const groups = new Map<string, PreviewGroup>()
    for (const preview of previews) {
        const service = services.find(
            (entry) => entry.name === preview.serviceName
        )
        if (service?.preview == null) continue
        const prNumber = prNumberFrom(preview)
        const branch =
            preview.branch ??
            (prNumber === null ? '' : `pr-${String(prNumber)}`)
        const key = groupKeyFor(
            service.preview.group,
            contextForExisting(branch, prNumber, now)
        )
        let group = groups.get(key.key)
        if (group === undefined) {
            group = {
                id: `group:${key.key}`,
                key: key.key,
                by: service.preview.group.by,
                label: prNumber === null ? branch : `#${String(prNumber)}`,
                prNumber,
            }
            groups.set(key.key, group)
        }
        deployments.push({
            id: preview.id,
            serviceId: service.id,
            groupId: group.id,
            ref: {
                branch,
                commit: '',
                prNumber,
                title: '',
                author: '',
                baseBranch: null,
                labels: [],
            },
            baselineEnvironmentId:
                resolveBaseline(state, service.id).environment?.name ?? '',
            status: preview.isActive ? 'live' : 'paused',
            createdAt: preview.createdAt,
            updatedAt: now,
            lastActivityAt: now,
            expiresAt: preview.expiresAt,
            url: `https://${preview.host}`,
            wiring: [],
            slot: null,
            image: null,
        })
    }
    return { deployments, groups: [...groups.values()] }
}

export function previewStateFromTree(
    state: TreeState,
    options: PreviewTreeOptions = {}
): PreviewState {
    const now = options.now ?? '1970-01-01T00:00:00.000Z'
    const services: ServiceRef[] = state.services.map((service) => {
        const kind = kindOf(service)
        return {
            id: service.id,
            name: service.name,
            kind,
            dependsOn: dependenciesOf(state, service.id),
            environmentIds: environmentIdsOf(state, service.id),
            stateful: isStateful(kind),
            preview: policyOf(state, service.id),
            provides: providesOf(state, service.id, kind),
        }
    })
    const existing = existingDeployments(
        state,
        services,
        options.existing ?? [],
        now
    )
    const root = state.groups.find((group) => group.parentId === null)
    return {
        projectId: root?.projectId ?? root?.id ?? '',
        environments: environmentRefs(state),
        services,
        deployments: existing.deployments,
        groups: existing.groups,
        slots: {},
    }
}

/** The provides document a node would have with nothing stored: the editor's default. */
export function previewProvidesFor(
    state: TreeState,
    nodeId: string
): ServiceRef['provides'] | null {
    const service = serviceById(state, nodeId)
    if (service !== undefined) {
        const kind = kindOf(service)
        return providesOf(state, nodeId, kind)
    }
    // A group's document is the default for the services below it, so it starts from the safe
    // group shape rather than from one service kind's permissive default.
    if (state.groups.some((group) => group.id === nodeId))
        return defaultGroupProvides()
    return null
}
