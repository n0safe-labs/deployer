/**
 * The connection this MCP server uses.
 *
 * The server is a client of the Deployer Agent API: one bearer/API-key token,
 * sent upstream on every call, is the whole credential. There is no browser
 * session and no BFF client here.
 */

export const DEFAULT_AGENT_API_URL = 'http://127.0.0.1:3114'

export type McpConfig = {
    /** The Agent API origin plus optional base path, with no trailing slash. */
    readonly agentApiUrl: string
    /** Bearer token or `dk_…` API key. Never logged or returned. */
    readonly token: string
}

export class McpConfigError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'McpConfigError'
    }
}

/**
 * The env is read once, at process start. A missing token is fatal; the URL
 * defaults to the local Agent API so an MCP client running on the node needs
 * only one setting.
 */
export function readMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
    const configuredUrl = env.DEPLOYER_AGENT_API_URL
    const agentApiUrl = normalizeAgentApiUrl(
        configuredUrl === undefined || configuredUrl.trim().length === 0
            ? DEFAULT_AGENT_API_URL
            : configuredUrl
    )

    const token = env.DEPLOYER_API_TOKEN
    if (token === undefined || token.trim().length === 0) {
        throw new McpConfigError(
            'DEPLOYER_API_TOKEN is required: set it to a bearer token or a dk_… API key for the Deployer Agent API.'
        )
    }
    if (/\s/u.test(token)) {
        throw new McpConfigError(
            'DEPLOYER_API_TOKEN must be a single token with no whitespace.'
        )
    }

    return { agentApiUrl, token }
}

/** Absolute, http(s)-only, no credentials, no query or fragment. */
export function normalizeAgentApiUrl(raw: string): string {
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        throw new McpConfigError(
            'DEPLOYER_AGENT_API_URL must be an absolute http(s) URL, for example http://127.0.0.1:3114.'
        )
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new McpConfigError(
            'DEPLOYER_AGENT_API_URL must use http or https.'
        )
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw new McpConfigError(
            'DEPLOYER_AGENT_API_URL must not contain credentials; put the token in DEPLOYER_API_TOKEN.'
        )
    }
    if (
        url.search.length > 0 ||
        url.hash.length > 0 ||
        raw.includes('?') ||
        raw.includes('#')
    ) {
        throw new McpConfigError(
            'DEPLOYER_AGENT_API_URL must not include a query string or fragment.'
        )
    }
    return url.toString().replace(/\/+$/u, '')
}
