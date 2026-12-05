/**
 * Escalation timing.
 *
 * A step's `afterMinutes` is measured from the START of the current cycle, not from
 * the previous step. That is what makes a delayed worker safe: a step that was due
 * ten minutes ago is still due at the same instant, instead of shifting every later
 * step by the delay.
 *
 * The worker dispatches at most ONE step per escalation per pass. If several steps
 * are overdue after an outage, they go out one per pass rather than as a burst.
 */

export type EscalationStepDefinition = {
    readonly id: string
    readonly position: number
    readonly afterMinutes: number
    readonly channelIds: readonly string[]
    readonly userIds: readonly string[]
}

export type EscalationDecision =
    | {
          readonly kind: 'dispatch'
          readonly step: EscalationStepDefinition
          readonly cycle: number
          readonly scheduledFor: Date
      }
    | {
          readonly kind: 'advance-cycle'
          readonly cycle: number
          readonly cycleStartedAt: Date
      }
    | { readonly kind: 'wait'; readonly dueAt: Date }
    | { readonly kind: 'exhausted' }

export type EscalationPlanInput = {
    readonly steps: readonly EscalationStepDefinition[]
    readonly cycle: number
    readonly cycleStartedAt: Date
    /** Extra passes through the step list; 0 means one pass. */
    readonly repeatCount: number
    readonly repeatAfterMinutes: number
    readonly now: Date
    /** `${cycle}:${stepId}` keys already dispatched in this escalation. */
    readonly attempted: ReadonlySet<string>
}

const MINUTE_MS = 60 * 1000

export function escalationAttemptKey(cycle: number, stepId: string): string {
    return `${String(cycle)}:${stepId}`
}

function ordered(
    steps: readonly EscalationStepDefinition[]
): readonly EscalationStepDefinition[] {
    return [...steps].sort(
        (a, b) => a.position - b.position || a.id.localeCompare(b.id)
    )
}

function dueAt(cycleStartedAt: Date, afterMinutes: number): Date {
    return new Date(
        cycleStartedAt.getTime() + Math.max(afterMinutes, 0) * MINUTE_MS
    )
}

export function planEscalationStep(
    input: EscalationPlanInput
): EscalationDecision {
    const steps = ordered(input.steps)
    if (steps.length === 0) return { kind: 'exhausted' }

    const next = steps.find(
        (step) =>
            !input.attempted.has(escalationAttemptKey(input.cycle, step.id))
    )
    if (next !== undefined) {
        const scheduledFor = dueAt(input.cycleStartedAt, next.afterMinutes)
        return input.now >= scheduledFor
            ? {
                  kind: 'dispatch',
                  step: next,
                  cycle: input.cycle,
                  scheduledFor,
              }
            : { kind: 'wait', dueAt: scheduledFor }
    }

    if (input.cycle >= input.repeatCount) return { kind: 'exhausted' }

    const lastAfter = Math.max(
        ...steps.map((step) => Math.max(step.afterMinutes, 0))
    )
    const nextCycleStartedAt = new Date(
        input.cycleStartedAt.getTime() +
            (lastAfter + Math.max(input.repeatAfterMinutes, 0)) * MINUTE_MS
    )
    return input.now >= nextCycleStartedAt
        ? {
              kind: 'advance-cycle',
              cycle: input.cycle + 1,
              cycleStartedAt: nextCycleStartedAt,
          }
        : { kind: 'wait', dueAt: nextCycleStartedAt }
}

/**
 * The next instant this escalation will do something, given what has already been
 * attempted. Null when there is nothing left to schedule.
 */
export function nextEscalationDue(
    input: Omit<EscalationPlanInput, 'now'>
): Date | null {
    const steps = ordered(input.steps)
    if (steps.length === 0) return null
    const next = steps.find(
        (step) =>
            !input.attempted.has(escalationAttemptKey(input.cycle, step.id))
    )
    if (next !== undefined)
        return dueAt(input.cycleStartedAt, next.afterMinutes)
    if (input.cycle >= input.repeatCount) return null
    const lastAfter = Math.max(
        ...steps.map((step) => Math.max(step.afterMinutes, 0))
    )
    return new Date(
        input.cycleStartedAt.getTime() +
            (lastAfter + Math.max(input.repeatAfterMinutes, 0)) * MINUTE_MS
    )
}
