/** The kinds a provider refusal maps to, so the service can choose a public error. */
export type CloudProviderErrorKind =
    'unauthorized' | 'not_found' | 'invalid' | 'unavailable'

/**
 * A provider refused or failed a call.
 *
 * The message is written for an operator and is built from the provider's own explanation.
 * It must never contain the API token: adapters pass only the response body's `message`/`error`
 * fields through, and the request object is never formatted into the failure.
 */
export class CloudProviderError extends Error {
    readonly kind: CloudProviderErrorKind
    readonly status: number | null

    constructor(
        kind: CloudProviderErrorKind,
        message: string,
        status: number | null = null
    ) {
        super(message)
        this.name = 'CloudProviderError'
        this.kind = kind
        this.status = status
    }
}
