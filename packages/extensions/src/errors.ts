export const EXTENSION_REFUSED_REASONS = [
    'schema',
    'incompatible-platform',
    'incompatible-protocol',
    'digest-mismatch',
    'unknown-signer',
    'bad-signature',
    'publisher-mismatch',
    'third-party-not-allowed',
    'revoked',
    'unknown-permission',
    'payload',
    'vulnerable-image',
    'conflict',
    'not-converged',
] as const

export type ExtensionRefusedReason = (typeof EXTENSION_REFUSED_REASONS)[number]

export type ExtensionRefusedInit = {
    readonly reason: ExtensionRefusedReason
    readonly extensionId?: string
    readonly detail?: string
    readonly cause?: unknown
}

export type ExtensionRefusedOptions = {
    readonly extensionId?: string
    readonly detail?: string
    readonly cause?: unknown
}

/**
 * Fail-closed refusal shared by the manifest, signature, compatibility and resolver layers.
 * Callers compare `reason` verbatim; `extensionId` and `detail` are for attribution and logs.
 */
export class ExtensionRefused extends Error {
    readonly reason: ExtensionRefusedReason
    readonly extensionId?: string
    readonly detail?: string

    constructor(init: ExtensionRefusedInit)
    constructor(
        reason: ExtensionRefusedReason,
        options?: ExtensionRefusedOptions | string
    )
    constructor(
        initOrReason: ExtensionRefusedInit | ExtensionRefusedReason,
        options?: ExtensionRefusedOptions | string
    ) {
        const init: ExtensionRefusedInit =
            typeof initOrReason === 'string'
                ? typeof options === 'string'
                    ? { reason: initOrReason, detail: options }
                    : { reason: initOrReason, ...options }
                : initOrReason
        const message =
            init.detail === undefined
                ? `Extension refused (${init.reason})`
                : `Extension refused (${init.reason}): ${init.detail}`
        super(
            init.extensionId === undefined
                ? message
                : `${message} [${init.extensionId}]`,
            init.cause === undefined ? undefined : { cause: init.cause }
        )
        this.name = 'ExtensionRefused'
        this.reason = init.reason
        if (init.extensionId !== undefined) this.extensionId = init.extensionId
        if (init.detail !== undefined) this.detail = init.detail
    }
}

export function isExtensionRefused(value: unknown): value is ExtensionRefused {
    if (value instanceof ExtensionRefused) return true
    if (typeof value !== 'object' || value === null) return false
    const candidate = value as { name?: unknown; reason?: unknown }
    return (
        candidate.name === 'ExtensionRefused' &&
        typeof candidate.reason === 'string'
    )
}
