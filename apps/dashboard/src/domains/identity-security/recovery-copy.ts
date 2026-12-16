/**
 * Copy for the public recovery pages and credential re-auth dialogs. Kept in a
 * `.ts` module so the JSX literal-copy gate can be satisfied without touching
 * the shared i18n catalogs; these strings are candidates for the next catalog
 * extraction pass.
 */
export const RECOVERY_COPY = {
    forgotLink: 'Forgot password?',
    publicSlogan: 'Ship it. Watch it land.',
    forgotHeading: 'Reset your password',
    forgotSubheading:
        'Enter your account email. If mail is configured, a reset link is sent there.',
    emailLabel: 'Email',
    emailPlaceholder: 'you@example.com',
    forgotSubmit: 'Send reset link',
    forgotSending: 'Sending…',
    forgotQueuedTitle: 'Check your mail',
    forgotQueuedBody:
        'If an account exists for that address, a reset link has been queued for delivery. It expires in one hour.',
    forgotUnavailableTitle: 'Mail delivery is unavailable',
    forgotUnavailableBody:
        'This deployment has no mail transport configured, so the reset link cannot be delivered.',
    forgotManualPrefix: 'Manual path:',
    backToSignIn: 'Back to sign in',
    resetHeading: 'Choose a new password',
    resetSubheading:
        'The link can be used once. Resetting signs out every existing session.',
    newPasswordLabel: 'New password',
    confirmPasswordLabel: 'Confirm new password',
    resetSubmit: 'Set new password',
    resetSaving: 'Saving…',
    resetSuccessTitle: 'Password changed',
    resetSuccessBody:
        'Your password was reset and existing sessions were signed out. Sign in with the new password.',
    resetMissingTitle: 'No reset token',
    resetMissingBody:
        'This page needs the full link from the reset email. Request a new link if this one was shortened.',
    resetInvalidTitle: 'This reset link does not work',
    resetInvalidBody:
        'It may have expired, already been used, or the password did not meet the policy. Request a new link.',
    resetRateTitle: 'Too many attempts',
    resetRateBody: 'Wait a few minutes before trying again.',
    resetUnknownTitle: 'Password was not changed',
    resetUnknownBody: 'The request failed. Try again in a moment.',
    passwordMismatch: 'Type the same password in both boxes.',
    passwordTooShort: 'Use at least 8 characters.',
    emailChangeUnavailableTitle: 'Email change is unavailable',
    emailChangeUnavailableBody:
        'This deployment cannot send confirmation mail, so email addresses cannot be changed here.',
    emailChangeStatusLoading: 'Checking whether mail transport is available.',
    twoFactorPasswordLabel: 'Current password',
    twoFactorPasswordHint:
        'Better Auth requires your current password for this change.',
    twoFactorStepUpHint:
        'The server also requires a passkey verification from the last five minutes.',
    twoFactorOffTitle: 'Turn off two-factor authentication?',
    twoFactorOffConsequence:
        'The authenticator app is removed and every backup code stops working. Confirm with your password and a recent passkey verification.',
    twoFactorOffConfirm: 'Turn off two-factor',
    twoFactorCodesTitle: 'Get new backup codes?',
    twoFactorCodesConsequence:
        'The codes you have now stop working. The new ones are shown once. Confirm with your password and a recent passkey verification.',
    twoFactorCodesConfirm: 'Get new backup codes',
    enterPassword: 'Enter your password.',
    passkeyLastTitle: 'Keep at least one passkey',
    passkeyLastBody:
        'You cannot remove your only passkey. Add another passkey first so you do not lock yourself out.',
    passkeyReauthBody:
        'Removing a passkey needs a fresh passkey verification. Your browser asks you to confirm before it is removed.',
    passkeyRemoveFailure: 'The passkey was not removed.',
    refusalLastPasskey:
        'The last passkey cannot be removed. Add another passkey first.',
    refusalReauth:
        'This action needs a recent passkey verification. Verify with a passkey and try again.',
    refusalInvalidPassword: 'That current password is not right.',
    refusalRateLimited: 'Too many attempts. Wait a few minutes and try again.',
    refusalUnknown: 'The request was refused. Try again.',
    resumeHint: 'You can sign in again with the new password.',
} as const

export type RecoveryCopy = typeof RECOVERY_COPY
