import { desc, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { dockerImageSecurityScans } from '@deployer/schema/global/runtime/docker-security-scan'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'

import type { StoredScanRow } from '../project-registry-images/project-registry-images.policy'

/**
 * The EXISTING scanner's stored verdict, read by normalized identifier.
 *
 * `docker_image_security_scans` is written by the docker image scan path
 * (`DockerImageScansStore`); this read does not scan, does not parse scanner
 * output and does not invent a verdict. It picks the newest generation of the
 * first identifier that has a row — the same ordering the docker repository
 * uses — so the panel shows exactly what the scanner last stored.
 */
export type ProjectRegistryScanStoreShape = {
    readonly latestFor: (
        identifiers: readonly string[]
    ) => Effect.Effect<
        StoredScanRow | null,
        RuntimeInvalid,
        RuntimeDb | RuntimeDatabasePort
    >
}

function scanFailure(): RuntimeInvalid {
    return new RuntimeInvalid({
        reason: 'The stored image scans could not be read.',
    })
}

class ProjectRegistryScanStoreImpl implements ProjectRegistryScanStoreShape {
    latestFor(
        identifiers: readonly string[]
    ): ReturnType<ProjectRegistryScanStoreShape['latestFor']> {
        if (identifiers.length === 0) return Effect.succeed(null)
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database
                .use(async (db) => {
                    const [row] = await db
                        .select({
                            vulnerabilities:
                                dockerImageSecurityScans.vulnerabilities,
                            scanSummary: dockerImageSecurityScans.scanSummary,
                            scanStatus: dockerImageSecurityScans.scanStatus,
                            lastUpdated: dockerImageSecurityScans.lastUpdated,
                        })
                        .from(dockerImageSecurityScans)
                        .where(
                            inArray(
                                dockerImageSecurityScans.imageIdentifierNormalized,
                                [...identifiers]
                            )
                        )
                        .orderBy(
                            desc(dockerImageSecurityScans.imageGeneration),
                            desc(dockerImageSecurityScans.lastUpdated)
                        )
                        .limit(1)
                    return row ?? null
                })
                .pipe(Effect.mapError(() => scanFailure()))
        })
    }
}

export class ProjectRegistryScanStore extends Context.Service<
    ProjectRegistryScanStore,
    ProjectRegistryScanStoreShape
>()('runtime/ProjectRegistryScanStore') {
    static readonly live = ProjectRegistryScanStoreImpl
}
