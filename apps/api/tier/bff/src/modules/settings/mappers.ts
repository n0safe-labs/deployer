import type {
    SettingAppInstance,
    SettingManagedWeb,
    SettingMeshAgent,
    SettingNodeConfig,
    SettingProfile,
    SettingSecret,
    SettingSecretId,
    SettingSecretNode,
    SettingStepUp,
    SettingStoredSecrets,
} from '@deployer/bff-contracts'

/**
 * Pure mappers from what the services answer to what the settings screens render.
 *
 * Inputs are written structurally (and dates as `Date | string`): a service contract types a
 * date as `Date`, but over HTTP it arrives as the ISO string, so every mapper accepts both.
 */
export type DateLike = Date | string

export function iso(value: DateLike): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

export function isoOrNull(value: DateLike | null | undefined): string | null {
    return value === null || value === undefined ? null : iso(value)
}

/**
 * A procedure declared with `b.body(...)` answers either the body itself or `{ status, body }`
 * depending on the status it declares. Read both, so the reader does not depend on which.
 */
export function bodyOf<T extends object>(
    result: T | { readonly body: T }
): T {
    const candidate = result as unknown as { body?: unknown; status?: unknown }
    if (candidate.status !== undefined && candidate.body !== undefined) {
        return candidate.body as T
    }
    return result as T
}

export type UserLike = {
    id: string
    name: string
    email: string
    emailVerified: boolean
    image: string | null
    createdAt: DateLike
    role?: string | undefined
}

export function toProfile(user: UserLike): SettingProfile {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        image: user.image,
        role: user.role ?? null,
        createdAt: iso(user.createdAt),
    }
}

export type StepUpLike = {
    steppedUp: boolean
    critical: boolean
    method: 'passkey' | 'totp' | null
    verifiedAt: DateLike | null
    expiresAt: DateLike | null
    windowSeconds: number
}

export function toStepUp(status: StepUpLike): SettingStepUp {
    return {
        steppedUp: status.steppedUp,
        critical: status.critical,
        method: status.method,
        verifiedAt: isoOrNull(status.verifiedAt),
        expiresAt: isoOrNull(status.expiresAt),
        windowSeconds: status.windowSeconds,
    }
}

export type ManagedWebLike = {
    enabled: boolean
    external: boolean
    webHostname: string
    customOrigin: string | null
    tunnel: { tunnelId: string; hostname: string; providerId: string } | null
    supervisorState: string | null
    healthy: boolean | null
    detail: string | null
}

export function toManagedWeb(state: ManagedWebLike): SettingManagedWeb {
    return {
        enabled: state.enabled,
        external: state.external,
        webHostname: state.webHostname,
        customOrigin: state.customOrigin,
        tunnel:
            state.tunnel === null
                ? null
                : {
                      tunnelId: state.tunnel.tunnelId,
                      hostname: state.tunnel.hostname,
                      providerId: state.tunnel.providerId,
                  },
        supervisorState: state.supervisorState,
        healthy: state.healthy,
        detail: state.detail,
    }
}

export type SnapshotLike = {
    nodes: ReadonlyArray<{
        nodeId: string
        address: string
        local: boolean
        version?: string | undefined
    }>
    replicas: readonly unknown[]
    available?: boolean | undefined
    error?: string | null | undefined
}

/** The local node first, then the others in the order the agent lists them. */
export function toMeshAgent(snapshot: SnapshotLike): SettingMeshAgent {
    const members = snapshot.nodes.map((node) => ({
        nodeId: node.nodeId,
        address: node.address,
        local: node.local,
        version:
            node.version === undefined || node.version === ''
                ? null
                : node.version,
    }))
    return {
        // The agent reports `available: false` when it could not be reached; absent means it answered.
        available: snapshot.available !== false,
        error: snapshot.error ?? null,
        members: [
            ...members.filter((member) => member.local),
            ...members.filter((member) => !member.local),
        ],
        replicas: snapshot.replicas.length,
    }
}

export type AppInstanceLike = {
    id: string
    label: string
    kind: 'managed' | 'external'
    status: 'active' | 'stale' | 'revoked'
    lastSeenAt: DateLike
    createdAt: DateLike
}

export function toAppInstance(instance: AppInstanceLike): SettingAppInstance {
    return {
        id: instance.id,
        label: instance.label,
        kind: instance.kind,
        status: instance.status,
        lastSeenAt: iso(instance.lastSeenAt),
        createdAt: iso(instance.createdAt),
    }
}

/**
 * Hide the password of a connection string.
 *
 * The userinfo's password and a `password=` query parameter are replaced; a URL with no
 * credentials is returned as it is. The stored URL never reaches the browser.
 */
export function maskDatabaseUrl(url: string | null): string | null {
    if (url === null) return null
    const query = url.replace(/([?&](?:ssl)?password=)[^&#]*/gi, '$1••••')
    const match = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@(.*)$/i.exec(query)
    if (match === null) return query
    const scheme = match[1] ?? ''
    const userinfo = match[2] ?? ''
    const rest = match[3] ?? ''
    const colon = userinfo.indexOf(':')
    const user = colon === -1 ? userinfo : userinfo.slice(0, colon)
    return `${scheme}${user}${colon === -1 ? '' : ':••••'}@${rest}`
}

export type NodeConfigLike = {
    nodeId: string
    strategy: 'local' | 'remote'
    meshUrlsSnapshot: readonly string[]
    databaseUrl: string | null
    configuredAt: string | null
    updatedAt: string
    region?: string | null | undefined
    zone?: string | null | undefined
    version?: string | null | undefined
    roles?: SettingNodeConfig['roles'] | null | undefined
    routingMode?: SettingNodeConfig['routingMode'] | undefined
    consistencyMode?: SettingNodeConfig['consistencyMode'] | undefined
    lifecycleState?: string | null | undefined
}

export function toNodeConfig(config: NodeConfigLike): SettingNodeConfig {
    return {
        nodeId: config.nodeId,
        strategy: config.strategy,
        meshUrls: [...config.meshUrlsSnapshot],
        databaseUrlMasked: maskDatabaseUrl(config.databaseUrl),
        configuredAt: config.configuredAt,
        updatedAt: config.updatedAt,
        region: config.region ?? null,
        zone: config.zone ?? null,
        version: config.version ?? null,
        roles: config.roles ?? [],
        routingMode: config.routingMode ?? null,
        consistencyMode: config.consistencyMode ?? null,
        lifecycleState: config.lifecycleState ?? null,
    }
}

export type InventoryLike = {
    nodes: ReadonlyArray<{
        nodeId: string
        reachable: boolean
        secrets: ReadonlyArray<{
            id: SettingSecretId
            purpose: string
            consumers: readonly string[]
            earlierGenerations: readonly number[]
        }>
    }>
    adoption: ReadonlyArray<{
        id: SettingSecretId
        current: string | null
        currentGeneration: number | null
        nodes: ReadonlyArray<{
            nodeId: string
            fingerprint: string | null
            generation: number | null
            adoptedAt: string | null
            status: 'current' | 'stale' | 'missing'
        }>
    }>
}

const STATUS_RANK: Record<SettingSecretNode['status'], number> = {
    unreachable: 0,
    stale: 1,
    missing: 2,
    current: 3,
}

/**
 * One block per secret: who holds which generation, the nodes that are behind first, and the
 * nodes that did not answer named as such (what they hold is unknown, not "current").
 */
export function toSecrets(inventory: InventoryLike): SettingSecret[] {
    return inventory.adoption.map((entry) => {
        const described = inventory.nodes
            .flatMap((node) => node.secrets)
            .find((secret) => secret.id === entry.id)

        const earlier = [
            ...new Set(
                inventory.nodes.flatMap((node) =>
                    node.secrets
                        .filter((secret) => secret.id === entry.id)
                        .flatMap((secret) => secret.earlierGenerations)
                )
            ),
        ].sort((a, b) => b - a)

        const reported: SettingSecretNode[] = entry.nodes.map((node) => ({
            nodeId: node.nodeId,
            status: node.status,
            generation: node.generation,
            fingerprint: node.fingerprint,
            adoptedAt: node.adoptedAt,
        }))
        const silent: SettingSecretNode[] = inventory.nodes
            .filter(
                (node) =>
                    !node.reachable &&
                    !entry.nodes.some((held) => held.nodeId === node.nodeId)
            )
            .map((node) => ({
                nodeId: node.nodeId,
                status: 'unreachable' as const,
                generation: null,
                fingerprint: null,
                adoptedAt: null,
            }))

        const nodes = [...reported, ...silent].sort(
            (a, b) =>
                STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
                a.nodeId.localeCompare(b.nodeId)
        )

        return {
            id: entry.id,
            purpose: described?.purpose ?? '',
            consumers: [...(described?.consumers ?? [])],
            currentFingerprint: entry.current,
            currentGeneration: entry.currentGeneration,
            earlierGenerations: earlier,
            nodes,
            behind: nodes.filter((node) => node.status !== 'current').length,
        }
    })
}

/**
 * Stored-value counts by key generation. The service keys its totals `column:<generation>`,
 * `legacy` and `plaintext`; that vocabulary stops here.
 */
export function toStored(stored: {
    totals: Readonly<Record<string, number>>
}): SettingStoredSecrets {
    const byGeneration: { generation: number; rows: number }[] = []
    for (const [key, rows] of Object.entries(stored.totals)) {
        const match = /^column:(\d+)$/.exec(key)
        if (match !== null) {
            byGeneration.push({ generation: Number(match[1]), rows })
        }
    }
    byGeneration.sort((a, b) => b.generation - a.generation)
    return {
        byGeneration,
        legacy: stored.totals['legacy'] ?? 0,
        plaintext: stored.totals['plaintext'] ?? 0,
    }
}
