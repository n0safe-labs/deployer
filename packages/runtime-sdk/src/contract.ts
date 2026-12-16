import { oc } from '@orpc/contract'

import {
    runtimeAccessLogRouterContract,
    runtimeConfigContract,
    runtimeDatabasesContract,
    runtimeDiscoveryContract,
    runtimeEventsContract,
    runtimeFlagsContract,
    runtimeHealthContract,
    runtimeJobsContract,
    runtimeLogsContract,
    runtimeMetaContract,
    runtimeMetricsContract,
    runtimePeerContract,
    runtimeProcessesContract,
    runtimeSchedulesContract,
    runtimeSecretsContract,
    runtimeStorageContract,
    runtimeUsageContract,
} from '@deployer/runtime-app-contracts'

import type { AnySchema, ProcedureContract } from '@orpc/contract'

type ContractErrorMap = {
    INVALID_ARGUMENT: { message?: string }
    UNAUTHENTICATED: { message?: string }
    PERMISSION_DENIED: { message?: string }
    NOT_FOUND: { message?: string }
    CONFLICT: { message?: string }
    FAILED_PRECONDITION: { message?: string }
    RESOURCE_EXHAUSTED: { message?: string }
    UNAVAILABLE: { message?: string }
    DEADLINE_EXCEEDED: { message?: string }
    INTERNAL: { message?: string }
    ABORTED: { message?: string }
}

type AnyContractProcedure = ProcedureContract<
    AnySchema,
    AnySchema,
    ContractErrorMap
>

/**
 * The SDK's one composition of the runtime contract.
 *
 * The node agent serves this router under `/api`, and every procedure already
 * carries its own `/v1/...` path, so neither this composition nor the client
 * adds a path segment. There is deliberately no second, hand-written list of
 * procedures: `RuntimeContractClient` in `public-types.ts` is the published
 * typed surface, and the fake agent implements these exact contract objects.
 *
 * The exported type is deliberately structural (`AnyContractProcedure`) so the
 * declaration emitted for this file never imports the private runtime-app
 * contracts package; only the bundled runtime value depends on it.
 */
export type RuntimeAppContract = {
    meta: {
        info: AnyContractProcedure
        whoami: AnyContractProcedure
        deployment: AnyContractProcedure
    }
    discovery: {
        resolve: AnyContractProcedure
        list: AnyContractProcedure
        wait: AnyContractProcedure
    }
    config: {
        get: AnyContractProcedure
        watch: AnyContractProcedure
    }
    flags: {
        snapshot: AnyContractProcedure
        evaluate: AnyContractProcedure
        watch: AnyContractProcedure
    }
    logs: {
        query: AnyContractProcedure
        stream: AnyContractProcedure
        emit: AnyContractProcedure
        history: AnyContractProcedure
        historyStream: AnyContractProcedure
    }
    metrics: {
        catalog: AnyContractProcedure
        series: AnyContractProcedure
        scrape: AnyContractProcedure
    }
    usage: { get: AnyContractProcedure }
    health: {
        get: AnyContractProcedure
        report: AnyContractProcedure
    }
    storage: {
        volumes: AnyContractProcedure
        presignGet: AnyContractProcedure
        presignPut: AnyContractProcedure
        credentialRedeem: AnyContractProcedure
    }
    databases: {
        list: AnyContractProcedure
        connectionHelper: AnyContractProcedure
        rotateCredentials: AnyContractProcedure
        branches: {
            list: AnyContractProcedure
            create: AnyContractProcedure
            delete: AnyContractProcedure
        }
    }
    secrets: {
        list: AnyContractProcedure
        read: AnyContractProcedure
        rotate: AnyContractProcedure
    }
    processes: {
        list: AnyContractProcedure
        get: AnyContractProcedure
        create: AnyContractProcedure
        stop: AnyContractProcedure
        restart: AnyContractProcedure
        logs: AnyContractProcedure
        exec: AnyContractProcedure
        tasks: {
            run: AnyContractProcedure
            get: AnyContractProcedure
        }
    }
    jobs: {
        list: AnyContractProcedure
        get: AnyContractProcedure
        create: AnyContractProcedure
        await: AnyContractProcedure
        cancel: AnyContractProcedure
    }
    schedules: {
        list: AnyContractProcedure
        get: AnyContractProcedure
        create: AnyContractProcedure
        update: AnyContractProcedure
        delete: AnyContractProcedure
        pause: AnyContractProcedure
        resume: AnyContractProcedure
        runNow: AnyContractProcedure
        runs: AnyContractProcedure
        getRun: AnyContractProcedure
    }
    events: {
        publish: AnyContractProcedure
        lifecycle: AnyContractProcedure
    }
    peer: {
        assertion: AnyContractProcedure
        verify: AnyContractProcedure
    }
    accessLog: { query: AnyContractProcedure }
}

export const runtimeAppContract = oc.router({
    meta: runtimeMetaContract,
    discovery: runtimeDiscoveryContract,
    config: runtimeConfigContract,
    flags: runtimeFlagsContract,
    logs: runtimeLogsContract,
    metrics: runtimeMetricsContract,
    usage: runtimeUsageContract,
    health: runtimeHealthContract,
    storage: runtimeStorageContract,
    databases: runtimeDatabasesContract,
    secrets: runtimeSecretsContract,
    processes: runtimeProcessesContract,
    jobs: runtimeJobsContract,
    schedules: runtimeSchedulesContract,
    events: runtimeEventsContract,
    peer: runtimePeerContract,
    accessLog: runtimeAccessLogRouterContract,
}) as unknown as RuntimeAppContract
