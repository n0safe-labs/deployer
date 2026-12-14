import type {
    ProjectInvitation,
    ProjectTransferPreview,
} from '@deployer/bff-contracts'

/**
 * The project lifecycle screen's vocabulary: role labels, the assignable-role
 * options for the invite form, and summaries for permission/capability rows.
 *
 * The server owns the values; these functions only phrase them. The wire
 * assignable roles are `maintainer` / `deployer` / `member` (the contract's
 * `projectAssignableRoleSchema` — `owner` is transferred, never invited, and
 * the read-only grant is named `member`, labelled "Viewer" in its hint).
 */

/** The roles an invitation may grant: ownership is absent by design. */
export type AssignableProjectRole = ProjectInvitation['role']

export const ASSIGNABLE_ROLE_OPTIONS: {
    value: AssignableProjectRole
    label: string
    description: string
}[] = [
    {
        value: 'member',
        label: 'Member',
        description: 'Viewer — read-only access to the project.',
    },
    {
        value: 'deployer',
        label: 'Deployer',
        description: 'Can deploy services.',
    },
    {
        value: 'maintainer',
        label: 'Maintainer',
        description:
            'Can deploy and manage services, without project administration.',
    },
]

const ROLE_LABELS: Record<string, string> = {
    owner: 'Owner',
    maintainer: 'Maintainer',
    deployer: 'Deployer',
    member: 'Member',
    viewer: 'Viewer',
}

export function projectRoleLabel(role: string): string {
    return ROLE_LABELS[role] ?? role
}

/** The optional permission flags a collaborator/invitation row may carry. */
export interface ProjectPermissionFlags {
    canDeploy?: boolean | undefined
    canManageServices?: boolean | undefined
    canManageCollaborators?: boolean | undefined
    canViewLogs?: boolean | undefined
    canDeleteDeployments?: boolean | undefined
}

const PERMISSION_LABELS: {
    key: keyof ProjectPermissionFlags
    label: string
}[] = [
    { key: 'canDeploy', label: 'Can deploy' },
    { key: 'canManageServices', label: 'Can manage services' },
    { key: 'canManageCollaborators', label: 'Can manage collaborators' },
    { key: 'canViewLogs', label: 'Can view logs' },
    { key: 'canDeleteDeployments', label: 'Can delete deployments' },
]

/**
 * One line for a member row: `null` means the role defaults apply; a set of
 * flags lists only the grants that are on, never an invented permission.
 */
export function permissionSummary(
    permissions: ProjectPermissionFlags | null | undefined
): string {
    if (permissions === null || permissions === undefined) {
        return 'Role defaults'
    }
    const granted = PERMISSION_LABELS.filter(
        (entry) => permissions[entry.key] === true
    ).map((entry) => entry.label)
    return granted.length === 0
        ? 'No extra permissions beyond the role'
        : granted.join(', ')
}

export type CapabilityChange = ProjectTransferPreview['from']['capabilities']

/** The gains/losses lines for one side of a transfer preview. */
export function capabilityChangeLines(change: CapabilityChange): string[] {
    const lines: string[] = []
    if (change.gains.length > 0) {
        lines.push(`Gains: ${change.gains.join(', ')}`)
    }
    if (change.loses.length > 0) {
        lines.push(`Loses: ${change.loses.join(', ')}`)
    }
    return lines
}

/**
 * The archive result's `stops`, rendered verbatim: the server reports each
 * effect as a sentence (what is refused or hidden — archiving does not stop
 * running workloads), so this only joins them into sentences.
 */
export function stopsSummary(stops: readonly string[]): string {
    if (stops.length === 0) return 'No archive effects were reported.'
    return stops
        .map((stop) => (stop.endsWith('.') ? stop : `${stop}.`))
        .join(' ')
}
