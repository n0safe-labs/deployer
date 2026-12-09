import { Effect } from 'effect'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import type {
    DeploymentTriggerEvent,
    DeploymentTriggerSource,
} from '../deployment/triggers/base/deployment-trigger-source.interface'

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type ScheduleTickPayload = {
    readonly serviceId: string
    readonly environment: string
    readonly slot: string
}

/**
 * The deployment trigger source for a release-policy schedule.
 *
 * The scheduler owns the clock and builds the tick payload itself: `{ serviceId,
 * environment, slot }`. This source is deliberately DUMB — it validates that internal
 * payload and maps it to the one input `DeploymentService.triggerDeploymentAsSystem`
 * accepts. It reads nothing, so it requires nothing from the trigger registry.
 *
 * A schedule has no branch/tag of its own; the service's saved environment is the name the
 * release targets, and the slot is the idempotency key recorded in
 * `deployment_schedule_states`.
 */
export class ScheduleDeploymentTriggerSource
    implements DeploymentTriggerSource<never>
{
    readonly sourceId = 'schedule'

    isEnabled(): boolean {
        return true
    }

    disabledReason(): string {
        return 'The schedule trigger is always enabled; a service without a cron is simply not due.'
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return event.provider === 'schedule' && event.eventName === 'tick'
    }

    toTriggerInput(
        event: DeploymentTriggerEvent
    ): Effect.Effect<readonly DeploymentTriggerInput[] | null, unknown, never> {
        const payload = this.asPayload(event.payload)
        if (payload === null) return Effect.succeed(null)
        return Effect.succeed([
            {
                serviceId: payload.serviceId,
                environment: payload.environment,
                source: {
                    sourceType: 'custom',
                    customData: { scheduleSlot: payload.slot },
                },
            },
        ])
    }

    /** Narrow the internal tick payload; anything malformed is a normal "nothing to do". */
    private asPayload(payload: unknown): ScheduleTickPayload | null {
        if (
            payload === null ||
            typeof payload !== 'object' ||
            Array.isArray(payload)
        ) {
            return null
        }
        const record = payload as Record<string, unknown>
        const serviceId = record.serviceId
        const environment = record.environment
        const slot = record.slot
        if (typeof serviceId !== 'string' || !UUID_PATTERN.test(serviceId)) {
            return null
        }
        if (typeof environment !== 'string' || environment.trim() === '') {
            return null
        }
        if (typeof slot !== 'string' || slot.trim() === '') return null
        return {
            serviceId,
            environment: environment.trim(),
            slot: slot.trim(),
        }
    }
}
