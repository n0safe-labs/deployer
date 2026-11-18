/**
 * Undo-aware copy for the deploy actions (WEB-128).
 *
 * Every confirmation names the effect, and every toast names the way back:
 * cancel aborts one run, retry starts another, rollback restores an older
 * deployment, and secret edits are write-only. The strings stay pure so the
 * page only renders them.
 */
import { cancelAbortText, shortId } from './deployment-states'

export interface ActionCopy {
    title: string
    description: string
}

/** What Cancel aborts, by phase, plus the only undo that exists: a fresh run. */
export function cancelDialogCopy(input: {
    id: string
    status: string
    previousSuccessfulId?: string | null
}): ActionCopy {
    const status = input.status.toLowerCase()
    const queued = status === 'pending' || status === 'queued'
    return {
        title: 'Cancel deployment',
        description: `${cancelAbortText(input)} ${
            queued
                ? 'Nothing was built, so there is nothing to undo.'
                : 'Undo: redeploy from the service page to start a fresh run.'
        }`,
    }
}

/** Retry (restart) adds a run; it never replaces or erases the failed one. */
export function restartToastCopy(input: { id: string }): ActionCopy {
    return {
        title: `Restarting deployment ${shortId(input.id)}`,
        description:
            'This starts a new run from the same source. The earlier run and its logs stay. To return to a different version, roll back or redeploy from the service page.',
    }
}

export const ROLLBACK_NO_TARGET =
    'There is no earlier successful deployment of this service to restore.'

/** The restored version is live; the way back is the newest code, not another rollback. */
export function rollbackToastCopy(input: { restoredId: string }): ActionCopy {
    return {
        title: `Rolling back to ${shortId(input.restoredId)}`,
        description:
            'The restored version is rolling out. Undo: redeploy the latest code from the service page — rollback keeps this deployment record.',
    }
}

export const ROLLBACK_UNDO_HINT =
    'Undo: redeploy the latest code from the service page.'

/**
 * A failed run never takes the old version down: the header says which version
 * is still serving and what the operator can do about it.
 */
export function stillServingCopy(input: {
    failedId: string
    servingId: string
    servingCommit?: string | null
}): ActionCopy {
    const version = input.servingCommit ?? shortId(input.servingId)
    return {
        title: `Last deploy failed — still serving ${version}`,
        description: `Deployment ${shortId(input.failedId)} did not replace ${version}. The previous version keeps serving; check the logs, then redeploy or roll back.`,
    }
}

export const SECRET_COPY = {
    savedTitle: 'Environment variables saved',
    savedDescription:
        'Changes apply on the next deploy. The API stores these values in clear and returns them on read, so this page only masks them; there is no secret type or history yet. Undo by re-entering the previous value.',
    lastChanged: 'Last changed',
    valueNeverShown:
        'The API still returns these values in clear; masking is page-side only.',
} as const
