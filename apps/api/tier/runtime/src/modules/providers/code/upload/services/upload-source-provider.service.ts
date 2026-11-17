import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { uploadSourceCheckoutContextSchema } from '@deployer/contracts-entities'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import { RuntimeInvalid } from '../../../../../core/runtime.errors'
import {
    matchesSourceType,
    type CodeProviderShape,
} from '../../shared/code-provider.interface'

import type { UploadBundleRegistryShape } from './upload-bundle-registry.service'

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
        })
        .loose(),
})

/** The upload provider over the bundle registry. */
export class UploadSourceProviderImpl implements CodeProviderShape {
    readonly sourceType = 'upload'

    constructor(private readonly bundles: UploadBundleRegistryShape) {}

    resolveSourceCheckout(
        input: DeploymentTriggerInput
    ): ReturnType<CodeProviderShape['resolveSourceCheckout']> {
        return Effect.gen({ self: this }, function* () {
            if (!matchesSourceType(this.sourceType, input)) {
                return null
            }
            const source = input.source
            if (source?.sourceType !== 'upload') {
                return null
            }

            const parsed = uploadSourceContextSchema.safeParse(source)
            if (!parsed.success) {
                return yield* new RuntimeInvalid({
                    reason: 'Upload source requires valid source with customData.uploadId',
                })
            }

            // DEPLOY-031: the archive path is SERVER-OWNED. `uploadPath` is still
            // accepted by the schema for old callers but never read: the bundle is
            // resolved by id from the durable registry, so a client cannot point the
            // build context at an arbitrary server directory.
            const { customData, fileName, fileSize } = parsed.data
            const uploadId = customData.uploadId
            const registryRecord = yield* this.bundles.findByUploadId(uploadId)

            if (!registryRecord) {
                return yield* new RuntimeInvalid({
                    reason: `Upload bundle with id '${uploadId}' was not found. Upload the archive first via /deployments/upload-bundle.`,
                })
            }

            const resolvedUploadPath = registryRecord.uploadPath
            const resolvedFileName = fileName ?? registryRecord.fileName
            const resolvedFileSize =
                typeof fileSize === 'number'
                    ? fileSize
                    : registryRecord.fileSize

            if (!resolvedUploadPath) {
                return yield* new RuntimeInvalid({
                    reason: `Upload source with id '${uploadId}' is missing a resolved upload path`,
                })
            }

            return uploadSourceCheckoutContextSchema.parse({
                provider: 'upload',
                uploadId,
                uploadPath: resolvedUploadPath,
                ...(resolvedFileName ? { fileName: resolvedFileName } : {}),
                ...(typeof resolvedFileSize === 'number'
                    ? { fileSize: resolvedFileSize }
                    : {}),
                // DEPLOY-002: runtime/build concerns are resolved from the saved
                // service, not from `customData`. Only the prebuilt image hint
                // survives (an upload may deploy a prebuilt artifact).
                ...(customData.containerImage
                    ? { containerImage: customData.containerImage }
                    : {}),
                ...(customData.containerName
                    ? { containerName: customData.containerName }
                    : {}),
            })
        })
    }
}

export class UploadSourceProvider extends Context.Service<
    UploadSourceProvider,
    CodeProviderShape
>()('runtime/UploadSourceProvider') {
    static readonly live = UploadSourceProviderImpl
}
