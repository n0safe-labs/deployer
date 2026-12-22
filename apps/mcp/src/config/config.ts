/**
 * The connection this MCP server uses.
 *
 * The server is a CLIENT of the public BFF: it never talks to a service, never
 * opens a browser session and never holds a cookie. One token, sent upstream on
 * every read, is the whole credential.
 */
import { nonEmptyString } from '@n0safe-labs/type-guards'

export const DEFAULT_API_URL = 'http://api.deployer.localhost'

export type McpConfig = {
    /** The BFF origin, with no trailing slash. May include a base path. */
    readonly apiUrl: string
    /** Bearer token or `dk_…` API key. Never logged or returned. */
    readonly token: string
    /** Default project for the project-scoped list tools. */
    readonly projectId?: string
    /** Optional local node-agent Unix socket for runtime debug tools. */
    readonly runtimeSocketPath?: string
    /** Optional workload token for runtime debug tools; explicit callers win over the token file. */
    readonly runtimeToken?: string
    /** Optional workload token file for runtime debug tools. */
    readonly runtimeTokenFile?: string
}

export class McpConfigError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'McpConfigError'
    }
}

const nonEmpty = (value: string | undefined): string | undefined =>
    nonEmptyString(value) ?? undefined

/**
 * The env is read once, at process start. A missing token is fatal; the URL has
 * the same local-dev default the CLI uses, because an MCP client that already
 * runs on the node should not need a second setting to reach the BFF.
 */
export function readMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
    const configuredUrl = nonEmpty(env.DEPLOYER_API_URL)
    const apiUrl = normalizeApiUrl(configuredUrl ?? DEFAULT_API_URL)

    const token = nonEmpty(env.DEPLOYER_API_TOKEN)
    if (token === undefined) {
        throw new McpConfigError(
            'DEPLOYER_API_TOKEN is required: set it to a bearer token or a dk_… API key for the Deployer BFF. This server never uses a browser session.'
        )
    }
    if (/\s/u.test(token)) {
        throw new McpConfigError(
            'DEPLOYER_API_TOKEN must be a single token with no whitespace.'
        )
    }

    const projectId = nonEmpty(env.DEPLOYER_PROJECT_ID)
    const runtimeSocketPath = nonEmpty(env.DEPLOYER_RUNTIME_SOCKET)
    const runtimeToken = nonEmpty(env.DEPLOYER_RUNTIME_TOKEN)
    const runtimeTokenFile = nonEmpty(env.DEPLOYER_RUNTIME_TOKEN_FILE)
    return {
        apiUrl,
        token,
        ...(projectId === undefined ? {} : { projectId }),
        ...(runtimeSocketPath === undefined ? {} : { runtimeSocketPath }),
        ...(runtimeToken === undefined ? {} : { runtimeToken }),
        ...(runtimeTokenFile === undefined ? {} : { runtimeTokenFile }),
    }
}

/** Absolute, http(s)-only, no embedded credentials, no query or fragment. */
export function normalizeApiUrl(raw: string): string {
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        throw new McpConfigError(
            'DEPLOYER_API_URL must be an absolute http(s) URL, for example http://api.deployer.localhost.'
        )
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new McpConfigError('DEPLOYER_API_URL must use http or https.')
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw new McpConfigError(
            'DEPLOYER_API_URL must not contain credentials; put the token in DEPLOYER_API_TOKEN.'
        )
    }
    url.search = ''
    url.hash = ''
    return url.toString().replace(/\/+$/u, '')
}
