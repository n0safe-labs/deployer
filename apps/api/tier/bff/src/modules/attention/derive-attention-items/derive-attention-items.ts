import type { AttentionItem } from '@deployer/bff-contracts'

/**
 * The sources the inbox derives from, as MINIMAL structural types.
 *
 * ── WHY THESE ARE NOT THE CONTRACT TYPES ────────────────────────────────────
 * The derivation is a pure projection, and its test must be able to state one row
 * without constructing a whole `AccessRequest`. Naming only the fields read keeps
 * that true and keeps this file free of the four service contracts, so the pure
 * function cannot reach a client or a clock.
 *
 * The carriers are structurally compatible with what the clients return, so the
 * call site passes the real payloads without a cast.
 */
export type AttentionSources = {
    approvals: readonly {
        id: string
        permission: string
        requesterName: string | null
        approvals: number
        requiredApprovals: number
        createdAt: Date
        expiresAt: Date
    }[]
    admissions: readonly {
        id: string
        requestedCpuMillicores: number
        requestedMemoryMb: number
        requestedServerNodeId: string | null
        createdAt: string
    }[]
    services: readonly { id: string; name: string }[]
    /**
     * The fleet registry. `status`/`healthy` describe the registry ROW, not the
     * machine: a node dead for days still reads `active`, so presence is derived
     * from `lastSeenAt` only (same rule as the dashboard's `node-presence.ts`).
     */
    nodes: readonly {
        nodeId: string
        displayName: string | null
        status: string
        lastSeenAt: string | null
    }[]
    deployments: readonly {
        id: string
        serviceId: string
        status: string
        environment: string
        createdAt: string
        errorMessage: string | null
        containerName: string | null
    }[]
    ingress: {
        edge: {
            active: {
                providerId: string
                status: {
                    provisioned: boolean
                    health: string
                    detail: string | null
                }
            } | null
        }
        mesh: {
            available: boolean
            interfaceUp: boolean
            lastError: string | null
            doors: readonly {
                container: string
                state: string
                detail: string | null
            }[]
        }
    } | null
}

const SEVERITY_RANK: Record<AttentionItem['severity'], number> = {
    blocking: 0,
    action: 1,
}

/**
 * A node silent for longer than this is an outage, not a slow heartbeat.
 * Exported so the producer (`NODE_SILENCE_MS` in the fleet subscriber) and this
 * derivation cannot drift: the same 5 minutes, one meaning.
 */
export const NODE_SILENCE_MS = 5 * 60_000

/**
 * Fold every source into ONE de-duplicated queue.
 *
 * ── WHY DEDUPE BY FINGERPRINT ───────────────────────────────────────────────
 * Two sources can describe the same failure (the edge reports down and its DNS
 * record reports error), and a refetch can repeat a row. The fingerprint is the
 * evidence, so keying the map by it means one row per fact — and the per-user
 * snooze/dismiss state, which is also fingerprint-keyed, cannot apply to a row
 * whose evidence has moved.
 *
 * ── WHY `firstSeenAt` IS INJECTED ───────────────────────────────────────────
 * Approval, admission and deployment rows carry their own timestamp. Edge and mesh
 * state does not, and inventing `now` on every read would make the row's age
 * always zero. The service supplies the first time the process observed that
 * condition; a test supplies a fixed clock. The token is part of their fingerprint,
 * so a condition that clears and returns is a NEW row even if the previous one was
 * dismissed.
 *
 * ── WHY A RESOLVED SOURCE DISAPPEARS ────────────────────────────────────────
 * Nothing is stored: the next derivation only sees the sources as they are now.
 * An approved request, an accepted admission and a recovered edge are simply
 * absent because the source no longer lists them — no stale row can survive.
 */
export function deriveAttentionItems(
    sources: AttentionSources,
    firstSeenAt: (fingerprint: string) => string,
    nowMs: number = Date.now()
): AttentionItem[] {
    const items = new Map<string, AttentionItem>()

    const add = (item: AttentionItem) => {
        if (!items.has(item.fingerprint)) items.set(item.fingerprint, item)
    }

    for (const approval of sources.approvals) {
        add({
            id: `approval:${approval.id}`,
            fingerprint: `approval:${approval.id}:${String(approval.approvals)}/${String(approval.requiredApprovals)}`,
            kind: 'approval',
            // A decision that expires blocks an action somebody asked for.
            severity: 'blocking',
            title: `Approve ${approval.permission}`,
            detail: `${approval.requesterName ?? 'Unknown requester'} · ${String(approval.approvals)}/${String(approval.requiredApprovals)} · expires ${approval.expiresAt.toISOString()}`,
            // The inbox filter, not a dialog: the sheet is addressed by the
            // notification's `?approval=<id>` link (33 §3, route 02 owns it).
            href: `/inbox?approval=${encodeURIComponent(approval.id)}`,
            owner: { capability: 'approval:approve' },
            createdAt: approval.createdAt.toISOString(),
            seenAt: null,
            snoozedUntil: null,
        })
    }

    for (const admission of sources.admissions) {
        const cpu = Math.round(admission.requestedCpuMillicores / 1000)
        const memory = Math.round(admission.requestedMemoryMb / 1024)
        add({
            id: `admission:${admission.id}`,
            fingerprint: `admission:${admission.id}:pending`,
            kind: 'admission',
            severity: 'action',
            title: 'Capacity request waiting',
            detail: `${String(cpu)} vCPU / ${String(memory)} GiB${admission.requestedServerNodeId === null ? '' : ` on ${admission.requestedServerNodeId}`}`,
            // The decision needs a reviewer note and a placement node, so the row
            // links to the panel that can take them instead of approving inline.
            href: '/dashboard/nodes',
            owner: { capability: 'node:operate' },
            createdAt: admission.createdAt,
            seenAt: null,
            snoozedUntil: null,
        })
    }

    // Only the LATEST deployment of a service counts: an older failure that was
    // fixed by a later success is not an open condition.
    const latestByService = new Map<
        string,
        AttentionSources['deployments'][number]
    >()
    for (const deployment of sources.deployments) {
        const current = latestByService.get(deployment.serviceId)
        if (
            current === undefined ||
            Date.parse(deployment.createdAt) > Date.parse(current.createdAt)
        ) {
            latestByService.set(deployment.serviceId, deployment)
        }
    }

    const serviceNames = new Map(
        sources.services.map((service) => [service.id, service.name])
    )
    for (const deployment of latestByService.values()) {
        if (deployment.status !== 'failed') continue
        const name =
            serviceNames.get(deployment.serviceId) ??
            deployment.containerName ??
            deployment.serviceId
        add({
            id: `deployment:${deployment.serviceId}`,
            fingerprint: `deployment:${deployment.serviceId}:failed:${deployment.id}`,
            kind: 'deployment',
            severity: 'blocking',
            title: `${name} — last deployment failed`,
            detail: `${deployment.environment} · ${deployment.errorMessage ?? 'no error message reported'}`,
            // The run itself: a person opening "last deployment failed" wants the failing release.
            href: `/releases?run=${encodeURIComponent(deployment.id)}`,
            owner: { capability: 'deployment:create' },
            createdAt: deployment.createdAt,
            seenAt: null,
            snoozedUntil: null,
        })
    }

    // A node that stops answering is the most common outage and the one nobody
    // used to hear about. The fingerprint is the node PLUS the last evidence: a row
    // dismissed during one outage returns when the node reports and goes silent again,
    // because the new `lastSeenAt` is a new fingerprint.
    for (const node of sources.nodes) {
        if (node.status === 'revoked') continue
        if (node.lastSeenAt === null) continue
        const lastSeen = Date.parse(node.lastSeenAt)
        if (Number.isNaN(lastSeen) || nowMs - lastSeen <= NODE_SILENCE_MS)
            continue
        const silentMinutes = Math.max(
            1,
            Math.round((nowMs - lastSeen) / 60_000)
        )
        add({
            id: `node:${node.nodeId}`,
            fingerprint: `node:${node.nodeId}:silent:${node.lastSeenAt}`,
            kind: 'node',
            severity: 'action',
            title: `${node.displayName ?? node.nodeId} — not answering`,
            detail: `No report for ${String(silentMinutes)} min (last: ${node.lastSeenAt}). The registry still lists it as ${node.status}.`,
            href: `/dashboard/nodes/${encodeURIComponent(node.nodeId)}`,
            owner: { capability: 'node:operate' },
            // The condition began one threshold after the last evidence.
            createdAt: new Date(lastSeen + NODE_SILENCE_MS).toISOString(),
            seenAt: null,
            snoozedUntil: null,
        })
    }

    const edge = sources.ingress?.edge.active
    if (
        edge !== null &&
        edge !== undefined &&
        edge.status.health !== 'healthy'
    ) {
        const base = `edge:${edge.providerId}:${edge.status.health}:${String(edge.status.provisioned)}`
        // The edge state carries no clock: the generation is when this process first
        // saw the condition. Including it makes a new outage a new row.
        const generation = firstSeenAt(base)
        add({
            id: `edge:${edge.providerId}`,
            fingerprint: `${base}@${generation}`,
            kind: 'edge',
            severity:
                edge.status.health === 'down' || !edge.status.provisioned
                    ? 'blocking'
                    : 'action',
            title: `Public edge ${edge.status.health}`,
            detail: edge.status.detail ?? `Provider ${edge.providerId}`,
            href: '/dashboard/network',
            owner: { capability: 'edge:manage' },
            createdAt: generation,
            seenAt: null,
            snoozedUntil: null,
        })
    }

    const mesh = sources.ingress?.mesh
    if (mesh !== undefined) {
        if (mesh.lastError !== null && mesh.lastError.length > 0) {
            const base = `mesh:error:${mesh.lastError}`
            const generation = firstSeenAt(base)
            add({
                id: 'mesh:error',
                fingerprint: `${base}@${generation}`,
                kind: 'mesh',
                severity: 'action',
                title: 'Mesh reported an error',
                detail: mesh.lastError,
                href: '/dashboard/network',
                owner: { capability: 'mesh:operate' },
                createdAt: generation,
                seenAt: null,
                snoozedUntil: null,
            })
        }
        if (mesh.available && !mesh.interfaceUp) {
            const base = 'mesh:interface:down'
            const generation = firstSeenAt(base)
            add({
                id: 'mesh:interface',
                fingerprint: `${base}@${generation}`,
                kind: 'mesh',
                severity: 'blocking',
                title: 'Mesh interface is down',
                detail: 'Nodes cannot reach each other until the interface is up.',
                href: '/dashboard/network',
                owner: { capability: 'mesh:operate' },
                createdAt: generation,
                seenAt: null,
                snoozedUntil: null,
            })
        }
        for (const door of mesh.doors) {
            if (door.state !== 'failed') continue
            const base = `mesh:door:${door.container}:failed`
            const generation = firstSeenAt(base)
            add({
                id: `mesh:door:${door.container}`,
                fingerprint: `${base}@${generation}`,
                kind: 'mesh',
                severity: 'action',
                title: `Mesh door failed: ${door.container}`,
                detail: door.detail ?? 'The container is not running.',
                href: '/dashboard/network',
                owner: { capability: 'mesh:operate' },
                createdAt: generation,
                seenAt: null,
                snoozedUntil: null,
            })
        }
    }

    return [...items.values()].sort(
        (a, b) =>
            SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
            Date.parse(a.createdAt) - Date.parse(b.createdAt)
    )
}
