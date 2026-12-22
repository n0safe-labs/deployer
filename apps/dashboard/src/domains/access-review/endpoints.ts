'use client'

import { accessReviewExtensionOrpc } from './client'

/** Access-review reminder settings, reviewer assignments and token reviewer surface. */
export const accessReviewExtensionEndpoints = {
    reminderSettingsGet: accessReviewExtensionOrpc.reminderSettings.get,
    reminderSettingsUpdate: accessReviewExtensionOrpc.reminderSettings.update,
    assignmentsList: accessReviewExtensionOrpc.assignments.list,
    assignmentCreate: accessReviewExtensionOrpc.assignments.create,
    assignmentRevoke: accessReviewExtensionOrpc.assignments.revoke,
    reviewerSession: accessReviewExtensionOrpc.reviewerAccess.session,
    reviewerDecide: accessReviewExtensionOrpc.reviewerAccess.decide,
} as const

export type AccessReviewExtensionEndpoints =
    typeof accessReviewExtensionEndpoints
