import { Effect } from 'effect'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import type {
    DeploymentTriggerEvent,
    DeploymentTriggerInput,
    DeploymentTriggerSource,
} from './base/deployment-trigger-source.interface'

/**
 * A deploy-hook call (`DEPLOY-081`) as a trigger source.
 *
 * ── WHY THE TOKEN IS NOT CHECKED HERE ────────────────────────────────────
 * `DeployHookService` verifies the token BEFORE it builds the event, because
 * "who is allowed to fire" is authentication, not dispatch. By the time an event
 * reaches this source it is already proven, so the source only translates it:
 * the same split the API source makes between authz and the deployment service.
 *
 * ── WHY `force` IS NOT A FIELD ───────────────────────────────────────────
 * The deployment service already decides what "already running" means for every
 * origin; a per-hook bypass would be a second, contradicting policy. A hook call
 * queues a normal deployment, with `tag` recorded so CI runs are traceable.
 */
export class DeployHookTriggerSource implements DeploymentTriggerSource {
    readonly sourceId = 'deploy-hook'

    isEnabled(): boolean {
        return true
    }

    disabledReason(): string {
        return 'Deploy hooks are enabled; a service without a configured hook refuses the call before dispatch.'
    }

    matches(event: DeploymentTriggerEvent): boolean {
        return event.provider === 'deploy-hook' && event.eventName === 'deploy'
    }

    toTriggerInput(
        event: DeploymentTriggerEvent
    ): Effect.Effect<readonly DeploymentTriggerInput[] | null, RuntimeInvalid> {
        const payload = this.asPayload(event.payload)
        const serviceId = event.serviceId ?? payload?.serviceId
        if (typeof serviceId !== 'string' || serviceId.length === 0) {
            return Effect.succeed(null)
        }
        // A hook delivery names the environment it deploys to; the trigger must not
        // guess one. Nothing in the hook's stored config supplies it today, so a
        // payload without a non-empty `environment` is refused instead of defaulting
        // to `production`.
        const environment = payload?.environment
        if (typeof environment !== 'string' || environment.trim() === '') {
            return Effect.fail(
                new RuntimeInvalid({
                    reason: 'Deploy hook payload has no environment; the caller must name the environment to deploy to.',
                })
            )
        }
        const environmentName = environment.trim()
        const tag = payload?.tag
        return Effect.succeed([
            {
                serviceId,
                environment: environmentName,
                // `custom` is the contract's own "nothing provider-specific" source type; the
                // hook's tag travels in `customData` and is what the UI shows for a CI deploy.
                source: {
                    sourceType: 'custom',
                    customData: {
                        deployHook: true,
                        ...(typeof tag === 'string' && tag.length > 0
                            ? { tag }
                            : {}),
                    },
                },
            },
        ])
    }

    private asPayload(
        payload: unknown
    ): { serviceId?: unknown; tag?: unknown; environment?: unknown } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}
