/**
 * Copy for access security actions (revoke-all sessions, invitation resend) and
 * delivery wording. `.ts` module so new JSX uses expressions and stays outside
 * the literal-copy ratchet until catalogs are extracted.
 */
export const ACCESS_SECURITY_COPY = {
    revokeAllSessions: 'Revoke all sessions',
    revokeAllTitle: 'Revoke all sessions?',
    revokeAllConsequence:
        'Every session and API key this person holds is revoked immediately. They must sign in again. Setting a new password is not required.',
    revokeAllConfirm: 'Revoke all sessions',
    revokeAllSuccess: 'All sessions revoked',
    resendInvitation: 'Resend invitation',
    resendConfirmTitle: 'Resend this invitation?',
    resendConfirmConsequence:
        'A new link replaces the old one and expiry is extended. The previous link stops working.',
    resendConfirm: 'Resend invitation',
    resendSuccess: 'Invitation resent',
    resentTitle: 'Invitation resent',
    resentLabel: 'New invitation link',
    resentDescription:
        'The new link works once. Send it to the person yourself.',
    resentMailDelivered: (email: string) =>
        `The email was accepted by the mail server for ${email}. You can also send this link yourself.`,
    resentMailFailed: (reason: string | null) =>
        reason === null
            ? 'The email was not delivered, and no reason was recorded. Send this link yourself.'
            : `The email was not delivered (${reason}). Send this link yourself.`,
    invitationExpiredCannotResend: 'Expired links can be resent.',
} as const
