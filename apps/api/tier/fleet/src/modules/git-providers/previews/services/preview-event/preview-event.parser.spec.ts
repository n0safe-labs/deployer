import { describe, expect, it } from 'vitest'

import { parsePreviewEvent } from './preview-event.parser'

const githubPayload = (overrides: Record<string, unknown> = {}) => ({
    action: 'opened',
    pull_request: {
        number: 7,
        head: { sha: 'head-sha', ref: 'feat/x', repo: { fork: false } },
        base: { ref: 'main', sha: 'base-sha' },
        html_url: 'https://github.com/acme/app/pull/7',
        merged: false,
    },
    repository: {
        id: 42,
        full_name: 'acme/app',
        clone_url: 'https://github.com/acme/app.git',
    },
    ...overrides,
})

const githubHeaders = {
    'x-github-event': 'pull_request',
    'x-github-delivery': 'github-delivery-1',
}

const gitlabPayload = (overrides: Record<string, unknown> = {}) => ({
    object_kind: 'merge_request',
    object_attributes: {
        iid: 3,
        action: 'open',
        last_commit: { id: 'mr-head' },
        source_branch: 'feat/y',
        target_branch: 'main',
        url: 'https://gitlab.com/acme/app/-/merge_requests/3',
        source_project_id: 1,
        target_project_id: 1,
        diff_refs: { base_sha: 'mr-base' },
    },
    project: {
        id: 1,
        path_with_namespace: 'acme/app',
        web_url: 'https://gitlab.com/acme/app',
    },
    ...overrides,
})

const gitlabHeaders = {
    'x-gitlab-event': 'Merge Request Hook',
    'x-gitlab-event-uuid': 'gitlab-delivery-1',
}

const bitbucketPayload = (overrides: Record<string, unknown> = {}) => ({
    pullrequest: {
        id: 9,
        source: {
            commit: { hash: 'bb-head' },
            branch: { name: 'feat/z' },
            repository: { full_name: 'acme/app', uuid: 'repo-uuid' },
        },
        destination: {
            commit: { hash: 'bb-base' },
            branch: { name: 'main' },
            repository: { full_name: 'acme/app', uuid: 'repo-uuid' },
        },
        links: {
            html: {
                href: 'https://bitbucket.org/acme/app/pull-requests/9',
            },
        },
    },
    repository: {
        full_name: 'acme/app',
        uuid: 'repo-uuid',
        links: { html: { href: 'https://bitbucket.org/acme/app' } },
    },
    ...overrides,
})

const bitbucketHeaders = {
    'x-event-key': 'pullrequest:created',
    'x-request-uuid': 'bitbucket-delivery-1',
}

const giteaPayload = (overrides: Record<string, unknown> = {}) => ({
    action: 'opened',
    pull_request: {
        number: 5,
        head: { sha: 'gitea-head', ref: 'feat/w', repo: { fork: false } },
        base: { ref: 'main', sha: 'gitea-base' },
        html_url: 'https://gitea.example.com/acme/app/pulls/5',
        merged: false,
    },
    repository: {
        id: 3,
        full_name: 'acme/app',
        clone_url: 'https://gitea.example.com/acme/app.git',
    },
    ...overrides,
})

const giteaHeaders = {
    'x-gitea-event': 'pull_request',
    'x-gitea-delivery': 'gitea-delivery-1',
}

describe('parsePreviewEvent', () => {
    describe('github', () => {
        it('parses an opened pull request from the payload, not the headers', () => {
            const event = parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: githubPayload(),
            })

            expect(event).toMatchObject({
                provider: 'github',
                action: 'opened',
                repositoryFullName: 'acme/app',
                repositoryUrl: 'https://github.com/acme/app.git',
                repositoryExternalId: '42',
                pullRequestNumber: 7,
                headSha: 'head-sha',
                headBranch: 'feat/x',
                baseBranch: 'main',
                baseSha: 'base-sha',
                pullRequestUrl: 'https://github.com/acme/app/pull/7',
                isFork: false,
                deliveryId: 'github-delivery-1',
            })
        })

        it('maps synchronize and closed, and closed+merged as merged', () => {
            const synchronize = parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: githubPayload({ action: 'synchronize' }),
            })
            const closed = parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: githubPayload({ action: 'closed' }),
            })
            const merged = parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: githubPayload({
                    action: 'closed',
                    pull_request: {
                        ...githubPayload().pull_request,
                        merged: true,
                    },
                }),
            })

            expect(synchronize?.action).toBe('synchronize')
            expect(closed?.action).toBe('closed')
            expect(merged?.action).toBe('merged')
        })

        it('flags a fork head', () => {
            const event = parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: githubPayload({
                    pull_request: {
                        ...githubPayload().pull_request,
                        head: {
                            sha: 'head-sha',
                            ref: 'feat/x',
                            repo: { fork: true },
                        },
                    },
                }),
            })

            expect(event?.isFork).toBe(true)
        })
    })

    describe('gitlab', () => {
        it('parses a merge request and maps every lifecycle action', () => {
            const actionOf = (action: string) =>
                parsePreviewEvent({
                    provider: 'gitlab',
                    headers: gitlabHeaders,
                    payload: gitlabPayload({
                        object_attributes: {
                            ...gitlabPayload().object_attributes,
                            action,
                        },
                    }),
                })?.action

            const opened = parsePreviewEvent({
                provider: 'gitlab',
                headers: gitlabHeaders,
                payload: gitlabPayload(),
            })

            expect(opened).toMatchObject({
                provider: 'gitlab',
                action: 'opened',
                repositoryFullName: 'acme/app',
                repositoryUrl: 'https://gitlab.com/acme/app',
                pullRequestNumber: 3,
                headSha: 'mr-head',
                headBranch: 'feat/y',
                baseBranch: 'main',
                baseSha: 'mr-base',
                deliveryId: 'gitlab-delivery-1',
            })
            expect(actionOf('update')).toBe('synchronize')
            expect(actionOf('reopen')).toBe('reopened')
            expect(actionOf('merge')).toBe('merged')
            expect(actionOf('close')).toBe('closed')
        })

        it('flags a fork merge request by project id', () => {
            const event = parsePreviewEvent({
                provider: 'gitlab',
                headers: gitlabHeaders,
                payload: gitlabPayload({
                    object_attributes: {
                        ...gitlabPayload().object_attributes,
                        source_project_id: 1,
                        target_project_id: 2,
                    },
                }),
            })

            expect(event?.isFork).toBe(true)
        })
    })

    describe('bitbucket', () => {
        it('parses a created pull request and maps fulfilled/rejected', () => {
            const created = parsePreviewEvent({
                provider: 'bitbucket',
                headers: bitbucketHeaders,
                payload: bitbucketPayload(),
            })
            expect(created).toMatchObject({
                provider: 'bitbucket',
                action: 'opened',
                repositoryFullName: 'acme/app',
                repositoryUrl: 'https://bitbucket.org/acme/app',
                pullRequestNumber: 9,
                headSha: 'bb-head',
                headBranch: 'feat/z',
                baseBranch: 'main',
                baseSha: 'bb-base',
                deliveryId: 'bitbucket-delivery-1',
            })

            expect(
                parsePreviewEvent({
                    provider: 'bitbucket',
                    headers: {
                        ...bitbucketHeaders,
                        'x-event-key': 'pullrequest:updated',
                    },
                    payload: bitbucketPayload(),
                })?.action
            ).toBe('synchronize')
            expect(
                parsePreviewEvent({
                    provider: 'bitbucket',
                    headers: {
                        ...bitbucketHeaders,
                        'x-event-key': 'pullrequest:fulfilled',
                    },
                    payload: bitbucketPayload(),
                })?.action
            ).toBe('merged')
            expect(
                parsePreviewEvent({
                    provider: 'bitbucket',
                    headers: {
                        ...bitbucketHeaders,
                        'x-event-key': 'pullrequest:rejected',
                    },
                    payload: bitbucketPayload(),
                })?.action
            ).toBe('closed')
        })
    })

    describe('gitea', () => {
        it('parses a pull request and maps synchronized/merged', () => {
            const opened = parsePreviewEvent({
                provider: 'gitea',
                headers: giteaHeaders,
                payload: giteaPayload(),
            })
            expect(opened).toMatchObject({
                provider: 'gitea',
                action: 'opened',
                repositoryFullName: 'acme/app',
                repositoryUrl: 'https://gitea.example.com/acme/app.git',
                pullRequestNumber: 5,
                headSha: 'gitea-head',
                deliveryId: 'gitea-delivery-1',
            })

            expect(
                parsePreviewEvent({
                    provider: 'gitea',
                    headers: giteaHeaders,
                    payload: giteaPayload({ action: 'synchronized' }),
                })?.action
            ).toBe('synchronize')
            expect(
                parsePreviewEvent({
                    provider: 'gitea',
                    headers: giteaHeaders,
                    payload: giteaPayload({
                        action: 'closed',
                        pull_request: {
                            ...giteaPayload().pull_request,
                            merged: true,
                        },
                    }),
                })?.action
            ).toBe('merged')
        })
    })

    it('returns null for an event this surface does not act on', () => {
        expect(
            parsePreviewEvent({
                provider: 'github',
                headers: { 'x-github-event': 'push' },
                payload: githubPayload(),
            })
        ).toBeNull()
        expect(
            parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: githubPayload({ action: 'edited' }),
            })
        ).toBeNull()
        expect(
            parsePreviewEvent({
                provider: 'bitbucket',
                headers: { 'x-event-key': 'repo:push' },
                payload: bitbucketPayload(),
            })
        ).toBeNull()
    })

    it('never throws on a malformed body', () => {
        expect(
            parsePreviewEvent({
                provider: 'github',
                headers: githubHeaders,
                payload: null,
            })
        ).toBeNull()
        expect(
            parsePreviewEvent({
                provider: 'gitlab',
                headers: gitlabHeaders,
                payload: { object_kind: 'merge_request' },
            })
        ).toBeNull()
        expect(
            parsePreviewEvent({
                provider: 'gitea',
                headers: giteaHeaders,
                payload: 'not json',
            })
        ).toBeNull()
    })

    it('falls back to a stable fingerprint when the provider sends no delivery id', () => {
        const first = parsePreviewEvent({
            provider: 'github',
            headers: { 'x-github-event': 'pull_request' },
            payload: githubPayload(),
        })
        const second = parsePreviewEvent({
            provider: 'github',
            headers: { 'x-github-event': 'pull_request' },
            payload: githubPayload(),
        })
        const differentSha = parsePreviewEvent({
            provider: 'github',
            headers: { 'x-github-event': 'pull_request' },
            payload: githubPayload({
                pull_request: {
                    ...githubPayload().pull_request,
                    head: {
                        sha: 'other-sha',
                        ref: 'feat/x',
                        repo: { fork: false },
                    },
                },
            }),
        })

        expect(first?.deliveryId).toMatch(/^fingerprint-[a-f0-9]{64}$/)
        expect(second?.deliveryId).toBe(first?.deliveryId)
        expect(differentSha?.deliveryId).not.toBe(first?.deliveryId)
    })

    it('uses the GitLab idempotency key when the event uuid is absent', () => {
        const event = parsePreviewEvent({
            provider: 'gitlab',
            headers: {
                'x-gitlab-event': 'Merge Request Hook',
                'idempotency-key': 'idem-1',
            },
            payload: gitlabPayload(),
        })

        expect(event?.deliveryId).toBe('idem-1')
    })
})
