import { ORPCError } from '@orpc/client'

import {
    IMAGE_SCAN_UNAVAILABLE_CODE,
    IMAGE_SCAN_UNAVAILABLE_STATUS,
    type ImageScanUnavailablePayload,
} from '@deployer/bff-contracts'

/** Why the persisted scan surface could not answer. */
export type ImageScanUnavailableDependency =
    ImageScanUnavailablePayload['dependency']

/**
 * The repository-level refusal when a scan/lifecycle/policy table is missing. The service maps
 * this to the contract's typed `IMAGE_SCAN_UNAVAILABLE` error so a screen never renders an
 * unavailable store as an empty, clean rollup.
 */
export class ImageScanTablesUnavailable {
    readonly _tag = 'ImageScanTablesUnavailable' as const
    constructor(readonly reason: string) {}
}

export function isImageScanTablesUnavailable(
    error: unknown
): error is ImageScanTablesUnavailable {
    return (
        typeof error === 'object' &&
        error !== null &&
        (error as { readonly _tag?: unknown })._tag ===
            'ImageScanTablesUnavailable'
    )
}

export type ImageScanUnavailableError = ORPCError<
    typeof IMAGE_SCAN_UNAVAILABLE_CODE,
    ImageScanUnavailablePayload
>

/**
 * The typed 503 refusal, constructed to match the contract triple exactly (same shape as the
 * fleet's `node-scope.ts`). `status` is declared on the contract, not `ORPCError`'s options.
 */
export function imageScanUnavailableOrpcError(
    dependency: ImageScanUnavailableDependency,
    reason: string
): ImageScanUnavailableError {
    const options = {
        status: IMAGE_SCAN_UNAVAILABLE_STATUS,
        message: `The persisted image scan data is unavailable (${dependency}): ${reason}`,
        data: { dependency, reason },
    }
    return new ORPCError(IMAGE_SCAN_UNAVAILABLE_CODE, options)
}
