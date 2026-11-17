import type { ScopeKind } from '../authz'

/**
 * Ancestry and attributes for one resource (`SEC-056`), resolved from the STORED resource, never from the request.
 *
 * The attack this closes is cross-project injection (`SEC-009`): a client sends `projectId: B` with a service that lives
 * in project A. Only the loader — the service that owns the row — may say where the thing sits; a claimed parent that the
 * stored ancestry does not contain is refused, not trusted.
 *
 * The environment axis is optional on purpose: a grant at `environment:E` applies to a service only when the request
 * carries that environment. A request with no environment context has the environment nodes stripped from its lineage, so
 * an environment-scoped grant cannot leak into it. `environment` in the lineage must be explicit; that is the check.
 */
export interface ResourceRef {
    readonly kind: ScopeKind
    readonly id?: string
}

export interface ResourceAttributes {
    readonly ownerId?: string | null
    readonly environmentKind?:
        | 'production'
        | 'staging'
        | 'preview'
        | 'dev'
        | null
    readonly labels?: Readonly<Record<string, string>>
    readonly nodeId?: string | null
}

export interface ResolvedResource {
    /** The resource itself. */
    readonly ref: ResourceRef
    /** Its ancestors, nearest first. May contain at most one `environment` node. */
    readonly ancestry: readonly ResourceRef[]
    readonly attributes: ResourceAttributes
}

/** Reads the resource from the tables of the service that owns it. `null` means "does not exist here". */
export type ResourceLookup = (
    ref: ResourceRef
) => Promise<ResolvedResource | null>

/** The resource does not exist (or is not visible to this service): a 404, so its absence is not a side channel. */
export class ResourceNotFoundError extends Error {
    readonly _tag = 'ResourceNotFound'
    constructor(readonly ref: ResourceRef) {
        super(`${ref.kind}${ref.id === undefined ? '' : `:${ref.id}`} not found`)
        this.name = 'ResourceNotFoundError'
    }
}

/** The request claimed a parent the stored resource does not have. */
export class ResourceForbiddenError extends Error {
    readonly _tag = 'ResourceForbidden'
    constructor(
        readonly ref: ResourceRef,
        readonly reason: string
    ) {
        super(reason)
        this.name = 'ResourceForbiddenError'
    }
}

export interface ResolveOptions {
    /** The environment the REQUEST carries; absent means "no environment context". */
    readonly environment?: ResourceRef
    /** A parent id from the payload, which must match the stored ancestry. */
    readonly claimedParent?: ResourceRef
    /** Per-request memo, so one handler loads a resource once. */
    readonly memo?: Map<string, Promise<ResolvedResource>>
}

const keyOf = (ref: ResourceRef): string =>
    `${ref.kind}${ref.id === undefined ? '' : `:${ref.id}`}`

/** Whether two refs name the same thing. The platform has no id. */
export function sameRef(a: ResourceRef, b: ResourceRef): boolean {
    return a.kind === b.kind && (a.id ?? undefined) === (b.id ?? undefined)
}

export class ResourceResolver {
    constructor(private readonly lookup: ResourceLookup) {}

    /**
     * Resolve one resource and validate the request's claims against it.
     *
     * Throws `ResourceNotFoundError` for an absent resource and `ResourceForbiddenError` for a mismatched claimed parent
     * or environment; both are typed so the transport can map them to 404/403 without guessing.
     */
    async resolve(
        ref: ResourceRef,
        options: ResolveOptions = {}
    ): Promise<ResolvedResource> {
        const loaded = await this.load(ref, options.memo)
        const stored = [loaded.ref, ...loaded.ancestry]

        const claimedParent = options.claimedParent
        if (
            claimedParent !== undefined &&
            !stored.some((node) => sameRef(node, claimedParent))
        ) {
            throw new ResourceForbiddenError(
                ref,
                'the claimed parent does not match the stored resource'
            )
        }

        if (options.environment !== undefined) {
            const environment = loaded.ancestry.find(
                (node) => node.kind === 'environment'
            )
            if (
                environment === undefined ||
                !sameRef(environment, options.environment)
            ) {
                throw new ResourceForbiddenError(
                    ref,
                    'the claimed environment does not match the stored resource'
                )
            }
        }

        return loaded
    }

    /**
     * The lineage a decision walks: the resource, then its ancestors, with the environment included ONLY when the request
     * carried one, and the platform last.
     */
    lineageOf(
        resource: ResolvedResource,
        environment?: ResourceRef
    ): readonly ResourceRef[] {
        const ancestors = resource.ancestry.filter(
            (node) => node.kind !== 'environment'
        )
        const lineage: ResourceRef[] = [resource.ref]
        if (environment !== undefined) lineage.push(environment)
        lineage.push(...ancestors)
        if (!lineage.some((node) => node.kind === 'platform')) {
            lineage.push({ kind: 'platform' })
        }
        return lineage
    }

    private async load(
        ref: ResourceRef,
        memo: Map<string, Promise<ResolvedResource>> | undefined
    ): Promise<ResolvedResource> {
        const key = keyOf(ref)
        const pending = memo?.get(key)
        if (pending !== undefined) return pending

        const load = this.loadUncached(ref)
        memo?.set(key, load)
        return load
    }

    private async loadUncached(ref: ResourceRef): Promise<ResolvedResource> {
        const loaded = await this.lookup(ref)
        if (loaded === null) throw new ResourceNotFoundError(ref)
        return loaded
    }
}

/**
 * Whether a node's labels satisfy a `node_selector` grant.
 *
 * Every selector key must be present with the same value; an empty selector selects every node (the platform default),
 * and an unlabelled node matches nothing but an empty selector.
 */
export function matchesNodeSelector(
    labels: Readonly<Record<string, string>> | undefined,
    selector: Readonly<Record<string, string>>
): boolean {
    return Object.entries(selector).every(
        ([key, value]) => labels?.[key] === value
    )
}
