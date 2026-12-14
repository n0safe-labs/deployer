/**
 * Every procedure the public OpenAPI document deliberately omits, and why.
 *
 * ── WHY AN EXPLICIT LIST ─────────────────────────────────────────────────────
 * The generator's `filter` can drop any procedure silently. A dropped procedure
 * is invisible in the output — the spec just has a hole where a route the
 * dashboard calls should be — so "not in the spec" must be a decision recorded
 * here, never an accident of a filter, a name collision, or a generator bug.
 * `completeness.ts` proves the composed contract is exactly
 * `emitted ∪ excluded`: a procedure that is neither described nor listed here
 * fails generation (and the spec), loudly, offline.
 *
 * ── WHAT IS *NOT* EXCLUDED, AND WHY ──────────────────────────────────────────
 * Streaming procedures are NOT excluded. The installed generator
 * (`@orpc/openapi@2.0.0-beta.46`) describes AsyncIterator outputs as
 * `text/event-stream` responses, verified against the live contract
 * (11 such operations render today: the `*Stream`/`logStream` procedures,
 * `fleet.imageScan`, `mesh.topologyStream`, `containers.metrics`, …).
 * Excluding them would make the public spec *less* honest than the routes.
 * If a future procedure streams in a shape the generator mis-renders, it
 * belongs here with the rendering defect named as the reason.
 *
 * ── KINDS ────────────────────────────────────────────────────────────────────
 * `contract` — the procedure IS in the composed `bffContract` and is filtered
 *   out of the document. The completeness check requires every such entry to
 *   still exist in the contract (a stale entry means the contract moved and
 *   this list is lying) and to never appear in the emitted document.
 * `peer-only` — the procedure is deliberately NOT part of the composed
 *   contract. The entry is a guard: if it ever gets composed into the BFF
 *   contract, generation fails until a human re-decides whether a peer-only
 *   system procedure may be published.
 */

export type ExclusionReason =
    'generator-unsupported-input-structure' | 'duplicate-alias' | 'peer-only'

export interface ExcludedProcedure {
    /**
     * Dotted router path of the procedure (`organizations.switch`), i.e. the
     * segments the generator walks joined by `.` — the same derivation the
     * generator uses for its default `operationId`.
     */
    readonly procedurePath: string
    readonly reason: ExclusionReason
    readonly kind: 'contract' | 'peer-only'
    /** Why this procedure is omitted. Rendered into reports; keep it factual. */
    readonly detail: string
    /**
     * Duplicate aliases only: the `operationId` that IS emitted for the same
     * HTTP operation, so a reader can find the surviving description.
     */
    readonly emittedAs?: string
}

export const EXCLUDED_PROCEDURES: readonly ExcludedProcedure[] = [
    {
        procedurePath: 'organizations.switch',
        reason: 'generator-unsupported-input-structure',
        kind: 'contract',
        detail:
            'Params-only procedure built with the raw RouteBuilder ' +
            '(`packages/contracts/bff/modules/organizations.ts`, ' +
            '`organizationSwitchContract`): its input is declared `detailed` ' +
            'but is a bare params object, and `@orpc/openapi@2.0.0-beta.46` ' +
            'throws `inputStructure is "detailed" but the input schema is ' +
            'not an object` for it — generation of the whole document fails ' +
            'while this procedure is included. The procedure itself is ' +
            'served (RPC + HTTP handler); only its OpenAPI description is ' +
            'missing. Fix belongs in the contract (a detailed-shaped input ' +
            'or a compact params input), then delete this entry.',
    },
    {
        procedurePath: 'organizations.memberLeave',
        reason: 'generator-unsupported-input-structure',
        kind: 'contract',
        detail:
            'Same defect as `organizations.switch`: params-only ' +
            '`organizationMemberLeaveContract` in ' +
            '`packages/contracts/bff/modules/organizations.ts` throws in ' +
            'the beta.46 generator. Served, but not describable today; ' +
            'contract fix, then delete this entry.',
    },
    {
        procedurePath: 'metrics.summary',
        reason: 'duplicate-alias',
        kind: 'contract',
        emittedAs: 'platform.summary',
        detail:
            'The same contract object (`platformOperationalSummaryContract`, ' +
            '`packages/contracts/bff/modules/platform-metrics.ts`) is ' +
            'mounted under both the `metrics` and `platform` namespaces ' +
            'with the identical meta path + method ' +
            '(`GET /platform/metrics/summary`). An OpenAPI document can ' +
            'carry one operation per path+method, so the later mount ' +
            '(`platform.summary`) is the emitted description and this ' +
            'alias is filtered out before generation so the survivor is ' +
            'deterministic, not walk-order luck.',
    },
    {
        procedurePath: 'storageBuckets.rotateCredentials',
        reason: 'duplicate-alias',
        kind: 'contract',
        emittedAs: 'storage.credentials.rotate',
        detail:
            'Two distinct contracts describe the same HTTP operation ' +
            '`POST /storage/buckets/{bucketId}/credentials/rotate`: the ' +
            'runtime bucket surface mounted as `storageBuckets` ' +
            '(`storageBucketRotateContract`, via router prefix ' +
            '`/storage/buckets`) and the runtime storage-credentials ' +
            'surface mounted as `storage` (`storage.credentials.rotate`). ' +
            'Only one operation can occupy path+method in the document; ' +
            'the `storage.*` description is emitted. Whether the two ' +
            'contracts should converge is a product decision for their ' +
            'owners — until then this alias stays out of the spec.',
    },
    {
        procedurePath: 'apiKey.rotateScheduled',
        reason: 'peer-only',
        kind: 'peer-only',
        detail:
            'Identity system-actor API-key rotation ' +
            '(`apiKeyRotateScheduledContract`, ' +
            '`packages/contracts/identity/modules/api-key/crud.ts`): ' +
            'scheduled policy rotates a key with no user present, returns ' +
            'the replacement raw key exactly once for the runtime to seal ' +
            'into a lease, and is guarded so no browser session may reach ' +
            "it (`requireSystemActor('identity')`). It is NOT part of " +
            'the composed BFF contract — user-facing key management ' +
            'reaches users through the BFF `access.*` composition — and ' +
            'it must never appear in the public spec. This entry is a ' +
            'guard, not a filter: if the identity `apiKey` router is ever ' +
            'composed into `bffContract`, generation fails until the ' +
            'publication decision is remade explicitly.',
    },
]

/** Dotted-path key for a walked procedure (`['services','list']` -> `'services.list'`). */
export function procedurePathKey(path: readonly string[]): string {
    return path.join('.')
}

function pathsOfKind(kind: ExcludedProcedure['kind']): ReadonlySet<string> {
    return new Set(
        EXCLUDED_PROCEDURES.filter((entry) => entry.kind === kind).map(
            (entry) => entry.procedurePath
        )
    )
}

/** Procedures in the composed contract that the generator filter omits. */
export const CONTRACT_EXCLUDED_PATHS: ReadonlySet<string> =
    pathsOfKind('contract')

/** Peer-only procedures that must never be composed into the public contract. */
export const PEER_ONLY_EXCLUDED_PATHS: ReadonlySet<string> =
    pathsOfKind('peer-only')

export function isContractExcludedPath(procedurePath: string): boolean {
    return CONTRACT_EXCLUDED_PATHS.has(procedurePath)
}
