import {
    createHash,
    createHmac,
    timingSafeEqual,
    verify as verifySignature,
} from 'node:crypto'

import {
    actorFromSession,
    anonymousActor,
    ceilingRefusal,
    meshMemberActor,
    setupClaimActor,
    webhookActor,
    type Assurance,
    type AuthenticatedActor,
    type CredentialConstraint,
    type CredentialKind,
    type MfaMethods,
} from '../../authz/actor/actor'
import { capabilitiesOfRole, isPermission } from '../../authz/definition'

import { apiKeyFromHeaders } from '../plugins'

import type { Risk } from '../../authz/builder/builder'
import type { Permission } from '../../authz/definition'
import type { Scope } from '../../authz/types'

/**
 * The credential verifiers (`AUTH-054`, `AUTH-056`, `AUTH-059`).
 *
 * One request carries exactly ONE credential. Each verifier says whether it can read one, and produces the actor that
 * credential proves; `authenticate` refuses a request two verifiers both claim (`AMBIGUOUS_CREDENTIALS`) instead of
 * guessing which authority applies. Authentication is a fact, so a verifier that matches but cannot prove anything
 * returns null and the request is unauthenticated — never anonymous.
 *
 * Nothing here touches the database. A resolver/consume port is supplied by the deployment that owns the rows, which is
 * also what keeps this package usable by the web build (only the server entry exports it).
 */

/** The request facts a verifier may read. Headers are a `Headers` or any get-capable shim. */
export interface CredentialRequest {
    readonly headers: { get(name: string): string | null }
    readonly ip?: string
    readonly now?: Date
    /** HTTP method and path, for a signature bound to the request line (`AUTH-058`). */
    readonly method?: string
    readonly path?: string
    /** Resolved by Better Auth before the gate runs; absent for token/webhook callers. */
    readonly session?: {
        readonly userId: string
        readonly role: string
        readonly sessionId: string
        readonly assurance?: Assurance
        /** The API key's scoped ceiling, when the session was minted from one (`AUTH-056`). */
        readonly credential?: CredentialConstraint
        /** Enrolled second factors, for the organisation MFA policy (`AUTH-064`). */
        readonly mfa?: MfaMethods
    }
    /** Only a procedure that declared `access.public({ reason })` may finish without a credential. */
    readonly allowAnonymous?: boolean
    /** Raw request body, for signature verification. */
    readonly body?: string
}

export interface CredentialVerifier {
    readonly kind: CredentialKind
    readonly matches: (request: CredentialRequest) => boolean
    readonly verify: (
        request: CredentialRequest
    ) => Promise<AuthenticatedActor | null>
}

/** Two credentials of different kinds arrived together; 400 instead of silently picking one. */
export class CredentialsAmbiguous extends Error {
    readonly _tag = 'CredentialsAmbiguous'
    readonly code = 'AMBIGUOUS_CREDENTIALS'
    constructor(readonly kinds: readonly CredentialKind[]) {
        super(
            `the request carries more than one credential: ${kinds.join(', ')}`
        )
        this.name = 'CredentialsAmbiguous'
    }
}

export class Unauthenticated extends Error {
    readonly _tag = 'Unauthenticated'
    readonly code = 'UNAUTHENTICATED'
    constructor(message = 'Authentication required') {
        super(message)
        this.name = 'Unauthenticated'
    }
}

export async function authenticate(
    request: CredentialRequest,
    verifiers: readonly CredentialVerifier[]
): Promise<AuthenticatedActor> {
    const matching = verifiers.filter((verifier) => verifier.matches(request))
    if (matching.length > 1) {
        throw new CredentialsAmbiguous([
            ...new Set(matching.map((verifier) => verifier.kind)),
        ])
    }

    const verifier = matching[0]
    if (verifier === undefined) {
        if (request.allowAnonymous === true) return anonymousActor()
        throw new Unauthenticated()
    }

    const actor = await verifier.verify(request)
    if (actor === null) throw new Unauthenticated()
    return actor
}

/** A Better-Auth session resolved by the host. No header parsing: the cookie is Better Auth's to interpret. */
export function sessionVerifier(): CredentialVerifier {
    return {
        kind: 'session',
        matches: (request) => request.session !== undefined,
        verify: (request) =>
            Promise.resolve(
                request.session === undefined
                    ? null
                    : actorFromSession({
                          userId: request.session.userId,
                          role: request.session.role,
                          sessionId: request.session.sessionId,
                          ...(request.session.assurance === undefined
                              ? {}
                              : { assurance: request.session.assurance }),
                          ...(request.session.credential === undefined
                              ? {}
                              : { credential: request.session.credential }),
                          ...(request.session.mfa === undefined
                              ? {}
                              : { mfa: request.session.mfa }),
                      })
            ),
    }
}

/** A token constraint, as `token_constraints` stores it (`AUTH-051`/`AUTH-061`). */
export interface TokenConstraints {
    readonly kind: 'pat' | 'ci' | 'agent' | 'deploy_hook' | 'cli'
    /** An explicit permission cap, for a token minted from a capability set rather than a resource scope. */
    readonly permissions?: readonly Permission[]
    readonly scopes?: readonly Scope[]
    readonly maxRisk?: Risk
    readonly readOnly?: boolean
    /** CIDRs (`10.0.0.0/8`) or exact addresses. Absent means "any address". */
    readonly ipAllow?: readonly string[]
    readonly expiresAt?: Date
}

export interface ApiTokenRecord {
    readonly tokenId: string
    readonly owner: {
        readonly id: string
        readonly role: string
        readonly kind?: 'human' | 'service_account'
        readonly banned?: boolean | null
        readonly disabledAt?: Date | null
        /**
         * The owner's permissions, when they come from a role the in-memory catalogue does not carry (a custom role read
         * from the roles table). Absent means "derive them from `role`", which under-approximates an unknown role — the
         * safe direction for a cap.
         */
        readonly permissions?: readonly Permission[]
    }
    readonly constraints: TokenConstraints
    /**
     * The API key's own ceiling (`AUTH-056`), when the row is an `apikey` rather than a `token_constraints` row. The
     * effective permission set is the intersection of the owner's grants, this list and `constraints.permissions`.
     */
    readonly credential?: CredentialConstraint
}

export type ApiTokenResolver = (token: string) => Promise<ApiTokenRecord | null>

/**
 * A token's permission cap, narrowed to what its owner actually holds.
 *
 * `token_constraints` is data, so a row (or a stale grant) can name a permission beyond the owner's role. The ceiling is
 * an intersection with the owner's grants, never a replacement for them: a scoped token cannot widen what its subject
 * could do without it. Unknown strings are dropped for the same reason.
 *
 * Every list that is present narrows the answer; a caller with no lists at all keeps `undefined` (no cap), which is what
 * makes a plain PAT the owner's own capability set.
 */
function tokenPermissions(
    owner: ApiTokenRecord['owner'],
    ...lists: readonly (readonly string[] | undefined)[]
): readonly Permission[] | undefined {
    const present = lists.filter(
        (list): list is readonly string[] => list !== undefined
    )
    if (present.length === 0) return undefined
    const held = new Set<string>(
        owner.permissions ?? capabilitiesOfRole(owner.role)
    )
    const caps = present.map((list) => new Set<string>(list))
    return [...held].filter(
        // The predicate is what narrows `string[]` to `Permission[]`; a plain
        // boolean callback (even one calling `isPermission`) does not.
        (permission): permission is Permission =>
            isPermission(permission) && caps.every((cap) => cap.has(permission))
    )
}

/** Why a token cannot authenticate. Deliberately coarse: the caller learns "no", not which check failed. */
export function tokenRefusal(input: {
    readonly constraints: TokenConstraints
    readonly owner: ApiTokenRecord['owner']
    readonly ip?: string
    readonly now?: Date
}): string | null {
    const { constraints, owner } = input
    if (owner.banned === true || owner.disabledAt != null) {
        return 'owner is disabled'
    }
    const now = input.now ?? new Date()
    if (constraints.expiresAt !== undefined && constraints.expiresAt <= now) {
        return 'token expired'
    }
    if (constraints.ipAllow !== undefined) {
        if (input.ip === undefined) return 'token requires a source address'
        if (!ipAllowed(input.ip, constraints.ipAllow)) {
            return 'source address not allowed'
        }
    }
    return null
}

/** Parse a dotted IPv4 address, or null. */
function ipv4(value: string): number | null {
    const parts = value.split('.')
    if (parts.length !== 4) return null
    let result = 0
    for (const part of parts) {
        if (!/^\d{1,3}$/u.test(part)) return null
        const octet = Number(part)
        if (octet > 255) return null
        result = result * 256 + octet
    }
    return result
}

/**
 * Whether `ip` matches an allowlist entry: an exact address or an IPv4 CIDR.
 *
 * A malformed entry or an address family we do not parse (IPv6 CIDR) is NOT a match, so a typo can only narrow access,
 * never widen it. An exact IPv6 string still matches itself.
 */
export function ipAllowed(ip: string, allow: readonly string[]): boolean {
    for (const entry of allow) {
        const slash = entry.indexOf('/')
        if (slash === -1) {
            if (entry === ip) return true
            continue
        }

        const base = ipv4(entry.slice(0, slash))
        const address = ipv4(ip)
        if (base === null || address === null) continue
        const bits = Number(entry.slice(slash + 1))
        if (!Number.isInteger(bits) || bits < 0 || bits > 32) continue
        const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
        if ((base & mask) >>> 0 === (address & mask) >>> 0) return true
    }
    return false
}

/** The API-key verifier: `x-api-key` or `Authorization: Bearer dk_…`. */
export function apiTokenVerifier(options: {
    readonly resolve: ApiTokenResolver
    readonly now?: () => Date
}): CredentialVerifier {
    return {
        kind: 'api_token',
        matches: (request) => apiKeyFromHeaders(request.headers) !== null,
        verify: async (request) => {
            const token = apiKeyFromHeaders(request.headers)
            if (token === null) return null
            const record = await options.resolve(token)
            if (record === null) return null

            const now = request.now ?? options.now?.() ?? new Date()
            if (
                tokenRefusal({
                    constraints: record.constraints,
                    owner: record.owner,
                    ...(request.ip === undefined ? {} : { ip: request.ip }),
                    now,
                }) !== null
            ) {
                return null
            }

            const credential = record.credential
            const permissions = tokenPermissions(
                record.owner,
                record.constraints.permissions,
                credential?.permissions
            )

            return {
                id: record.owner.id,
                role: record.owner.role,
                principal:
                    record.owner.kind === 'service_account'
                        ? 'service_account'
                        : 'user',
                credential: 'api_token',
                // A token is AAL0 by construction: it can never stand in for a passkey step-up (`AUTH-061`).
                assurance: { aal: 0 },
                ceiling: {
                    kind: 'scoped',
                    ...(permissions === undefined ? {} : { permissions }),
                    ...(record.constraints.scopes === undefined
                        ? {}
                        : { scopes: record.constraints.scopes }),
                    ...(record.constraints.maxRisk === undefined
                        ? {}
                        : { maxRisk: record.constraints.maxRisk }),
                    ...(record.constraints.readOnly === true
                        ? { readOnly: true }
                        : {}),
                    ...(record.constraints.expiresAt === undefined
                        ? {}
                        : { expiresAt: record.constraints.expiresAt }),
                },
                ...(credential === undefined
                    ? {}
                    : {
                          credentialCeiling: {
                              ...credential,
                              ...(permissions === undefined
                                  ? {}
                                  : { permissions }),
                          },
                      }),
                sessionId: null,
                credentialId: record.tokenId,
            }
        },
    }
}

/** The ceiling check a handler runs after authentication, for an action it is about to perform. */
export function tokenCeilingRefusal(input: {
    readonly actor: AuthenticatedActor
    readonly permission: Permission
    readonly risk: Risk
    readonly scope: Scope
    readonly now?: Date
}): string | null {
    return ceilingRefusal({
        ceiling: input.actor.ceiling,
        permission: input.permission,
        risk: input.risk,
        scope: input.scope,
        ...(input.actor.credentialCeiling === undefined
            ? {}
            : { credential: input.actor.credentialCeiling }),
        ...(input.now === undefined ? {} : { now: input.now }),
    })
}

const WEBHOOK_SIGNATURE_HEADER = 'x-webhook-signature'
const WEBHOOK_TIMESTAMP_HEADER = 'x-webhook-timestamp'
const SETUP_CLAIM_HEADER = 'x-setup-claim'

function header(request: CredentialRequest, name: string): string | undefined {
    const value = request.headers.get(name)
    return value === null || value === '' ? undefined : value
}

function equalHex(a: string, b: string): boolean {
    // Invalid hex decodes to an empty buffer, and two empties compare equal: validate before comparing.
    if (!/^[0-9a-f]+$/iu.test(a) || !/^[0-9a-f]+$/iu.test(b)) return false
    const left = Buffer.from(a, 'hex')
    const right = Buffer.from(b, 'hex')
    return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * A webhook signature: HMAC-SHA256 over `timestamp.body` when the timestamp header is present, else over the body.
 *
 * The timestamp is part of the signed material, so a captured body cannot be replayed past the window by editing the
 * header. Comparison is constant-time, and the signature may arrive bare or as `sha256=<hex>`.
 */
export function webhookVerifier(options: {
    readonly secret: string
    readonly webhookId?: string
    readonly webhookIdHeader?: string
    readonly toleranceSeconds?: number
    readonly now?: () => Date
}): CredentialVerifier {
    const idHeader = options.webhookIdHeader ?? 'x-webhook-id'

    return {
        kind: 'webhook_signature',
        matches: (request) =>
            header(request, WEBHOOK_SIGNATURE_HEADER) !== undefined,
        verify: (request) => {
            const signature = header(request, WEBHOOK_SIGNATURE_HEADER)
            const body = request.body
            if (signature === undefined || body === undefined) {
                return Promise.resolve(null)
            }

            const timestamp = header(request, WEBHOOK_TIMESTAMP_HEADER)
            if (timestamp !== undefined) {
                const seconds = Number(timestamp)
                const now = request.now ?? options.now?.() ?? new Date()
                const tolerance = options.toleranceSeconds
                if (!Number.isFinite(seconds)) return Promise.resolve(null)
                if (
                    tolerance !== undefined &&
                    Math.abs(now.getTime() / 1000 - seconds) > tolerance
                ) {
                    return Promise.resolve(null)
                }
            }

            const signed =
                timestamp === undefined ? body : `${timestamp}.${body}`
            const expected = createHmac('sha256', options.secret)
                .update(signed, 'utf8')
                .digest('hex')
            const presented = signature.startsWith('sha256=')
                ? signature.slice('sha256='.length)
                : signature
            if (!equalHex(presented, expected)) return Promise.resolve(null)

            const id = header(request, idHeader) ?? options.webhookId
            return Promise.resolve(id === undefined ? null : webhookActor(id))
        },
    }
}

const MESH_MEMBER_HEADER = 'x-mesh-member'
const MESH_TIMESTAMP_HEADER = 'x-mesh-timestamp'
const MESH_NONCE_HEADER = 'x-mesh-nonce'
const MESH_SIGNATURE_HEADER = 'x-mesh-signature'

/** One roster entry as the verifier needs it. `publicKey` is an Ed25519 SPKI PEM. */
export interface MeshRosterMember {
    readonly id: string
    readonly publicKey: string
    /** A revoked member keeps its row but is no longer a caller. */
    readonly active: boolean
    /** The role the member's roster capabilities project onto (`SEC-076`), if any. */
    readonly role?: string
}

export type MeshRoster = (memberId: string) => Promise<MeshRosterMember | null>

/** Replay protection: the first claim of a nonce wins. */
export interface MeshReplayGuard {
    readonly claim: (
        nonce: string,
        timestampSeconds: number
    ) => Promise<boolean>
}

/**
 * An in-process replay guard, for a single API replica.
 *
 * Entries older than the signature window can never verify again, so they are dropped on the next claim. A
 * multi-replica deployment needs a shared store, exactly like the rate limiter (`SEC-024`).
 */
export function memoryReplayGuard(windowSeconds = 300): MeshReplayGuard {
    const seen = new Map<string, number>()
    return {
        claim: (nonce, _timestampSeconds) => {
            const now = Date.now() / 1000
            for (const [key, expiresAt] of seen) {
                if (expiresAt <= now) seen.delete(key)
            }
            if (seen.has(nonce)) return Promise.resolve(false)
            // Expiry is when the guard SAW the nonce, not the timestamp the caller signed: pruning by the
            // presented time lets a caller replay a nonce whose signed timestamp is outside the wall clock,
            // which is exactly what a captured request carries.
            seen.set(nonce, now + windowSeconds)
            return Promise.resolve(true)
        },
    }
}

function bodyDigest(body: string | undefined): string {
    return createHash('sha256')
        .update(body ?? '', 'utf8')
        .digest('hex')
}

/** The exact bytes an Ed25519 mesh signature covers (`AUTH-058`). */
export function meshSignaturePayload(input: {
    readonly method: string
    readonly path: string
    readonly body?: string
    readonly timestamp: string
    readonly nonce: string
}): string {
    return [
        input.method.toUpperCase(),
        input.path,
        bodyDigest(input.body),
        input.timestamp,
        input.nonce,
    ].join('\n')
}

function signatureBytes(value: string): Buffer | null {
    if (/^[0-9a-f]{128}$/iu.test(value)) return Buffer.from(value, 'hex')
    try {
        const decoded = Buffer.from(value, 'base64')
        return decoded.length === 64 ? decoded : null
    } catch {
        return null
    }
}

/**
 * The mesh verifier: an Ed25519 signature by an ACTIVE roster member replaces the shared-secret HMAC and the
 * bare-secret `===` path (`AUTH-058`).
 *
 * Signed material is `(method, path, body-digest, timestamp, nonce)`, so a captured signature cannot be replayed against
 * another route, another body, or after the window. The roster is a port: a revoked or unknown member is refused without
 * any shared secret existing to leak.
 */
export function meshSignatureVerifier(options: {
    readonly roster: MeshRoster
    readonly replay: MeshReplayGuard
    readonly toleranceSeconds?: number
    readonly now?: () => Date
}): CredentialVerifier {
    return {
        kind: 'mesh_signature',
        matches: (request) =>
            header(request, MESH_SIGNATURE_HEADER) !== undefined,
        verify: async (request) => {
            const memberId = header(request, MESH_MEMBER_HEADER)
            const timestamp = header(request, MESH_TIMESTAMP_HEADER)
            const nonce = header(request, MESH_NONCE_HEADER)
            const signature = header(request, MESH_SIGNATURE_HEADER)
            const { method, path } = request
            if (
                memberId === undefined ||
                timestamp === undefined ||
                nonce === undefined ||
                signature === undefined ||
                method === undefined ||
                path === undefined
            ) {
                return null
            }

            const member = await options.roster(memberId)
            if (member?.id !== memberId || !member.active) return null

            const seconds = Number(timestamp)
            if (!Number.isFinite(seconds)) return null
            const now = request.now ?? options.now?.() ?? new Date()
            const tolerance = options.toleranceSeconds ?? 300
            if (Math.abs(now.getTime() / 1000 - seconds) > tolerance)
                return null

            const bytes = signatureBytes(signature)
            if (bytes === null) return null
            const signed = meshSignaturePayload({
                method,
                path,
                ...(request.body === undefined ? {} : { body: request.body }),
                timestamp,
                nonce,
            })
            if (
                !verifySignature(
                    null,
                    Buffer.from(signed, 'utf8'),
                    member.publicKey,
                    bytes
                )
            ) {
                return null
            }

            // AFTER the signature: an unauthenticated caller must not be able to fill the replay table.
            if (!(await options.replay.claim(nonce, seconds))) return null
            return meshMemberActor({
                memberId,
                ...(member.role === undefined ? {} : { role: member.role }),
            })
        },
    }
}

/** SHA-256 of a setup-claim token, which is what the database stores (never the token). */
export function hashSetupClaim(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex')
}

export interface SetupClaimStore {
    /** Atomically consume the hash; true only for the one caller that won. */
    consume(tokenHash: string): Promise<boolean>
}

/**
 * The first-boot claim (`AUTH-016`/`AUTH-059`): the token comes from the operator terminal, is shown once, and is stored
 * hashed. Consumption is delegated to the store so the single-use guarantee is one `UPDATE … WHERE used_at IS NULL`
 * rather than a read-then-write race.
 *
 * With neither an expected hash nor a store configured the verifier refuses everything: a claim nobody can check must not
 * mint an owner.
 */
export function setupClaimVerifier(options: {
    readonly expectedHash?: string
    readonly store?: SetupClaimStore
}): CredentialVerifier {
    return {
        kind: 'setup_claim',
        matches: (request) => header(request, SETUP_CLAIM_HEADER) !== undefined,
        verify: async (request) => {
            const token = header(request, SETUP_CLAIM_HEADER)
            if (token === undefined) return null
            if (
                options.expectedHash === undefined &&
                options.store === undefined
            )
                return null

            const hash = hashSetupClaim(token)
            if (
                options.expectedHash !== undefined &&
                !equalHex(hash, options.expectedHash)
            ) {
                return null
            }
            if (options.store !== undefined) {
                const won = await options.store.consume(hash)
                if (!won) return null
            }
            return setupClaimActor()
        },
    }
}
