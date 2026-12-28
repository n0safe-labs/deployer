import { domainError } from '@n0safe-labs/effect-core'

import type { CapabilityInputIssue } from '../capability'

/** Arguments failed the capability's own Zod schema. Only a safe issue summary is carried. */
export class InvalidCapabilityInput extends domainError(
    'InvalidCapabilityInput',
    'validation'
)<{
    readonly capabilityId: string
    readonly issues: readonly CapabilityInputIssue[]
}>() {
    override publicData() {
        return {
            capabilityId: this.capabilityId,
            issues: this.issues.slice(0, 10).map((issue) => ({
                path: issue.path,
                message: issue.message,
            })),
        }
    }

    override publicMessage() {
        const summary = this.issues
            .slice(0, 5)
            .map((issue) =>
                issue.path === ''
                    ? issue.message
                    : `${issue.path}: ${issue.message}`
            )
            .join('; ')
        return summary === ''
            ? `Invalid arguments for capability '${this.capabilityId}'`
            : `Invalid arguments for capability '${this.capabilityId}': ${summary}`
    }
}
