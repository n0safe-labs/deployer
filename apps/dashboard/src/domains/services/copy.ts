/** H07 visible copy for server-persisted drafts (kept out of JSX literals). */
export const SERVICES_DRAFT_COPY = {
    badge: 'Draft',
    serverSaved: 'Saved on the server',
    browserOnly: 'Saved in this browser only',
    cannotDeploy: 'This service cannot deploy yet',
    legacySaved:
        'This draft was saved in this browser before drafts were stored on the server.',
    adopt: 'Move draft to the server',
    adopting: 'Moving draft…',
    publish: 'Publish service',
    publishing: 'Publishing…',
    discard: 'Discard draft',
    discarding: 'Discarding…',
    discardConfirm: 'Discard this draft? This cannot be undone.',
    reloadLatest: 'Reload latest',
    ready: 'Everything it needed is in place. Publish it to make a normal service.',
    blocked: 'Finish the setup above before publishing.',
    browserOnlyHint:
        'A group without a project cannot persist a draft on the server.',
    clearLocal: 'Remove browser draft',
    conflict:
        'This draft changed in another tab or window. Reload the latest revision before saving.',
    discarded: 'Draft discarded',
    published: 'Draft published',
    adopted: 'Draft moved to the server',
    revisionLabel: 'Revision',
    legacyConflict:
        'The service changed on the server. Reload it before moving this browser draft.',
    publishBeforeDeploy: 'Publish the draft before deploying',
} as const
