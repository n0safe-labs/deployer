import { nodeAtPath } from '@/domains/tree/core/path'
import type {
    GroupNode,
    ServiceNode,
    TreeState,
} from '@/domains/tree/core/types'

/**
 * Which stored tree object a graph node names. The graph writes groups and services by their
 * path (`tgroup:storefront`, `treesvc:storefront/shop`), and instances/components below that
 * path. Actions need the row id the API stores, not the path the screen drew.
 */
export type SelectedTreeTarget =
    | { kind: 'group'; group: GroupNode; service: null; direct: boolean }
    | {
          kind: 'service'
          group: GroupNode
          service: ServiceNode
          direct: boolean
      }

const PREFIX = {
    group: 'tgroup:',
    service: 'treesvc:',
    instance: 'treeinst:',
    component: 'treecomp:',
} as const

function pathOfNodeId(
    nodeId: string
): { path: string; direct: boolean } | null {
    if (nodeId.startsWith(PREFIX.group)) {
        // A group's boundary is drawn as its child; it is not the group itself.
        const rest = nodeId.slice(PREFIX.group.length)
        const boundary = rest.endsWith(':boundary')
        return {
            path: boundary ? rest.slice(0, -':boundary'.length) : rest,
            direct: !boundary,
        }
    }
    if (nodeId.startsWith(PREFIX.service)) {
        return { path: nodeId.slice(PREFIX.service.length), direct: true }
    }
    for (const prefix of [PREFIX.instance, PREFIX.component] as const) {
        if (!nodeId.startsWith(prefix)) continue
        const rest = nodeId.slice(prefix.length)
        const at = rest.indexOf('@')
        return at === -1 ? null : { path: rest.slice(0, at), direct: false }
    }
    return null
}

/** The stored group or service a selected graph node resolves to, or null for a non-tree node. */
export function selectedTreeTarget(
    state: TreeState,
    nodeId: string | null
): SelectedTreeTarget | null {
    if (nodeId === null) return null
    const located = pathOfNodeId(nodeId)
    if (located === null) return null
    const found = nodeAtPath(state, located.path)
    if (found === undefined) return null
    if (found.kind === 'group')
        return {
            kind: 'group',
            group: found.group,
            service: null,
            direct: located.direct,
        }
    const group = state.groups.find(
        (entry) => entry.id === found.service.groupId
    )
    if (group === undefined) return null
    return {
        kind: 'service',
        group,
        service: found.service,
        direct: located.direct,
    }
}

export interface ProcessRow {
    name: string
    role: string
    replicas: number
    command: string
}

/** The declared process list, worded for the inspector. An absent command is the image's own. */
export function processRows(
    processes: readonly {
        name: string
        role: string
        replicas: number
        command: string | null
    }[]
): ProcessRow[] {
    return processes.map((process) => ({
        name: process.name,
        role: process.role,
        replicas: process.replicas,
        command: process.command ?? 'Image default',
    }))
}

export interface PortMappingRow {
    id: string
    name: string | null
    containerPort: number
    hostPort: number | null
    protocol: string
    primary: boolean
}

/** The declared ports, with the service's primary port first when the mappings do not name it. */
export function portMappingRows(
    primaryPort: number | null,
    mappings: readonly {
        name: string | null
        containerPort: number
        hostPort: number | null
        protocol: string
    }[]
): PortMappingRow[] {
    const rows = mappings.map((mapping) => ({
        id: `mapping:${mapping.protocol}:${String(mapping.containerPort)}`,
        name: mapping.name,
        containerPort: mapping.containerPort,
        hostPort: mapping.hostPort,
        protocol: mapping.protocol,
        primary: primaryPort !== null && mapping.containerPort === primaryPort,
    }))
    if (
        primaryPort === null ||
        rows.some((row) => row.containerPort === primaryPort)
    )
        return rows
    return [
        {
            id: `primary:${String(primaryPort)}`,
            name: null,
            containerPort: primaryPort,
            hostPort: null,
            protocol: 'tcp',
            primary: true,
        },
        ...rows,
    ]
}
