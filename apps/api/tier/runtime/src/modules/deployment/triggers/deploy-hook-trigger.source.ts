import { Effect } from 'effect'

import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'

import type {
    DeploymentTriggerEvent,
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

    toTriggerInput(event: DeploymentTriggerEvent) {
        const payload = this.asPayload(event.payload)
        const serviceId = event.serviceId ?? payload?.serviceId
        if (typeof serviceId !== 'string' || serviceId.length === 0) {
            return Effect.succeed(null)
        }
        const tag = payload?.tag
        return Effect.succeed([
            {
                serviceId,
                environment: 'production',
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
            } as DeploymentTriggerInput,
        ])
    }

    private asPayload(
        payload: unknown
    ): { serviceId?: unknown; tag?: unknown } | null {
        if (payload === null || typeof payload !== 'object') return null
        return payload
    }
}
