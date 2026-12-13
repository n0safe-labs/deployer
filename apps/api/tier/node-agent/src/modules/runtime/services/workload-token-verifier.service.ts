import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { Clock, Effect } from 'effect'

import { UnixAuthError } from '@deployer/effect-unix'
import type { UnixAuthInput, WorkloadPrincipal } from '@deployer/effect-unix'

import { NodeIdentity } from '../../mesh/services/node-identity.service'

/**
 * One workload's entry in the token registry.
 *
 * The registry file is a JSON array of these records:
 * `{ tokenHash (sha256 hex), workloadId, serviceId, deploymentId, projectId, environment, node? (string), scopes:
 * string[], expiresAt (epoch ms) }`.
 */
export type WorkloadTokenRecord = {
    /** sha256 hex of the workload's bearer token. The plaintext never reaches the file. */
    readonly tokenHash: string
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly projectId: string
    readonly environment: string
    /** The node this token is bound to, when the registry pins one. Unset admits any node. */
    readonly node?: string | undefined
    readonly scopes: readonly string[]
    /** Epoch milliseconds. */
    readonly expiresAt: number
}

/** Constant-time, and a length mismatch is a mismatch: hashes of different sizes never compare equal. */
const tokenHashMatches = (
    expectedHex: string,
    presentedHex: string
): boolean => {
    const expected = Buffer.from(expectedHex, 'hex')
    const presented = Buffer.from(presentedHex, 'hex')
    return (
        expected.length === presented.length &&
        timingSafeEqual(expected, presented)
    )
}

/**
 * The registry path from the environment, read at instantiation (the example TokenVerifier
 * precedent), so a spec may set `NODE_AGENT_RUNTIME_TOKENS_FILE` before the module compiles or
 * pass the path to the constructor explicitly.
 */
function tokensFileFromEnv(): string | undefined {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime workload token registry, not a build variable
    return process.env.NODE_AGENT_RUNTIME_TOKENS_FILE
}

/**
 * Verifies workload bearer tokens against the agent's token registry.
 *
 * The registry is interim: deploy-time minting replaces it in a later milestone, so nothing here
 * mints, rotates or revokes a token — it only reads. The file is re-read on every call (no
 * caching), so a rotation lands by replacing the file and the next request sees it. Plaintext
 * tokens are never stored or compared: only their sha256 hex digests are, compared in constant
 * time.
 *
 * Fail-closed, and deliberately uninformative: no token, no matching hash, an expired entry and
 * a node mismatch are all the same 401 (never say which). An unconfigured, missing or
 * unparseable registry is a 500 (`WORKLOAD_TOKENS_UNAVAILABLE`) — that is the agent's fault, not
 * the workload's — and the `Effect.try` catch maps every read failure to that `UnixAuthError`,
 * so the fail channel stays `UnixAuthError` only.
 *
 * The requirement channel: `verify` returns `Effect<WorkloadPrincipal, UnixAuthError,
 * NodeIdentity>`, NOT the shape's `Effect<WorkloadPrincipal, UnixAuthError>` (R = never). There
 * is deliberately no `implements UnixAuthProviderShape`: the gap is closed at runtime, not at
 * the type level — `host.run` executes the auth bridge in the app-wide context, and the global
 * `AgentLocalModule` exports `NodeIdentity` into it. Nest's `useClass` wiring is token-based, so
 * the class stays shape-compatible without claiming the shape.
 */
export class WorkloadTokenVerifier {
    constructor(
        private readonly tokensFile: string | undefined = tokensFileFromEnv()
    ) {}

    verify(
        input: UnixAuthInput
    ): Effect.Effect<WorkloadPrincipal, UnixAuthError, NodeIdentity> {
        const unauthenticated = (): UnixAuthError =>
            new UnixAuthError({
                status: 401,
                code: 'UNAUTHENTICATED',
                message: 'A valid workload token is required.',
            })
        const tokensUnavailable = (): UnixAuthError =>
            new UnixAuthError({
                status: 500,
                code: 'WORKLOAD_TOKENS_UNAVAILABLE',
                message:
                    'The workload token registry is unavailable: its file is not configured, unreadable, or invalid.',
            })

        const token = input.token
        const tokensFile = this.tokensFile
        return Effect.gen(function* () {
            // The transport already 401s a missing/malformed Bearer header before
            // `verify` (the token arrives here as `undefined`); guard anyway so
            // this provider fails closed if it is ever wired without it.
            if (token === undefined) {
                return yield* Effect.fail(unauthenticated())
            }

            const records = yield* Effect.try({
                try: (): readonly WorkloadTokenRecord[] => {
                    if (tokensFile === undefined) {
                        throw new Error(
                            'NODE_AGENT_RUNTIME_TOKENS_FILE is not configured'
                        )
                    }
                    const parsed = JSON.parse(
                        readFileSync(tokensFile, 'utf8')
                    ) as unknown
                    if (!Array.isArray(parsed)) {
                        throw new Error('the token registry is not an array')
                    }
                    return parsed as WorkloadTokenRecord[]
                },
                catch: () => tokensUnavailable(),
            })

            const presentedHash = createHash('sha256')
                .update(token)
                .digest('hex')
            const entry = records.find((record) =>
                tokenHashMatches(record.tokenHash, presentedHash)
            )
            if (entry === undefined) {
                return yield* Effect.fail(unauthenticated())
            }

            // Expiry is the provider's job: the transport trusts `expiresAt`
            // and never enforces it, so an expired entry must reject here.
            const now = yield* Clock.currentTimeMillis
            if (entry.expiresAt <= now) {
                return yield* Effect.fail(unauthenticated())
            }

            // `NodeIdentity` is yielded for every matched, unexpired entry —
            // not only when `entry.node` pins a node — because the principal's
            // `node` is required either way: the pinned node when the registry
            // names one, this node's id when it does not.
            const identity = yield* NodeIdentity
            if (entry.node !== undefined && entry.node !== identity.nodeId) {
                return yield* Effect.fail(unauthenticated())
            }

            return {
                workloadId: entry.workloadId,
                serviceId: entry.serviceId,
                deploymentId: entry.deploymentId,
                projectId: entry.projectId,
                environment: entry.environment,
                node: entry.node ?? identity.nodeId,
                scopes: [...entry.scopes],
                expiresAt: entry.expiresAt,
            }
        })
    }
}
