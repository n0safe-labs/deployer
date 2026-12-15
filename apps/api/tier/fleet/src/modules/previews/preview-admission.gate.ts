/**
 * F05 — preview admission gate contract.
 *
 * Evaluates protection/approval policy for a preview before it deploys. The
 * provider is wired by the fleet preview module; this module owns only the tag
 * and the decision/input types.
 */
import { Context, Effect } from 'effect'

import type { PreviewPolicy } from '@deployer/runtime-contracts'
import type { PullRequestPreviewRow } from '@deployer/schema/global/platform/preview-environment'

import type { LinkedServiceRow } from '../git-providers/previews/repositories/pull-request-previews.repository'
import type { ParsedPullRequestEvent } from '../git-providers/previews/services/preview-event/preview-event.parser'

export type PreviewAdmissionDecision =
    | { readonly decision: 'allow' }
    | {
          readonly decision: 'awaiting_approval'
          readonly approvalId: string
          readonly reason: string
      }
    | { readonly decision: 'refuse'; readonly reason: string }

export type PreviewAdmissionGateShape = {
    readonly evaluate: (input: {
        readonly policy: PreviewPolicy
        readonly preview: PullRequestPreviewRow
        readonly service: LinkedServiceRow
        readonly event: ParsedPullRequestEvent
    }) => Effect.Effect<PreviewAdmissionDecision, unknown>
}

export class PreviewAdmissionGate extends Context.Service<
    PreviewAdmissionGate,
    PreviewAdmissionGateShape
>()('fleet/PreviewAdmissionGate') {}
