import { domainError } from '@n0safe-labs/effect-core'

import type { EngineBrokerRefusalCode } from '@deployer/runtime-contracts/modules/engine-broker'

export const ENGINE_BROKER_CLIENT_DEPENDENCY = 'engine-broker'
export const ENGINE_BROKER_CLIENT_SOCKET_ENV = 'NODE_AGENT_ENGINE_BROKER_SOCKET'
export const ENGINE_BROKER_CLIENT_MANUAL_PATH =
    'Mount the engine-broker socket volume and set NODE_AGENT_ENGINE_BROKER_SOCKET (or configure socketPath on EngineBrokerClient)'

export type EngineBrokerClientErrorCode =
    | 'not_configured'
    | 'unreachable'
    | 'invalid_response'
    | 'invalid_request'
    | EngineBrokerRefusalCode

/** Typed refusal from the runtime engine-broker client. Never falls back to docker.sock. */
export class EngineBrokerClientError extends domainError(
    'EngineBrokerClientError',
    'dependency_missing'
)<{
    readonly code: EngineBrokerClientErrorCode
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
    readonly retryable: boolean
}>() {
    override publicMessage() {
        return this.reason
    }

    override publicData() {
        return {
            code: this.code,
            dependency: this.dependency,
            manualPath: this.manualPath,
            retryable: this.retryable,
        }
    }
}
