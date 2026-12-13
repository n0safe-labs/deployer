import type { ReleaseApproval } from '@deployer/bff-contracts'

/** The approval gate's state as a word and a tone. Colour never carries it alone. */
export function approvalStateMark(status: ReleaseApproval['status']): {
    tone: 'live' | 'motion' | 'fault' | 'idle'
    word: string
} {
    return status === 'pending'
        ? { tone: 'motion', word: 'Waiting for a decision' }
        : status === 'approved'
          ? { tone: 'live', word: 'Approved' }
          : status === 'rejected'
            ? { tone: 'fault', word: 'Rejected' }
            : { tone: 'idle', word: 'Expired' }
}

/** The one sentence that explains a disabled decision before the server is asked. */
export function decisionDisabledReason(input: {
    roleKnown: boolean
    requestedByYou: boolean
}): string | null {
    if (!input.roleKnown) {
        return 'Your role on this project could not be checked. Reload before deciding.'
    }
    if (input.requestedByYou) {
        return 'You asked for this deployment, so a different approver has to decide it.'
    }
    return null
}
