/**
 * Copy for organization invitation resend actions. `.ts` module so the JSX uses
 * expressions and stays outside the literal-copy ratchet.
 */
export const ORGANIZATION_INVITATION_COPY = {
    resend: 'Resend invitation',
    resendConfirmTitle: 'Resend this invitation?',
    resendConfirmConsequence:
        'A new link replaces the old one and expiry is extended. The previous link stops working.',
    resendConfirm: 'Resend invitation',
    resentTitle: 'Invitation resent',
    resentLabel: 'New invitation link',
    resentMailDelivered: (email: string) =>
        `The email was accepted by the mail server for ${email}. You can also send this link yourself.`,
    resentMailFailed: (reason: string | null) =>
        reason === null
            ? 'The email was not delivered, and no reason was recorded. Send this link yourself.'
            : `The email was not delivered (${reason}). Send this link yourself.`,
} as const
