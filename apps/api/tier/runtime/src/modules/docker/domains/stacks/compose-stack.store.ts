import { Context, Effect } from 'effect'

import type {
    ComposeStack,
    ComposeStackList,
    ComposeStackListQuery,
    ComposeStackOperation,
    ComposeStackServiceResult,
    ComposeStackSourceKind,
    ComposeStackStatus,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import type {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'

export type ComposeStackStoreRequirements = RuntimeDb | RuntimeDatabasePort

export type ComposeStackInsert = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly environment: string
    readonly name: string
    readonly origin: 'managed' | 'adopted'
    readonly composePath: string
    readonly composeContent: string
    readonly composeHash: string
    readonly deployedHash: string | null
    readonly profiles: readonly string[]
    readonly envRefs: readonly string[]
    readonly sourceKind: ComposeStackSourceKind
    readonly sourceProvider: string | null
    readonly sourceConnectionId: string | null
    readonly sourceRepository: string | null
    readonly sourceBranch: string | null
    readonly sourcePath: string | null
    readonly sourceCommit: string | null
    readonly status: ComposeStackStatus
    readonly lastOperationId: string | null
    readonly lastError: string | null
    readonly createdBy: string
    readonly updatedBy: string
}

export type ComposeStackPatch = {
    readonly name?: string
    readonly composePath?: string
    readonly composeContent?: string
    readonly composeHash?: string
    readonly deployedHash?: string | null
    readonly profiles?: readonly string[]
    readonly envRefs?: readonly string[]
    readonly sourceProvider?: string | null
    readonly sourceConnectionId?: string | null
    readonly sourceRepository?: string | null
    readonly sourceBranch?: string | null
    readonly sourcePath?: string | null
    readonly sourceCommit?: string | null
    readonly status?: ComposeStackStatus
    readonly lastOperationId?: string | null
    readonly lastError?: string | null
    readonly updatedBy: string
}

export type ComposeStackOperationInsert = {
    readonly id: string
    readonly stackId: string
    readonly organizationId: string
    readonly action: ComposeStackOperation['action']
    readonly status: ComposeStackOperation['status']
    readonly idempotencyKey: string | null
    readonly requestFingerprint?: string | null
    readonly actorId: string
    readonly actorLabel: string
    readonly serviceResults?: Readonly<
        Record<string, ComposeStackServiceResult>
    >
    readonly errorCode?: string | null
    readonly errorMessage?: string | null
    readonly logExcerpt?: string | null
    readonly startedAt?: string | null
    readonly finishedAt?: string | null
}

export type ComposeStackOperationPatch = {
    readonly status?: ComposeStackOperation['status']
    readonly serviceResults?: Readonly<
        Record<string, ComposeStackServiceResult>
    >
    readonly errorCode?: string | null
    readonly errorMessage?: string | null
    readonly logExcerpt?: string | null
    readonly finishedAt?: string | null
}

export type ComposeStackStoreShape = {
    readonly list: (
        organizationId: string,
        query: ComposeStackListQuery
    ) => Effect.Effect<
        ComposeStackList,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly get: (
        organizationId: string,
        stackId: string
    ) => Effect.Effect<
        ComposeStack | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly findByName: (
        organizationId: string,
        projectId: string,
        environment: string,
        name: string
    ) => Effect.Effect<
        ComposeStack | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly insertStack: (
        input: ComposeStackInsert
    ) => Effect.Effect<
        ComposeStack,
        RuntimeConflict | RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly updateStack: (
        organizationId: string,
        stackId: string,
        expectedRowVersion: number,
        patch: ComposeStackPatch
    ) => Effect.Effect<
        ComposeStack | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly getOperation: (
        organizationId: string,
        operationId: string
    ) => Effect.Effect<
        ComposeStackOperation | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly findOperationByKey: (
        organizationId: string,
        stackId: string,
        idempotencyKey: string
    ) => Effect.Effect<
        ComposeStackOperation | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly findActiveOperation: (
        organizationId: string,
        stackId: string
    ) => Effect.Effect<
        ComposeStackOperation | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly getOperationFingerprint: (
        organizationId: string,
        operationId: string
    ) => Effect.Effect<
        string | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly listOperations: (
        organizationId: string,
        stackId: string,
        limit: number
    ) => Effect.Effect<
        ComposeStackOperation[],
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly insertOperation: (
        input: ComposeStackOperationInsert
    ) => Effect.Effect<
        ComposeStackOperation,
        RuntimeConflict | RuntimeInvalid,
        ComposeStackStoreRequirements
    >
    readonly updateOperation: (
        organizationId: string,
        operationId: string,
        patch: ComposeStackOperationPatch
    ) => Effect.Effect<
        ComposeStackOperation | null,
        RuntimeInvalid,
        ComposeStackStoreRequirements
    >
}

/**
 * Tenant-scoped persistence port for compose stacks and their operation ledger.
 * Every method names `organizationId` explicitly; live SQL also filters on it.
 */
export class ComposeStackStore extends Context.Service<
    ComposeStackStore,
    ComposeStackStoreShape
>()('runtime/ComposeStackStore') {}
