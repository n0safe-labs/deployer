import { DeploymentRefused } from '../../../core/runtime.errors'

export const SERVICE_DRAFT_REFUSAL_CODE = 'service_draft' as const
export const SERVICE_DRAFT_REASON =
    'This service is a draft. Publish it before deploying.'

export function isServiceDraft(state: string | null | undefined): boolean {
    return state === 'draft'
}

export function serviceDraftRefusal(): DeploymentRefused {
    return new DeploymentRefused({
        code: SERVICE_DRAFT_REFUSAL_CODE,
        reason: SERVICE_DRAFT_REASON,
    })
}

export function assertServiceNotDraft(state: string | null | undefined): void {
    if (isServiceDraft(state)) {
        throw serviceDraftRefusal()
    }
}

export type ServiceDraftSurface =
    'deploy' | 'deploy_hook' | 'queue' | 'schedule' | 'scale'

export type ServiceDraftGateDecision =
    | { readonly allowed: true }
    | {
          readonly allowed: false
          readonly code: typeof SERVICE_DRAFT_REFUSAL_CODE
          readonly reason: string
          readonly surface: ServiceDraftSurface
      }

export function evaluateServiceDraftGate(input: {
    readonly surface: ServiceDraftSurface
    readonly state: string | null | undefined
}): ServiceDraftGateDecision {
    if (!isServiceDraft(input.state)) {
        return { allowed: true }
    }
    return {
        allowed: false,
        code: SERVICE_DRAFT_REFUSAL_CODE,
        reason: SERVICE_DRAFT_REASON,
        surface: input.surface,
    }
}
