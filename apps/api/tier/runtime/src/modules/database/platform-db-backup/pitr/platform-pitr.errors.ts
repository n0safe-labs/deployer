import { ORPCError } from '@orpc/client'

import {
    PLATFORM_PITR_DEPENDENCY_MISSING_CODE,
    PLATFORM_PITR_REFUSED_CODE,
    type PlatformPitrDependencyMissingPayload,
    type PlatformPitrRefusedPayload,
} from '@deployer/runtime-contracts/modules/platform-db-pitr'

import { PlatformPitrDependencyMissing } from './platform-pitr-dependency-missing.error'
import { PlatformPitrRefused } from './platform-pitr-refused.error'

/**
 * Map our domain errors to the two custom ORPC errors declared by
 * `platformPitrErrorContracts`. Every other failure is returned unchanged so
 * the standard domain-error mapper keeps handling it.
 */
export function toPlatformPitrOrpcError(error: unknown): unknown {
    if (error instanceof PlatformPitrDependencyMissing) {
        const message = error.reason
        const payload: PlatformPitrDependencyMissingPayload = {
            statusCode: 424,
            code: error.code,
            message,
            orpcCode: PLATFORM_PITR_DEPENDENCY_MISSING_CODE,
            reason: error.reason,
            dependency: error.dependency,
            manualPath: error.manualPath,
        }
        return new ORPCError(PLATFORM_PITR_DEPENDENCY_MISSING_CODE, {
            message,
            data: payload,
        })
    }
    if (error instanceof PlatformPitrRefused) {
        const message = error.reason
        const payload: PlatformPitrRefusedPayload = {
            statusCode: 409,
            code: error.code,
            message,
            orpcCode: PLATFORM_PITR_REFUSED_CODE,
            reason: error.reason,
            dependency: error.dependency,
            manualPath: error.manualPath,
        }
        return new ORPCError(PLATFORM_PITR_REFUSED_CODE, {
            message,
            data: payload,
        })
    }
    return error
}
