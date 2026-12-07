import type { Tone } from '@deployer/ui/dashboard'

/** The words the Projects screens use for what the services call things. */

const SERVICE_TYPES: Record<string, string> = {
    application: 'Application',
    compose: 'Compose stack',
    'sub-services': 'Service group',
    database: 'Database',
    static: 'Static site',
    worker: 'Worker',
    kubernetes: 'Kubernetes workload',
    nomad: 'Nomad job',
}

export function serviceTypeLabel(type: string): string {
    return SERVICE_TYPES[type] ?? type
}

const ROLES: Record<string, string> = {
    owner: 'Owner',
    maintainer: 'Maintainer',
    deployer: 'Deployer',
    member: 'Member',
}

export function roleLabel(role: string): string {
    return ROLES[role] ?? role
}

export const ROLE_HINTS: Record<string, string> = {
    maintainer: 'Deploys and manages services, without project administration.',
    deployer: 'Deploys services.',
    member: 'Reads the project.',
}

export const ASSIGNABLE_ROLES = ['maintainer', 'deployer', 'member'] as const
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number]

export function isAssignableRole(value: string): value is AssignableRole {
    return (ASSIGNABLE_ROLES as readonly string[]).includes(value)
}

const KINDS: Record<string, string> = {
    stable: 'Stable',
    preview: 'Preview',
    ephemeral: 'Short-lived',
}

export function environmentKindLabel(kind: string): string {
    return KINDS[kind] ?? kind
}

export const ENVIRONMENT_KIND_OPTIONS = [
    {
        value: 'stable',
        label: 'Stable',
        description: 'Long-lived, like production or staging.',
    },
    {
        value: 'preview',
        label: 'Preview',
        description: 'Created for a branch or pull request.',
    },
    {
        value: 'ephemeral',
        label: 'Short-lived',
        description: 'A throwaway environment for testing.',
    },
] as const

export function verificationWord(status: 'pending' | 'verified' | 'failed'): {
    tone: Tone
    word: string
} {
    if (status === 'verified') return { tone: 'live', word: 'Verified' }
    if (status === 'failed') return { tone: 'fault', word: 'Check failed' }
    return { tone: 'idle', word: 'Not verified yet' }
}

/** `api` + `example.com` -> `api.example.com`; no subdomain means the bare domain. */
export function addressOf(
    domain: string,
    subdomain: string | null,
    basePath: string | null
): string {
    const host = subdomain ? `${subdomain}.${domain}` : domain
    return basePath
        ? `${host}${basePath.startsWith('/') ? '' : '/'}${basePath}`
        : host
}
