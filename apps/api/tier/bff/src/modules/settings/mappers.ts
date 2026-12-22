import type {
    SettingAccountExport,
    SettingAppInstance,
    SettingManagedWeb,
    SettingMeshAgent,
    SettingNodeConfig,
    SettingOwnedResourceCounts,
    SettingProfile,
    SettingSecret,
    SettingSecretId,
    SettingSecretNode,
    SettingStepUp,
    SettingStoredSecrets,
} from '@deployer/bff-contracts'
import type { SelfExport } from '@deployer/identity-contracts'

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
export function bodyOf<T extends object>(result: T | { readonly body: T }): T {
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

export type OwnedResourceCountsLike = {
    readonly groups: number
    readonly projects: number
    readonly environments: number
    readonly environmentTemplates: number
    readonly environmentVariables: number
    readonly variableTemplates: number
    readonly total: number
}

export function toOwnedResources(
    counts: OwnedResourceCountsLike
): SettingOwnedResourceCounts {
    return {
        groups: counts.groups,
        projects: counts.projects,
        environments: counts.environments,
        environmentTemplates: counts.environmentTemplates,
        environmentVariables: counts.environmentVariables,
        variableTemplates: counts.variableTemplates,
        total: counts.total,
    }
}

/**
 * The self-export document, with every date normalised to ISO and every array made concrete.
 *
 * Pure on purpose: identity answers `Date` over the service link and an ISO string over HTTP,
 * and this is the only place the screen's shape is decided. Credential material never enters:
 * the identity export has no field for it.
 */
export function toAccountExport(exported: SelfExport): SettingAccountExport {
    return {
        exportedAt: iso(exported.exportedAt),
        profile: toProfile(exported.user),
        sessions: exported.sessions.map((session) => ({
            id: session.id,
            createdAt: iso(session.createdAt),
            expiresAt: iso(session.expiresAt),
            ipAddress: session.ipAddress,
            userAgent: session.userAgent,
            impersonatedBy: session.impersonatedBy,
        })),
        apiKeys: exported.apiKeys.map((key) => ({
            id: key.id,
            name: key.name,
            createdAt: iso(key.createdAt),
            expiresAt: isoOrNull(key.expiresAt),
            lastUsedAt: isoOrNull(key.lastUsedAt),
            enabled: key.enabled,
        })),
        passkeys: exported.passkeys.map((entry) => ({
            id: entry.id,
            name: entry.name,
            createdAt: isoOrNull(entry.createdAt),
            deviceType: entry.deviceType,
            backedUp: entry.backedUp,
            transports: [...entry.transports],
        })),
        twoFactorEnabled: exported.twoFactorEnabled,
        grants: exported.grants.map((grant) => ({
            roleName: grant.roleName,
            permissions:
                grant.permissions === null ? null : [...grant.permissions],
            effect: grant.effect,
            scopeType: grant.scopeType,
            scopeId: grant.scopeId,
            source: grant.source,
            createdAt: iso(grant.createdAt),
            expiresAt: isoOrNull(grant.expiresAt),
            revokedAt: isoOrNull(grant.revokedAt),
        })),
        organizationMemberships: exported.organizationMemberships.map(
            (membership) => ({
                organizationId: membership.organizationId,
                organizationName: membership.organizationName,
                role: membership.role,
                joinedAt: iso(membership.joinedAt),
            })
        ),
        projectMemberships: exported.projectMemberships.map((membership) => ({
            projectId: membership.projectId,
            projectName: membership.projectName,
            role: membership.role,
            invitedAt: iso(membership.invitedAt),
            acceptedAt: isoOrNull(membership.acceptedAt),
        })),
        groupMemberships: exported.groupMemberships.map((membership) => ({
            groupId: membership.groupId,
            groupName: membership.groupName,
            role: membership.role,
            createdAt: iso(membership.createdAt),
        })),
        notificationPreferences:
            exported.notificationPreferences === null
                ? null
                : {
                      enabled: exported.notificationPreferences.enabled,
                      emailEnabled:
                          exported.notificationPreferences.emailEnabled,
                      eventTypes: [
                          ...exported.notificationPreferences.eventTypes,
                      ],
                      minSeverity: exported.notificationPreferences.minSeverity,
                      quietHoursEnabled:
                          exported.notificationPreferences.quietHoursEnabled,
                      quietHoursStart:
                          exported.notificationPreferences.quietHoursStart,
                      quietHoursEnd:
                          exported.notificationPreferences.quietHoursEnd,
                      quietHoursTimezone:
                          exported.notificationPreferences.quietHoursTimezone,
                      quietHoursAllowCritical:
                          exported.notificationPreferences
                              .quietHoursAllowCritical,
                      digestCadence:
                          exported.notificationPreferences.digestCadence,
                      digestHour: exported.notificationPreferences.digestHour,
                  },
        pushDevices: exported.pushSubscriptions.map((device) => ({
            id: device.id,
            endpoint: device.endpoint,
            deviceName: device.deviceName,
            userAgent: device.userAgent,
            isActive: device.isActive,
            createdAt: iso(device.createdAt),
            lastUsedAt: isoOrNull(device.lastUsedAt),
        })),
        audit: exported.audit.map((event) => ({
            id: event.id,
            action: event.action,
            actorId: event.actorId,
            targetId: event.targetId,
            ip: event.ip,
            userAgent: event.userAgent,
            detail: event.detail,
            createdAt: iso(event.createdAt),
        })),
        auditTruncated: exported.auditTruncated,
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
    nodes: readonly {
        nodeId: string
        address: string
        local: boolean
        version?: string | undefined
    }[]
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
    expiresAt?: DateLike
    revokedAt?: DateLike | null
    tokenGeneration?: number
    claims?: {
        readonly kind: 'app_instance'
        readonly scopes: readonly string[]
    }
}

export function toAppInstance(instance: AppInstanceLike): SettingAppInstance {
    return {
        id: instance.id,
        label: instance.label,
        kind: instance.kind,
        status: instance.status,
        lastSeenAt: iso(instance.lastSeenAt),
        createdAt: iso(instance.createdAt),
        ...(instance.expiresAt === undefined
            ? {}
            : { expiresAt: iso(instance.expiresAt) }),
        ...(instance.revokedAt === undefined
            ? {}
            : {
                  revokedAt:
                      instance.revokedAt === null
                          ? null
                          : iso(instance.revokedAt),
              }),
        ...(instance.tokenGeneration === undefined
            ? {}
            : { tokenGeneration: instance.tokenGeneration }),
        ...(instance.claims === undefined
            ? {}
            : {
                  claims: {
                      kind: instance.claims.kind,
                      scopes: [...instance.claims.scopes],
                  },
              }),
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
    nodes: readonly {
        nodeId: string
        reachable: boolean
        secrets: readonly {
            id: SettingSecretId
            purpose: string
            consumers: readonly string[]
            earlierGenerations: readonly number[]
        }[]
    }[]
    adoption: readonly {
        id: SettingSecretId
        current: string | null
        currentGeneration: number | null
        nodes: readonly {
            nodeId: string
            fingerprint: string | null
            generation: number | null
            adoptedAt: string | null
            status: 'current' | 'stale' | 'missing'
        }[]
    }[]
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
        legacy: stored.totals.legacy ?? 0,
        plaintext: stored.totals.plaintext ?? 0,
    }
}
