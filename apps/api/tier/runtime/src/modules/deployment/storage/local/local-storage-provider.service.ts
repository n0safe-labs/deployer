import { Effect } from 'effect'
import z from 'zod/v4'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import {
    deploymentStorageBindingSchema,
    type DeploymentStorageBinding,
    type DeploymentStorageProvider,
} from '../base/storage-provider.interface'
import {
    extractStorageConfig,
    resolveAutoRedeployOnUpdate,
    resolveMountPath,
    resolveUpdateStrategy,
} from '../base/storage-provider.utils'

import type { RuntimeInvalid } from '../../../../core/runtime.errors'
import type { DeploymentStoragePolicy } from '../base/storage-policy.schema'

const localStorageConfigSchema = z
    .object({
        type: z.literal('local').optional(),
        local: z
            .object({
                rootPath: z.string().min(1).optional(),
                watchPath: z.string().min(1).optional(),
            })
            .optional(),
    })
    .loose()

function resolveLocalPath(
    candidate: string | undefined,
    fallback: string
): string {
    if (!candidate) {
        return fallback
    }

    const normalized = candidate.trim()
    if (!normalized || normalized.includes('\u0000')) {
        return fallback
    }

    return normalized
}

export const localStorageProvider: DeploymentStorageProvider = {
    storageType: 'local',

    resolveStorageBinding(
        input: DeploymentTriggerInput,
        serviceStorageConfig?: DeploymentStoragePolicy
    ): Effect.Effect<DeploymentStorageBinding | null, RuntimeInvalid> {
        const storageConfig = extractStorageConfig(input, serviceStorageConfig)
        const parsed = localStorageConfigSchema.safeParse(storageConfig ?? {})

        if (!parsed.success) {
            return Effect.succeed(null)
        }

        const autoRedeployOnUpdate = resolveAutoRedeployOnUpdate(storageConfig)
        const rootPath = resolveLocalPath(
            parsed.data.local?.rootPath,
            './storage/local'
        )
        const watchPath = resolveLocalPath(
            parsed.data.local?.watchPath,
            rootPath
        )
        const mountPath = resolveMountPath(storageConfig)

        // A relative root is the DEFAULT and lives inside the runtime process.
        // Docker can only bind a HOST path, so a containerized platform must
        // turn it into a named volume; an explicit absolute path is a real host
        // path and keeps the bind (a file share the operator set up).
        const isHostPath =
            rootPath.startsWith('/') ||
            rootPath.startsWith('~') ||
            /^[A-Za-z]:[\\/]/.test(rootPath)
        if (!isHostPath) {
            const environment = input.environment.replace(
                /[^a-zA-Z0-9_.-]/g,
                '-'
            )
            const volumeName = `deployer-storage-${input.serviceId.slice(0, 12)}-${environment}`
            return Effect.sync(() =>
                deploymentStorageBindingSchema.parse({
                    storageType: 'volume',
                    autoRedeployOnUpdate,
                    updateStrategy: resolveUpdateStrategy(autoRedeployOnUpdate),
                    mountPath,
                    metadata: {
                        volumeName,
                        rootPath,
                        watchPath,
                    },
                })
            )
        }

        return Effect.sync(() =>
            deploymentStorageBindingSchema.parse({
                storageType: 'local',
                autoRedeployOnUpdate,
                updateStrategy: resolveUpdateStrategy(autoRedeployOnUpdate),
                mountPath,
                metadata: {
                    rootPath,
                    watchPath,
                },
            })
        )
    },
}
