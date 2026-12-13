import type {
    InboxIncidentPostmortemSummary,
    InboxPostmortem,
    InboxPostmortemActionPriority,
    InboxPostmortemActionStatus,
    InboxPostmortemStatus,
} from '@deployer/bff-contracts'
import { InboxIncidentsIncidentIdPostmortem } from '@/routes'

/**
 * The postmortem's presentation rules.
 *
 * Pure so the buttons and marks are testable without a server: the API still owns
 * every transition, but the screen must only OFFER the move the stored status
 * allows and must say why a refused one is refused.
 */

interface Mark {
    readonly tone: 'live' | 'motion' | 'fault' | 'idle'
    readonly word: string
}

export function postmortemStatusMark(status: InboxPostmortemStatus): Mark {
    switch (status) {
        case 'draft':
            return { tone: 'idle', word: 'Draft' }
        case 'in_review':
            return { tone: 'motion', word: 'In review' }
        case 'approved':
            return { tone: 'live', word: 'Approved' }
        case 'published':
            return { tone: 'live', word: 'Published' }
    }
}

export function actionStatusMark(status: InboxPostmortemActionStatus): Mark {
    switch (status) {
        case 'open':
            return { tone: 'idle', word: 'Open' }
        case 'in_progress':
            return { tone: 'motion', word: 'In progress' }
        case 'done':
            return { tone: 'live', word: 'Done' }
        case 'cancelled':
            return { tone: 'idle', word: 'Cancelled' }
    }
}

const PRIORITY_WORDS: Record<InboxPostmortemActionPriority, string> = {
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    urgent: 'Urgent',
}

export function priorityWord(priority: InboxPostmortemActionPriority): string {
    return PRIORITY_WORDS[priority]
}

/** Content is editable in draft and in review, never after approval. */
export function canEdit(status: InboxPostmortemStatus): boolean {
    return status === 'draft' || status === 'in_review'
}

export function canSubmitForReview(status: InboxPostmortemStatus): boolean {
    return status === 'draft'
}

export function canSendBack(status: InboxPostmortemStatus): boolean {
    return status === 'in_review'
}

export function canApprove(status: InboxPostmortemStatus): boolean {
    return status === 'in_review'
}

export function canPublish(status: InboxPostmortemStatus): boolean {
    return status === 'approved'
}

/** Follow-ups stay editable through approval; publishing freezes them. */
export function canEditActions(status: InboxPostmortemStatus): boolean {
    return status !== 'published'
}

/**
 * The fields approval requires, in the operator's words. The server refuses without
 * them; the screen disables the button and states the same list, so nobody clicks a
 * control that can only fail.
 */
export function missingApprovalFields(
    document: Pick<InboxPostmortem, 'summary' | 'rootCause'>
): string[] {
    const missing: string[] = []
    if (document.summary.trim() === '') missing.push('a summary')
    if (document.rootCause.trim() === '') missing.push('a root cause')
    return missing
}

/** The route of the document; the incident id contains `:` and `@`, so it is encoded. */
export function postmortemPath(incidentId: string): string {
    return InboxIncidentsIncidentIdPostmortem({ incidentId })
}

/** One editor line per list entry; blank lines are not entries. */
export function splitList(text: string): string[] {
    return text
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
}

export function joinList(items: readonly string[]): string {
    return items.join('\n')
}

/**
 * "3 action items, 1 still open". Counts come from the server summary; an empty
 * document says so instead of "0 of 0" style noise.
 */
export function actionCountWords(
    summary: InboxIncidentPostmortemSummary
): string {
    if (summary.actionCount === 0) return 'No action items'
    const count = `${String(summary.actionCount)} action ${summary.actionCount === 1 ? 'item' : 'items'}`
    return summary.openActionCount === 0
        ? `${count}, all closed`
        : `${count}, ${String(summary.openActionCount)} open`
}
