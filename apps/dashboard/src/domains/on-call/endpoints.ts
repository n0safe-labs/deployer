'use client'

import { orpc } from '@/lib/orpc'

/** The on-call domain's oRPC endpoints, flat-aliased. */
export const onCallEndpoints = {
    overview: orpc.onCall.overview,
    createSchedule: orpc.onCall.createSchedule,
    updateSchedule: orpc.onCall.updateSchedule,
    deleteSchedule: orpc.onCall.deleteSchedule,
    createOverride: orpc.onCall.createOverride,
    deleteOverride: orpc.onCall.deleteOverride,
    createPolicy: orpc.onCall.createPolicy,
    updatePolicy: orpc.onCall.updatePolicy,
    deletePolicy: orpc.onCall.deletePolicy,
} as const

export type OnCallEndpoints = typeof onCallEndpoints
