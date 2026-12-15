import { randomUUID } from 'node:crypto'

import { Context, Effect, Stream } from 'effect'

import type {
    CoreEventStreamDefinition,
    CoreSyncedEventEnvelope,
} from '@deployer/contracts-entities'
import type { EventContracts, EventInput, EventOutput } from '@deployer/events'
import type { CoreEventStreamListInput } from '@deployer/fleet-contracts'

import {
    CoreEventCollectionFailed,
    CoreEventNamespaceMisconfigured,
    CoreEventNamespaceUnregistered,
    CoreEventStreamFiltersInvalid,
    CoreEventStreamInactive,
    CoreEventStreamNotFound,
} from '../events.errors'

import type { StorageFailure } from '../../database/storage'
import type { CoreEventStreamPoolServiceShape } from '../base/index'
import type { BaseEventService } from '../base/index'
import type { CoreEventStreamRepositoryShape } from '../repositories/core-event-stream.repository'

export type CoreEventAdapterEvent = {
    eventName: string
    payload: unknown
    replayed?: boolean
    emittedAt?: string
}

export type CoreEventAdapterInput = {
    definition: CoreEventStreamDefinition
    replay: boolean
    replayLimit: number
}

export type CoreEventNamespaceAdapter = (
    input: CoreEventAdapterInput
) => Stream.Stream<CoreEventAdapterEvent>

type ContractsOf<TService extends BaseEventService> =
    TService extends BaseEventService<infer TContracts extends EventContracts>
        ? TContracts
        : never

type EventNamesOf<TService extends BaseEventService> = Extract<
    keyof ContractsOf<TService>,
    string
>

type EnvelopeForEvent<TName extends string, TPayload> = Omit<
    CoreSyncedEventEnvelope,
    'eventName' | 'payload'
> & {
    eventName: TName
    payload: TPayload
}

export type ServiceEventEnvelope<TService extends BaseEventService> = {
    [K in EventNamesOf<TService>]: EnvelopeForEvent<
        K,
        EventOutput<ContractsOf<TService>[K]>
    >
}[EventNamesOf<TService>]

export type NamespaceEventSubscription<
    TService extends BaseEventService,
    K extends EventNamesOf<TService> = EventNamesOf<TService>,
> = {
    eventName: K
    input: EventInput<ContractsOf<TService>[K]>
    mapEventName?: string | ((eventName: K) => string)
    mapPayload?: (payload: EventOutput<ContractsOf<TService>[K]>) => unknown
}

export type RegisterNamespaceEventServiceOptions<
    TService extends BaseEventService,
> = {
    resolveSubscriptions?: (
        definition: CoreEventStreamDefinition
    ) => NamespaceEventSubscription<TService>[] | CoreEventStreamFiltersInvalid
}

type SelectedServiceEnvelope<
    TService extends BaseEventService,
    K extends EventNamesOf<TService>,
> = EnvelopeForEvent<K, EventOutput<ContractsOf<TService>[K]>> & {
    input: EventInput<ContractsOf<TService>[K]>
}

type AnyServiceSelection<TService extends BaseEventService> = {
    [K in EventNamesOf<TService>]: ServiceSelectionInput<TService, K>
}[EventNamesOf<TService>]

type AliasForService<
    TService extends BaseEventService,
    TAlias extends string | undefined,
> = TAlias extends string ? TAlias : TService['namespace']

type ServiceSelectionInput<
    TService extends BaseEventService,
    K extends EventNamesOf<TService>,
> = {
    eventName: K
    input?: EventInput<ContractsOf<TService>[K]>
    mapEventName?: string | ((eventName: K) => string)
    mapPayload?: (payload: EventOutput<ContractsOf<TService>[K]>) => unknown
}

export type ServiceQuerySelectInput<
    TService extends BaseEventService,
    K extends EventNamesOf<TService>,
    TAlias extends string | undefined = undefined,
> = {
    alias?: TAlias
    service: TService
    eventName: K
    input?: EventInput<ContractsOf<TService>[K]>
    mapEventName?: string | ((eventName: K) => string)
    mapPayload?: (payload: EventOutput<ContractsOf<TService>[K]>) => unknown
}

export type ServiceQuerySelectManyInput<
    TService extends BaseEventService,
    TSelections extends readonly AnyServiceSelection<TService>[],
    TAlias extends string | undefined = undefined,
> = {
    alias?: TAlias
    service: TService
    selections: TSelections
}

type ServiceQuerySourceInternal = {
    alias: string
    stream$: Stream.Stream<CoreSyncedEventEnvelope>
}

export class CoreEventServiceQueryBuilder<TRow extends CoreEventQueryRow> {
    private stream$: Stream.Stream<TRow>

    constructor(private readonly fromSource: ServiceQuerySourceInternal) {
        this.stream$ = this.fromSource.stream$.pipe(
            Stream.map(
                (event) =>
                    ({
                        [this.fromSource.alias]: event,
                    }) as TRow
            )
        )
    }

    join<
        TService extends BaseEventService,
        K extends EventNamesOf<TService>,
        TAlias extends string | undefined,
    >(
        input: ServiceQuerySelectInput<TService, K, TAlias> & {
            type?: CoreEventQueryJoinType
            on: (
                row: TRow,
                right: SelectedServiceEnvelope<TService, K>
            ) => boolean
        }
    ): CoreEventServiceQueryBuilder<
        TRow &
            Record<
                AliasForService<TService, TAlias>,
                SelectedServiceEnvelope<TService, K> | null
            >
    > {
        const alias = (input.alias ??
            input.service.namespace) as AliasForService<TService, TAlias>
        const right$ = selectedServiceObservable(
            input.service,
            input.eventName,
            input.input,
            input.mapEventName,
            input.mapPayload
        )

        // A left join seeds the right side with `null`, so the first left emission already joins.
        const rightWithLeftSeed$: Stream.Stream<SelectedServiceEnvelope<
            TService,
            K
        > | null> =
            input.type === 'left'
                ? Stream.concat(Stream.succeed(null), right$)
                : right$

        // `zipLatest` is the `combineLatest` equivalent: every emission from either side pairs with the
        // other side's most recent value.
        type JoinedRow = TRow &
            Record<
                AliasForService<TService, TAlias>,
                SelectedServiceEnvelope<TService, K> | null
            >

        const next$: Stream.Stream<JoinedRow> = Stream.zipLatest(
            this.stream$,
            rightWithLeftSeed$
        ).pipe(
            Stream.map(([row, right]): JoinedRow | null => {
                if (right === null) {
                    return { ...row, [alias]: null }
                }
                return input.on(row, right) ? { ...row, [alias]: right } : null
            }),
            Stream.filter((joined): joined is JoinedRow => joined !== null)
        )

        const builder =
            this as unknown as CoreEventServiceQueryBuilder<JoinedRow>
        builder.stream$ = next$
        return builder
    }

    whereFuzzy(query: string): this {
        return this.whereFuzzyBy(query, [
            'namespace',
            'eventName',
            'payload',
            'input',
        ])
    }

    where(predicate: (row: TRow) => boolean): this {
        return this.filterRow(predicate)
    }

    filterRow(predicate: (row: TRow) => boolean): this {
        this.stream$ = this.stream$.pipe(Stream.filter(predicate))
        return this
    }

    mapRow<TNext extends CoreEventQueryRow>(
        mapper: (row: TRow) => TNext
    ): CoreEventServiceQueryBuilder<TNext> {
        const builder = this as unknown as CoreEventServiceQueryBuilder<TNext>
        builder.stream$ = this.stream$.pipe(Stream.map(mapper))
        return builder
    }

    tapRow(effect: (row: TRow) => void): this {
        this.stream$ = this.stream$.pipe(
            Stream.tap((row) =>
                Effect.sync(() => {
                    effect(row)
                })
            )
        )
        return this
    }

    whereInputFuzzy(query: string): this {
        return this.whereFuzzyBy(query, ['input'])
    }

    wherePayloadFuzzy(query: string): this {
        return this.whereFuzzyBy(query, ['payload'])
    }

    whereEventNameFuzzy(query: string): this {
        return this.whereFuzzyBy(query, ['eventName'])
    }

    whereNamespaceFuzzy(query: string): this {
        return this.whereFuzzyBy(query, ['namespace'])
    }

    whereInput(
        predicate: (
            input: InputInRow<TRow>,
            envelope: EnvelopeInRow<TRow>
        ) => boolean
    ): this {
        this.stream$ = this.stream$.pipe(
            Stream.filter((row) =>
                this.rowEnvelopes(row).some((envelope) => {
                    if (!hasInputValue(envelope)) {
                        return false
                    }
                    return predicate(
                        envelope.input as InputInRow<TRow>,
                        envelope
                    )
                })
            )
        )
        return this
    }

    wherePayload(
        predicate: (
            payload: PayloadInRow<TRow>,
            envelope: EnvelopeInRow<TRow>
        ) => boolean
    ): this {
        this.stream$ = this.stream$.pipe(
            Stream.filter((row) =>
                this.rowEnvelopes(row).some((envelope) =>
                    predicate(envelope.payload, envelope)
                )
            )
        )
        return this
    }

    whereEventName(
        predicate: (
            eventName: EventNameInRow<TRow>,
            envelope: EnvelopeInRow<TRow>
        ) => boolean
    ): this {
        this.stream$ = this.stream$.pipe(
            Stream.filter((row) =>
                this.rowEnvelopes(row).some((envelope) =>
                    predicate(envelope.eventName, envelope)
                )
            )
        )
        return this
    }

    whereNamespace(
        predicate: (
            namespace: NamespaceInRow<TRow>,
            envelope: EnvelopeInRow<TRow>
        ) => boolean
    ): this {
        this.stream$ = this.stream$.pipe(
            Stream.filter((row) =>
                this.rowEnvelopes(row).some((envelope) =>
                    predicate(envelope.namespace, envelope)
                )
            )
        )
        return this
    }

    private whereFuzzyBy(query: string, fields: FuzzyField[]): this {
        const normalized = query.trim().toLowerCase()
        if (!normalized) {
            return this
        }

        this.stream$ = this.stream$.pipe(
            Stream.filter((row) =>
                buildFuzzyHaystack(row, fields).includes(normalized)
            )
        )
        return this
    }

    private rowEnvelopes(row: TRow): EnvelopeInRow<TRow>[] {
        return Object.values(row).filter(
            (value): value is EnvelopeInRow<TRow> => value !== null
        )
    }

    execute(): Stream.Stream<TRow> {
        return this.stream$
    }
}

type FluentSelectOptions<
    TService extends BaseEventService,
    K extends EventNamesOf<TService>,
> = {
    mapEventName?: string | ((eventName: string) => string)
    mapPayload?: (payload: EventOutput<ContractsOf<TService>[K]>) => unknown
}

export type CoreEventQueryJoinType = 'inner' | 'left'

export type CoreEventQueryNamespaceInput = {
    namespace: string
    alias?: string
    name?: string
    description?: string | null
    scope?: CoreEventStreamDefinition['scope']
    scopeId?: string | null
    filters?: Record<string, unknown> | null
    isActive?: boolean
    replayDefault?: boolean
    replayLimitDefault?: number
}

export type CoreEventQueryRow = Record<string, CoreSyncedEventEnvelope | null>

type EnvelopeInRow<TRow extends CoreEventQueryRow> = Exclude<
    TRow[keyof TRow],
    null
>
type InputInRow<TRow extends CoreEventQueryRow> =
    EnvelopeInRow<TRow> extends { input: infer TInput } ? TInput : never
type PayloadInRow<TRow extends CoreEventQueryRow> =
    EnvelopeInRow<TRow>['payload']
type EventNameInRow<TRow extends CoreEventQueryRow> =
    EnvelopeInRow<TRow>['eventName']
type NamespaceInRow<TRow extends CoreEventQueryRow> =
    EnvelopeInRow<TRow>['namespace']

export type CoreEventQueryJoinInput<
    TRow extends CoreEventQueryRow,
    TRight extends CoreSyncedEventEnvelope,
    TAlias extends string = string,
> = {
    alias?: TAlias
    type?: CoreEventQueryJoinType
    on: (row: TRow, right: TRight) => boolean
} & CoreEventQueryNamespaceInput

type CoreEventQueryJoinInternal = CoreEventQueryJoinInput<
    CoreEventQueryRow,
    CoreSyncedEventEnvelope
>

export class CoreEventSyncQueryBuilder<
    TRow extends CoreEventQueryRow = CoreEventQueryRow,
> {
    private readonly joins: CoreEventQueryJoinInternal[] = []
    private replayEnabled = true
    private replayLimitValue?: number

    constructor(
        private readonly service: CoreEventSyncServiceShape,
        private readonly fromSource: CoreEventQueryNamespaceInput
    ) {}

    join<
        TRight extends CoreSyncedEventEnvelope,
        TAlias extends string = string,
    >(input: CoreEventQueryJoinInput<TRow, TRight, TAlias>): this {
        this.joins.push(input as unknown as CoreEventQueryJoinInternal)
        return this
    }

    replay(value: boolean): this {
        this.replayEnabled = value
        return this
    }

    replayLimit(limit: number): this {
        this.replayLimitValue = limit
        return this
    }

    execute(): Stream.Stream<TRow> {
        return Stream.fromEffect(Effect.promise(() => this.resolveRows())).pipe(
            Stream.flatMap((rows) => Stream.fromIterable(rows))
        )
    }

    private async resolveRows(): Promise<TRow[]> {
        const fromAlias = this.fromSource.alias ?? this.fromSource.namespace
        const baseEvents = await Effect.runPromise(
            this.service.collectNamespaceEvents(
                this.fromSource,
                this.replayEnabled,
                this.replayLimitValue
            )
        )

        let rows: CoreEventQueryRow[] = baseEvents.map((event) => ({
            [fromAlias]: event,
        }))

        for (const join of this.joins) {
            const joinAlias = join.alias ?? join.namespace
            const rightEvents = await Effect.runPromise(
                this.service.collectNamespaceEvents(
                    join,
                    this.replayEnabled,
                    this.replayLimitValue
                )
            )

            const nextRows: CoreEventQueryRow[] = []

            for (const row of rows) {
                const matches = rightEvents.filter((right) =>
                    join.on(row, right)
                )

                if (matches.length === 0) {
                    if ((join.type ?? 'inner') === 'left') {
                        nextRows.push({
                            ...row,
                            [joinAlias]: null,
                        })
                    }
                    continue
                }

                for (const match of matches) {
                    nextRows.push({
                        ...row,
                        [joinAlias]: match,
                    })
                }
            }

            rows = nextRows
        }

        return rows as TRow[]
    }
}

export class CoreEventNamespaceBuilder<
    TService extends BaseEventService | null = null,
> {
    private adapter?: CoreEventNamespaceAdapter
    private eventService?: BaseEventService
    private resolver?: (
        definition: CoreEventStreamDefinition
    ) => NamespaceEventSubscription<BaseEventService>[]
    private staticSelections: NamespaceEventSubscription<BaseEventService>[] =
        []

    constructor(
        private readonly service: CoreEventSyncServiceShape,
        private readonly namespaceValue: string
    ) {}

    fromAdapter(adapter: CoreEventNamespaceAdapter): this {
        this.adapter = adapter
        return this
    }

    fromEventService<T extends BaseEventService>(eventService: T): this {
        this.eventService = eventService
        // Re-type the builder with the concrete event service so later
        // `.select(name, input)` is checked against the REAL contracts of that
        // service (previously the class generic stayed `null` → select's input
        // resolved to never and every typed selection failed to compile).
        return this
    }

    select<K extends EventNamesOf<NonNullable<TService>>>(
        this: CoreEventNamespaceBuilder<NonNullable<TService>>,
        eventName: K,
        input: EventInput<ContractsOf<NonNullable<TService>>[K]>,
        options?: FluentSelectOptions<NonNullable<TService>, K>
    ): CoreEventNamespaceBuilder<NonNullable<TService>> {
        this.staticSelections.push({
            eventName,
            input,
            mapEventName: options?.mapEventName,
            mapPayload: options?.mapPayload,
        })
        return this
    }

    usingResolver<T extends BaseEventService>(
        this: CoreEventNamespaceBuilder<T>,
        resolver: (
            definition: CoreEventStreamDefinition
        ) => NamespaceEventSubscription<T>[]
    ): CoreEventNamespaceBuilder<T> {
        this.resolver = resolver as unknown as (
            definition: CoreEventStreamDefinition
        ) => NamespaceEventSubscription<BaseEventService>[]
        return this
    }

    register(): Effect.Effect<void, CoreEventNamespaceMisconfigured> {
        if (this.adapter) {
            this.service.registerNamespaceAdapter(
                this.namespaceValue,
                this.adapter
            )
            return Effect.void
        }

        if (!this.eventService) {
            return Effect.fail(
                new CoreEventNamespaceMisconfigured({
                    namespace: this.namespaceValue,
                })
            )
        }

        this.service.registerNamespaceEventService(
            this.namespaceValue,
            this.eventService,
            {
                resolveSubscriptions: (definition) => {
                    if (this.resolver) {
                        return this.resolver(definition)
                    }

                    if (this.staticSelections.length > 0) {
                        return this.staticSelections
                    }

                    return defaultSubscriptionsFromFilters(definition)
                },
            }
        )
        return Effect.void
    }
}

export type CoreEventSyncServiceShape = {
    /** Publishes a namespace on the core event bus through an adapter. */
    readonly registerNamespaceAdapter: (
        namespace: string,
        adapter: CoreEventNamespaceAdapter
    ) => void
    readonly namespace: (namespace: string) => CoreEventNamespaceBuilder
    /** Publishes a namespace served by a `BaseEventService`; a stream whose filters name no subscription errors with `CoreEventStreamFiltersInvalid`. */
    readonly registerNamespaceEventService: <TService extends BaseEventService>(
        namespace: string,
        eventService: TService,
        options?: RegisterNamespaceEventServiceOptions<TService>
    ) => void
    readonly query: (
        from: CoreEventQueryNamespaceInput
    ) => CoreEventSyncQueryBuilder
    readonly select: <
        TService extends BaseEventService,
        K extends EventNamesOf<TService>,
        TAlias extends string | undefined = undefined,
    >(
        input: ServiceQuerySelectInput<TService, K, TAlias>
    ) => CoreEventServiceQueryBuilder<
        Record<
            AliasForService<TService, TAlias>,
            SelectedServiceEnvelope<TService, K>
        >
    >
    readonly selectMany: <
        TService extends BaseEventService,
        TSelections extends readonly AnyServiceSelection<TService>[],
        TAlias extends string | undefined = undefined,
    >(
        input: ServiceQuerySelectManyInput<TService, TSelections, TAlias>
    ) => CoreEventServiceQueryBuilder<
        Record<
            AliasForService<TService, TAlias>,
            SelectedServiceEnvelope<TService, TSelections[number]['eventName']>
        >
    >
    readonly queryFromService: <
        TService extends BaseEventService,
        TAlias extends string,
    >(input: {
        namespace: string
        service: TService
        alias: TAlias
        name?: string
        description?: string | null
        scope?: CoreEventStreamDefinition['scope']
        scopeId?: string | null
        filters?: Record<string, unknown> | null
        isActive?: boolean
        replayDefault?: boolean
        replayLimitDefault?: number
    }) => CoreEventSyncQueryBuilder<
        Record<TAlias, ServiceEventEnvelope<TService>>
    >
    readonly listStreams: (
        input: CoreEventStreamListInput | undefined
    ) => ReturnType<CoreEventStreamRepositoryShape['findMany']>
    readonly getStreamById: (
        id: string
    ) => Effect.Effect<
        CoreEventStreamDefinition,
        StorageFailure | CoreEventStreamNotFound
    >
    /**
     * The live (pooled) or replayed stream of a definition. The transport is RxJS, so failures arrive on the observable's
     * error channel as the tagged errors (`CoreEventStreamNotFound`, `CoreEventStreamInactive`, `CoreEventNamespaceUnregistered`).
     */
    readonly streamSync: (input: {
        id: string
        replay: boolean
        replayLimit?: number
    }) => Stream.Stream<
        CoreSyncedEventEnvelope,
        | CoreEventStreamNotFound
        | CoreEventStreamInactive
        | CoreEventNamespaceUnregistered
        | CoreEventCollectionFailed
        | StorageFailure
    >
    /** Every event of a namespace, collected (a virtual definition: nothing is stored). */
    readonly collectNamespaceEvents: (
        source: CoreEventQueryNamespaceInput,
        replay: boolean,
        replayLimit?: number
    ) => Effect.Effect<
        CoreSyncedEventEnvelope[],
        CoreEventNamespaceUnregistered | CoreEventCollectionFailed
    >
}

const STREAM_DOMAIN = 'core-events-sync'

const toVirtualDefinition = (
    source: CoreEventQueryNamespaceInput
): CoreEventStreamDefinition => {
    const now = new Date().toISOString()
    return {
        id: randomUUID(),
        name: source.name ?? `${source.namespace}-query-stream`,
        namespace: source.namespace,
        description: source.description ?? null,
        isActive: source.isActive ?? true,
        scope: source.scope ?? 'global',
        scopeId: source.scopeId ?? null,
        filters: source.filters ?? null,
        replayDefault: source.replayDefault ?? true,
        replayLimitDefault: source.replayLimitDefault ?? 1,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
    }
}

const withEnvelope = (
    definition: CoreEventStreamDefinition,
    source: Stream.Stream<CoreEventAdapterEvent>
): Stream.Stream<CoreSyncedEventEnvelope> =>
    Stream.map(
        Stream.zipWithIndex(source),
        ([event, index]): CoreSyncedEventEnvelope => ({
            streamId: definition.id,
            namespace: definition.namespace,
            eventName: event.eventName,
            payload: event.payload,
            // Sequences are 1-based on the wire; `zipWithIndex` is 0-based.
            sequence: index + 1,
            replayed: event.replayed,
            emittedAt: event.emittedAt ?? new Date().toISOString(),
        })
    )

export class CoreEventSyncService extends Context.Service<
    CoreEventSyncService,
    CoreEventSyncServiceShape
>()('shared/CoreEventSyncService') {
    static readonly live = class CoreEventSyncServiceImpl implements CoreEventSyncServiceShape {
        private readonly namespaceAdapters = new Map<
            string,
            CoreEventNamespaceAdapter
        >()

        /** Both are constructor arguments: `streamSync` returns a Stream, whose channel cannot name them. */
        constructor(
            private readonly repository: CoreEventStreamRepositoryShape,
            private readonly streamPool: CoreEventStreamPoolServiceShape
        ) {}

        registerNamespaceAdapter(
            namespace: string,
            adapter: CoreEventNamespaceAdapter
        ): void {
            this.namespaceAdapters.set(namespace, adapter)
        }

        getStreamById(
            id: string
        ): ReturnType<CoreEventSyncServiceShape['getStreamById']> {
            return this.repository
                .findById(id)
                .pipe(
                    Effect.flatMap((definition) =>
                        definition === null
                            ? Effect.fail(new CoreEventStreamNotFound({ id }))
                            : Effect.succeed(definition)
                    )
                )
        }

        namespace(namespace: string): CoreEventNamespaceBuilder {
            return new CoreEventNamespaceBuilder(this, namespace)
        }

        registerNamespaceEventService<TService extends BaseEventService>(
            namespace: string,
            eventService: TService,
            options?: RegisterNamespaceEventServiceOptions<TService>
        ): void {
            const adapter: CoreEventNamespaceAdapter = ({ definition }) => {
                const subscriptions =
                    options?.resolveSubscriptions?.(definition) ??
                    defaultSubscriptionsFromFilters<TService>(definition)

                if (subscriptions instanceof CoreEventStreamFiltersInvalid)
                    // A filters error is a REGISTRATION mistake, not a subscriber-visible failure:
                    // surface it synchronously, as the Observable version did through `throwError`.
                    throw subscriptions
                if (subscriptions.length === 0) return Stream.empty

                const streams = subscriptions.map((selection) =>
                    eventService
                        .subscribe$(
                            selection.eventName,
                            selection.input as never
                        )
                        .pipe(
                            Stream.map((value) => {
                                const eventName =
                                    typeof selection.mapEventName === 'function'
                                        ? selection.mapEventName(
                                              selection.eventName
                                          )
                                        : (selection.mapEventName ??
                                          selection.eventName)

                                // The subscription is erased at this point (the builder accepts any service), so neither the
                                // handler's output nor the mapper's parameter carries a type. `never` is the one argument
                                // every parameter accepts; the payload leaves this seam as `unknown`.
                                const payload: unknown = selection.mapPayload
                                    ? selection.mapPayload(value as never)
                                    : value

                                return {
                                    eventName,
                                    payload,
                                    replayed: false,
                                    emittedAt: new Date().toISOString(),
                                } satisfies CoreEventAdapterEvent
                            })
                        )
                )

                return Stream.mergeAll(streams, { concurrency: 'unbounded' })
            }

            this.namespaceAdapters.set(namespace, adapter)
        }

        query(from: CoreEventQueryNamespaceInput): CoreEventSyncQueryBuilder {
            return new CoreEventSyncQueryBuilder(this, from)
        }

        select<
            TService extends BaseEventService,
            K extends EventNamesOf<TService>,
            TAlias extends string | undefined = undefined,
        >(
            input: ServiceQuerySelectInput<TService, K, TAlias>
        ): CoreEventServiceQueryBuilder<
            Record<
                AliasForService<TService, TAlias>,
                SelectedServiceEnvelope<TService, K>
            >
        > {
            const alias = (input.alias ??
                input.service.namespace) as AliasForService<
                typeof input.service,
                typeof input.alias
            >
            return new CoreEventServiceQueryBuilder({
                alias,
                stream$: selectedServiceObservable(
                    input.service,
                    input.eventName,
                    input.input,
                    input.mapEventName,
                    input.mapPayload
                ),
            }) as never
        }

        selectMany<
            TService extends BaseEventService,
            TSelections extends readonly AnyServiceSelection<TService>[],
            TAlias extends string | undefined = undefined,
        >(
            input: ServiceQuerySelectManyInput<TService, TSelections, TAlias>
        ): CoreEventServiceQueryBuilder<
            Record<
                AliasForService<TService, TAlias>,
                SelectedServiceEnvelope<
                    TService,
                    TSelections[number]['eventName']
                >
            >
        > {
            const alias = input.alias ?? input.service.namespace
            const sources = input.selections.map((selection) =>
                selectedServiceObservable(
                    input.service,
                    selection.eventName,
                    selection.input,
                    selection.mapEventName,
                    selection.mapPayload
                )
            )

            return new CoreEventServiceQueryBuilder({
                alias,
                stream$: Stream.mergeAll(sources, { concurrency: 'unbounded' }),
            }) as never
        }

        queryFromService<
            TService extends BaseEventService,
            TAlias extends string,
        >(input: {
            namespace: string
            service: TService
            alias: TAlias
            name?: string
            description?: string | null
            scope?: CoreEventStreamDefinition['scope']
            scopeId?: string | null
            filters?: Record<string, unknown> | null
            isActive?: boolean
            replayDefault?: boolean
            replayLimitDefault?: number
        }): CoreEventSyncQueryBuilder<
            Record<TAlias, ServiceEventEnvelope<TService>>
        > {
            const source: CoreEventQueryNamespaceInput = {
                namespace: input.namespace,
                alias: input.alias,
                name: input.name,
                description: input.description,
                scope: input.scope,
                scopeId: input.scopeId,
                filters: input.filters,
                isActive: input.isActive,
                replayDefault: input.replayDefault,
                replayLimitDefault: input.replayLimitDefault,
            }
            return new CoreEventSyncQueryBuilder(this, source) as never
        }

        listStreams(
            input: CoreEventStreamListInput | undefined
        ): ReturnType<CoreEventSyncServiceShape['listStreams']> {
            return this.repository.findMany(input)
        }

        /** The stream a stored definition describes: the live pooled one, or the replay. */
        private streamFor(
            definition: CoreEventStreamDefinition,
            input: { replay: boolean; replayLimit?: number }
        ): Stream.Stream<
            CoreSyncedEventEnvelope,
            | CoreEventStreamInactive
            | CoreEventNamespaceUnregistered
            | CoreEventCollectionFailed
        > {
            if (!definition.isActive)
                return Stream.fail(
                    new CoreEventStreamInactive({ id: definition.id })
                )

            const adapter = this.namespaceAdapters.get(definition.namespace)
            if (!adapter)
                return Stream.fail(
                    new CoreEventNamespaceUnregistered({
                        namespace: definition.namespace,
                    })
                )

            const replayLimit = input.replayLimit ?? 1
            const streamFactory = () =>
                withEnvelope(
                    definition,
                    adapter({
                        definition,
                        replay: input.replay,
                        replayLimit,
                    })
                )

            if (input.replay) return streamFactory()

            // The pool takes the widest channel because it cannot know the producer's; here the
            // producer is `withEnvelope`, whose only failures are the domain ones declared above.
            return this.streamPool.observePooledStream(
                `${STREAM_DOMAIN}:core-event-sync-live:${definition.id}`,
                streamFactory,
                {
                    onError: (error) =>
                        error instanceof Error ? error.message : String(error),
                }
            )
        }

        streamSync(input: {
            id: string
            replay: boolean
            replayLimit?: number
        }): ReturnType<CoreEventSyncServiceShape['streamSync']> {
            return Stream.fromEffect(this.getStreamById(input.id)).pipe(
                Stream.flatMap((definition) =>
                    this.streamFor(definition, input)
                )
            )
        }

        collectNamespaceEvents(
            source: CoreEventQueryNamespaceInput,
            replay: boolean,
            replayLimit?: number
        ): ReturnType<CoreEventSyncServiceShape['collectNamespaceEvents']> {
            return Effect.suspend(
                (): Effect.Effect<
                    CoreSyncedEventEnvelope[],
                    CoreEventNamespaceUnregistered | CoreEventCollectionFailed
                > => {
                    const adapter = this.namespaceAdapters.get(source.namespace)
                    if (!adapter)
                        return Effect.fail(
                            new CoreEventNamespaceUnregistered({
                                namespace: source.namespace,
                            })
                        )

                    const definition = toVirtualDefinition(source)
                    const stream = adapter({
                        definition,
                        replay,
                        replayLimit: replayLimit ?? 1,
                    })

                    return Stream.runCollect(
                        withEnvelope(definition, stream)
                    ).pipe(
                        Effect.mapError(
                            (cause) => new CoreEventCollectionFailed({ cause })
                        ),
                        // `runCollect` yields a Chunk; the shape promises an array.
                        Effect.map((chunk) => [...chunk])
                    )
                }
            )
        }
    }
}

function selectedServiceObservable<
    TService extends BaseEventService,
    K extends EventNamesOf<TService>,
>(
    service: TService,
    eventName: K,
    input: EventInput<ContractsOf<TService>[K]> | undefined,
    mapEventName?: string | ((eventName: K) => string),
    mapPayload?: (payload: EventOutput<ContractsOf<TService>[K]>) => unknown
): Stream.Stream<SelectedServiceEnvelope<TService, K>> {
    type SelectedSourceValue = {
        input: EventInput<ContractsOf<TService>[K]>
        output: EventOutput<ContractsOf<TService>[K]>
    }

    const source$: Stream.Stream<SelectedSourceValue> =
        input === undefined
            ? service.subscribeAny$(eventName).pipe(
                  Stream.map(
                      (value: SelectedSourceValue): SelectedSourceValue => ({
                          input: value.input,
                          output: value.output,
                      })
                  )
              )
            : service.subscribe$(eventName, input).pipe(
                  Stream.map(
                      (
                          value: EventOutput<ContractsOf<TService>[K]>
                      ): SelectedSourceValue => ({
                          input,
                          output: value,
                      })
                  )
              )

    return source$.pipe(
        Stream.zipWithIndex,
        Stream.map(([value, index]) => {
            const resolvedEventName =
                typeof mapEventName === 'function'
                    ? mapEventName(eventName)
                    : (mapEventName ?? eventName)
            const payload: EventOutput<ContractsOf<TService>[K]> = mapPayload
                ? (mapPayload(value.output) as EventOutput<
                      ContractsOf<TService>[K]
                  >)
                : value.output

            return {
                streamId: randomUUID(),
                namespace: service.namespace,
                eventName: resolvedEventName as K,
                payload,
                input: value.input,
                sequence: index + 1,
                replayed: false,
                emittedAt: new Date().toISOString(),
            }
        })
    )
}

function hasInputValue(
    envelope: CoreSyncedEventEnvelope
): envelope is CoreSyncedEventEnvelope & { input: unknown } {
    return 'input' in envelope
}

type FuzzyField = 'namespace' | 'eventName' | 'payload' | 'input'

function buildFuzzyHaystack(
    row: CoreEventQueryRow,
    fields: FuzzyField[]
): string {
    return Object.values(row)
        .filter((value): value is CoreSyncedEventEnvelope => value !== null)
        .map((value) => {
            const inputValue = (value as { input?: unknown }).input
            const parts: string[] = []
            if (fields.includes('namespace')) {
                parts.push(value.namespace)
            }
            if (fields.includes('eventName')) {
                parts.push(value.eventName)
            }
            if (fields.includes('payload')) {
                parts.push(JSON.stringify(value.payload ?? {}))
            }
            if (fields.includes('input')) {
                parts.push(JSON.stringify(inputValue ?? {}))
            }
            return parts.join(' ')
        })
        .join(' ')
        .toLowerCase()
}

function defaultSubscriptionsFromFilters<TService extends BaseEventService>(
    definition: CoreEventStreamDefinition
): NamespaceEventSubscription<TService>[] | CoreEventStreamFiltersInvalid {
    const filters = definition.filters ?? {}
    const eventName = filters.eventName
    const input = filters.input

    if (
        typeof eventName !== 'string' ||
        typeof input !== 'object' ||
        input === null
    ) {
        return new CoreEventStreamFiltersInvalid({})
    }

    return [
        {
            eventName: eventName as EventNamesOf<TService>,
            input: input as EventInput<
                ContractsOf<TService>[EventNamesOf<TService>]
            >,
        },
    ]
}
