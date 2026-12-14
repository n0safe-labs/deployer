import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { attemptSync } from '@deployer/shared/core/utils/effects'
import { FleetInvalid } from '@/core/fleet.errors'

import { runtimeRunnerOptionsSchema } from '../../../base/runtime-runner-options.schema'
import { resolveRuntimeRunnerKind } from '../../../base/runtime-runner-options.schema'
import { uploadSourceCheckoutContextSchema } from '../../../base/source-provider.interface'

import { UploadBundleRegistryService } from './upload-bundle-registry.service'

import type { RuntimeRunnerOptions } from '../../../base/runtime-runner-options.schema'
import type { CodeProvider } from '../../shared/code-provider.interface'

const uploadSourceContextSchema = z.object({
    sourceType: z.literal('upload'),
    uploadId: z.string().min(1),
    uploadPath: z.string().min(1).optional(),
    fileName: z.string().min(1).optional(),
    fileSize: z.number().nonnegative().optional(),
    customData: z
        .object({
            uploadId: z.string().min(1),
            uploadPath: z.string().min(1).optional(),
            containerImage: z.string().min(1).optional(),
            containerName: z.string().min(1).optional(),
            runtimeRunner: z.string().min(1).optional(),
            networkMode: z.string().min(1).optional(),
            cpuShares: z.number().positive().optional(),
            memoryLimitBytes: z.number().positive().optional(),
            healthCheckMaxRetries: z.number().int().positive().optional(),
            healthCheckRetryIntervalMs: z.number().int().positive().optional(),
            runtimeRunnerOptions: runtimeRunnerOptionsSchema.optional(),
        })
        .loose(),
})

function buildRuntimeRunnerOptionsFallback(input: {
    runtimeRunnerOptions?: RuntimeRunnerOptions
    runtimeRunner?: string
    containerName?: string
    networkMode?: string
    cpuShares?: number
    memoryLimitBytes?: number
    healthCheckMaxRetries?: number
    healthCheckRetryIntervalMs?: number
}): RuntimeRunnerOptions | null {
    if (input.runtimeRunnerOptions) {
        return input.runtimeRunnerOptions
    }

    const runner = resolveRuntimeRunnerKind(input.runtimeRunner)
    const options: Record<string, unknown> = {
        runner,
        ...(input.containerName ? { containerName: input.containerName } : {}),
        ...(input.networkMode ? { networkMode: input.networkMode } : {}),
        ...(typeof input.cpuShares === 'number'
            ? { cpuShares: input.cpuShares }
            : {}),
        ...(typeof input.memoryLimitBytes === 'number'
            ? { memoryLimitBytes: input.memoryLimitBytes }
            : {}),
        ...(typeof input.healthCheckMaxRetries === 'number'
            ? { healthCheckMaxRetries: input.healthCheckMaxRetries }
            : {}),
        ...(typeof input.healthCheckRetryIntervalMs === 'number'
            ? { healthCheckRetryIntervalMs: input.healthCheckRetryIntervalMs }
            : {}),
    }

    const parsed = runtimeRunnerOptionsSchema.safeParse(options)
    return parsed.success ? parsed.data : null
}

/** The provider for an uploaded archive: the bundle is on disk, the trigger names it. */
export type UploadSourceProviderServiceShape = CodeProvider

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class UploadSourceProviderService extends Context.Service<
    UploadSourceProviderService,
    UploadSourceProviderServiceShape
>()('fleet/UploadSourceProviderService') {
    static readonly live = class UploadSourceProviderServiceImpl implements UploadSourceProviderServiceShape {
        resolveSourceCheckout(
            input: DeploymentTriggerInput
        ): ReturnType<
            UploadSourceProviderServiceShape['resolveSourceCheckout']
        > {
            return Effect.gen(function* () {
                const source = input.source
                if (source?.sourceType !== 'upload') return null

                const parsed = uploadSourceContextSchema.safeParse(source)
                if (!parsed.success) {
                    return yield* new FleetInvalid({
                        reason: 'Upload source requires valid source with customData.uploadId',
                    })
                }

                // `uploadId`/`uploadPath` are declared BOTH at the root of the source and
                // inside `customData`, and the provider used to read only the nested copies.
                // A caller that followed the root-level schema — which is the documented
                // shape this source type validates — was then told its bundle
                // "was not found", naming a field it had in fact supplied. Prefer the
                // nested value (the more specific one) and fall back to the root.
                const { customData, fileName, fileSize } = parsed.data
                const uploadId = customData.uploadId
                const declaredUploadPath =
                    customData.uploadPath ?? parsed.data.uploadPath
                const registryRecord = declaredUploadPath
                    ? null
                    : yield* (yield* UploadBundleRegistryService).findByUploadId(
                          uploadId
                      )

                if (!declaredUploadPath && !registryRecord) {
                    return yield* new FleetInvalid({
                        reason: `Upload bundle with id '${uploadId}' was not found. Upload the archive first via /deployments/upload-bundle.`,
                    })
                }

                const resolvedUploadPath =
                    declaredUploadPath ?? registryRecord?.uploadPath
                const resolvedFileName = fileName ?? registryRecord?.fileName
                const resolvedFileSize =
                    typeof fileSize === 'number'
                        ? fileSize
                        : registryRecord?.fileSize

                if (!resolvedUploadPath) {
                    return yield* new FleetInvalid({
                        reason: `Upload source with id '${uploadId}' is missing a resolved upload path`,
                    })
                }

                const runtimeRunnerOptions = buildRuntimeRunnerOptionsFallback({
                    runtimeRunnerOptions: customData.runtimeRunnerOptions,
                    runtimeRunner: customData.runtimeRunner,
                    containerName: customData.containerName,
                    networkMode: customData.networkMode,
                    cpuShares: customData.cpuShares,
                    memoryLimitBytes: customData.memoryLimitBytes,
                    healthCheckMaxRetries: customData.healthCheckMaxRetries,
                    healthCheckRetryIntervalMs:
                        customData.healthCheckRetryIntervalMs,
                })

                return yield* attemptSync(() =>
                    uploadSourceCheckoutContextSchema.parse({
                        provider: 'upload',
                        uploadId,
                        uploadPath: resolvedUploadPath,
                        ...(resolvedFileName
                            ? { fileName: resolvedFileName }
                            : {}),
                        ...(typeof resolvedFileSize === 'number'
                            ? { fileSize: resolvedFileSize }
                            : {}),
                        // Backward compatibility only: runtime/build concerns should be sent via
                        // trigger input execution config (execution.builder / execution.runner / execution.healthChecks).
                        ...(customData.containerImage
                            ? { containerImage: customData.containerImage }
                            : {}),
                        ...(customData.containerName
                            ? { containerName: customData.containerName }
                            : {}),
                        ...(customData.runtimeRunner
                            ? { runtimeRunner: customData.runtimeRunner }
                            : {}),
                        ...(customData.networkMode
                            ? { networkMode: customData.networkMode }
                            : {}),
                        ...(typeof customData.cpuShares === 'number'
                            ? { cpuShares: customData.cpuShares }
                            : {}),
                        ...(typeof customData.memoryLimitBytes === 'number'
                            ? { memoryLimitBytes: customData.memoryLimitBytes }
                            : {}),
                        ...(typeof customData.healthCheckMaxRetries === 'number'
                            ? {
                                  healthCheckMaxRetries:
                                      customData.healthCheckMaxRetries,
                              }
                            : {}),
                        ...(typeof customData.healthCheckRetryIntervalMs ===
                        'number'
                            ? {
                                  healthCheckRetryIntervalMs:
                                      customData.healthCheckRetryIntervalMs,
                              }
                            : {}),
                        ...(runtimeRunnerOptions
                            ? { runtimeRunnerOptions }
                            : {}),
                    })
                )
            })
        }
    }
}
