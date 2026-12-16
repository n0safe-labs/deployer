/**
 * What each kind of integration can actually do for the platform, and why.
 *
 * A detail panel must not describe the configuration; it must answer "what will work if I use
 * this". Every entry here is derived from a fact the API returned (an installation, a repository
 * count, a token check, a channel attempt), and anything the platform cannot read is
 * `not-verified` rather than a confident "no".
 */

export type IntegrationKind =
    | 'github-app'
    | 'github-token'
    | 'gitlab'
    | 'registry'
    | 'channel'
    | 'secret-manager'
    | 'certificate-issuer'

export type CapabilityState =
    'granted' | 'not-granted' | 'needs-setup' | 'not-verified' | 'unsupported'

export interface Capability {
    id: string
    label: string
    /** What the platform does with it, in the operator's words. */
    description: string
    state: CapabilityState
    /** The fact behind the state: a count, a url, the reason it cannot be checked. */
    detail?: string
}

export const STATE_WORD: Record<CapabilityState, string> = {
    granted: 'Works',
    'not-granted': 'Not granted',
    'needs-setup': 'Needs setup',
    'not-verified': 'Not verified',
    unsupported: 'Not available',
}

export const STATE_TONE: Record<
    CapabilityState,
    'live' | 'fault' | 'idle' | 'motion'
> = {
    granted: 'live',
    'not-granted': 'fault',
    'needs-setup': 'motion',
    'not-verified': 'idle',
    unsupported: 'idle',
}

export interface GithubAccount {
    login: string
    repos: number
    privateRepos: number
}

export interface GithubFacts {
    /** `true` when an installation answers; `null` when the check has not run. */
    installed: boolean | null
    repoCount: number | null
    accounts: readonly GithubAccount[]
    active: boolean
    /** A token provider cannot receive webhooks or act as an App. */
    token: boolean
}

function repoWord(count: number): string {
    return `${String(count)} ${count === 1 ? 'repository' : 'repositories'}`
}

/** A GitHub App: read, clone, receive events, and the App-only abilities. */
export function githubCapabilities(facts: GithubFacts): Capability[] {
    const privateCount = facts.accounts.reduce(
        (total, account) => total + account.privateRepos,
        0
    )
    const accountList = facts.accounts
        .map((account) => `${account.login} (${String(account.repos)})`)
        .join(', ')

    if (facts.token) {
        return [
            {
                id: 'read',
                label: 'Read repositories',
                description:
                    'List the repositories the token can reach and read their branches and commits.',
                state:
                    facts.repoCount !== null && facts.repoCount > 0
                        ? 'granted'
                        : 'not-verified',
                ...(facts.repoCount === null
                    ? { detail: 'The token has not been checked yet.' }
                    : facts.repoCount === 0
                      ? { detail: 'The token reached no repository.' }
                      : { detail: repoWord(facts.repoCount) }),
            },
            {
                id: 'clone',
                label: 'Clone private repositories',
                description: 'Download a private repository to build it.',
                state: privateCount > 0 ? 'granted' : 'not-verified',
                detail:
                    privateCount > 0
                        ? `${String(privateCount)} private ${privateCount === 1 ? 'repository' : 'repositories'} visible`
                        : 'No private repository was listed, so this is untested.',
            },
            {
                id: 'events',
                label: 'Receive push and pull-request events',
                description:
                    'Start a release when someone pushes, and open previews for pull requests.',
                state: 'unsupported',
                detail: 'An access token cannot receive webhooks. Create a GitHub App for that.',
            },
            {
                id: 'status',
                label: 'Report build status on a commit',
                description:
                    'Show the release outcome on the commit and the pull request.',
                state: 'unsupported',
                detail: 'A token cannot write commit statuses through the platform.',
            },
        ]
    }

    return [
        {
            id: 'read',
            label: 'Read repositories',
            description:
                'List every repository the installation can see, across your account and every organisation.',
            state:
                facts.installed === null
                    ? 'not-verified'
                    : facts.repoCount !== null && facts.repoCount > 0
                      ? 'granted'
                      : 'not-granted',
            ...(facts.installed === null
                ? { detail: 'Not checked with GitHub yet.' }
                : !facts.installed
                  ? { detail: 'The app is not installed on any account.' }
                  : {
                        detail:
                            facts.repoCount === null
                                ? 'Installed, but the repository list was not read.'
                                : `${repoWord(facts.repoCount)}${accountList === '' ? '' : ` — ${accountList}`}`,
                    }),
        },
        {
            id: 'clone',
            label: 'Clone private repositories',
            description:
                'Download a private repository to build it, with a short-lived token.',
            state:
                facts.installed === true && privateCount > 0
                    ? 'granted'
                    : facts.installed === null
                      ? 'not-verified'
                      : 'not-granted',
            detail:
                privateCount > 0
                    ? `${String(privateCount)} private ${privateCount === 1 ? 'repository' : 'repositories'} visible`
                    : 'No private repository is visible to this installation.',
        },
        {
            id: 'events',
            label: 'Receive push and pull-request events',
            description:
                'Start a release on a push and open a preview when a pull request is opened.',
            state:
                facts.active && facts.installed === true
                    ? 'granted'
                    : facts.active
                      ? 'needs-setup'
                      : 'not-granted',
            detail: facts.active
                ? facts.installed === true
                    ? 'Delivered to the webhook endpoint; each delivery is recorded.'
                    : 'Install the app first: without an installation there is nothing to trigger.'
                : 'The app is switched off, so its deliveries are ignored.',
        },
        {
            id: 'status',
            label: 'Report build status on a commit',
            description:
                'Show the release outcome on the commit and the pull request.',
            state: 'not-verified',
            detail: 'The platform does not read the app’s granted permissions, so it cannot promise this.',
        },
    ]
}

/** A GitLab account: read, clone, and receive push / merge-request events. */
export function gitlabCapabilities(input: {
    url: string
    active: boolean
    webhookConfigured: boolean
    lastDelivery: boolean
}): Capability[] {
    return [
        {
            id: 'read',
            label: 'Read repositories',
            description:
                'List the projects the token reaches on this GitLab instance.',
            state: input.active ? 'not-verified' : 'not-granted',
            detail: input.active
                ? `The platform does not run a read-only check against ${input.url}.`
                : 'The account is switched off.',
        },
        {
            id: 'clone',
            label: 'Clone private projects',
            description: 'Download a project to build it.',
            state: input.active ? 'not-verified' : 'not-granted',
            detail: 'Untested: no private project has been read through this account.',
        },
        {
            id: 'events',
            label: 'Receive push and merge-request events',
            description:
                'Start a release on a push and build a preview per merge request.',
            state: !input.active
                ? 'not-granted'
                : !input.webhookConfigured
                  ? 'needs-setup'
                  : input.lastDelivery
                    ? 'granted'
                    : 'not-verified',
            detail: !input.active
                ? 'The account is switched off, so its deliveries are ignored.'
                : !input.webhookConfigured
                  ? 'Add a webhook secret and point the GitLab project at the webhook URL.'
                  : input.lastDelivery
                    ? 'A verified GitLab delivery has reached this account.'
                    : 'The secret is configured; no delivery has arrived yet.',
        },
    ]
}

/** Shared capability rows for a self-hosted/hosted git account (Gitea, Bitbucket). */
function gitAccountCapabilities(
    name: string,
    input: {
        url: string
        active: boolean
        webhookConfigured: boolean
        lastDelivery: boolean
    }
): Capability[] {
    return [
        {
            id: 'read',
            label: 'Read repositories',
            description: `List the repositories the token reaches on this ${name} account.`,
            state: input.active ? 'not-verified' : 'not-granted',
            detail: input.active
                ? `The platform does not run a read-only check against ${input.url}.`
                : 'The account is switched off.',
        },
        {
            id: 'clone',
            label: 'Clone private repositories',
            description: 'Download a repository to build it.',
            state: input.active ? 'not-verified' : 'not-granted',
            detail: 'Untested: no private repository has been read through this account.',
        },
        {
            id: 'events',
            label: 'Receive push and pull-request events',
            description:
                'Start a release on a push and build a preview per pull request.',
            state: !input.active
                ? 'not-granted'
                : !input.webhookConfigured
                  ? 'needs-setup'
                  : input.lastDelivery
                    ? 'granted'
                    : 'not-verified',
            detail: !input.active
                ? 'The account is switched off, so its deliveries are ignored.'
                : !input.webhookConfigured
                  ? `Add a webhook secret and point the ${name} repository at the webhook URL.`
                  : input.lastDelivery
                    ? `A verified ${name} delivery has reached this account.`
                    : 'The secret is configured; no delivery has arrived yet.',
        },
    ]
}

/** A Gitea account: read, clone, and receive push / pull-request events. */
export function giteaCapabilities(input: {
    url: string
    active: boolean
    webhookConfigured: boolean
    lastDelivery: boolean
}): Capability[] {
    return gitAccountCapabilities('Gitea', input)
}

/** A Bitbucket Cloud account: read, clone, and receive push / pull-request events. */
export function bitbucketCapabilities(input: {
    url: string
    active: boolean
    webhookConfigured: boolean
    lastDelivery: boolean
}): Capability[] {
    return gitAccountCapabilities('Bitbucket', input)
}

/** A container registry: pull a private image, receive the images the platform builds. */
export function registryCapabilities(input: {
    /** Fleet's enabled flag on the credential. */
    active: boolean
    /** The last live probe in this visit; `null` when none has run. */
    reachable: boolean | null
}): Capability[] {
    const pullState: Capability['state'] =
        input.reachable === true
            ? 'granted'
            : input.reachable === false || !input.active
              ? 'not-granted'
              : 'not-verified'
    const pullDetail =
        input.reachable === true
            ? 'The last probe was accepted.'
            : input.reachable === false
              ? 'The registry refused the stored credential.'
              : input.active
                ? 'No probe has run; a public image still pulls anonymously.'
                : 'The credential is switched off.'

    return [
        {
            id: 'pull',
            label: 'Pull private images',
            description: 'Fetch a service’s image with the stored credential.',
            state: pullState,
            detail: pullDetail,
        },
        {
            id: 'push',
            label: 'Receive built images',
            description:
                'Store the image the shared builder pushes, so a release can pull it back.',
            state:
                input.active && input.reachable !== false
                    ? 'granted'
                    : 'not-granted',
            detail: !input.active
                ? 'The credential is switched off.'
                : input.reachable === false
                  ? 'The last probe was refused, so a push would fail.'
                  : 'The platform pushes the build result to this registry.',
        },
    ]
}

/** A notification channel. */
export function channelCapabilities(input: {
    kind: string
    enabled: boolean
    lastAttempt: 'delivered' | 'failed' | 'suppressed' | null
}): Capability[] {
    return [
        {
            id: 'send',
            label: 'Send notifications',
            description:
                'Post release, incident and approval events to this channel.',
            state: input.enabled ? 'granted' : 'not-granted',
            detail: input.enabled
                ? 'The channel is switched on.'
                : 'The channel is switched off.',
        },
        {
            id: 'test',
            label: 'Send a test message',
            description:
                'Prove the target accepts a message before an incident needs it.',
            state:
                input.lastAttempt === 'delivered'
                    ? 'granted'
                    : input.lastAttempt === 'failed'
                      ? 'not-granted'
                      : input.lastAttempt === 'suppressed'
                        ? 'not-verified'
                        : 'not-verified',
            detail:
                input.lastAttempt === 'delivered'
                    ? 'The last test was accepted.'
                    : input.lastAttempt === 'failed'
                      ? 'The last test failed; open Deliveries for the answer.'
                      : input.lastAttempt === 'suppressed'
                        ? 'The last attempt was suppressed, so it proves nothing about the target.'
                        : 'No test has been sent.',
        },
    ]
}
