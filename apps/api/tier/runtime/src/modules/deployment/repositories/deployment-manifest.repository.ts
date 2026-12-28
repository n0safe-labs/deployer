import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import { deploymentManifests } from '@deployer/schema/global/runtime/deployment-manifest'
import type { GlobalTransaction } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    buildDeploymentManifestRecord,
    type DeploymentManifestDeploymentRow,
} from '../services/deployment-manifest/deployment-manifest'

/**
 * C02: the sealed manifest write, always on the caller's transaction.
 *
 * `deployments.release_manifest` and this row are two views of ONE fact. They are
 * written together: the deployment INSERT seals its row in the same transaction, and
 * every later merge re-seals both. The upsert makes a re-run (or a legacy deployment
 * receiving a post-migration merge) idempotent instead of a second attempt row.
 */
export function sealDeploymentManifest(
    tx: GlobalTransaction,
    deployment: DeploymentManifestDeploymentRow,
    options: {
        manifest?: Record<string, unknown>
        imageDigest?: string
    } = {}
) {
    // A real deployment row always carries the tenant/service identity the seal
    // mirrors. A projection or a partial test double cannot describe a sealed row.
    if (
        typeof deployment.id !== 'string' ||
        typeof deployment.organizationId !== 'string' ||
        typeof deployment.serviceId !== 'string'
    ) {
        return Effect.void
    }

    const body = options.manifest ?? deployment.releaseManifest
    if (!isRecord(body)) return Effect.void

    const record = buildDeploymentManifestRecord({
        deployment: {
            ...deployment,
            imageDigest: options.imageDigest ?? deployment.imageDigest,
        },
        manifest: body,
    })

    return Effect.gen(function* () {
        yield* tx
            .insert(deploymentManifests)
            .values(record)
            .onConflictDoUpdate({
                target: deploymentManifests.deploymentId,
                set: {
                    organizationId: record.organizationId,
                    serviceId: record.serviceId,
                    environment: record.environment,
                    environmentId: record.environmentId,
                    schemaVersion: record.schemaVersion,
                    integrityHash: record.integrityHash,
                    planHash: record.planHash,
                    configHash: record.configHash,
                    sourceType: record.sourceType,
                    sourceRef: record.sourceRef,
                    imageRef: record.imageRef,
                    imageDigest: record.imageDigest,
                    scanVerdict: record.scanVerdict,
                    actorUserId: record.actorUserId,
                    actorSystem: record.actorSystem,
                    runnerOptions: record.runnerOptions,
                    manifest: record.manifest,
                    sealedAt: record.sealedAt,
                    updatedAt: new Date(),
                },
            })
    })
}
