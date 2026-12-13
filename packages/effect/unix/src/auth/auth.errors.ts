/**
 * The wire fields of a provider's typed rejection: an HTTP status, a stable
 * machine code, and a caller-safe message.
 */
export type UnixAuthErrorOptions = {
    readonly status: number
    readonly code: string
    readonly message: string
}

/**
 * A typed auth rejection.
 *
 * The transport maps it straight to the response (`status`, `code`, `message`)
 * and never adds the token, the headers or a stack. Anything else a provider
 * throws becomes a generic 500, so a provider cannot leak a secret through an
 * error message by accident.
 */
export class UnixAuthError extends Error {
    readonly status: number
    readonly code: string

    constructor(options: UnixAuthErrorOptions) {
        super(options.message)
        this.name = 'UnixAuthError'
        this.status = options.status
        this.code = options.code
    }
}
