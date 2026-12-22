import { domainError } from '@n0safe-labs/effect-core'

import type {
    EngineBrokerCapability,
    EngineBrokerRefusal,
    EngineBrokerRefusalCode,
} from '@deployer/node-agent-contracts/node/engine-broker'

export const ENGINE_BROKER_DEPENDENCY = 'engine-broker'
export const ENGINE_BROKER_GRANT_DEPENDENCY = 'engine-broker-grant'
export const ENGINE_BROKER_STORE_DEPENDENCY = 'engine-broker-store'
export const ENGINE_BROKER_ENGINE_DEPENDENCY = 'docker-engine'

export const ENGINE_BROKER_REQUEST_MANUAL_PATH =
    'Use an allowlisted engine-broker capability/verb request with bounded parameters'
export const ENGINE_BROKER_GRANT_MANUAL_PATH =
    'Operator → Engine broker → grants (grant the caller capability in the node engine-broker store)'
export const ENGINE_BROKER_STORE_MANUAL_PATH =
    'Operator → Node agent → local engine broker store (verify the node agent data directory)'
export const ENGINE_BROKER_ENGINE_MANUAL_PATH =
    'Operator → Node agent → Docker engine (verify the engine broker Docker socket and daemon)'
export const ENGINE_BROKER_NOT_CONFIGURED_MANUAL_PATH =
    'Mount the engine-broker socket volume and set NODE_AGENT_ENGINE_BROKER_SOCKET (or configure the engine broker on the admin door)'

export class EngineBrokerCapabilityDeniedError extends domainError(
    'EngineBrokerCapabilityDeniedError',
    'forbidden'
)<{
    readonly callerId: string
    readonly capability: EngineBrokerCapability
    readonly verb: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `Caller '${this.callerId}' is not granted capability '${this.capability}'`
    }
}

export class EngineBrokerUnsupportedVerbError extends domainError(
    'EngineBrokerUnsupportedVerbError',
    'validation'
)<{
    readonly verb: string
    readonly capability: string
    readonly reason: 'unknown_verb' | 'unsupported_verb'
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return this.reason === 'unknown_verb'
            ? `Unknown engine broker verb '${this.verb}'`
            : `Verb '${this.verb}' is not supported for capability '${this.capability}'`
    }
}

export class EngineBrokerInvalidRequestError extends domainError(
    'EngineBrokerInvalidRequestError',
    'validation'
)<{
    readonly capability: string
    readonly verb: string
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class EngineBrokerStoreUnavailableError extends domainError(
    'EngineBrokerStoreUnavailableError',
    'dependency_missing'
)<{
    readonly operation: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `The engine broker store is unavailable during ${this.operation}`
    }
}

export class EngineBrokerNotConfiguredError extends domainError(
    'EngineBrokerNotConfiguredError',
    'dependency_missing'
)<{
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export class EngineBrokerEngineUnavailableError extends domainError(
    'EngineBrokerEngineUnavailableError',
    'bad_gateway'
)<{
    readonly reason: string
    readonly dependency: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

export type EngineBrokerError =
    | EngineBrokerCapabilityDeniedError
    | EngineBrokerUnsupportedVerbError
    | EngineBrokerInvalidRequestError
    | EngineBrokerStoreUnavailableError
    | EngineBrokerNotConfiguredError
    | EngineBrokerEngineUnavailableError

type RefusalDetails = {
    readonly code: EngineBrokerRefusalCode
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
    readonly retryable: boolean
}

function refusal(details: RefusalDetails): EngineBrokerRefusal {
    return {
        ok: false,
        code: details.code,
        dependency: details.dependency,
        manualPath: details.manualPath,
        message: details.message.slice(0, 512),
        retryable: details.retryable,
    }
}

/** Convert one typed broker failure into the wire refusal the admin contract returns. */
export function toEngineBrokerRefusal(
    error: EngineBrokerError
): EngineBrokerRefusal {
    if (error instanceof EngineBrokerCapabilityDeniedError) {
        return refusal({
            code: 'capability_denied',
            dependency: error.dependency,
            manualPath: error.manualPath,
            message: error.publicMessage(),
            retryable: false,
        })
    }
    if (error instanceof EngineBrokerUnsupportedVerbError) {
        return refusal({
            code: error.reason,
            dependency: error.dependency,
            manualPath: error.manualPath,
            message: error.publicMessage(),
            retryable: false,
        })
    }
    if (error instanceof EngineBrokerInvalidRequestError) {
        return refusal({
            code: 'invalid_request',
            dependency: error.dependency,
            manualPath: error.manualPath,
            message: error.publicMessage(),
            retryable: false,
        })
    }
    if (error instanceof EngineBrokerStoreUnavailableError) {
        return refusal({
            code: 'store_unavailable',
            dependency: error.dependency,
            manualPath: error.manualPath,
            message: error.publicMessage(),
            retryable: true,
        })
    }
    if (error instanceof EngineBrokerNotConfiguredError) {
        return refusal({
            code: 'broker_not_configured',
            dependency: error.dependency,
            manualPath: error.manualPath,
            message: error.publicMessage(),
            retryable: false,
        })
    }
    return refusal({
        code: 'engine_unavailable',
        dependency: error.dependency,
        manualPath: error.manualPath,
        message: error.publicMessage(),
        retryable: true,
    })
}
