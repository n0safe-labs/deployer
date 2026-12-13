import type {
    ChatopsConnection,
    ChatopsInvocation,
    ChatopsInvocationStatus,
    ChatopsProvider,
    ChatopsUserMapping,
} from '@deployer/bff-contracts/modules/chatops'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * ChatOps, as pure derivations over the BFF contract.
 *
 * The row types are the contract's own (`chatopsConnectionSchema` and
 * siblings), imported from the module subpath the webhooks domain uses.
 * Secrets are write-only: a connection carries only `*Configured` booleans,
 * never a stored value.
 *
 * One dashboard-side convention the contract leaves open: a user-mapping
 * line may carry a role ceiling (`externalId=userId:role`); without one the
 * mapping defaults to `viewer`, the least a command may run with.
 */

export type { ChatopsConnection, ChatopsInvocation, ChatopsProvider }

export const CHATOPS_PROVIDERS = ['slack', 'discord', 'teams'] as const

export function providerLabel(provider: ChatopsProvider): string {
    switch (provider) {
        case 'slack':
            return 'Slack'
        case 'discord':
            return 'Discord'
        case 'teams':
            return 'Microsoft Teams'
    }
}

export function connectionMark(
    connection: Pick<ChatopsConnection, 'status' | 'isEnabled'>
): { word: string; tone: Tone } {
    switch (connection.status) {
        case 'connected':
            return connection.isEnabled
                ? { word: 'Connected', tone: 'live' }
                : { word: 'Disabled', tone: 'idle' }
        case 'disabled':
            return { word: 'Disabled', tone: 'idle' }
        case 'error':
            return { word: 'Error', tone: 'fault' }
        case 'unauthorized':
            return { word: 'Unauthorized', tone: 'fault' }
        case 'not_configured':
            return { word: 'Not configured', tone: 'idle' }
    }
}

export function invocationMark(status: ChatopsInvocationStatus): {
    word: string
    tone: Tone
} {
    switch (status) {
        case 'succeeded':
            return { word: 'Succeeded', tone: 'live' }
        case 'failed':
            return { word: 'Failed', tone: 'fault' }
        case 'refused':
            return { word: 'Refused', tone: 'fault' }
        case 'unauthorized':
            return { word: 'Unauthorized', tone: 'fault' }
        case 'not_configured':
            return { word: 'Not configured', tone: 'idle' }
        case 'running':
            return { word: 'Running', tone: 'motion' }
        case 'received':
            return { word: 'Received', tone: 'motion' }
        case 'authorized':
            return { word: 'Authorized', tone: 'idle' }
    }
}

/** "deploy, rollback, status" -> the capability list a create sends. */
export function capabilityList(text: string): string[] {
    const seen = new Set<string>()
    for (const part of text.split(/[,\n]/)) {
        const value = part.trim().toLowerCase()
        if (value !== '') seen.add(value)
    }
    return [...seen]
}

export function capabilitiesText(capabilities: readonly string[]): string {
    return capabilities.join(', ')
}

export interface UserMappingsParse {
    readonly mappings: Readonly<Record<string, ChatopsUserMapping>>
    /** The first offending line, when a line has no `externalId=userId` shape. */
    readonly problem: string | null
}

const DEFAULT_MAPPING_ROLE = 'viewer'

/**
 * Parse the mappings textarea: one line per external user, shaped
 * `externalId=userId` or `externalId=userId:role`.
 *
 * Blank lines and `#` comments are ignored. A line without `=` (or with an
 * empty side) is reported so the sheet can name it instead of dropping it.
 */
export function parseUserMappingsText(text: string): UserMappingsParse {
    const mappings: Record<string, ChatopsUserMapping> = {}
    for (const rawLine of text.split('\n')) {
        const line = rawLine.trim()
        if (line === '' || line.startsWith('#')) continue
        const separator = line.indexOf('=')
        const external = separator < 0 ? '' : line.slice(0, separator).trim()
        const rest = separator < 0 ? '' : line.slice(separator + 1).trim()
        const colon = rest.indexOf(':')
        const user = (colon < 0 ? rest : rest.slice(0, colon)).trim()
        const role =
            colon < 0 ? DEFAULT_MAPPING_ROLE : rest.slice(colon + 1).trim()
        if (external === '' || user === '' || role === '') {
            return { mappings: {}, problem: line }
        }
        mappings[external] = { userId: user, role }
    }
    return { mappings, problem: null }
}

export function userMappingsText(
    mappings: Readonly<Record<string, ChatopsUserMapping>>
): string {
    return Object.entries(mappings)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([external, mapping]) =>
            mapping.role === DEFAULT_MAPPING_ROLE
                ? `${external}=${mapping.userId}`
                : `${external}=${mapping.userId}:${mapping.role}`
        )
        .join('\n')
}

/** Which secret fields a provider needs, so the sheet asks only for those. */
export function secretFieldsFor(provider: ChatopsProvider): {
    signingSecret: boolean
    botToken: boolean
    publicKey: boolean
    appId: boolean
} {
    switch (provider) {
        case 'slack':
            return {
                signingSecret: true,
                botToken: true,
                publicKey: false,
                appId: false,
            }
        case 'discord':
            return {
                signingSecret: false,
                botToken: true,
                publicKey: true,
                appId: false,
            }
        case 'teams':
            return {
                signingSecret: true,
                botToken: false,
                publicKey: false,
                appId: true,
            }
    }
}
