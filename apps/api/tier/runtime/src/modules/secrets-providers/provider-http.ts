import { Duration } from 'effect'

import {
    EgressPolicy,
    SafeHttpClient,
    publicEgressMessage,
    type EgressPolicy as Policy,
    type SafeHttpOptions,
} from '@deployer/effect-infra'

/**
 * The one HTTP seam for external secret providers.
 *
 * This is a thin adapter over `SafeHttp` (through `SafeHttpClient`), not a
 * second transport. SafeHttp owns DNS resolution and connects to the address it
 * validated, applies the operator-target egress policy (private LAN allowed;
 * loopback, link-local and cloud metadata refused; no redirects), enforces the
 * timeout and 1 MiB response cap, and aborts the in-flight request when the
 * caller's Effect is interrupted. The provider document's CA bundle is threaded
 * into the TLS layer. Tests inject a fake transport at this boundary; no
 * provider code is mocked.
 */

const DEFAULT_TIMEOUT_MS = 15_000

export type ProviderHttpRequest = {
    readonly url: string
    readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
    readonly headers: Readonly<Record<string, string>>
    readonly body?: string
    readonly caCertificate: string | null
    readonly timeoutMs?: number
    /** Aborted when the Effect running the request is interrupted or times out. */
    readonly signal?: AbortSignal
}

export type ProviderHttpResponse = {
    readonly ok: boolean
    readonly status: number
    text(): Promise<string>
}

export type ProviderHttpTransport = (
    request: ProviderHttpRequest
) => Promise<ProviderHttpResponse>

export type ProviderHttpTransportOptions = {
    /** The egress policy; the operator-target policy by default. Specs allow loopback explicitly. */
    readonly policy?: Policy
    /** Injectable name resolution, so a spec can point a test hostname at its local server. */
    readonly resolve?: SafeHttpOptions['resolve']
}

const policyFor = (base: Policy, timeoutMs: number): Policy => ({
    ...base,
    timeout: Duration.millis(timeoutMs),
})

/**
 * A caller-safe sentence for a failed request. SafeHttp's tagged errors carry
 * the address a name resolved to; that detail stays in the server log so a
 * probe cannot be used as an internal port scanner.
 */
const failureMessage = (cause: unknown): string => {
    if (cause instanceof Error && cause.name === 'AbortError') {
        return 'The request was aborted'
    }
    if (typeof cause === 'object' && cause !== null && '_tag' in cause) {
        return publicEgressMessage(cause)
    }
    return cause instanceof Error ? cause.message : String(cause)
}

export function createProviderHttpTransport(
    options: ProviderHttpTransportOptions = {}
): ProviderHttpTransport {
    const basePolicy = options.policy ?? EgressPolicy.operatorTarget

    return async (request) => {
        // `SafeHttpClient` takes the CA per client; one request is one client.
        // The layer is cheap and keeping it per request means a rotated CA takes
        // effect on the next probe without a restart.
        const client = new SafeHttpClient({
            ...(options.resolve === undefined
                ? {}
                : { resolve: options.resolve }),
            ...(request.caCertificate === null
                ? {}
                : { ca: request.caCertificate }),
        })

        try {
            const response = await client.request(
                {
                    method: request.method,
                    url: request.url,
                    headers: request.headers,
                    ...(request.body === undefined
                        ? {}
                        : { body: request.body }),
                },
                policyFor(basePolicy, request.timeoutMs ?? DEFAULT_TIMEOUT_MS),
                request.signal === undefined
                    ? undefined
                    : { signal: request.signal }
            )
            const text = new TextDecoder().decode(response.body)
            return {
                ok: response.status >= 200 && response.status < 300,
                status: response.status,
                text: () => Promise.resolve(text),
            }
        } catch (cause) {
            throw new Error(failureMessage(cause), { cause })
        }
    }
}

export const nodeProviderHttpTransport: ProviderHttpTransport =
    createProviderHttpTransport()
