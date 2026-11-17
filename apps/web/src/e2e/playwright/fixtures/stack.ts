/**
 * Stack fixture helpers shared by the journey specs.
 *
 * Nothing here imports `@playwright/test`: the stack is an HTTP endpoint plus
 * the support containers, and keeping the helpers runner-free means they can be
 * type-checked without the optional browser dependency.
 */

/* eslint-disable turbo/no-undeclared-env-vars -- harness inputs, not build-time task variables */
const {
    E2E_BASE_URL,
    E2E_API_URL,
    E2E_ADMIN_EMAIL,
    E2E_ADMIN_PASSWORD,
    E2E_HOST_ADDRESS,
} = process.env
/* eslint-enable turbo/no-undeclared-env-vars */

export { E2E_BASE_URL }

/** The BFF's base URL. The web app is `E2E_BASE_URL`; the API is separate. */
export const E2E_API_URL_VALUE = E2E_API_URL ?? 'http://localhost:3005'

/**
 * The address the platform's containers use to reach the host (where the
 * support containers publish their ports, and where the DNS authority and
 * webhook sink listen). Docker's bridge gateway is the default.
 */
export const HOST_ADDRESS = E2E_HOST_ADDRESS ?? '172.17.0.1'

export const ADMIN_EMAIL = E2E_ADMIN_EMAIL ?? 'admin@deployer.localhost'
export const ADMIN_PASSWORD = E2E_ADMIN_PASSWORD ?? ''

export { E2E_API_URL_VALUE as E2E_API_URL }

export function isStackConfigured(): boolean {
    return Boolean(E2E_BASE_URL)
}

/** A stack with a signed-in admin is the minimum every journey except J1 needs. */
export function isAdminConfigured(): boolean {
    return isStackConfigured() && ADMIN_PASSWORD.length > 0
}

export function baseURL(): string {
    if (E2E_BASE_URL === undefined) {
        throw new Error(
            'E2E_BASE_URL is not set — see src/e2e/playwright/README.md'
        )
    }
    return E2E_BASE_URL
}

/**
 * The stack fixture in JRN-001 drives:
 *
 *   bun scripts/compose.ts --file docker-compose.services.dev-supervised.yml
 *
 * then completes setup through the API so non-J1 specs start signed in. Setup
 * is deliberately out of this helper: it is the part that needs the real
 * installer (J1) and the tier images, so it stays in the J1 spec until
 * DEPLOY-001/OPS-006 land.
 */
export async function waitForHealth(
    url: string,
    { timeoutMs = 120_000, intervalMs = 1_000 } = {}
): Promise<void> {
    const deadline = Date.now() + timeoutMs
    let lastError: unknown
    while (Date.now() < deadline) {
        try {
            const res = await fetch(url)
            if (res.ok) return
            lastError = new Error(`${url} -> HTTP ${String(res.status)}`)
        } catch (error) {
            lastError = error
        }
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
    throw new Error(
        `stack did not become healthy at ${url}: ${String(lastError)}`
    )
}

/** Wait for a predicate; returns the last observed value for the failure message. */
export async function waitFor<T>(
    probe: () => Promise<T>,
    predicate: (value: T) => boolean,
    message: string,
    { timeoutMs = 60_000, intervalMs = 1_000 } = {}
): Promise<T> {
    const deadline = Date.now() + timeoutMs
    let last: T | undefined
    while (Date.now() < deadline) {
        last = await probe()
        if (predicate(last)) return last
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
    }
    throw new Error(`${message} (last: ${JSON.stringify(last)})`)
}

/**
 * Support-container endpoints the journey fixtures need. Ports match
 * `playwright/support/docker-compose.e2e.yml`; the DNS authority and the
 * webhook sink are host processes started by `support.ts`.
 */
export const SUPPORT_SERVICES = {
    gitea: `http://${HOST_ADDRESS}:3300`,
    mailpit: `http://127.0.0.1:8025`,
    pebble: `https://localhost:14000`,
    dns: `udp://${HOST_ADDRESS}:15353`,
    dnsControl: `http://127.0.0.1:15354`,
    mockCloudflare: 'http://127.0.0.1:8787',
    webhookSink: `http://${HOST_ADDRESS}:9099`,
} as const
