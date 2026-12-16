import { Context, Effect } from 'effect'

import type {
    IntegrationGithubAppCheck,
    IntegrationGitProviderDetail,
    IntegrationGitProviders,
} from '@deployer/bff-contracts'
import {
    bitbucketCodeProviderContract,
    giteaCodeProviderContract,
    githubCodeProviderContract,
    gitlabCodeProviderContract,
} from '@deployer/fleet-contracts'
import { standardErrorActions } from '@deployer/orpc-utils'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { IntegrationsClientsPort } from '../integrations.clients.port'
import {
    deniedSources,
    failedSources,
    githubInstallUrl,
    toBitbucketAccount,
    toGiteaAccount,
    toGithubApp,
    toGitlabAccount,
} from '../mappers/mappers'

/** How many repositories the "check" answer lists; the count is always the whole number. */
const REPO_SAMPLE = 10

/**
 * Git providers: GitHub apps and tokens, GitLab accounts.
 *
 * ── WHY THE FLEET SERVICE DECIDES WHO MAY DO WHAT ───────────────────────────
 * Reading a provider is operational and changing one is platform-admin work; fleet
 * enforces both with the caller's forwarded credentials. This service reshapes the
 * answer and adds no rule of its own, so a refusal reaches the person unchanged.
 *
 * ── WHY A SEPARATE `check` ──────────────────────────────────────────────────
 * Whether an app is installed is a question for GitHub, not a stored column, and asking
 * costs a round trip per app. The list never claims it: the screen shows "not checked"
 * until the person asks, and `check` says what GitHub answered or why it did not.
 */
class GitProvidersServiceImpl {
    list() {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const gitlab = clients.effectFor(
                'fleet',
                gitlabCodeProviderContract
            )
            const gitea = clients.effectFor('fleet', giteaCodeProviderContract)
            const bitbucket = clients.effectFor(
                'fleet',
                bitbucketCodeProviderContract
            )
            const sections: Section[] = []

            const [
                githubApps,
                gitlabAccounts,
                giteaAccounts,
                bitbucketAccounts,
            ] = yield* Effect.all(
                [
                    optional(sections, 'github', github.list({})),
                    optional(sections, 'gitlab', gitlab.list({})),
                    optional(sections, 'gitea', gitea.list({})),
                    optional(sections, 'bitbucket', bitbucket.list({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const sources = ['github', 'gitlab', 'gitea', 'bitbucket'] as const
            const denied = deniedSources(sections, sources)
            const view: IntegrationGitProviders = {
                githubApps: (githubApps?.apps ?? []).map(toGithubApp),
                gitlabAccounts: (gitlabAccounts?.apps ?? []).map(
                    toGitlabAccount
                ),
                giteaAccounts: (giteaAccounts?.apps ?? []).map(toGiteaAccount),
                bitbucketAccounts: (bitbucketAccounts?.apps ?? []).map(
                    toBitbucketAccount
                ),
                // A refusal is named in `denied`; the two lists stay distinct
                // so the screen never says "not checked" for a 403.
                notChecked: failedSources(sections, sources).filter(
                    (name) => !(denied as readonly string[]).includes(name)
                ),
                denied,
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }

    /**
     * One provider by id.
     *
     * A 404 is only safe when every source answered: an empty list on a source
     * that timed out or refused proves nothing, so it is reported through
     * `notChecked`/`denied` and the screen says "not checked", not "deleted".
     */
    get(id: string) {
        return Effect.gen({ self: this }, function* () {
            const view = yield* this.list()
            const detail: IntegrationGitProviderDetail = {
                githubApp: view.githubApps.find((app) => app.id === id) ?? null,
                gitlabAccount:
                    view.gitlabAccounts.find((account) => account.id === id) ??
                    null,
                giteaAccount:
                    view.giteaAccounts.find((account) => account.id === id) ??
                    null,
                bitbucketAccount:
                    view.bitbucketAccounts.find(
                        (account) => account.id === id
                    ) ?? null,
                notChecked: view.notChecked,
                denied: view.denied,
                generatedAt: view.generatedAt,
            }
            if (
                detail.githubApp !== null ||
                detail.gitlabAccount !== null ||
                detail.giteaAccount !== null ||
                detail.bitbucketAccount !== null
            )
                return detail
            if (detail.notChecked.length > 0 || detail.denied.length > 0)
                return detail
            return yield* Effect.fail(
                standardErrorActions.NOT_FOUND(`Git provider '${id}' not found`)
            )
        })
    }

    check(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const sections: Section[] = []
            const checkedAt = new Date().toISOString()

            const listing = yield* optional(
                sections,
                'repos',
                github.listRepos({ query: { providerAppId: id } })
            )
            if (listing === null) {
                const unchecked: IntegrationGithubAppCheck = {
                    id,
                    checked: false,
                    installed: null,
                    repoCount: null,
                    repos: [],
                    installUrl: null,
                    message: null,
                    reason:
                        sections[0]?.reason ??
                        'GitHub did not answer the check.',
                    checkedAt,
                }
                return unchecked
            }

            const repos = [...listing.repos].sort((a, b) =>
                b.updated_at.localeCompare(a.updated_at)
            )
            const checked: IntegrationGithubAppCheck = {
                id,
                checked: true,
                // The service says so when it knows; a token has no installation to ask about.
                installed: listing._meta?.installed ?? repos.length > 0,
                repoCount: repos.length,
                repos: repos.slice(0, REPO_SAMPLE).map((repo) => ({
                    fullName: repo.full_name,
                    isPrivate: repo.private,
                    defaultBranch: repo.default_branch,
                })),
                installUrl: githubInstallUrl(listing._meta?.appName),
                message: listing._meta?.message ?? null,
                reason: null,
                checkedAt,
            }
            return checked
        })
    }

    /**
     * Every repository the app's installation can read. The create-service form
     * needs the whole list, not the ten-row sample the settings screen shows.
     */
    listRepos(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const listing = yield* github.listRepos({
                query: { providerAppId: id },
            })
            const repos = [...listing.repos]
                .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
                .map((repo) => {
                    const slash = repo.full_name.indexOf('/')
                    return {
                        id: repo.id,
                        fullName: repo.full_name,
                        owner: slash < 0 ? '' : repo.full_name.slice(0, slash),
                        name:
                            slash < 0
                                ? repo.name
                                : repo.full_name.slice(slash + 1),
                        description: repo.description,
                        private: repo.private,
                        defaultBranch: repo.default_branch,
                        language: repo.language,
                        updatedAt: repo.updated_at,
                        htmlUrl: repo.html_url,
                    }
                })
            return {
                id,
                repos,
                truncated: false,
                message: listing._meta?.message ?? null,
            }
        })
    }

    /** The branches of one repository, for the branch picker. */
    listBranches(id: string, owner: string, repo: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const listing = yield* github.listBranches({
                params: { owner, repo },
                query: { providerAppId: id },
            })
            return {
                id,
                owner: listing.owner,
                repo: listing.repo,
                branches: listing.branches,
            }
        })
    }

    /** Best-effort builder and runner hints, read from the repository contents. */
    detect(
        id: string,
        owner: string,
        repo: string,
        options: { ref?: string; composeFile?: string } = {}
    ) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const detected = yield* github.detectRunner({
                params: { owner, repo },
                query: {
                    providerAppId: id,
                    ...(options.ref === undefined || options.ref === ''
                        ? {}
                        : { ref: options.ref }),
                    ...(options.composeFile === undefined ||
                    options.composeFile === ''
                        ? {}
                        : { composeFile: options.composeFile }),
                },
            })
            return {
                id,
                owner,
                repo,
                ref: options.ref ?? null,
                detected: detected.detected,
                defaultBuilder: detected.defaultBuilder,
            }
        })
    }

    createApp(input: {
        name: string
        appId: string
        clientId: string
        clientSecret: string
        privateKey: string
        webhookSecret: string
    }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            return toGithubApp(yield* github.create(input))
        })
    }

    createToken(input: { name: string; token: string }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            return toGithubApp(
                yield* github.createFromPat({
                    name: input.name,
                    pat: input.token,
                })
            )
        })
    }

    updateApp(
        id: string,
        body: {
            name?: string
            clientId?: string
            clientSecret?: string
            privateKey?: string
            webhookSecret?: string
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            return toGithubApp(yield* github.update({ params: { id }, body }))
        })
    }

    deleteApp(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            yield* github.delete({ params: { id } })
            return { id }
        })
    }

    startManifest(redirectUrl: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const started = yield* github.manifestInit({ redirectUrl })
            return {
                target: started.target,
                manifest: started.manifest,
                appName: started.appName,
                publicUrl: started.publicUrl,
            }
        })
    }

    finishManifest(input: { code: string; state: string }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const created = yield* github.manifestCallback(input)
            return {
                app: toGithubApp(created),
                htmlUrl: created.htmlUrl ?? null,
                installUrl: githubInstallUrl(created.slug),
            }
        })
    }

    finishInstall(input: {
        appName: string
        installationId: string
        state: string
    }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.effectFor(
                'fleet',
                githubCodeProviderContract
            )
            const done = yield* github.installCallback(input)
            return {
                appName: done.appName,
                installationId: done.installationId,
            }
        })
    }

    createGitlab(input: {
        name: string
        url: string
        accessToken: string
        webhookSecret?: string
    }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const gitlab = clients.effectFor(
                'fleet',
                gitlabCodeProviderContract
            )
            return toGitlabAccount(yield* gitlab.create(input))
        })
    }

    updateGitlab(
        id: string,
        input: {
            name?: string
            url?: string
            accessToken?: string
            webhookSecret?: string | null
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const gitlab = clients.effectFor(
                'fleet',
                gitlabCodeProviderContract
            )
            return toGitlabAccount(
                yield* gitlab.update({ params: { id }, body: input })
            )
        })
    }

    deleteGitlab(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const gitlab = clients.effectFor(
                'fleet',
                gitlabCodeProviderContract
            )
            yield* gitlab.delete({ params: { id } })
            return { id }
        })
    }

    createGitea(input: {
        name: string
        url: string
        accessToken: string
        webhookSecret?: string
    }) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const gitea = clients.effectFor('fleet', giteaCodeProviderContract)
            return toGiteaAccount(yield* gitea.create(input))
        })
    }

    updateGitea(
        id: string,
        input: {
            name?: string
            url?: string
            accessToken?: string
            webhookSecret?: string | null
            isActive?: boolean
        }
    ) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const gitea = clients.effectFor('fleet', giteaCodeProviderContract)
            return toGiteaAccount(
                yield* gitea.update({ params: { id }, body: input })
            )
        })
    }

    deleteGitea(id: string) {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const gitea = clients.effectFor('fleet', giteaCodeProviderContract)
            yield* gitea.delete({ params: { id } })
            return { id }
        })
    }
}

export type GitProvidersServiceShape = GitProvidersServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class GitProvidersService extends Context.Service<
    GitProvidersService,
    GitProvidersServiceShape
>()('bff/GitProvidersService') {
    static readonly live = GitProvidersServiceImpl
}
