import { domainError } from '@n0safe-labs/effect-core'

/**
 * The HTTP-01 solver refused or failed an order.
 *
 * `dependency_missing` (424): the named dependency (`ACME CA (<directory>)`,
 * `DNS-01`, `HTTP-01 challenge handler`, `HTTP-01 challenge reachability`, …)
 * is unavailable or the order was refused. The order row persists the same
 * code/dependency/detail and the manual path for an operator; no certificate
 * was fabricated and no private key is ever included in the detail.
 */
export class AcmeHttp01Refused extends domainError(
    'AcmeHttp01Refused',
    'dependency_missing'
)<{
    readonly orderId: string
    readonly code: string
    readonly dependency: string
    readonly detail: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `ACME HTTP-01 ${this.code}: ${this.detail} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'acme_http01_refused',
            refusalCode: this.code,
            dependency: this.dependency,
            manualPath: this.manualPath,
            orderId: this.orderId,
            detail: this.detail,
        }
    }
}
