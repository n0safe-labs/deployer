import {
    CloudProviderError,
    type CloudProviderErrorKind,
} from './cloud-provider.error'

export type ProviderHttpOptions = {
    readonly baseUrl: string
    readonly token: string
    readonly fetchImpl: typeof fetch
    /** Used in a failure message, never in a request. */
    readonly providerLabel: string
}

/** Map an HTTP status to the refusal the service has a public error for. */
function kindOf(status: number): CloudProviderErrorKind {
    if (status === 401 || status === 403) return 'unauthorized'
    if (status === 404) return 'not_found'
    if (status === 400 || status === 409 || status === 422) return 'invalid'
    return 'unavailable'
}

/** The provider's own explanation, if it sent one. Never the request (it carries the token). */
function messageOf(body: unknown, status: number): string {
    if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>
        const nested =
            typeof record.error === 'object' && record.error !== null
                ? (record.error as Record<string, unknown>)
                : null
        for (const value of [nested?.message, record.message, record.error]) {
            if (typeof value === 'string' && value.trim().length > 0) {
                return value.trim()
            }
        }
    }
    return `the provider answered ${String(status)}`
}

/**
 * The one HTTP seam shared by the provider adapters.
 *
 * It owns the bearer header, JSON parsing and the status → `CloudProviderError` mapping. The
 * token is only ever placed in an `Authorization` header; no failure message formats it.
 */
export class ProviderHttpClient {
    constructor(private readonly options: ProviderHttpOptions) {}

    private url(path: string): string {
        return `${this.options.baseUrl}${path}`
    }

    async request(
        path: string,
        init: {
            readonly method?: string
            readonly body?: unknown
        } = {}
    ): Promise<unknown> {
        const headers: Record<string, string> = {
            authorization: `Bearer ${this.options.token}`,
            accept: 'application/json',
        }
        const hasBody = init.body !== undefined
        if (hasBody) headers['content-type'] = 'application/json'

        let response: Response
        try {
            response = await this.options.fetchImpl(this.url(path), {
                method: init.method ?? 'GET',
                headers,
                ...(hasBody ? { body: JSON.stringify(init.body) } : {}),
            })
        } catch (error) {
            throw new CloudProviderError(
                'unavailable',
                `${this.options.providerLabel} could not be reached: ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
        }

        let body: unknown = null
        const text = await response.text()
        if (text.trim().length > 0) {
            try {
                body = JSON.parse(text) as unknown
            } catch {
                body = null
            }
        }

        if (!response.ok) {
            throw new CloudProviderError(
                kindOf(response.status),
                `${this.options.providerLabel}: ${messageOf(body, response.status)}`,
                response.status
            )
        }
        return body
    }
}
