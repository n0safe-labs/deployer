import {
    PERMISSIONS,
    isPermission,
    type Permission,
    type Risk,
} from '@deployer/auth/authz'

/**
 * The permission catalogue, shaped for the access surfaces.
 *
 * The rows come from `PERMISSIONS` — the same declaration the API enforces —
 * so the matrix and the person page cannot claim a capability the server does
 * not know. Nothing here names a role.
 */

export interface PermissionRow {
    key: Permission
    /** Resource half of `resource:action`, e.g. `dns.record`. */
    resource: string
    action: string
    /** Human label, e.g. `DNS records · Read`. */
    label: string
    description: string
    risk: Risk
}

/** A handful of resource slugs read badly title-cased. */
const RESOURCE_LABELS: Readonly<Record<string, string>> = {
    'dns.provider': 'DNS providers',
    'dns.record': 'DNS records',
    'env.var': 'Environment variables',
    'platform.secret': 'Platform secrets',
}

function humanize(token: string): string {
    return token
        .replace(/[._-]/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase())
}

function resourceLabel(resource: string): string {
    return RESOURCE_LABELS[resource] ?? humanize(resource)
}

export const PERMISSION_ROWS: readonly PermissionRow[] = Object.keys(
    PERMISSIONS
)
    .filter(isPermission)
    .map((key) => {
        const definition = PERMISSIONS[key]
        const [resource = '', action = ''] = key.split(':')
        return {
            key,
            resource,
            action,
            label: `${resourceLabel(resource)} · ${humanize(action)}`,
            description: definition.description,
            risk: definition.risk,
        }
    })

export interface PermissionGroup {
    resource: string
    label: string
    rows: readonly PermissionRow[]
}

/** Declaration order, grouped by resource so the matrix has heads. */
export const PERMISSION_GROUPS: readonly PermissionGroup[] = (() => {
    const groups = new Map<string, PermissionRow[]>()
    for (const row of PERMISSION_ROWS) {
        const rows = groups.get(row.resource)
        if (rows === undefined) groups.set(row.resource, [row])
        else rows.push(row)
    }
    return [...groups].map(([resource, rows]) => ({
        resource,
        label: resourceLabel(resource),
        rows,
    }))
})()

/** The risk word next to the dot. Tone is presentation; the word is the meaning. */
export const RISK: Readonly<Record<Risk, { word: string; dot: string }>> = {
    read: { word: 'Read', dot: 'bg-status-idle' },
    write: { word: 'Write', dot: 'bg-status-idle' },
    admin: { word: 'Admin', dot: 'bg-status-pending' },
    destructive: { word: 'Destructive', dot: 'bg-status-danger' },
    reveal: { word: 'Reveal', dot: 'bg-status-busy' },
}

/** `service:deploy` → `Services · Deploy`; unknown strings stay as they are. */
export function permissionLabel(key: string): string {
    if (!isPermission(key)) return key
    const row = PERMISSION_ROWS.find((entry) => entry.key === key)
    return row?.label ?? key
}
