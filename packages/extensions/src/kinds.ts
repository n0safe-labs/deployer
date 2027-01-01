export const EXTENSION_KINDS = [
    'builder',
    'runner',
    'trigger-source',
    'deploy-hook',
    'notification-channel',
    'middleware-kind',
    'settings-field-kind',
    'settings-option-source',
    'provider',
    'dashboard-panel',
    'cli-command',
] as const

export const CONTRIBUTION_KINDS = EXTENSION_KINDS

export type ContributionKind = (typeof EXTENSION_KINDS)[number]
export type ExtensionKind = ContributionKind

export const RUNTIME_CLASSES = [
    'in-process',
    'webhook',
    'worker',
    'declarative',
] as const

export type RuntimeClass = (typeof RUNTIME_CLASSES)[number]

export const EXTENSION_PROTOCOL = 1

export const FIRST_PARTY_PUBLISHER = 'deployer'

/** `<publisher>.<name>`, reverse-DNS style, lowercase kebab labels, at least two labels. */
export const EXTENSION_ID =
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

/** Contribution ids are lowercase kebab; a CLI command uses its command name as its id. */
export const CONTRIBUTION_ID = /^[a-z0-9][a-z0-9-]*$/
