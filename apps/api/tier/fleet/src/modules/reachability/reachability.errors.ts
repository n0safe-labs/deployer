import { domainError } from '@n0safe-labs/effect-core'

/**
 * This node's agent was asked for something it does not offer.
 *
 * `dependency_missing` (424): the member is still in the mesh, nothing was changed, and a caller can tell this apart
 * from a refused input.
 */
export class NodeAgentUnsupported extends domainError(
    'NodeAgentUnsupported',
    'dependency_missing'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/**
 * Certificate issuance was refused before or during the ACME/DNS-01 flow.
 *
 * `dependency_missing` (424): the dependency named in `dependency` is missing or unusable, the attempt row records
 * the same code/detail, and no certificate was fabricated.
 */
export class CertificateIssuanceRefused extends domainError(
    'CertificateIssuanceRefused',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly detail: string
    readonly attemptId: string
}>() {
    override publicMessage() {
        return `Certificate issuance refused (${this.code}): ${this.detail} [dependency: ${this.dependency}]`
    }
}
