import { createHash } from 'node:crypto'

import type { ManifestEnvEntry } from '@deployer/project-contracts/modules/manifest/schemas'
import type { ServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'
import type { ResolvedPreviewNode } from '@deployer/project-contracts/modules/service/preview-topology/resolve'

/**
 * PURE environment resolver (PROJ-024 / EFF-258 / PROJ-164).
 *
 * ── LAYERS, LOWEST FIRST ────────────────────────────────────────────────────
 * project defaults → dependency links → environment → service → preview.
 * A later layer wins per key; a key with no layer is reported as missing, never
 * defaulted. The environment layer therefore always beats a project default and
 * the service's own value beats both.
 *
 * ── REFERENCES ─────────────────────────────────────────────────────────────
 * A value may be a whole-value reference `${{dep.<service>.<field>}}`
 * (`${{<service>.<field>}}` is the same thing, as written on a dependency edge):
 *   - `<field>` names a variable key in the dependency's resolved env, or
 *   - `internalUrl` → `http://<name>:<port>` (requires the dependency's port),
 *   - `url` → `https://<first custom domain>` (requires a configured domain).
 * Only a WHOLE value may be a reference: interpolating a value into a larger
 * string would put the dependency's value in clear. The resolved entry keeps
 * `ref` + `hash`, never the value; the release manifest stores those two.
 *
 * ── ORDER ──────────────────────────────────────────────────────────────────
 * Dependencies resolve first (DFS over the dependency edges), so a link can
 * point at a dependency that itself uses `${{dep.…}}`. A cycle, an unknown
 * dependency, an unknown field or an external dependency's env all FAIL the
 * resolution instead of producing an empty string.
 */

export type EnvLayerName =
    | 'project'
    | 'dependency'
    | 'environment'
    | 'service'
    | 'preview'

/** Precedence order; also the order the response reports applied layers in. */
export const ENV_LAYER_ORDER: readonly EnvLayerName[] = [
    'project',
    'dependency',
    'environment',
    'service',
    'preview',
]

export type EnvLayerEntry = {
    key: string
    value: string
    /** Secret rows are masked and referenced; the value stays server-side. */
    isSecret?: boolean
    /** Stable reference for a stored row (`env:<variableId>`). */
    ref?: string
    description?: string | null
}

export type EnvLayers = Partial<Record<EnvLayerName, readonly EnvLayerEntry[]>>

/** One edge of the dependency graph, as deploy consumes it (PROJ-164). */
export type EnvDependencyEdge = {
    dependsOnServiceId: string
    isRequired: boolean
    targetConfig: ServiceDependencyTargetConfig
    /**
     * The preview engine's resolved hop for this edge, when it ran. Its TYPE is
     * the preview agent's (`ResolvedPreviewNode`); the env resolver only reads
     * `resolution` + `targetEnvironment` and never re-implements the topology.
     */
    previewNode?: ResolvedPreviewNode
}

/** One service in the resolution graph, with the layers of its TARGET env. */
export type EnvGraphNode = {
    serviceId: string
    name: string
    port: number | null
    customDomains: readonly string[]
    /** The dependency edges THIS service declares. */
    edges: readonly EnvDependencyEdge[]
    layers: EnvLayers
}

export type ResolvedEnvEntry = {
    key: string
    source: EnvLayerName
    isSecret: boolean
    value: string | null
    ref: string | null
    masked: string
    hash: string
    /** Manifest-safe projection (the manifest schema is imported, not copied). */
    manifest: ManifestEnvEntry
}

export type MissingEnvEntry = {
    key: string
    required: boolean
    reason: 'absent' | 'empty' | 'unresolved_reference'
    detail: string | null
}

export type EnvResolveFailure =
    | {
          code: 'missing_dependency'
          key: string
          service: string
          detail: string
      }
    | {
          code: 'unknown_field'
          key: string
          service: string
          field: string
          detail: string
      }
    | {
          code: 'dependency_cycle'
          path: readonly string[]
          detail: string
      }
    | {
          code: 'unresolved_reference'
          key: string
          service: string
          detail: string
      }
    | {
          code: 'missing_port'
          key: string
          service: string
          detail: string
      }

export type EnvResolution =
    | {
          ok: true
          entries: readonly ResolvedEnvEntry[]
          missing: readonly MissingEnvEntry[]
          layers: readonly EnvLayerName[]
          hash: string
          /** Dependency-first service ids that contributed to the result. */
          order: readonly string[]
      }
    | { ok: false; failure: EnvResolveFailure }

export function sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex')
}

/**
 * A whole-value reference. Two forms are accepted:
 *  - `${{dep.<service>.<field>}}` — the env layer's own form,
 *  - `${{<service>.<field>}}` — the form `serviceDependencyTargetConfigSchema.link`
 *    documents and validates (a dependency edge names the service directly).
 */
const REFERENCE =
    /^\$\{\{\s*(?:dep\.)?([A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)\s*\}\}$/

/** Where an edge's target actually runs, after the preview hop + PROJ-164 policy. */
export type EnvEdgeTarget =
    | { kind: 'external' }
    /** `name: null` = the consumer's own environment. */
    | { kind: 'environment'; name: string | null }

/**
 * Decide the target environment of a dependency edge WITHOUT resolving anything:
 * the preview engine's hop wins when it ran (`fixed`/`derive` name an
 * environment, `mock` is link-only), otherwise the edge's PROJ-164 policy does
 * (`staging` names an environment, `external` is link-only, the rest share).
 */
export function edgeTarget(edge: EnvDependencyEdge): EnvEdgeTarget {
    const hop = edge.previewNode
    if (hop) {
        if (hop.resolution === 'mock') return { kind: 'external' }
        if (
            (hop.resolution === 'fixed' || hop.resolution === 'derive') &&
            hop.targetEnvironment
        ) {
            return { kind: 'environment', name: hop.targetEnvironment }
        }
    }
    if (edge.targetConfig.mode === 'external') return { kind: 'external' }
    if (edge.targetConfig.mode === 'staging') {
        return { kind: 'environment', name: edge.targetConfig.environment }
    }
    return { kind: 'environment', name: null }
}

function hashEntries(
    entries: readonly Pick<ResolvedEnvEntry, 'key' | 'hash'>[]
): string {
    const canonical = [...entries]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((entry) => `${entry.key}\u0000${entry.hash}`)
        .join('\u0001')
    return sha256(canonical)
}

/**
 * The manifest projection: only a value that is safe to write becomes a literal.
 * A secret or a computed dependency reference is `{ sync: false }` — the
 * manifest never carries it, and plan/apply never overwrite it.
 */
function manifestOf(
    value: string | null,
    isSecret: boolean
): ManifestEnvEntry {
    return isSecret || value === null ? { sync: false } : value
}

function mergeLayers(
    layers: EnvLayers
): Map<string, { entry: EnvLayerEntry; source: EnvLayerName }> {
    const merged = new Map<
        string,
        { entry: EnvLayerEntry; source: EnvLayerName }
    >()
    for (const source of ENV_LAYER_ORDER) {
        for (const entry of layers[source] ?? []) {
            if (!entry.key) continue
            merged.set(entry.key, { entry, source })
        }
    }
    return merged
}

type DependencyView = {
    serviceId: string
    name: string
    port: number | null
    customDomains: readonly string[]
    entries: readonly ResolvedEnvEntry[]
}

/** Resolve one field of one dependency, as a reference (never a plain value). */
function resolveDependencyField(input: {
    consumerKey: string
    dependency: DependencyView
    field: string
}): { entry: ResolvedEnvEntry } | { failure: EnvResolveFailure } {
    const { dependency, field, consumerKey } = input

    const dependencyEntry = dependency.entries.find(
        (entry) => entry.key === field
    )
    if (dependencyEntry) {
        return {
            entry: {
                key: consumerKey,
                source: 'dependency',
                isSecret: dependencyEntry.isSecret,
                value: null,
                ref:
                    dependencyEntry.ref ??
                    `dep:${dependency.name}:${dependencyEntry.key}`,
                masked: '••••••',
                hash: dependencyEntry.hash,
                manifest: { sync: false },
            },
        }
    }

    if (field === 'internalUrl' || field === 'url') {
        if (field === 'url' && dependency.customDomains.length > 0) {
            const url = `https://${dependency.customDomains[0] ?? ''}`
            return {
                entry: {
                    key: consumerKey,
                    source: 'dependency',
                    isSecret: false,
                    value: null,
                    ref: `dep:${dependency.name}:url`,
                    masked: '••••••',
                    hash: sha256(url),
                    manifest: { sync: false },
                },
            }
        }
        if (dependency.port === null) {
            return {
                failure: {
                    code: 'missing_port',
                    key: consumerKey,
                    service: dependency.name,
                    detail: `'${dependency.name}' has no port, so \${dep.${dependency.name}.${field}} cannot be built`,
                },
            }
        }
        const url = `http://${dependency.name}:${String(dependency.port)}`
        return {
            entry: {
                key: consumerKey,
                source: 'dependency',
                isSecret: false,
                value: null,
                ref: `dep:${dependency.name}:${field}`,
                masked: '••••••',
                hash: sha256(url),
                manifest: { sync: false },
            },
        }
    }

    const available = dependency.entries
        .map((entry) => entry.key)
        .concat(['internalUrl', 'url'])
        .join(', ')
    return {
        failure: {
            code: 'unknown_field',
            key: consumerKey,
            service: dependency.name,
            field,
            detail: `'${dependency.name}' does not expose '${field}'; available: ${available}`,
        },
    }
}

/**
 * Resolve a service's environment from the dependency-first graph.
 *
 * `nodes` must contain the root plus every managed service it references. The
 * caller builds each node's layers for the environment that edge's
 * `targetConfig.mode` selects (`staging` → the named env, otherwise the
 * consumer's environment).
 */
export function resolveEnvironmentGraph(
    rootServiceId: string,
    nodes: ReadonlyMap<string, EnvGraphNode>,
    requiredKeys: readonly string[] = []
): EnvResolution {
    const resolved = new Map<string, ResolvedEnvEntry[]>()
    const resolving = new Set<string>()
    const order: string[] = []

    const resolveNode = (serviceId: string): EnvResolution | null => {
        const done = resolved.get(serviceId)
        if (done) return null

        if (resolving.has(serviceId)) {
            return {
                ok: false,
                failure: {
                    code: 'dependency_cycle',
                    path: [...resolving, serviceId],
                    detail: `Dependency cycle through '${serviceId}'`,
                },
            }
        }

        const node = nodes.get(serviceId)
        if (!node) {
            return {
                ok: false,
                failure: {
                    code: 'missing_dependency',
                    key: '',
                    service: serviceId,
                    detail: `Service '${serviceId}' is not part of the resolution graph`,
                },
            }
        }

        resolving.add(serviceId)
        // Link-only targets (PROJ-164 `external`, preview-engine `mock`) have no
        // env row to resolve. A reference to one still fails loudly.
        const edges = node.edges.filter(
            (edge) => edgeTarget(edge).kind !== 'external'
        )
        for (const edge of edges) {
            const failure = resolveNode(edge.dependsOnServiceId)
            if (failure) return failure
        }

        const dependencyViews = new Map<string, DependencyView>()
        for (const edge of edges) {
            const dependency = nodes.get(edge.dependsOnServiceId)
            if (!dependency) continue
            const view: DependencyView = {
                serviceId: dependency.serviceId,
                name: dependency.name,
                port: dependency.port,
                customDomains: dependency.customDomains,
                entries: resolved.get(dependency.serviceId) ?? [],
            }
            dependencyViews.set(dependency.serviceId, view)
            dependencyViews.set(dependency.name, view)
        }

        // PROJ-164 explicit links: consumer key → `${{dep.x.y}}` expression.
        // They form the `dependency` layer, below the environment/service
        // layers, so an explicit value still wins.
        const linkLayer: EnvLayerEntry[] = []
        for (const edge of node.edges) {
            for (const [key, expression] of Object.entries(
                edge.targetConfig.link
            )) {
                linkLayer.push({ key, value: expression })
            }
        }

        const merged = mergeLayers({
            ...node.layers,
            dependency: [
                ...(node.layers.dependency ?? []),
                ...linkLayer,
            ],
        })

        const entries: ResolvedEnvEntry[] = []

        for (const [key, { entry, source }] of merged) {
            const match = REFERENCE.exec(entry.value)
            if (match) {
                const [, dependencyRef = '', field = ''] = match
                const dependency = dependencyViews.get(dependencyRef)
                if (!dependency) {
                    return {
                        ok: false,
                        failure: {
                            code: 'missing_dependency',
                            key,
                            service: dependencyRef,
                            detail: `'${key}' references '${dependencyRef}', which is not a declared dependency of '${node.name}'`,
                        },
                    }
                }
                const result = resolveDependencyField({
                    consumerKey: key,
                    dependency,
                    field,
                })
                if ('failure' in result) {
                    return { ok: false, failure: result.failure }
                }
                entries.push(result.entry)
                continue
            }

            if (entry.value.includes('${{')) {
                return {
                    ok: false,
                    failure: {
                        code: 'unresolved_reference',
                        key,
                        service: node.name,
                        detail: `'${key}' embeds a reference inside a larger value; a reference must be the whole value`,
                    },
                }
            }

            const isSecret = entry.isSecret === true
            const value = isSecret ? null : entry.value
            entries.push({
                key,
                source,
                isSecret,
                value,
                ref: isSecret ? (entry.ref ?? `env:${key}`) : null,
                masked: isSecret ? '••••••' : entry.value,
                hash: sha256(entry.value),
                manifest: manifestOf(value, isSecret),
            })
        }

        resolved.set(serviceId, entries)
        resolving.delete(serviceId)
        order.push(serviceId)
        return null
    }

    const failure = resolveNode(rootServiceId)
    if (failure) return failure

    const root = nodes.get(rootServiceId)
    if (!root) {
        return {
            ok: false,
            failure: {
                code: 'missing_dependency',
                key: '',
                service: rootServiceId,
                detail: `Service '${rootServiceId}' is not part of the resolution graph`,
            },
        }
    }

    const entries = resolved.get(rootServiceId) ?? []
    const present = new Set(entries.map((entry) => entry.key))
    const missing: MissingEnvEntry[] = []
    for (const entry of entries) {
        if (entry.value === '') {
            missing.push({
                key: entry.key,
                required: requiredKeys.includes(entry.key),
                reason: 'empty',
                detail: `'${entry.key}' is set to an empty value by the ${entry.source} layer`,
            })
        }
    }
    for (const key of requiredKeys) {
        if (!present.has(key)) {
            missing.push({
                key,
                required: true,
                reason: 'absent',
                detail: `required key '${key}' is not set by any layer`,
            })
        }
    }

    const used = new Set<EnvLayerName>()
    for (const key of present) {
        const source = entries.find((entry) => entry.key === key)?.source
        if (source) used.add(source)
    }
    const layers = ENV_LAYER_ORDER.filter((layer) => used.has(layer))

    return {
        ok: true,
        entries,
        missing,
        layers,
        hash: hashEntries(entries),
        order,
    }
}
