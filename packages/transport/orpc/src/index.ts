// Re-export all builder functionality
export * from '@deployer/orpc-utils/builder/index'

// Re-export filter operators used by entity schemas
export {
    ALL_FILTER_OPERATORS,
    type FilterOperator,
} from '@deployer/orpc-utils/operations/base/utils/index'

// Re-export standard operations (unified entry point)
export {
    standard,
    ZodStandardOperations,
    zodStandard,
    createZodStandardOperations,
    BaseStandardOperations,
    ListOperationBuilder,
    createListConfig,
    createFilterConfig,
    createPaginationConfigSchema,
    createSortingConfigSchema,
    type ZodEntitySchema,
    type ZodEntityOperationOptions,
    type EntityOperationOptions,
    type ListOperationOptions,
    type ListPlainOptions,
    type BuilderFilterField,
    mergeFilters,
    mapScreenFilters,
    type FilterNode,
    type ScreenFilterMapping,
    type ScreenFilterResult,
} from '@deployer/orpc-utils/standard/index'

export type { FilteringSchemaOutput } from '@deployer/orpc-utils/operations/zod/utils/index'

// Explicitly re-export the standard module's ComputeInputSchema/ComputeOutputSchema
// (overrides the query module's version which uses flattened filter fields)
export type {
    ComputeInputSchema,
    ComputeOutputSchema,
} from '@deployer/orpc-utils/operations/zod/utils/query-builder'

// Convenience re-exports for most common use cases
export {
    RouteBuilder,
    route,
} from '@deployer/orpc-utils/builder/core/route-builder'
export type {
    InferInputSchema,
    InferOutputSchema,
    AnyContractBuilder,
    AnyContractProcedureOrBuilder,
} from '@deployer/orpc-utils/types/type-helpers'
export {
    observable,
    getObservableSchemaDetails,
    OBSERVABLE_DETAILS_SYMBOL,
    type Observable,
    type ObservableObserver,
    type ObservableSubscription,
    type ObservableSchemaDetails,
} from '@deployer/orpc-utils/utils/observable/contract'
export {
    createDirectObservable,
    createEventIteratorFrame,
    isEventIteratorFrame,
    serializeEventIteratorFrame,
    deserializeEventIteratorFrame,
    deconstructObservableToEventIterator,
    reconstructObservableFromEventIterator,
    type DirectObservable,
    type DirectObserver,
    type DirectSubscription,
    type EventIteratorFrame,
    type EventIteratorFrameKind,
    type EventIteratorProtocolVersion,
    type EventSerializer,
    type EventDeserializer,
} from '@deployer/orpc-utils/observable/event-iterator'
export { ObservableLinkPlugin } from '@deployer/orpc-utils/utils/observable/link-plugin'
export { StreamLinkPlugin } from './observable/stream-link-plugin'
export {
    STREAM_DETAILS_SYMBOL,
    getStreamSchemaDetails,
    streamFromAsyncIterable,
    streamFromObservable,
    streamed,
    type StreamSchemaDetails,
} from './observable/stream'
export {
    contractPlugin,
    type ContractTransform,
    type LinkCallArgs,
    type LinkPluginShape,
} from './observable/contract-plugin'
export { withLinkPlugins } from './observable/link-plugins'
export {
    isStreamedProcedure,
    streamLinkPlugin,
    streamTransform,
} from './observable/stream-plugin'
export {
    createObservableQueryUtils,
    type ObservableQueryMode,
    type ObservablePipeTransform,
    type StreamedObservableOptionsConfig,
    type LiveObservableOptionsConfig,
    type ObservableProcedureQueryUtils,
    type ObservableQueryUtils,
} from '@deployer/orpc-utils/observable/tanstack-query'

// Re-export RxJS primitives to avoid requiring direct app-level rxjs installs.
export {
    Observable as RxObservable,
    Subscription as RxSubscription,
    debounceTime,
} from 'rxjs'

// Re-export shared ORPC mesh error definitions (single source of truth
// for the contract + the HTTP exception filter).
export {
    MESH_ERROR_CODES,
    MESH_ERROR_HTTP_STATUS,
    MESH_ERROR_ORPC_CODE,
    meshDomainErrorContracts,
    meshDomainErrorPayload,
    meshDomainErrorPayloadSchema,
    meshErrorActions,
    meshErrorResponseSchema,
    type MeshDomainErrorPayload,
    type MeshErrorCode,
    type MeshErrorResponse,
} from '@deployer/orpc-utils/mesh-errors'

// Re-export the generic product-domain error definitions (non-mesh) so
// every contract that can throw a domain error can declare typed errors.
export {
    domainErrorOptions,
    STANDARD_DOMAIN_ERROR_DEFS,
    STANDARD_DOMAIN_HTTP_STATUS,
    STANDARD_DOMAIN_ORPC_CODE,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
    standardErrorActions,
    standardErrorOptions,
    type StandardDomainErrorPayload,
} from '@deployer/orpc-utils/standard-errors'
