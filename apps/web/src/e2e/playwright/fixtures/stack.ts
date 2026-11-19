/**
 * Stack fixture helpers shared by the journey specs.
 *
 * Nothing here imports `@playwright/test`: the stack is an HTTP endpoint plus
 * the support containers, and keeping the helpers runner-free means they can be
 * type-checked without the optional browser dependency.
 */

/** Set when a stack is reachable; the specs skip themselves otherwise. */
// eslint-disable-next-line turbo/no-undeclared-env-vars -- harness input, not a build-time task variable
const { E2E_BASE_URL } = process.env

export { E2E_BASE_URL }

export function isStackConfigured(): boolean {
    return Boolean(E2E_BASE_URL)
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

/**
 * Support-container endpoints the journey fixtures need. These are placeholders
 * until the support compose file exists; each is the subset the roadmap names.
 */
export const SUPPORT_SERVICES = {
    gitea: 'http://localhost:3300',
    mailpit: 'http://localhost:8025',
    pebble: 'https://localhost:14000',
    dns: 'udp://localhost:15353',
    mockCloudflare: 'http://localhost:8787',
    webhookSink: 'http://localhost:9099',
} as const
