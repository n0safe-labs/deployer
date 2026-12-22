/**
 * Visible copy for the service-accounts settings panel.
 *
 * Kept in a `.ts` module so the JSX contains expressions only and all wording stays in one
 * translatable catalogue entry point.
 */
export const SERVICE_ACCOUNTS_COPY = {
    title: 'Service accounts',
    description:
        'Machine identities owned by this organization. Mint a bearer token, rotate it with an overlap, or revoke access.',
    listWhat: 'the service account list',
    noOrganizationTitle: 'No organization selected',
    noOrganizationHint:
        'Service accounts belong to the active organization. Choose or create one first.',
    refusalTitle: 'You cannot manage service accounts',
    refusalHint:
        'Only an organization owner or admin can list, create or revoke service accounts and their tokens.',
    add: 'Create service account',
    emptyTitle: 'No service accounts',
    emptyHint:
        'Create a service account to give automation its own scoped identity and rotatable bearer tokens.',
    columns: {
        account: 'Account',
        role: 'Role',
        status: 'Status',
        expires: 'Expires',
        tokens: 'Tokens',
    },
    accountActionsLabel: (name: string) => `Actions for ${name}`,
    accountActions: {
        manageTokens: 'Manage tokens',
        mintToken: 'Mint token',
        revokeAccount: 'Revoke account',
    },
    tokens: {
        sectionTitle: (accountName: string) => `Tokens for ${accountName}`,
        sectionDescription:
            'Only token prefixes and metadata are stored for display; the raw token is shown once when minted or rotated.',
        actionsLabel: (prefix: string) => `Actions for token ${prefix}`,
        columns: {
            token: 'Token',
            role: 'Role',
            state: 'State',
            expires: 'Expires',
        },
        emptyTitle: 'No tokens',
        emptyHint:
            'Mint a token so this service account can authenticate as a machine identity.',
        mint: 'Mint token',
        rotate: 'Rotate token',
        revoke: 'Revoke token',
    },
    stateLabels: {
        active: 'Active',
        revoked: 'Revoked',
        expired: 'Expired',
    },
    expiry: {
        never: 'No expiry',
        unknown: 'Unknown',
        expired: 'Expired',
        inDays: (days: number) =>
            days === 1 ? 'Expires in 1 day' : `Expires in ${String(days)} days`,
        agoDays: (days: number) =>
            days <= 1
                ? 'Expired 1 day ago'
                : `Expired ${String(days)} days ago`,
    },
    create: {
        title: 'Create service account',
        description:
            'Bind a non-human identity to this organization with a role strictly below your platform role ceiling.',
        submit: 'Create service account',
        success: 'Service account created',
        nameLabel: 'Name',
        nameHint:
            'How this machine identity is identified on the settings screen.',
        descriptionLabel: 'Description',
        descriptionHint: 'Optional purpose or owning team.',
        descriptionPlaceholder: 'Optional note about what uses this account',
        roleLabel: 'Role',
        roleHint:
            'Role ceiling is enforced by the server before the account is written.',
        expiryLabel: 'Expires in days',
        expiryHint: 'Leave empty for no account expiry. Enter 1 to 365 days.',
        expiryPlaceholder: 'No expiry',
        errors: {
            nameRequired: 'Enter a service account name',
            nameTooLong: 'Use 80 characters or fewer',
            descriptionTooLong: 'Use 500 characters or fewer',
            roleInvalid: 'Choose a service account role',
            expiryInvalid:
                'Enter a whole number between 1 and 365, or leave empty',
        },
    },
    mint: {
        title: 'Mint service account token',
        description:
            'Create a new bearer token for this account. The raw token is shown once in the response.',
        submit: 'Mint token',
        success: 'Token minted',
        nameLabel: 'Token name',
        nameHint: 'Optional label to recognize this token later.',
        namePlaceholder: 'ci-deploy',
        expiryLabel: 'Expires in days',
        expiryHint: 'Leave empty for 90 days. Maximum 365 days.',
        expiryPlaceholder: '90',
        errors: {
            nameTooLong: 'Use 100 characters or fewer',
            expiryInvalid:
                'Enter a whole number between 1 and 365, or leave empty',
        },
    },
    rotate: {
        title: 'Rotate service account token',
        description:
            'Mint a replacement with the same role and organization. The previous token stays valid until the overlap window ends.',
        submit: 'Rotate token',
        success: 'Token rotated',
        overlapLabel: 'Overlap in hours',
        overlapHint: 'Defaults to 24 hours. Maximum 72 hours.',
        overlapPlaceholder: '24',
        expiryLabel: 'Replacement lifetime in days',
        expiryHint: 'Defaults to the remaining lifetime. Maximum 365 days.',
        expiryPlaceholder: 'Remaining lifetime',
        errors: {
            overlapInvalid:
                'Enter a whole number between 1 and 72, or leave empty',
            expiryInvalid:
                'Enter a whole number between 1 and 365, or leave empty',
        },
    },
    reveal: {
        title: 'Copy this token now',
        body: 'This raw token is shown once and cannot be read back. Store it in your automation secret store.',
        prefixLabel: 'Token prefix',
        tokenLabel: 'Raw token',
        dismiss: 'Done',
    },
    revokeAccount: {
        title: 'Revoke this service account?',
        consequence:
            'Every active token it owns stops working immediately. The account and token history stay for the audit trail.',
        confirm: 'Revoke service account',
        success: 'Service account revoked',
    },
    revokeToken: {
        title: 'Revoke this token?',
        consequence:
            'The token stops working immediately. Revoking the last token is allowed; the service account stays active. A rotated replacement is not revoked.',
        confirm: 'Revoke token',
        success: 'Token revoked',
    },
    roleLabels: {
        viewer: 'Viewer',
        operator: 'Operator',
        admin: 'Admin',
        user: 'User',
    } as Readonly<Record<string, string>>,
    roleDescriptions: {
        viewer: 'Read-only platform access.',
        operator: 'Runtime operations and observability access.',
        admin: 'Platform administration without system access.',
        user: 'Platform account with no capabilities.',
    } as Readonly<Record<string, string>>,
} as const
