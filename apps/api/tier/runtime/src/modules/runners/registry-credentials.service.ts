import { Context, Effect } from 'effect'

import {
    imageRegistryHost,
    sameRegistryHost,
    toRegistryAuthConfig,
    type RegistryCredential,
} from '@deployer/docker'
import {
    fleetInternalReadsContract,
    PeerReads,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import { RuntimeInvalid } from '../../core/runtime.errors'
import { registryPushConfig } from '../deployment/builders/registry-config'

/**
 * The registry credentials the runtime acts with (CLUSTER-050).
 *
 * Fleet owns the rows and the CRUD surface; a deploy runs in this service, so the read happens here,
 * over the SAME global database, against the same `registries` table. The password column decrypts on
 * read and the payloads this service returns are engine `authconfig` values — never logged, never part
 * of a result, only handed to dockerode.
 */
/** The peer client is injected; methods read no Effect context of their own. */
export type RegistryCredentialsRequirements = never

type RegistryCredentialRow = {
    readonly host: string
    readonly username: string
    readonly password: string
    readonly isActive: boolean
}

export type RegistryCredentialsShape = {
    /** Every usable credential, for a build's `registryconfig` (the engine resolves one per base image). */
    readonly list: () => Effect.Effect<
        RegistryCredential[],
        RuntimeInvalid,
        RegistryCredentialsRequirements
    >
    /**
     * The auth payload for `image`, or null for a public image.
     *
     * A registry the platform has a credential for but cannot use is a FAILURE: an anonymous pull of a
     * private image only surfaces as the daemon's opaque `unauthorized`.
     */
    readonly authForImage: (
        image: string
    ) => Effect.Effect<
        ReturnType<typeof toRegistryAuthConfig> | null,
        RuntimeInvalid,
        RegistryCredentialsRequirements
    >
}

class RegistryCredentialsImpl implements RegistryCredentialsShape {
    constructor(private readonly peer?: PeerReads) {}

    private rows(): Effect.Effect<RegistryCredentialRow[], RuntimeInvalid> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { rows } = yield* peer.call(
                'fleet',
                fleetInternalReadsContract,
                (client) => client.registryCredentials({ activeOnly: true })
            )
            return rows.map((row) => ({
                host: row.host,
                username: row.username,
                password: row.password,
                isActive: row.isActive,
            }))
        }).pipe(
            Effect.catch((cause) =>
                Effect.fail(
                    new RuntimeInvalid({
                        reason: `Could not read the registry credentials: ${
                            cause instanceof Error
                                ? cause.message
                                : String(cause)
                        }`,
                    })
                )
            )
        )
    }

    list(): ReturnType<RegistryCredentialsShape['list']> {
        return Effect.gen({ self: this }, function* () {
            const rows = yield* this.rows()
            return rows
                .filter((row) => row.isActive && row.password.length > 0)
                .map((row) => ({
                    host: row.host,
                    username: row.username,
                    password: row.password,
                }))
        })
    }

    authForImage(
        image: string
    ): ReturnType<RegistryCredentialsShape['authForImage']> {
        return Effect.gen({ self: this }, function* () {
            const host = imageRegistryHost(image)
            const rows = yield* this.rows()
            const row = rows.find((entry) => sameRegistryHost(entry.host, host))
            if (row === undefined) {
                // A host the platform itself pushes to is private by construction: without the
                // credential the task would pull anonymously and fail at the node, not here.
                const pushHost = registryPushConfig()?.prefix
                if (
                    pushHost !== undefined &&
                    sameRegistryHost(imageRegistryHost(pushHost), host)
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `No registry credential is configured for '${host}', but ${image} comes from the platform's own registry. Add one under Providers → Registries.`,
                        })
                    )
                }
                return null
            }
            if (!row.isActive) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `The registry credential for '${row.host}' is disabled, so ${image} would be pulled anonymously. Enable it or remove it.`,
                    })
                )
            }
            if (row.password.length === 0) {
                return yield* Effect.fail(
                    new RuntimeInvalid({
                        reason: `The registry credential for '${row.host}' has no password or token, so ${image} cannot be pulled. Set a new credential.`,
                    })
                )
            }
            return toRegistryAuthConfig({
                host: row.host,
                username: row.username,
                password: row.password,
            })
        })
    }
}

/**
 * `live` yields the global database when a method runs, so methods stay requirement-free for their
 * callers apart from the two database tags: a runner, the compose realizer and the artifact builder
 * consume the tag without dragging a constructed handle through every intermediate type.
 */
export class RegistryCredentials extends Context.Service<
    RegistryCredentials,
    RegistryCredentialsShape
>()('runtime/RegistryCredentials') {
    static readonly live = RegistryCredentialsImpl
}
