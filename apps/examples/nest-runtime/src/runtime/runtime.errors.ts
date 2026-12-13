/**
 * The one domain error of the runtime example: a discovery lookup named a
 * service this runtime does not know.
 *
 * A plain `Error` subclass rather than the `domainError` helper health uses
 * (`@n0safe-labs/effect-core`): that package is not a dependency of this
 * standalone example, and adding one for a single error would couple the
 * example to the platform. The controller is the contract boundary: it maps
 * this error to the contract's declared `NOT_FOUND`.
 */
export class RuntimeServiceNotFound extends Error {
    readonly serviceName: string

    constructor(serviceName: string) {
        super(`Unknown service: '${serviceName}'`)
        this.name = 'RuntimeServiceNotFound'
        this.serviceName = serviceName
    }
}
