/** Stored on-call rows, as the BFF reads them from identity's internal contract. */

export type OnCallScheduleRow = {
    id: string
    name: string
    timezone: string
    enabled: boolean
    rotationAnchor: string
    handoffWeekday: number
    handoffTime: string
    createdAt: Date
    updatedAt: Date
}

export type OnCallMemberRow = {
    id: string
    scheduleId: string
    userId: string
    position: number
    createdAt: Date
}

export type OnCallOverrideRow = {
    id: string
    scheduleId: string
    userId: string
    startsAt: Date
    endsAt: Date
    reason: string | null
    createdBy: string | null
    createdAt: Date
}

export type EscalationPolicyRow = {
    id: string
    name: string
    description: string | null
    enabled: boolean
    isDefault: boolean
    scheduleId: string | null
    repeatCount: number
    repeatAfterMinutes: number
    createdAt: Date
    updatedAt: Date
}

export type EscalationStepRow = {
    id: string
    policyId: string
    position: number
    afterMinutes: number
    channelIds: string[]
    userIds: string[]
    createdAt: Date
}

export type IncidentEscalationRow = {
    id: string
    notificationIncidentId: string
    resourceKey: string
    eventType: string
    policyId: string | null
    scheduleId: string | null
    status: 'active' | 'acknowledged' | 'resolved' | 'exhausted' | 'stopped'
    cycle: number
    cycleStartedAt: Date
    nextDueAt: Date | null
    lastDispatchedAt: Date | null
    acknowledgedAt: Date | null
    acknowledgedBy: string | null
    resolvedAt: Date | null
    stoppedAt: Date | null
    stopReason: string | null
    createdAt: Date
    updatedAt: Date
}

export type EscalationEventRow = {
    id: string
    escalationId: string
    stepId: string | null
    stepPosition: number
    cycle: number
    status: 'delivering' | 'delivered' | 'partial' | 'failed' | 'no_target'
    scheduledFor: Date
    attemptedAt: Date | null
    channelIds: string[]
    userIds: string[]
    error: string | null
    createdAt: Date
}

export type OnCallScheduleView = {
    readonly schedule: OnCallScheduleRow
    readonly members: readonly OnCallMemberRow[]
}

export type OnCallPolicyView = {
    readonly policy: EscalationPolicyRow
    readonly steps: readonly EscalationStepRow[]
}

export type EscalationStateView = {
    readonly escalation: IncidentEscalationRow
    readonly policyName: string | null
    readonly scheduleName: string | null
}

export type EscalationEventView = {
    readonly event: EscalationEventRow
    readonly resourceKey: string
    readonly eventType: string
    readonly policyName: string | null
}

export type OnCallUserRow = {
    readonly id: string
    readonly name: string
    readonly email: string
}

export type OnCallChannelRow = {
    readonly id: string
    readonly name: string
    readonly kind: string
}

export type EscalationStepInput = {
    readonly afterMinutes: number
    readonly channelIds: readonly string[]
    readonly userIds: readonly string[]
}

export type CreateScheduleInput = {
    readonly name: string
    readonly timezone: string
    readonly enabled: boolean
    readonly rotationAnchor: string
    readonly handoffWeekday: number
    readonly handoffTime: string
    readonly memberIds: readonly string[]
}

export type UpdateScheduleInput = Partial<CreateScheduleInput>

export type CreateOverrideInput = {
    readonly scheduleId: string
    readonly userId: string
    readonly startsAt: Date
    readonly endsAt: Date
    readonly reason: string | null
    readonly createdBy: string | null
}

export type CreatePolicyInput = {
    readonly name: string
    readonly description: string | null
    readonly enabled: boolean
    readonly isDefault: boolean
    readonly scheduleId: string | null
    readonly repeatCount: number
    readonly repeatAfterMinutes: number
    readonly steps: readonly EscalationStepInput[]
}

export type UpdatePolicyInput = Partial<CreatePolicyInput>
