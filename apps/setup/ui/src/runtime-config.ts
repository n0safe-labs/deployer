/**
 * The immutable artifact has no environment-specific URLs. Each host serves a
 * small, non-secret runtime document next to `index.html`; the UI selects the
 * transport from it.
 *
 * Hosted: `mode: 'hosted'`, `transport: { kind: 'orpc-http', baseUrl }`,
 * `authProxy: null`.
 * Local: `mode: 'local'`, the direct CLI bridge (`orpc-http` or `orpc-ws`).
 *
 * The document is `no-store` and contains no secret. Session identity travels
 * in the URL fragment, never here.
 *
 * A missing or invalid document is a host error, not a mode guess: there is no
 * silent fall back from hosted to local. The bundled `public/setup-runtime.json`
 * carries the local defaults, so a local static host works out of the box.
 */
export type SetupTransportConfig =
    | { readonly kind: 'orpc-http'; readonly baseUrl: string }
    | { readonly kind: 'orpc-ws'; readonly url: string }

export interface SetupRuntimeConfig {
    readonly mode: 'hosted' | 'local'
    readonly uiVersion: string
    readonly protocolVersion: number
    readonly transport: SetupTransportConfig
    /** Same-origin auth proxy for local auto sign-in; null in hosted mode. */
    readonly authProxy: string | null
    /** Whether the local host still exposes the legacy `/setup/*` pipe. */
    readonly legacyProxy: boolean
}

export interface LoadedRuntimeConfig {
    readonly config: SetupRuntimeConfig
    readonly source: 'document' | 'injected'
}

export class SetupRuntimeConfigError extends Error {
    readonly code = 'SETUP_RUNTIME_CONFIG_INVALID'

    constructor(message: string) {
        super(message)
        this.name = 'SetupRuntimeConfigError'
    }
}

export const RUNTIME_CONFIG_PATH = 'setup-runtime.json'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : null
}

function parseTransport(value: unknown): SetupTransportConfig | null {
    if (!isRecord(value)) return null
    if (value.kind === 'orpc-http') {
        const baseUrl = nonEmptyString(value.baseUrl)
        return baseUrl === null ? null : { kind: 'orpc-http', baseUrl }
    }
    if (value.kind === 'orpc-ws') {
        const url = nonEmptyString(value.url)
        return url === null ? null : { kind: 'orpc-ws', url }
    }
    return null
}

/**
 * Parse a host document. Unknown keys are ignored; a missing or contradictory
 * required key rejects the whole document rather than half-applying it.
 */
export function parseRuntimeConfig(value: unknown): SetupRuntimeConfig | null {
    if (!isRecord(value)) return null
    const mode = value.mode
    if (mode !== 'local' && mode !== 'hosted') return null
    const transport = parseTransport(value.transport)
    if (transport === null) return null

    const uiVersion = nonEmptyString(value.uiVersion)
    if (uiVersion === null) return null
    const protocolVersion =
        typeof value.protocolVersion === 'number' &&
        Number.isInteger(value.protocolVersion) &&
        value.protocolVersion > 0
            ? value.protocolVersion
            : null
    if (protocolVersion === null) return null

    const authProxy =
        value.authProxy === null
            ? null
            : (nonEmptyString(value.authProxy) ??
              (mode === 'local' ? '/api/auth' : null))

    // Hosted never auto-signs in, even if a host publishes a stale local
    // document: the hosted origin cannot write the platform's cookie.
    return {
        mode,
        uiVersion,
        protocolVersion,
        transport,
        authProxy: mode === 'hosted' ? null : authProxy,
        legacyProxy: value.legacyProxy === true,
    }
}

function checked(config: SetupRuntimeConfig): SetupRuntimeConfig {
    if (config.protocolVersion !== __SETUP_PROTOCOL_VERSION__) {
        throw new SetupRuntimeConfigError(
            `This setup artifact speaks protocol ${String(__SETUP_PROTOCOL_VERSION__)}, but the host document declares ${String(config.protocolVersion)}. Update the artifact or the host document; there is no fallback.`
        )
    }
    return config
}

/** Fetch the host document. A missing document fails closed. */
export async function loadRuntimeConfig(): Promise<LoadedRuntimeConfig> {
    if (
        typeof window !== 'undefined' &&
        window.__SETUP_RUNTIME__ !== undefined
    ) {
        const injected = parseRuntimeConfig(window.__SETUP_RUNTIME__)
        if (injected === null) {
            throw new SetupRuntimeConfigError(
                'The injected setup runtime document is invalid. The page will not guess a transport.'
            )
        }
        return { config: checked(injected), source: 'injected' }
    }

    const url = new URL(RUNTIME_CONFIG_PATH, window.location.href)
    let response: Response
    try {
        response = await fetch(url, {
            cache: 'no-store',
            credentials: 'same-origin',
        })
    } catch (error: unknown) {
        throw new SetupRuntimeConfigError(
            `Could not read ${RUNTIME_CONFIG_PATH} (${error instanceof Error ? error.message : String(error)}). The host must serve it next to index.html.`
        )
    }
    if (!response.ok) {
        throw new SetupRuntimeConfigError(
            `The host answered HTTP ${String(response.status)} for ${RUNTIME_CONFIG_PATH}. The setup artifact will not guess a transport.`
        )
    }

    const parsed = parseRuntimeConfig(await response.json().catch(() => null))
    if (parsed === null) {
        throw new SetupRuntimeConfigError(
            `The host's ${RUNTIME_CONFIG_PATH} is not a valid setup runtime document.`
        )
    }
    return { config: checked(parsed), source: 'document' }
}
