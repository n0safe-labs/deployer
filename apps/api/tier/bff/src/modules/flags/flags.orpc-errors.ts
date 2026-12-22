import { ORPCError } from '@orpc/client'

import {
    featureFlagChangePendingApprovalCode,
    featureFlagScheduleConflictCode,
    type FeatureFlagScheduleConflictPayload,
    type FeatureFlagScheduleConflictReason,
} from '@deployer/bff-contracts/modules/flags'

/**
 * Custom 409 refusals for the scheduled-change surface.
 *
 * The standard domain error mechanism maps by kind and would collapse these
 * into one generic `CONFLICT`. Declared codes keep the two states distinct so a
 * screen can explain "still waiting for approval" vs "the flag moved".
 */
export function featureFlagScheduleConflictError(input: {
    readonly code:
        | typeof featureFlagChangePendingApprovalCode
        | typeof featureFlagScheduleConflictCode
    readonly reason: FeatureFlagScheduleConflictReason
    readonly message: string
}): ORPCError<string, FeatureFlagScheduleConflictPayload> {
    const data: FeatureFlagScheduleConflictPayload = {
        statusCode: 409,
        code: input.code,
        message: input.message,
        orpcCode: input.code,
        reason: input.reason,
    }
    return new ORPCError(input.code, {
        message: input.message,
        data,
    })
}

export function featureFlagPendingApprovalError(): ORPCError<
    string,
    FeatureFlagScheduleConflictPayload
> {
    return featureFlagScheduleConflictError({
        code: featureFlagChangePendingApprovalCode,
        reason: 'flag_change_pending_approval',
        message:
            'That scheduled change is still waiting for approval and cannot be applied yet.',
    })
}

export function featureFlagScheduleConflictConflictError(
    message = 'The scheduled change no longer matches the flag or cannot be applied.'
): ORPCError<string, FeatureFlagScheduleConflictPayload> {
    return featureFlagScheduleConflictError({
        code: featureFlagScheduleConflictCode,
        reason: 'flag_schedule_conflict',
        message,
    })
}

/** Re-export so service specs can assert the reason literal without importing contracts. */
export const FLAG_SCHEDULE_CONFLICT_REASONS: readonly FeatureFlagScheduleConflictReason[] =
    ['flag_change_pending_approval', 'flag_schedule_conflict']
