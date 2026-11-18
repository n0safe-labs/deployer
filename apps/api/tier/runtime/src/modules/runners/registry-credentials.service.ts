import { Context, Effect } from 'effect'

import {
    imageRegistryHost,
    sameRegistryHost,
    toRegistryAuthConfig,
    type RegistryCredential,
} from '@deployer/docker'
import type { DbShape } from '@deployer/effect-infra'
import {
    registries,
    type RegistryRow,
} from '@deployer/nest-schema/global/fleet/registries'
import type {
    GlobalDatabase,
    GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'

import { runtimeDbOver } from '../../core/database/runtime-db'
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
export type RegistryCredentialsShape = {
    /** Every usable credential, for a build's `registryconfig` (the engine resolves one per base image). */
    readonly list: () => Effect.Effect<RegistryCredential[], RuntimeInvalid>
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
        RuntimeInvalid
    >
}

class RegistryCredentialsImpl implements RegistryCredentialsShape {
    /**
     * The shared DB service, exactly like `DeploymentRepository`: the handle is
     * derived with `runtimeDbOver` so no caller has to thread the lazy Db through.
     */
    constructor(
        databaseService: GlobalDatabaseServiceShape,
        /** Test seam: a spec passes its own statement runner. */
        private readonly database: Pick<DbShape<GlobalDatabase>, 'use'> =
            runtimeDbOver(databaseService)
    ) {}

    private rows(): Effect.Effect<RegistryRow[], RuntimeInvalid> {
        return this.database.use(async (db) => db.select().from(registries))
            .pipe(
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
            const row = rows.find((entry) =>
                sameRegistryHost(entry.host, host)
            )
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
 * `live` takes the shared global database (the module injects it), so methods stay requirement-free:
 * a runner, the compose realizer and the artifact builder consume the tag without dragging `RuntimeDb`
 * through every intermediate type.
 */
export class RegistryCredentials extends Context.Service<
    RegistryCredentials,
    RegistryCredentialsShape
>()('runtime/RegistryCredentials') {
    static readonly live = RegistryCredentialsImpl
}
