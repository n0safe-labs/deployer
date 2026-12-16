import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import type {
    CreateGitProviderConnectionInput,
    GitProviderBranchView,
    GitProviderConnectionView,
    GitProviderProbeView,
    GitProviderRepositoryView,
    GitProviderWebhookRegistrationView,
    UpdateGitProviderConnectionInput,
} from '@deployer/fleet-contracts/modules/git-providers/index'
import type { GitProviderConnectionRow as Row } from '@deployer/schema/global/platform/git-provider-connection'

import { FleetConflict, FleetInvalid, FleetNotFound } from '@/core/fleet.errors'
import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'

import {
    GitProviderApiFailure,
    GitProviderNotConnected,
    GitProviderUnauthorized,
    GitProviderUnsupported,
} from '../../git-providers.errors'
import {
    GitProviderConnectionsStore,
    type GitProviderConnectionsStoreShape,
} from '../../repositories/git-provider-connections.repository'
import {
    GitProviderClientRegistry,
    type GitProviderClientRegistryShape,
} from '../git-provider-client/git-provider-client.registry'
import {
    type GitProviderApiError,
    type GitProviderBranch,
    type GitProviderCapabilities,
    type GitProviderConnectionAuthKind,
    type GitProviderConnectionSecrets,
    type GitProviderName,
    type GitProviderProbeResult,
    type GitProviderRepository,
    type GitProviderWebhookRegistration,
} from '../git-provider.types'

/** Defaults where the provider has ONE public API root; Gitea is self-hosted only. */
const PROVIDER_DEFAULTS: Record<GitProviderName, string | null> = {
    github: 'https://api.github.com',
    gitlab: 'https://gitlab.com',
    bitbucket: 'https://api.bitbucket.org/2.0',
    gitea: null,
}

const EMPTY_CAPABILITIES: GitProviderCapabilities = {
    repositoryRead: false,
    branchRead: false,
    webhookRegistration: false,
    statusWrite: false,
    checkRuns: false,
}

/** The domains a provider can refuse while the credential itself still works. */
const CAPABILITY_REPOSITORIES = 'repository listing'
const CAPABILITY_BRANCHES = 'branch listing'
const CAPABILITY_WEBHOOKS = 'webhook registration'

function asProvider(value: string): GitProviderName {
    switch (value) {
        case 'gitlab':
        case 'bitbucket':
        case 'gitea':
        case 'github':
            return value
        default:
            return 'github'
    }
}

function asAuthKind(value: string): GitProviderConnectionAuthKind {
    switch (value) {
        case 'app':
        case 'token':
        case 'app_password':
            return value
        default:
            return 'token'
    }
}

/**
 * Normalize an API base URL: trim, drop trailing slashes, lower-case the host,
 * keep the path (Bitbucket's `/2.0` is part of the API root) and drop the
 * query/fragment. A value that is not an absolute http(s) URL is `null`.
 */
export function normalizeGitProviderBaseUrl(raw: string): string | null {
    const trimmed = raw.trim()
    if (trimmed.length === 0) return null
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return null
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return null
    }
    const path = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${path}`
}

type ValidatedConnection = {
    name: string
    provider: GitProviderName
    baseUrl: string
    authKind: GitProviderConnectionAuthKind
    accessToken: string | null
    username: string | null
    appId: string | null
    clientId: string | null
    clientSecret: string | null
    privateKey: string | null
    installationId: string | null
    webhookSecret: string | null
}

const present = (value: string | null | undefined): string | null =>
    value === undefined || value === null || value.trim().length === 0
        ? null
        : value

/**
 * Validate the provider/auth combination and normalize the base URL.
 *
 * Which fields a provider needs is a real rule (a GitHub App without a private
 * key can never mint a token; a Bitbucket app password without a username is
 * Basic auth with no username), so it is refused with one sentence naming the
 * missing field — not with a schema error listing every optional one.
 */
function validateConnection(input: {
    name: string
    provider: GitProviderName
    baseUrl: string | null
    authKind: GitProviderConnectionAuthKind
    accessToken: string | null
    username: string | null
    appId: string | null
    clientId: string | null
    clientSecret: string | null
    privateKey: string | null
    installationId: string | null
    webhookSecret: string | null
}): Effect.Effect<ValidatedConnection, FleetInvalid> {
    return Effect.gen(function* () {
        const provider = input.provider
        const fallback = PROVIDER_DEFAULTS[provider]
        const rawBase = input.baseUrl ?? fallback
        if (rawBase === null) {
            return yield* Effect.fail(
                new FleetInvalid({
                    reason: `A ${provider} connection needs its instance URL (baseUrl).`,
                })
            )
        }
        const baseUrl = normalizeGitProviderBaseUrl(rawBase)
        if (baseUrl === null) {
            return yield* Effect.fail(
                new FleetInvalid({
                    reason: `'${rawBase}' is not an http(s) API URL.`,
                })
            )
        }
        const authKind = input.authKind
        if (provider === 'github') {
            if (authKind !== 'app' && authKind !== 'token') {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: `GitHub connections are an App (authKind 'app') or a token (authKind 'token'), not '${authKind}'.`,
                    })
                )
            }
        } else if (provider === 'bitbucket') {
            if (authKind !== 'token' && authKind !== 'app_password') {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: `Bitbucket connections use 'token' or 'app_password', not '${authKind}'.`,
                    })
                )
            }
            if (authKind === 'app_password' && input.username === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'A Bitbucket app password needs its username.',
                    })
                )
            }
        } else if (authKind !== 'token') {
            return yield* Effect.fail(
                new FleetInvalid({
                    reason: `${provider} connections use an access token (authKind 'token'), not '${authKind}'.`,
                })
            )
        }
        if (authKind !== 'app' && input.accessToken === null) {
            return yield* Effect.fail(
                new FleetInvalid({
                    reason: 'An access token is required for this connection.',
                })
            )
        }
        if (authKind === 'app') {
            for (const [field, value] of [
                ['appId', input.appId],
                ['privateKey', input.privateKey],
                ['clientId', input.clientId],
                ['clientSecret', input.clientSecret],
            ] as const) {
                if (value === null) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: `A GitHub App connection needs ${field}.`,
                        })
                    )
                }
            }
        }
        return {
            name: input.name,
            provider,
            baseUrl,
            authKind,
            accessToken: input.accessToken,
            username: input.username,
            appId: input.appId,
            clientId: input.clientId,
            clientSecret: input.clientSecret,
            privateKey: input.privateKey,
            installationId: input.installationId,
            webhookSecret: input.webhookSecret,
        }
    })
}

function toSecrets(row: Row): GitProviderConnectionSecrets {
    return {
        id: row.id,
        name: row.name,
        provider: row.provider,
        baseUrl: row.baseUrl,
        authKind: row.authKind,
        accountLogin: row.accountLogin,
        username: row.username,
        appId: row.appId,
        clientId: row.clientId,
        installationId: row.installationId,
        privateKey: row.privateKey,
        clientSecret: row.clientSecret,
        accessToken: row.accessToken,
        webhookSecret: row.webhookSecret,
    }
}

/** The wire view: every secret is intentionally absent. */
function toView(row: Row): GitProviderConnectionView {
    return {
        id: row.id,
        name: row.name,
        provider: asProvider(row.provider),
        baseUrl: row.baseUrl,
        authKind: asAuthKind(row.authKind),
        accountLogin: row.accountLogin,
        username: row.username,
        appId: row.appId,
        clientId: row.clientId,
        installationId: row.installationId,
        legacyAppId: row.legacyAppId,
        capabilities: row.capabilities,
        status:
            row.status === 'connected' ||
            row.status === 'unauthorized' ||
            row.status === 'error'
                ? row.status
                : 'not_configured',
        statusDetail: row.statusDetail,
        lastProbedAt: row.lastProbedAt?.toISOString() ?? null,
        webhookConfigured: (row.webhookSecret?.length ?? 0) > 0,
        webhookUrl: row.webhookUrl,
        isActive: row.isActive,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toProbeView(row: Row): GitProviderProbeView {
    return {
        id: row.id,
        status:
            row.status === 'connected' ||
            row.status === 'unauthorized' ||
            row.status === 'error'
                ? row.status
                : 'not_configured',
        detail: row.statusDetail,
        accountLogin: row.accountLogin,
        capabilities: row.capabilities,
        checkedAt: (row.lastProbedAt ?? new Date()).toISOString(),
    }
}

function toRepositoryView(
    repository: GitProviderRepository
): GitProviderRepositoryView {
    return repository
}

function toBranchView(branch: GitProviderBranch): GitProviderBranchView {
    return branch
}

function providerFailure(
    error: GitProviderApiError,
    capability: string
): GitProviderUnauthorized | GitProviderUnsupported | GitProviderApiFailure {
    if (error.kind === 'unauthorized') {
        return new GitProviderUnauthorized({
            provider: error.provider,
            reason: error.message,
        })
    }
    if (error.kind === 'unsupported') {
        return new GitProviderUnsupported({
            provider: error.provider,
            capability,
            reason: error.message,
        })
    }
    return new GitProviderApiFailure({
        provider: error.provider,
        reason: error.message,
    })
}

/** What the reachability port's live re-check itself yields (globals provide the rest). */
type PublicAccessPointRequirements = RequirementsOf<PublicAccessPointShape>

/** The store, its implementation's requirements, the clients and their GitHub port, plus the access point. */
type GitProviderRequirements =
    | GitProviderConnectionsStore
    | RequirementsOf<GitProviderConnectionsStoreShape>
    | GitProviderClientRegistry
    | RequirementsOf<GitProviderClientRegistryShape>
    | PublicAccessPoint
    | PublicAccessPointRequirements

export type GitProviderConnectionsServiceShape = {
    readonly list: () => Effect.Effect<
        GitProviderConnectionView[],
        unknown,
        GitProviderRequirements
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        GitProviderConnectionView,
        unknown,
        GitProviderRequirements
    >
    readonly create: (
        input: CreateGitProviderConnectionInput,
        createdBy: string | null
    ) => Effect.Effect<
        { connection: GitProviderConnectionView; probe: GitProviderProbeView },
        unknown,
        GitProviderRequirements
    >
    readonly update: (
        id: string,
        input: UpdateGitProviderConnectionInput
    ) => Effect.Effect<
        { connection: GitProviderConnectionView; probe: GitProviderProbeView },
        unknown,
        GitProviderRequirements
    >
    readonly probe: (
        id: string
    ) => Effect.Effect<GitProviderProbeView, unknown, GitProviderRequirements>
    readonly remove: (
        id: string
    ) => Effect.Effect<
        { id: string; removed: boolean; alreadyGone: boolean },
        unknown,
        GitProviderRequirements
    >
    readonly listRepositories: (
        id: string,
        input: { page?: number | undefined; limit?: number | undefined }
    ) => Effect.Effect<
        { repositories: GitProviderRepositoryView[]; truncated: boolean },
        unknown,
        GitProviderRequirements
    >
    readonly listBranches: (
        id: string,
        owner: string,
        repository: string
    ) => Effect.Effect<
        GitProviderBranchView[],
        unknown,
        GitProviderRequirements
    >
    readonly registerWebhook: (
        id: string,
        repositoryFullName: string
    ) => Effect.Effect<
        GitProviderWebhookRegistrationView,
        unknown,
        GitProviderRequirements
    >
}

/**
 * Git-provider connections as a use case.
 *
 * A probe is a RESULT, not an exception: the screen has to show that a
 * credential was refused, so `create`, `update` and `probe` persist the status
 * and return it. The reads that need a working credential
 * (`listRepositories`, `listBranches`, `registerWebhook`) refuse with the typed
 * error that explains which state the connection is in.
 */
export class GitProviderConnectionsService extends Context.Service<
    GitProviderConnectionsService,
    GitProviderConnectionsServiceShape
>()('fleet/GitProviderConnectionsService') {
    static readonly live = class GitProviderConnectionsServiceImpl implements GitProviderConnectionsServiceShape {
        list(): ReturnType<GitProviderConnectionsServiceShape['list']> {
            return Effect.gen(function* () {
                const store = yield* GitProviderConnectionsStore
                const rows = yield* store.list()
                return rows.map(toView)
            })
        }

        get(id: string): ReturnType<GitProviderConnectionsServiceShape['get']> {
            return Effect.gen(function* () {
                const store = yield* GitProviderConnectionsStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                return toView(row)
            })
        }

        create(
            input: CreateGitProviderConnectionInput,
            createdBy: string | null
        ): ReturnType<GitProviderConnectionsServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const validated = yield* validateConnection({
                    name: input.name,
                    provider: input.provider,
                    baseUrl: input.baseUrl ?? null,
                    authKind: input.authKind,
                    accessToken: present(input.accessToken),
                    username: present(input.username),
                    appId: present(input.appId),
                    clientId: present(input.clientId),
                    clientSecret: present(input.clientSecret),
                    privateKey: present(input.privateKey),
                    installationId: present(input.installationId),
                    webhookSecret: present(input.webhookSecret),
                })
                const created = yield* store
                    .create({
                        name: validated.name,
                        provider: validated.provider,
                        baseUrl: validated.baseUrl,
                        authKind: validated.authKind,
                        accountLogin: null,
                        username: validated.username,
                        appId: validated.appId,
                        clientId: validated.clientId,
                        installationId: validated.installationId,
                        privateKey: validated.privateKey,
                        clientSecret: validated.clientSecret,
                        accessToken: validated.accessToken,
                        webhookSecret: validated.webhookSecret,
                        webhookId: null,
                        webhookUrl: null,
                        status: 'not_configured',
                        statusDetail: null,
                        isActive: true,
                        createdBy,
                    })
                    .pipe(
                        Effect.catchIf(
                            (error) =>
                                error instanceof Error &&
                                error.message.includes(
                                    'git_provider_connections_provider_name_uidx'
                                ),
                            () =>
                                Effect.fail(
                                    new FleetConflict({
                                        reason: `A ${validated.provider} connection named '${validated.name}' already exists.`,
                                    })
                                )
                        )
                    )
                const probed = yield* this.probeRow(created)
                let row = probed.row
                if (
                    input.registerWebhook !== undefined &&
                    probed.probe.status === 'connected'
                ) {
                    const registered = yield* this.registerWebhookFor(
                        row,
                        input.registerWebhook.repositoryFullName
                    )
                    row = registered.row
                }
                return { connection: toView(row), probe: probed.probe }
            })
        }

        update(
            id: string,
            input: UpdateGitProviderConnectionInput
        ): ReturnType<GitProviderConnectionsServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const current = yield* store.findById(id)
                if (current === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                if (
                    input.provider !== undefined &&
                    input.provider !== current.provider
                ) {
                    return yield* new FleetInvalid({
                        reason: 'A connection cannot change provider; create a new one.',
                    })
                }
                const validated = yield* validateConnection({
                    name: input.name ?? current.name,
                    provider: asProvider(current.provider),
                    baseUrl: input.baseUrl ?? current.baseUrl,
                    authKind: input.authKind ?? asAuthKind(current.authKind),
                    // An omitted credential keeps the stored value; an empty
                    // string never clears one (the contract refuses it too).
                    accessToken:
                        input.accessToken === undefined
                            ? current.accessToken
                            : present(input.accessToken),
                    username:
                        input.username === undefined
                            ? current.username
                            : present(input.username),
                    appId:
                        input.appId === undefined
                            ? current.appId
                            : present(input.appId),
                    clientId:
                        input.clientId === undefined
                            ? current.clientId
                            : present(input.clientId),
                    clientSecret:
                        input.clientSecret === undefined
                            ? current.clientSecret
                            : present(input.clientSecret),
                    privateKey:
                        input.privateKey === undefined
                            ? current.privateKey
                            : present(input.privateKey),
                    installationId:
                        input.installationId === undefined
                            ? current.installationId
                            : present(input.installationId),
                    webhookSecret:
                        input.webhookSecret === undefined
                            ? current.webhookSecret
                            : present(input.webhookSecret),
                })
                const updated = yield* store.updateById(id, {
                    name: validated.name,
                    baseUrl: validated.baseUrl,
                    authKind: validated.authKind,
                    username: validated.username,
                    appId: validated.appId,
                    clientId: validated.clientId,
                    installationId: validated.installationId,
                    privateKey: validated.privateKey,
                    clientSecret: validated.clientSecret,
                    accessToken: validated.accessToken,
                    webhookSecret: validated.webhookSecret,
                    updatedAt: new Date(),
                })
                if (updated === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                const probed = yield* this.probeRow(updated)
                let row = probed.row
                if (
                    input.registerWebhook !== undefined &&
                    probed.probe.status === 'connected'
                ) {
                    const registered = yield* this.registerWebhookFor(
                        row,
                        input.registerWebhook.repositoryFullName
                    )
                    row = registered.row
                }
                return { connection: toView(row), probe: probed.probe }
            })
        }

        probe(
            id: string
        ): ReturnType<GitProviderConnectionsServiceShape['probe']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                const probed = yield* this.probeRow(row)
                return probed.probe
            })
        }

        remove(
            id: string
        ): ReturnType<GitProviderConnectionsServiceShape['remove']> {
            return Effect.gen(function* () {
                const store = yield* GitProviderConnectionsStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return { id, removed: false, alreadyGone: true }
                }
                yield* store.deleteById(id)
                return { id, removed: true, alreadyGone: false }
            })
        }

        listRepositories(
            id: string,
            input: { page?: number | undefined; limit?: number | undefined }
        ): ReturnType<GitProviderConnectionsServiceShape['listRepositories']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const registry = yield* GitProviderClientRegistry
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                const secrets = yield* this.requireUsable(row)
                const page = yield* registry
                    .listRepositories(secrets, input.page)
                    .pipe(
                        Effect.mapError((error) =>
                            providerFailure(error, CAPABILITY_REPOSITORIES)
                        )
                    )
                const limit = Math.max(1, input.limit ?? 100)
                const repositories = page.repositories
                    .slice(0, limit)
                    .map(toRepositoryView)
                return {
                    repositories,
                    truncated:
                        page.truncated ||
                        page.repositories.length > repositories.length,
                }
            })
        }

        listBranches(
            id: string,
            owner: string,
            repository: string
        ): ReturnType<GitProviderConnectionsServiceShape['listBranches']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const registry = yield* GitProviderClientRegistry
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                const secrets = yield* this.requireUsable(row)
                const branches = yield* registry
                    .listBranches(secrets, owner, repository)
                    .pipe(
                        Effect.mapError((error) =>
                            providerFailure(error, CAPABILITY_BRANCHES)
                        )
                    )
                return branches.map(toBranchView)
            })
        }

        registerWebhook(
            id: string,
            repositoryFullName: string
        ): ReturnType<GitProviderConnectionsServiceShape['registerWebhook']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const row = yield* store.findById(id)
                if (row === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${id}`,
                    })
                }
                const registered = yield* this.registerWebhookFor(
                    row,
                    repositoryFullName
                )
                return registered.registration
            })
        }

        // ── private ────────────────────────────────────────────────────────

        /**
         * Probe once and persist the answer. A provider refusal is a status,
         * not a thrown error: `create`, `update`, `probe` and the operator's
         * screen all need the detail of a failure.
         */
        private probeRow(
            row: Row
        ): Effect.Effect<
            { row: Row; probe: GitProviderProbeView },
            unknown,
            GitProviderRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const registry = yield* GitProviderClientRegistry
                const outcome: GitProviderProbeResult = yield* registry
                    .probe(toSecrets(row))
                    .pipe(
                        Effect.catch((error: GitProviderApiError) =>
                            Effect.succeed({
                                status:
                                    error.kind === 'unauthorized'
                                        ? ('unauthorized' as const)
                                        : ('error' as const),
                                detail: error.message,
                                accountLogin: row.accountLogin,
                                capabilities: EMPTY_CAPABILITIES,
                            } satisfies GitProviderProbeResult)
                        )
                    )
                const persisted = yield* store.touchProbe(row.id, {
                    status: outcome.status,
                    statusDetail: outcome.detail,
                    capabilities: outcome.capabilities,
                    accountLogin: outcome.accountLogin,
                    lastProbedAt: new Date(),
                    isActive: outcome.status === 'connected',
                })
                if (persisted === null) {
                    return yield* new FleetNotFound({
                        reason: `No git provider connection ${row.id}`,
                    })
                }
                return { row: persisted, probe: toProbeView(persisted) }
            })
        }

        /**
         * Refuse a read that needs a working credential, with the error that
         * names its state. This is the NO-ANONYMOUS-FALLBACK seam: a blank
         * credential never becomes an unauthenticated provider call.
         */
        private requireUsable(
            row: Row
        ): Effect.Effect<
            GitProviderConnectionSecrets,
            | GitProviderNotConnected
            | GitProviderUnauthorized
            | GitProviderApiFailure
        > {
            return Effect.gen(function* () {
                const provider = asProvider(row.provider)
                if (row.status === 'not_configured') {
                    return yield* Effect.fail(
                        new GitProviderNotConnected({
                            provider,
                            reason: 'the connection has not been probed successfully yet',
                        })
                    )
                }
                if (row.status === 'unauthorized') {
                    return yield* Effect.fail(
                        new GitProviderUnauthorized({
                            provider,
                            reason:
                                row.statusDetail ??
                                'the provider refused the stored credential',
                        })
                    )
                }
                if (row.status === 'error') {
                    return yield* Effect.fail(
                        new GitProviderApiFailure({
                            provider,
                            reason:
                                row.statusDetail ??
                                'the last probe failed; probe the connection again',
                        })
                    )
                }
                if (!row.isActive) {
                    return yield* Effect.fail(
                        new GitProviderNotConnected({
                            provider,
                            reason: 'the connection is disabled',
                        })
                    )
                }
                if (row.authKind === 'app') {
                    if (
                        (row.appId?.length ?? 0) === 0 ||
                        (row.privateKey?.length ?? 0) === 0
                    ) {
                        return yield* Effect.fail(
                            new GitProviderNotConnected({
                                provider,
                                reason: 'the GitHub App credentials are incomplete',
                            })
                        )
                    }
                } else if ((row.accessToken?.length ?? 0) === 0) {
                    return yield* Effect.fail(
                        new GitProviderNotConnected({
                            provider,
                            reason: 'no access token is stored',
                        })
                    )
                }
                if (
                    row.provider === 'bitbucket' &&
                    row.authKind === 'app_password' &&
                    (row.username?.length ?? 0) === 0
                ) {
                    return yield* Effect.fail(
                        new GitProviderNotConnected({
                            provider,
                            reason: 'a Bitbucket app password needs its username',
                        })
                    )
                }
                return toSecrets(row)
            })
        }

        /**
         * The public URL a provider should deliver to (the node's public access
         * point — the same source the legacy provider controllers use), or null
         * when the node has no reachable public address.
         */
        private webhookBaseUrl(): Effect.Effect<
            string | null,
            never,
            PublicAccessPoint | PublicAccessPointRequirements
        > {
            return Effect.gen(function* () {
                const accessPoint = yield* PublicAccessPoint
                return yield* accessPoint.getAccessPoint().pipe(
                    Effect.map((state) =>
                        state.configured && state.publicUrl
                            ? state.publicUrl.replace(/\/+$/, '')
                            : null
                    ),
                    Effect.catch(() => Effect.succeed(null))
                )
            })
        }

        /**
         * Register (or refresh) the provider webhook and persist its id/url.
         *
         * A missing secret is generated and stored BEFORE the call, so the
         * deliveries the provider starts sending are verifiable. A provider
         * that refuses the scope is a typed `GitProviderUnsupported`; any
         * other refusal is returned as `registered: false` with its reason and
         * written to the connection's `statusDetail`, never swallowed.
         */
        private registerWebhookFor(
            row: Row,
            repositoryFullName: string
        ): Effect.Effect<
            {
                registration: GitProviderWebhookRegistrationView
                row: Row
            },
            unknown,
            GitProviderRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const store = yield* GitProviderConnectionsStore
                const registry = yield* GitProviderClientRegistry
                const secrets = yield* this.requireUsable(row)
                const base = yield* this.webhookBaseUrl()
                const url =
                    row.webhookUrl ??
                    (base === null
                        ? null
                        : `${base}/webhooks/git-providers/${row.provider}`)
                if (url === null) {
                    const reason =
                        'No public API URL is configured (DEPLOYER_API_URL or APP_URL), so no webhook can be registered.'
                    const persisted = yield* store.setWebhook(row.id, {
                        webhookId: null,
                        webhookUrl: null,
                        statusDetail: reason,
                        updatedAt: new Date(),
                    })
                    return {
                        registration: {
                            registered: false,
                            webhookId: null,
                            url: null,
                            reason,
                        },
                        row: persisted ?? row,
                    }
                }
                const webhookSecret =
                    (secrets.webhookSecret?.length ?? 0) > 0
                        ? (secrets.webhookSecret ?? '')
                        : randomBytes(32).toString('hex')
                const withSecret: GitProviderConnectionSecrets = {
                    ...secrets,
                    webhookSecret,
                }
                const attempted = yield* registry
                    .registerWebhook(withSecret, repositoryFullName, url)
                    .pipe(
                        Effect.map((registration) => ({
                            ok: true as const,
                            registration,
                        })),
                        Effect.catch((error: GitProviderApiError) =>
                            Effect.succeed({ ok: false as const, error })
                        )
                    )
                if (!attempted.ok) {
                    // A scope refusal is the operator's answer, not a silent
                    // `false`: the token exists but cannot manage hooks.
                    if (attempted.error.kind === 'unsupported') {
                        return yield* providerFailure(
                            attempted.error,
                            CAPABILITY_WEBHOOKS
                        )
                    }
                    const persisted = yield* store.setWebhook(row.id, {
                        webhookId: null,
                        webhookUrl: url,
                        statusDetail: `webhook registration refused: ${attempted.error.message}`,
                        updatedAt: new Date(),
                    })
                    return {
                        registration: {
                            registered: false,
                            webhookId: null,
                            url,
                            reason: attempted.error.message,
                        },
                        row: persisted ?? row,
                    }
                }
                const registration: GitProviderWebhookRegistration =
                    attempted.registration
                if (!registration.registered) {
                    return { registration, row }
                }
                const persisted = yield* store.setWebhook(row.id, {
                    webhookId: registration.webhookId,
                    webhookUrl: registration.url ?? url,
                    webhookSecret,
                    statusDetail: null,
                    updatedAt: new Date(),
                })
                return {
                    registration,
                    row: persisted ?? row,
                }
            })
        }
    }
}
