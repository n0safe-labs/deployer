import {
    type ClientContext,
    type ClientLink,
    createORPCClient,
} from '@orpc/client'
import {
    getAsyncIteratorObjectSchemasDetails,
    type AnySchema,
} from '@orpc/contract'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'

import { reviveDates } from '../transport/revive-dates'
import { withServiceDeadline } from '../transport/service-deadline'
import {
    DEFAULT_SERVICE_TIMEOUT_MS,
    makeServiceFetch,
} from '../transport/service-fetch'

import type { ServiceClient, ServiceClientBinder } from '../client/types'
import type { StandardLinkPlugin } from '@orpc/client/standard'
import type { ContractRouterClient, RouterContract } from '@orpc/contract'

/**
 * How a header is supplied for an outgoing service call.
 *
 * A function, not an object, because the headers are PER REQUEST: they carry the
 * caller's credentials, and the registry outlives any single request (see the note
 * on caching below). Reading them at call time is what keeps one client instance
 * usable by every caller without leaking one caller's session into another's call.
 */
export type ServiceRequestHeaderProvider<ServiceName extends string = string> = (
    service: ServiceName
) => Record<string, string>

/**
 * Resolves a service name to the origin it answers on.
 *
 * Injected rather than read from an env var here: the ADDRESS of a service is an
 * environment fact the application owns (`API_SERVICE_URLS`, compose service names,
 * a testcontainer port), and a package that guessed it would only work in one
 * deployment.
 */
export type ServiceOriginResolver<ServiceName extends string = string> = (
    service: ServiceName
) => string

/**
 * How a client reaches a service when the transport is not a direct HTTP call: the link to use for `service`, bound to
 * `contract`. The mesh supplies one that goes through the agent of the node.
 */
export type ServiceLinkFactory<ServiceName extends string = string> = (
    service: ServiceName,
    contract: RouterContract,
    /**
     * The CURRENT call's credentials, read at call time.
     *
     * A mesh link sends them inside the relayed call rather than as a `fetch` initialiser,
     * so the registry cannot attach them itself. Handing the provider to the factory is
     * what makes the `headers` option authoritative on both transports instead of only
     * on the direct OpenAPI one; a factory that ignores it keeps working, but then it owns
     * whatever credentials it sends.
     */
    headers: () => Record<string, string>
) => ClientLink<ClientContext>

/** What the registry needs to address services. */
export type ServiceClientOptions<ServiceName extends string = string> = {
    /** Where a service answers, given its name. */
    readonly resolveOrigin: ServiceOriginResolver<ServiceName>
    /** Headers to send on every call — read per request. */
    readonly headers?: ServiceRequestHeaderProvider<ServiceName>
    /**
     * The transport, when it is the mesh: every call goes through this link instead of a direct HTTP call to the service's
     * origin. Absent, the registry calls each service's origin directly, which is how a node with no agent works alone.
     */
    readonly link?: ServiceLinkFactory<ServiceName>
    /** Deadline for ONE outgoing call, direct or over the mesh. @default 15_000 */
    readonly timeoutMs?: number
    /**
     * Link plugins for the direct OpenAPI transport, built from the contract
     * being bound. A streaming consumer (the console's Observable outputs) needs
     * the same reconciliation plugin the dashboard installs; keeping it as a
     * factory means the registry can build it per contract without knowing it.
     */
    readonly plugins?: (
        contract: RouterContract
    ) => StandardLinkPlugin<ClientContext>[]
    /**
     * Wraps the MESH link after the deadline has been installed.
     *
     * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
     * A bare `ClientLink` has no `StandardLink` to install a plugin into, so a mesh
     * consumer that wants the same caller shape as the direct transport (the BFF wants
     * `Observable` stream outputs, a service-to-service caller wants Effect `Stream`)
     * needs one seam to compose its own transform. The registry cannot import a
     * contract-transform package without dragging it into every service client, so the
     * application supplies the wrapper.
     *
     * The deadline is INSIDE the decorator on purpose: `withServiceDeadline` must see
     * the raw `AsyncIterable` so it can keep cancellation attached for the stream's
     * whole lifetime. Wrapping outside would hand it an `Observable` whose subscription
     * lifetime the deadline link cannot observe.
     */
    readonly decorateLink?: (
        link: ClientLink<ClientContext>,
        contract: RouterContract
    ) => ClientLink<ClientContext>
    /**
     * Extra attempts for a failed connection to an IDEMPOTENT procedure (GET/HEAD/PUT/DELETE — never a POST create).
     * @default 1
     */
    readonly retries?: number
}

/**
 * Builds and caches ONE client per service, and binds contracts onto them.
 *
 * ── WHY CLIENTS ARE CACHED AND HEADERS ARE NOT ──────────────────────────────
 * An oRPC link holds no request state of its own, so the same client can serve every
 * caller — building one per call would allocate a link and a transport per
 * procedure invocation, for nothing. What IS per-caller is the CREDENTIAL, so the
 * headers are read from a provider on each outgoing request instead of being baked
 * into the link at construction. That split is what makes the cache safe.
 *
 * ── WHY IT BINDS RATHER THAN EXPOSING A `get` ───────────────────────────────
 * A caller wants a client TYPED BY ITS CONTRACT. `bindEffect(service, contract)`
 * returns exactly that (an `EffectClient` over the contract), so an Effect program
 * gets full inference and typed failures without the registry ever knowing any
 * contract — the coupling this design keeps out. The Promise `bind` remains only as
 * a deprecated boundary for legacy non-Effect callers.
 */
export class ServiceClientRegistry<
    ServiceName extends string = string,
> implements ServiceClientBinder<ServiceName> {
    /**
     * One client per (service, contract).
     *
     * ── WHY THE CONTRACT IS PART OF THE KEY ─────────────────────────────────
     * One service answers on several contracts: the BFF binds `projectContract`,
     * `serviceContract`, `domainContract` and `servicePreviewTopologyContract` all to
     * `project`. Keyed by service alone, the second and later binds received the FIRST
     * contract's client — so calling one of the second contract's own procedures threw
     * `Expected procedure or contract path`, and calling one the first contract DID
     * declare silently reached the wrong route.
     *
     * The inner map is a `WeakMap` keyed by the contract OBJECT, which is what makes
     * this correct without leaking: a contract is a module-level singleton for the life
     * of the process, so entries are never dropped while a client can still be reached,
     * and a test that builds throwaway contracts does not accumulate them.
     */
    private readonly clientsByService = new Map<
        ServiceName,
        WeakMap<object, object>
    >()
    private readonly origins = new Map<ServiceName, string>()
    /** Effect-mode clients, cached apart from the deprecated Promise ones. */
    private readonly effectClientsByService = new Map<
        ServiceName,
        WeakMap<object, object>
    >()

    constructor(private readonly options: ServiceClientOptions<ServiceName>) {}

    /**
     * The bound Promise client for `service`, driven (and typed) by `contract`.
     *
     * @deprecated Use `bindEffect` inside Effect code. This Promise boundary is kept
     * only for non-Effect legacy callers (the node-agent runtime gateway); do not add
     * new callers or Promise service APIs.
     */
    bind<T extends RouterContract>(
        service: ServiceName,
        contract: T
    ): ServiceClient<T> {
        const base = this.rawClientFor(service, contract)

        // The flattened names are provided as a Proxy over the SAME client rather than
        // as a copy: the client is itself a Proxy, so a property read already resolves
        // through the contract's tree. Wrapping it lets `client.findById` work without
        // the registry having to know which leaf names exist — `BaseClient` does that
        // walk, once, on the instance it hands to NestJS.
        const bound = new Proxy(base as unknown as ServiceClient<T>, {
            get: (target, property, receiver) => {
                if (property === 'raw') return target
                if (property === 'service') return service
                if (property === 'contract') return contract
                return Reflect.get(target, property, receiver) as unknown
            },
        })

        return bound
    }

    /**
     * The canonical client, with every procedure returning a lazy `Effect` instead of a `Promise`.
     *
     * Inside an Effect program: `yield*` the call and the runtime handles interruption and error
     * propagation, so a caller never `await`s inside a generator or loses the failure type.
     * Interrupting the effect aborts the underlying RPC; headers come from the synchronous
     * `ServiceRequestHeaderProvider`, read per request, never minted as Effects.
     *
     * Cached separately from the deprecated Promise `bind`: handing a caller the wrong mode silently
     * drops interruption and the typed error channel.
     */
    bindEffect<T extends RouterContract>(
        service: ServiceName,
        contract: T
    ): EffectClient<ContractRouterClient<T>> {
        let byContract = this.effectClientsByService.get(service)
        if (byContract === undefined) {
            byContract = new WeakMap<object, object>()
            this.effectClientsByService.set(service, byContract)
        }

        const existing = byContract.get(contract)
        if (existing !== undefined) {
            return existing as EffectClient<ContractRouterClient<T>>
        }

        const client = createEffectClient(this.rawClientFor(service, contract))
        byContract.set(contract, client)
        return client
    }

    /**
     * A fresh, non-cached Effect client whose outgoing headers merge the registry's base
     * headers with the caller's `headers` override (override wins on collisions).
     *
     * Built on every call so per-request overrides never enter the cache, and the base
     * options are never mutated. Use `bindEffect` when the base headers are enough.
     */
    bindEffectWithHeaders<T extends RouterContract>(
        service: ServiceName,
        contract: T,
        headers: (service: ServiceName) => Record<string, string>
    ): EffectClient<ContractRouterClient<T>> {
        return createEffectClient(
            this.buildRawClient(service, contract, (name) => ({
                ...(this.options.headers?.(name) ?? {}),
                ...headers(name),
            }))
        )
    }

    /** Every service this registry can reach, with where it expects to find it. */
    describe(): { service: ServiceName; origin: string }[] {
        const names = new Set<ServiceName>([
            ...this.clientsByService.keys(),
            ...this.origins.keys(),
        ])
        return [...names].map((service) => ({
            service,
            origin: this.originFor(service),
        }))
    }

    private rawClientFor<T extends RouterContract>(
        service: ServiceName,
        contract: T
    ): ContractRouterClient<T> {
        let byContract = this.clientsByService.get(service)
        if (byContract === undefined) {
            byContract = new WeakMap<object, object>()
            this.clientsByService.set(service, byContract)
        }

        const existing = byContract.get(contract)
        if (existing !== undefined) {
            return existing as ContractRouterClient<T>
        }

        const client = this.buildRawClient(
            service,
            contract,
            (name) => this.options.headers?.(name) ?? {}
        )
        byContract.set(contract, client)
        return client
    }

    /**
     * Builds a client without caching it. Shared by the cached `bind`/`bindEffect` paths
     * and by `bindEffectWithHeaders`, whose per-call headers must never enter the cache.
     */
    private buildRawClient<T extends RouterContract>(
        service: ServiceName,
        contract: T,
        headersProvider?: ServiceRequestHeaderProvider<ServiceName>
    ): ContractRouterClient<T> {
        // Over the mesh the answer travels as oRPC RPC, which keeps dates, typed errors and streams as they are: there is
        // nothing to revive or normalise, and the caller's credentials ride on each call.
        if (this.options.link !== undefined) {
            const deadline = withServiceDeadline(
                this.options.link(
                    service,
                    contract,
                    () => headersProvider?.(service) ?? {}
                ),
                {
                    service,
                    origin: this.originFor(service),
                    timeoutMs:
                        this.options.timeoutMs ?? DEFAULT_SERVICE_TIMEOUT_MS,
                    isStream: (path) => isStreamedAt(contract, path),
                }
            )
            // A mesh link is a bare `{ call }`, so a caller-shaped stream transform
            // (Observable for the BFF, Effect Stream for a service) has to be composed
            // outside the deadline. See `decorateLink`.
            const link =
                this.options.decorateLink?.(deadline, contract) ?? deadline
            return createORPCClient<ContractRouterClient<T>>(link)
        }

        return createORPCClient<ContractRouterClient<T>>(
            new OpenAPILink(contract, {
                origin: this.originFor(service),
                plugins: this.options.plugins?.(contract),
                // ── WHY `fetch` AND NOT A `headers` OPTION ─────────────────────────
                // The client outlives the request that built it (and cached clients
                // outlive every request). A header set at construction would be
                // whichever request happened to arrive first, and every later caller
                // would be served as that user. The transport reads the headers per
                // call, so one client per service serves every caller with that
                // caller's own credentials.
                fetch: makeServiceFetch({
                    service,
                    origin: this.originFor(service),
                    // The service name is passed on because an actor claim is AUDIENCE-BOUND: the header provider mints a
                    // token for the exact peer this call reaches, and one client serves every peer.
                    headers: () => headersProvider?.(service) ?? {},
                    timeoutMs: this.options.timeoutMs,
                    retries: this.options.retries,
                }),
            }),
            {
                interceptors: [
                    // The service answered JSON, so a date arrives as an ISO string; the contract
                    // (which the BFF handler is validated against) says `Date`. Revive by schema.
                    async (options) =>
                        reviveDates(
                            outputSchemaAt(contract, options.path),
                            await options.next()
                        ),
                ],
            }
        )
    }

    private originFor(service: ServiceName): string {
        const cached = this.origins.get(service)
        if (cached !== undefined) return cached

        const resolved = this.options.resolveOrigin(service)
        this.origins.set(service, resolved)
        return resolved
    }
}

/**
 * The output schema of the procedure at `path` in `contract`, or `undefined`.
 *
 * oRPC v2 keeps schemas as ARRAYS on the `~orpc` descriptor and a procedure applies exactly one
 * output schema, so index 0 is it.
 */
function outputSchemaAt(contract: unknown, path: readonly string[]): unknown {
    let node: unknown = contract
    for (const key of path) {
        if (node === null || typeof node !== 'object') return undefined
        node = (node as Record<string, unknown>)[key]
    }
    const descriptor = (
        node as { '~orpc'?: { outputSchemas?: unknown[] } } | undefined
    )?.['~orpc']
    return descriptor?.outputSchemas?.[0]
}

/**
 * Whether the procedure at `path` answers with an async-iterator stream.
 *
 * Both `observable(...)` and `streamed(...)` are `eventIterator(...)` on the wire, so
 * oRPC's own metadata is the single source of truth: there is no second marker this
 * package would have to keep in sync.
 */
function isStreamedAt(
    contract: RouterContract,
    path: readonly string[]
): boolean {
    const schema = outputSchemaAt(contract, path)
    return (
        schema !== undefined &&
        getAsyncIteratorObjectSchemasDetails([schema as AnySchema]) !==
            undefined
    )
}
