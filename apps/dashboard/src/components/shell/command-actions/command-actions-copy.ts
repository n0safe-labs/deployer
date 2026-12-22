/**
 * Copy for the palette's operator actions. Kept in a `.ts` module so the
 * JSX literal scan never treats action labels or consequences as untranslated
 * JSX copy; every dialog renders these strings through variables.
 */

export const FIELD_COPY = {
    serviceId: {
        label: 'Service id',
        hint: 'The UUID of the service.',
        errorRequired: 'Enter the service id.',
        errorInvalid: 'Enter a valid service id (UUID).',
        errorTooLong: 'Use at most 64 characters.',
    },
    environmentId: {
        label: 'Environment id',
        hint: 'The UUID of the project environment to release into.',
        errorRequired: 'Enter the environment id.',
        errorInvalid: 'Enter a valid environment id (UUID).',
        errorTooLong: 'Use at most 64 characters.',
    },
    branch: {
        label: 'Branch',
        hint: 'Git services only. Leave empty to use the configured branch.',
        errorRequired: 'Enter a branch name.',
        errorInvalid: 'Enter a valid branch name.',
        errorTooLong: 'Use at most 255 characters.',
    },
    releaseId: {
        label: 'Release id',
        hint: 'The UUID of the release.',
        errorRequired: 'Enter the release id.',
        errorInvalid: 'Enter a valid release id (UUID).',
        errorTooLong: 'Use at most 64 characters.',
    },
    targetId: {
        label: 'Target release id',
        hint: 'The UUID of the earlier release to restore.',
        errorRequired: 'Enter the target release id.',
        errorInvalid: 'Enter a valid target release id (UUID).',
        errorTooLong: 'Use at most 64 characters.',
    },
    reason: {
        label: 'Reason',
        hint: 'Stored with the request, so the record says why.',
        errorRequired: 'Say why.',
        errorInvalid: 'Enter a valid reason.',
        errorTooLong: 'Use at most 500 characters.',
    },
    replicas: {
        label: 'Replicas',
        hint: 'Whole number from 0 to 100. The runtime re-judges bounds, quota and capacity when applied.',
        errorRequired: 'Enter a replica count.',
        errorInvalid: 'Enter a whole number from 0 to 100.',
        errorTooLong: 'Use a shorter value.',
    },
    comment: {
        label: 'Comment',
        hint: 'Stored with the approval decision.',
        errorRequired: 'Write a comment.',
        errorInvalid: 'Enter a valid comment.',
        errorTooLong: 'Use at most 2000 characters.',
    },
    ttlMinutes: {
        label: 'Valid for (minutes)',
        hint: 'Whole number from 1 to 60. The join token is single use and expires on its own.',
        errorRequired: 'Enter how long the token lasts.',
        errorInvalid: 'Enter a whole number from 1 to 60.',
        errorTooLong: 'Use a shorter value.',
    },
    nodeId: {
        label: 'Node id',
        hint: 'Bind the token to one node id when you already know which machine is joining. Leave empty for any node.',
        errorRequired: 'Enter a node id.',
        errorInvalid: 'Enter a valid node id.',
        errorTooLong: 'Use at most 128 characters.',
    },
} as const

export type CommandFieldName = keyof typeof FIELD_COPY

export const COMMAND_ACTIONS_COPY = {
    groupHeading: 'Actions',
    recentHeading: 'Recent commands',
    cancel: 'Cancel',
    close: 'Done',
    risks: {
        low: 'Risk: Low',
        medium: 'Risk: Moderate',
        high: 'Risk: High',
    },
    actions: {
        deploy: {
            label: 'Deploy service',
            description: 'Start a release of one service in an environment.',
            consequence:
                'Starts a release of the named service in the chosen environment. Production is never chosen implicitly; the runtime decides the queue, approval gate and freeze checks.',
            confirmLabel: 'Deploy service',
        },
        redeploy: {
            label: 'Redeploy from source',
            description:
                'Queue a new release from a release’s recorded source.',
            consequence:
                'Starts a new deployment from the recorded source of the named release. The saved service configuration is reused as it stands today.',
            confirmLabel: 'Redeploy from source',
        },
        rollback: {
            label: 'Roll back release',
            description: 'Restore an earlier release of a service.',
            consequence:
                'Rolls the named release back to the target release. Data written since the target and configuration or secrets changed since then are not restored.',
            confirmLabel: 'Roll back release',
        },
        restart: {
            label: 'Restart service',
            description: 'Replay a service’s last successful release.',
            consequence:
                'Queues a new release by replaying the service’s last successful sealed release. It does not rebuild from source.',
            confirmLabel: 'Restart service',
        },
        scale: {
            label: 'Scale replicas',
            description: 'Set a service’s desired replica count.',
            consequence:
                'Sets the service’s replica count. The runtime re-judges environment bounds, autoscaling, quota and capacity when applied and refuses with its reason if a guardrail blocks it.',
            confirmLabel: 'Apply scale',
        },
        approve: {
            label: 'Approve release',
            description: 'Approve a deployment waiting for a decision.',
            consequence:
                'Records your approval on the named release. A quorum gate can stay parked while other approvers are pending; only the server’s answer says whether the deployment starts.',
            confirmLabel: 'Approve release',
        },
        'connect-node': {
            label: 'Connect node',
            description: 'Issue a single-use join token for a new node.',
            consequence:
                'Issues a single-use join token that expires on its own. Anyone holding it can attempt to join the fleet until it is used or expires.',
            confirmLabel: 'Issue join token',
        },
        'restart-web': {
            label: 'Restart managed web app',
            description: 'Restart the console’s managed web container.',
            consequence:
                'Restarts the managed web container for this console. Open pages disconnect briefly while it comes back; nothing is rebuilt and no data is removed.',
            confirmTitle: 'Restart the managed web app?',
            confirmLabel: 'Restart web app',
        },
    },
    dialog: {
        tokenTitle: 'Join token issued',
        tokenDescription:
            'Copy it now. It is shown once and cannot be read again.',
        tokenLabel: 'Join token',
        expiresPrefix: 'Expires',
        tokenWarningTitle: 'Keep it private',
        tokenWarning:
            'Anyone holding this token can attempt to join the fleet until it is used or expires. Revoke it from Fleet → Membership if it leaks.',
    },
} as const
