import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    bitbucketAppConfigSchema,
    bitbucketBranchSchema,
    bitbucketRepoSchema,
    bitbucketTagSchema,
    bitbucketWebhookContract,
    bitbucketWorkspaceSchema,
    createBitbucketAppInputSchema,
    updateBitbucketAppInputSchema,
} from '@deployer/fleet-contracts'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Integrations — screen-shaped procedures for Settings → Integrations.
 *
 * ── WHAT THE FOUR SCREENS READ ──────────────────────────────────────────────
 * Git providers   (`gitProviders`, `githubAppCheck`)       fleet's code providers
 * Notifications   (`channels`, `pushDevices`)               identity's channels + push
 * Webhooks        (`webhooks`)                              fleet's inbound probe + the webhook channels
 * Delivery log    (`deliveries`)                            identity's attempt ledger
 *
 * ── WHY THE EVENT VOCABULARY TRAVELS WITH THE CHANNELS ──────────────────────
 * The server owns which events exist and which ones something actually emits. The
 * channel read carries that catalogue, and each channel carries `receives`: the
 * events it will get, with the API's "an empty filter means every event" rule already
 * resolved. The dashboard therefore never restates the registry and never has to
 * know that `[]` means "all".
 *
 * ── WHY `notChecked` AND NOT A DEFAULT ──────────────────────────────────────
 * A list that could not be read and an empty list are different facts. Each source that
 * fails is NAMED and its block is left empty, so the screen says "not checked".
 *
 * Every exported symbol is prefixed `integration…`: `index.ts` re-exports every module
 * with `export *`.
 */

// ─── Git providers ──────────────────────────────────────────────────────────

/** `app` is a GitHub App with its own credentials; `token` is a personal access token. */
export const integrationGithubAppKindSchema = z.enum(['app', 'token'])

export const integrationGithubAppSchema = z.object({
    id: z.string(),
    name: z.string(),
    kind: integrationGithubAppKindSchema,
    /** The GitHub App id. Null for a token, which has none. */
    appId: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IntegrationGithubApp = z.output<typeof integrationGithubAppSchema>

export const integrationGitlabAccountSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The GitLab instance, e.g. `https://gitlab.example.com`. */
    url: z.string(),
    isActive: z.boolean(),
    /** Whether a webhook secret is stored. The secret itself is never returned. */
    webhookConfigured: z.boolean(),
    /** The address to paste into GitLab's webhook form, when the platform has a public URL. */
    webhookUrl: z.string().nullable(),
    /** The newest verified delivery, or null before the first one. */
    lastDelivery: z
        .object({
            deliveryId: z.string(),
            event: z.string(),
            receivedAt: z.string(),
        })
        .nullable(),
    /** The newest active preview across the account's services, or null. */
    lastPreviewUrl: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IntegrationGitlabAccount = z.output<
    typeof integrationGitlabAccountSchema
>

/** A Gitea account: self-hosted instance URL + access token, with the same status shape as GitLab. */
export const integrationGiteaAccountSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The Gitea instance, e.g. `https://gitea.example.com`. */
    url: z.string(),
    /** The login Gitea reported for the token, when validation recorded one. */
    username: z.string().nullable(),
    isActive: z.boolean(),
    /** Whether a webhook secret is stored. The secret itself is never returned. */
    webhookConfigured: z.boolean(),
    /** The address to paste into Gitea's webhook form, when the platform has a public URL. */
    webhookUrl: z.string().nullable(),
    /** The newest verified delivery, or null before the first one. */
    lastDelivery: z
        .object({
            deliveryId: z.string(),
            event: z.string(),
            receivedAt: z.string(),
        })
        .nullable(),
    /** The newest active preview across the account's services, or null. */
    lastPreviewUrl: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IntegrationGiteaAccount = z.output<
    typeof integrationGiteaAccountSchema
>

/**
 * A Bitbucket Cloud account: a workspace slug plus an app password or access
 * token. Fleet's row already carries the screen's status vocabulary, so the
 * screen contract reuses it instead of restating the same fields.
 */
export const integrationBitbucketAccountSchema = bitbucketAppConfigSchema
export type IntegrationBitbucketAccount = z.output<
    typeof integrationBitbucketAccountSchema
>

export const integrationGitProvidersSchema = z.object({
    githubApps: z.array(integrationGithubAppSchema),
    gitlabAccounts: z.array(integrationGitlabAccountSchema),
    giteaAccounts: z.array(integrationGiteaAccountSchema),
    /** Optional until the BFF list implementation reads fleet's Bitbucket accounts. */
    bitbucketAccounts: z.array(integrationBitbucketAccountSchema),
    /** Sources that did not answer: their blocks are empty, not zero. */
    notChecked: z.array(z.enum(['github', 'gitlab', 'gitea', 'bitbucket'])),
    /** Sources that answered 401/403: readable in principle, not by this caller. */
    denied: z.array(z.enum(['github', 'gitlab', 'gitea', 'bitbucket'])),
    generatedAt: z.string(),
})
export type IntegrationGitProviders = z.output<
    typeof integrationGitProvidersSchema
>

/**
 * One git provider, resolved by id.
 *
 * `notChecked` is the partial-failure signal: when a provider source did not
 * answer, the screen must say "not checked", never "does not exist". Exactly
 * one of the four blocks is non-null when the id resolved.
 */
export const integrationGitProviderDetailSchema = z.object({
    githubApp: integrationGithubAppSchema.nullable(),
    gitlabAccount: integrationGitlabAccountSchema.nullable(),
    giteaAccount: integrationGiteaAccountSchema.nullable(),
    bitbucketAccount: integrationBitbucketAccountSchema.nullable(),
    notChecked: z.array(z.enum(['github', 'gitlab', 'gitea', 'bitbucket'])),
    denied: z.array(z.enum(['github', 'gitlab', 'gitea', 'bitbucket'])),
    generatedAt: z.string(),
})
export type IntegrationGitProviderDetail = z.output<
    typeof integrationGitProviderDetailSchema
>

/**
 * What one GitHub app can actually reach, measured now.
 *
 * `checked: false` means GitHub (or the app's credentials) did not answer: nothing is
 * claimed about the installation, and `reason` says why.
 */
export const integrationGithubAppCheckSchema = z.object({
    id: z.string(),
    checked: z.boolean(),
    /** Whether the app is installed on an account or organisation. Null when not checked. */
    installed: z.boolean().nullable(),
    repoCount: z.number().nullable(),
    /** The first repositories the installation can see, newest activity first. */
    repos: z.array(
        z.object({
            fullName: z.string(),
            isPrivate: z.boolean(),
            defaultBranch: z.string(),
        })
    ),
    /** Where to install the app on GitHub, when it is not installed yet. */
    installUrl: z.string().nullable(),
    message: z.string().nullable(),
    reason: z.string().nullable(),
    checkedAt: z.string(),
})
export type IntegrationGithubAppCheck = z.output<
    typeof integrationGithubAppCheckSchema
>

// ─── GitHub repositories, branches and detection ────────────────────────────

/**
 * One repository the installation can read. The create-service form lists these
 * instead of asking for `owner/name` freehand: the account already knows them.
 */
export const integrationGithubRepoSchema = z.object({
    id: z.number(),
    fullName: z.string(),
    owner: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    private: z.boolean(),
    defaultBranch: z.string(),
    language: z.string().nullable(),
    updatedAt: z.string(),
    htmlUrl: z.string(),
})
export type IntegrationGithubRepo = z.output<typeof integrationGithubRepoSchema>

export const integrationGithubReposSchema = z.object({
    id: z.string(),
    repos: z.array(integrationGithubRepoSchema),
    /** True when the installation reaches more than the API returned in one page. */
    truncated: z.boolean(),
    /** Why the list is empty, when GitHub answered but with a problem. */
    message: z.string().nullable(),
})
export type IntegrationGithubRepos = z.output<
    typeof integrationGithubReposSchema
>

export const integrationGithubBranchSchema = z.object({
    name: z.string(),
    sha: z.string(),
    protected: z.boolean(),
})
export type IntegrationGithubBranch = z.output<
    typeof integrationGithubBranchSchema
>

export const integrationGithubBranchesSchema = z.object({
    id: z.string(),
    owner: z.string(),
    repo: z.string(),
    branches: z.array(integrationGithubBranchSchema),
})
export type IntegrationGithubBranches = z.output<
    typeof integrationGithubBranchesSchema
>

/**
 * What the repository looks like to a build: the same best-effort hints the fleet
 * detector extracts, so the form can fill a builder and a runner without asking
 * the person to know the stack by heart.
 */
export const integrationGithubDetectionHintSchema = z
    .object({
        language: z.string().optional(),
        framework: z.string().optional(),
        packageManager: z.string().optional(),
        nodeVersion: z.string().optional(),
        startCommand: z.string().optional(),
        buildCommand: z.string().optional(),
        installCommand: z.string().optional(),
        ports: z.array(z.number().int().positive()).optional(),
        rootPath: z.string().optional(),
        buildContext: z.string().optional(),
        dockerfilePath: z.string().optional(),
        composeFile: z.string().optional(),
        composeCandidates: z
            .array(
                z.object({
                    path: z.string(),
                    kind: z.string(),
                    serviceCount: z.number().int().nonnegative().optional(),
                })
            )
            .optional(),
        outputDir: z.string().optional(),
        indexFile: z.string().optional(),
        composeServices: z
            .array(
                z.object({
                    name: z.string(),
                    image: z.string(),
                    build: z
                        .object({
                            context: z.string().optional(),
                            dockerfile: z.string().optional(),
                            args: z.record(z.string(), z.string()).optional(),
                        })
                        .optional(),
                    ports: z.array(z.number().int().positive()).optional(),
                    dependsOn: z.array(z.string()).optional(),
                    environment: z.record(z.string(), z.string()).optional(),
                    replicas: z.number().int().positive().optional(),
                    command: z.string().optional(),
                    entrypoint: z.string().optional(),
                    volumes: z.array(z.string()).optional(),
                    networks: z.array(z.string()).optional(),
                    labels: z.record(z.string(), z.string()).optional(),
                    secrets: z.array(z.string()).optional(),
                    restart: z.string().optional(),
                    healthCheck: z
                        .object({
                            test: z.array(z.string()).optional(),
                            interval: z.number().optional(),
                            timeout: z.number().optional(),
                            retries: z.number().optional(),
                            startPeriod: z.number().optional(),
                        })
                        .optional(),
                    resources: z
                        .object({
                            cpus: z.number().optional(),
                            memory: z.string().optional(),
                        })
                        .optional(),
                })
            )
            .optional(),
    })
    .loose()
export type IntegrationGithubDetectionHint = z.output<
    typeof integrationGithubDetectionHintSchema
>

export const integrationGithubDetectionSchema = z.object({
    id: z.string(),
    owner: z.string(),
    repo: z.string(),
    /** The branch, tag or commit the repository was read at. */
    ref: z.string().nullable(),
    /** The best candidate first, with the reason and the confidence. */
    detected: z.array(
        z.object({
            builderId: z.string(),
            name: z.string(),
            description: z.string(),
            confidence: z.number().min(0).max(1),
            config: integrationGithubDetectionHintSchema.optional(),
        })
    ),
    defaultBuilder: z.string().nullable(),
})
export type IntegrationGithubDetection = z.output<
    typeof integrationGithubDetectionSchema
>

const integrationGithubAppCreateBodySchema = z.object({
    name: z.string().min(1).max(120),
    appId: z.string().min(1),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    privateKey: z.string().min(1),
    webhookSecret: z.string().min(1),
})

const integrationGithubTokenCreateBodySchema = z.object({
    name: z.string().min(1).max(120),
    token: z.string().min(1),
})

/** Every field optional: a secret left out keeps the stored one. */
const integrationGithubAppUpdateBodySchema = z.object({
    name: z.string().min(1).max(120).optional(),
    clientId: z.string().min(1).optional(),
    clientSecret: z.string().min(1).optional(),
    privateKey: z.string().min(1).optional(),
    webhookSecret: z.string().min(1).optional(),
})

export const integrationGithubManifestStartSchema = z.object({
    /** Where the browser posts the manifest (GitHub's "new app" page, with a state token). */
    target: z.string(),
    /** The JSON manifest GitHub pre-fills the new app with. */
    manifest: z.string(),
    /** The name the app will be created under; the install step finds the app by it. */
    appName: z.string(),
    /** The public address of this platform, which GitHub will call back. */
    publicUrl: z.string().nullable(),
})
export type IntegrationGithubManifestStart = z.output<
    typeof integrationGithubManifestStartSchema
>

export const integrationGithubManifestFinishSchema = z.object({
    app: integrationGithubAppSchema,
    /** The app's page on GitHub. */
    htmlUrl: z.string().nullable(),
    /** Where to install the new app on GitHub. */
    installUrl: z.string().nullable(),
})
export type IntegrationGithubManifestFinish = z.output<
    typeof integrationGithubManifestFinishSchema
>

export const integrationGithubInstallFinishSchema = z.object({
    appName: z.string(),
    installationId: z.string(),
})

const integrationDeletedSchema = z.object({ id: z.string() })

// ─── Notification channels ──────────────────────────────────────────────────

export const integrationChannelKindSchema = z.enum([
    'slack',
    'discord',
    'webhook',
    'push',
    'email',
    'ntfy',
    'gotify',
    'pushover',
    'mattermost',
    'teams',
    'lark',
    'resend',
    'apprise',
])
export type IntegrationChannelKind = z.output<
    typeof integrationChannelKindSchema
>

export const integrationSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
    'resolved',
])
export type IntegrationSeverity = z.output<typeof integrationSeveritySchema>

export const integrationChannelEventRuleSchema = z.object({
    type: z.string(),
    enabled: z.boolean(),
    /** Overrides the channel-wide threshold for this event only. */
    minSeverity: integrationSeveritySchema.nullable(),
})
export type IntegrationChannelEventRule = z.output<
    typeof integrationChannelEventRuleSchema
>

export const integrationChannelEventRuleInputSchema =
    integrationChannelEventRuleSchema.omit({ type: true })
export type IntegrationChannelEventRuleInput = z.output<
    typeof integrationChannelEventRuleInputSchema
>

/**
 * Transport-specific, NON-SECRET configuration. A credential never appears
 * here; `configured` says whether the channel can attempt a send.
 */
export const integrationChannelConfigSchema = z.object({
    userIds: z.array(z.string()).optional(),
    recipients: z.array(z.string()).optional(),
    topic: z.string().optional(),
    priority: z.number().int().optional(),
    tags: z.array(z.string()).optional(),
    channel: z.string().optional(),
    username: z.string().optional(),
    from: z.string().optional(),
    tag: z.string().optional(),
})
export type IntegrationChannelConfig = z.output<
    typeof integrationChannelConfigSchema
>

/** Write-only credentials; an update that omits a field keeps the stored one. */
export const integrationChannelSecretsSchema = z.object({
    token: z.string().min(1).max(1024).optional(),
    userKey: z.string().min(1).max(1024).optional(),
    apiKey: z.string().min(1).max(1024).optional(),
    larkSecret: z.string().min(1).max(1024).optional(),
    /** Apprise destination URLs: credentials, so write-only and never read back. */
    urls: z.array(z.string().min(1).max(2048)).max(20).optional(),
})
export type IntegrationChannelSecrets = z.output<
    typeof integrationChannelSecretsSchema
>

/** One event a channel can be subscribed to. */
export const integrationEventSchema = z.object({
    type: z.string(),
    label: z.string(),
    description: z.string(),
    /** False when nothing emits the event yet: it is listed, never offered as a switch. */
    switchable: z.boolean(),
})
export type IntegrationEvent = z.output<typeof integrationEventSchema>

export const integrationAttemptStatusSchema = z.enum([
    'delivered',
    'failed',
    'suppressed',
])

export const integrationAttemptKindSchema = z.enum([
    'alert',
    'test',
    'suppressed',
])

export const integrationChannelAttemptSchema = z.object({
    status: integrationAttemptStatusSchema,
    kind: integrationAttemptKindSchema,
    /** The HTTP status the target answered with. Null when it never answered. */
    statusCode: z.number().nullable(),
    error: z.string().nullable(),
    /** HTTP calls inside the adapter's bounded retry budget. */
    attempts: z.number().int().nonnegative(),
    at: z.string(),
})
export type IntegrationChannelAttempt = z.output<
    typeof integrationChannelAttemptSchema
>

export const integrationChannelSchema = z.object({
    id: z.string(),
    name: z.string(),
    kind: integrationChannelKindSchema,
    enabled: z.boolean(),
    /** A mask of the target. The target itself is a credential and is never read back. */
    maskedTarget: z.string().nullable(),
    /** Non-secret transport configuration. */
    config: integrationChannelConfigSchema,
    /** Explicit per-event switches, including muted events. */
    eventRules: z.array(integrationChannelEventRuleSchema),
    /** Channel-wide minimum severity; null means every level. */
    severityThreshold: integrationSeveritySchema.nullable(),
    /** Enough configuration to attempt a send. Reachability is only a test's answer. */
    configured: z.boolean(),
    notConfiguredReason: z.string().nullable(),
    /** The switchable event types this channel receives, with "every event" already resolved. */
    receives: z.array(z.string()),
    /** The channel is not narrowed: it also receives events added later. */
    allEvents: z.boolean(),
    /** Types in the stored filter that nothing emits; saving the events drops them. */
    unknownEventTypes: z.array(z.string()),
    /** The newest stored attempt, or null when none was found (see `attempts` on the list). */
    lastAttempt: integrationChannelAttemptSchema.nullable(),
    /** The channel was edited after its last attempt, so that attempt says nothing about the new target. */
    changedSinceAttempt: z.boolean(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type IntegrationChannel = z.output<typeof integrationChannelSchema>

export const integrationChannelsSchema = z.object({
    channels: z.array(integrationChannelSchema),
    events: z.array(integrationEventSchema),
    /**
     * Whether "no attempt" on a channel is a fact:
     * `complete` — the ledger window covers every attempt;
     * `partial` — older attempts exist beyond the window, so a missing one proves nothing;
     * `unavailable` — the ledger could not be read.
     */
    attempts: z.enum(['complete', 'partial', 'unavailable']),
    notChecked: z.array(z.enum(['channels', 'attempts'])),
    generatedAt: z.string(),
})
export type IntegrationChannels = z.output<typeof integrationChannelsSchema>

const integrationChannelCreateBodySchema = z.object({
    kind: integrationChannelKindSchema,
    name: z.string().min(1).max(80),
    /** Target-address channels: an https address. */
    url: z.url().optional(),
    /** Webhook channels: the secret the payload is signed with (16 to 256 characters). */
    signingSecret: z.string().min(16).max(256).optional(),
    /** Write-only credentials; never returned by the channel read. */
    secrets: integrationChannelSecretsSchema.optional(),
    /** Non-secret transport configuration (`topic`, `from`, `priority`, …). */
    config: integrationChannelConfigSchema.optional(),
    /** Push channels: the accounts whose devices receive the alert. */
    userIds: z.array(z.string().min(1)).max(500).optional(),
    /** Email/Resend channels: the addresses that receive the alert. */
    recipients: z.array(z.string().min(1)).max(500).optional(),
    /** Explicit per-event switches. */
    eventRules: z
        .record(
            z.string().min(1).max(120),
            integrationChannelEventRuleInputSchema
        )
        .optional(),
    /** Channel-wide minimum severity; null clears it. */
    severityThreshold: integrationSeveritySchema.nullable().optional(),
    /** The events to receive. At least one: the API cannot store "none". */
    events: z.array(z.string().min(1)).min(1).max(20),
    enabled: z.boolean().default(true),
})

const integrationChannelUpdateBodySchema = z.object({
    kind: integrationChannelKindSchema.optional(),
    name: z.string().min(1).max(80).optional(),
    url: z.url().optional(),
    signingSecret: z.string().min(16).max(256).optional(),
    secrets: integrationChannelSecretsSchema.optional(),
    config: integrationChannelConfigSchema.optional(),
    userIds: z.array(z.string().min(1)).max(500).optional(),
    recipients: z.array(z.string().min(1)).max(500).optional(),
    eventRules: z
        .record(
            z.string().min(1).max(120),
            integrationChannelEventRuleInputSchema
        )
        .optional(),
    severityThreshold: integrationSeveritySchema.nullable().optional(),
    events: z.array(z.string().min(1)).min(1).max(20).optional(),
    enabled: z.boolean().optional(),
})

export const integrationChannelSavedSchema = z.object({
    id: z.string(),
    name: z.string(),
    kind: integrationChannelKindSchema,
    enabled: z.boolean(),
})
export type IntegrationChannelSaved = z.output<
    typeof integrationChannelSavedSchema
>

/** The outcome of a real send, not a stored "verified" flag. */
export const integrationChannelTestSchema = z.object({
    delivered: z.boolean(),
    statusCode: z.number().nullable(),
    error: z.string().nullable(),
    at: z.string(),
})
export type IntegrationChannelTest = z.output<
    typeof integrationChannelTestSchema
>

// ─── Delivery log ───────────────────────────────────────────────────────────

export const integrationDeliverySchema = z.object({
    id: z.string(),
    channelId: z.string(),
    /** Null when the channel was deleted. */
    channelName: z.string().nullable(),
    kind: integrationAttemptKindSchema,
    /** Null for a test: it belongs to no event. */
    eventType: z.string().nullable(),
    eventLabel: z.string().nullable(),
    status: integrationAttemptStatusSchema,
    statusCode: z.number().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
    createdAt: z.string(),
})
export type IntegrationDelivery = z.output<typeof integrationDeliverySchema>

export const integrationDeliveriesSchema = z.object({
    deliveries: z.array(integrationDeliverySchema),
    /** Pass it back as `cursor` for the next, older page. Null at the end of the log. */
    nextCursor: z.string().nullable(),
    generatedAt: z.string(),
})
export type IntegrationDeliveries = z.output<typeof integrationDeliveriesSchema>

// ─── Webhooks ───────────────────────────────────────────────────────────────

export const integrationInboundWebhookSchema = z.object({
    /** The address GitHub must call, or null when this platform has no public address. */
    url: z.string().nullable(),
    publicUrl: z.string().nullable(),
    /** The address the API listens on inside the platform. */
    localUrl: z.string(),
    /** Measured by calling the public address from the API, not inferred from settings. */
    reachable: z.boolean(),
    latencyMs: z.number().nullable(),
    error: z.string().nullable(),
    checkedAt: z.string(),
})
export type IntegrationInboundWebhook = z.output<
    typeof integrationInboundWebhookSchema
>

export const integrationOutboundWebhookSchema = z.object({
    channelId: z.string(),
    name: z.string(),
    maskedTarget: z.string().nullable(),
    enabled: z.boolean(),
})
export type IntegrationOutboundWebhook = z.output<
    typeof integrationOutboundWebhookSchema
>

export const integrationWebhooksSchema = z.object({
    inbound: integrationInboundWebhookSchema.nullable(),
    outbound: z.array(integrationOutboundWebhookSchema),
    /** The GitHub apps whose deliveries this address receives. */
    githubApps: z.array(
        z.object({ id: z.string(), name: z.string(), isActive: z.boolean() })
    ),
    notChecked: z.array(z.enum(['inbound', 'outbound', 'githubApps'])),
    generatedAt: z.string(),
})
export type IntegrationWebhooks = z.output<typeof integrationWebhooksSchema>

// ─── Push devices ───────────────────────────────────────────────────────────

export const integrationPushDeviceSchema = z.object({
    id: z.string(),
    /** The push address, so the page can tell which device is this browser. */
    endpoint: z.string(),
    name: z.string().nullable(),
    userAgent: z.string().nullable(),
    isActive: z.boolean(),
    createdAt: z.string(),
    lastUsedAt: z.string().nullable(),
})
export type IntegrationPushDevice = z.output<typeof integrationPushDeviceSchema>

export const integrationPushSchema = z.object({
    /**
     * The VAPID public key browsers subscribe with. Null when it could not be read;
     * an empty string never comes out: no key means push is not set up on this platform.
     */
    publicKey: z.string().nullable(),
    /** Whether the platform can send push at all. Null when the key could not be read. */
    configured: z.boolean().nullable(),
    devices: z.array(integrationPushDeviceSchema),
    notChecked: z.array(z.enum(['key', 'devices'])),
    generatedAt: z.string(),
})
export type IntegrationPush = z.output<typeof integrationPushSchema>

const integrationPushSubscribeBodySchema = z.object({
    endpoint: z.string().min(1),
    p256dh: z.string().min(1),
    auth: z.string().min(1),
    deviceName: z.string().optional(),
    userAgent: z.string().optional(),
})

export const integrationPushSubscribedSchema = z.object({
    id: z.string(),
    deviceName: z.string().nullable(),
})

export const integrationPushTestSchema = z.object({
    configured: z.boolean(),
    sent: z.number(),
    failed: z.number(),
    total: z.number(),
    /** Why delivery did not fully succeed. Null when every device accepted the message. */
    reason: z.string().nullable(),
})
export type IntegrationPushTest = z.output<typeof integrationPushTestSchema>

// ─── Procedures ─────────────────────────────────────────────────────────────

const gitProvidersOps = standard.zod(
    integrationGitProvidersSchema,
    'integrationGitProviders'
)
const gitProviderDetailOps = standard.zod(
    integrationGitProviderDetailSchema,
    'integrationGitProviderDetail'
)
const githubAppOps = standard.zod(
    integrationGithubAppSchema,
    'integrationGithubApp'
)
const githubAppCheckOps = standard.zod(
    integrationGithubAppCheckSchema,
    'integrationGithubAppCheck'
)
const githubReposOps = standard.zod(
    integrationGithubReposSchema,
    'integrationGithubRepos'
)
const githubBranchesOps = standard.zod(
    integrationGithubBranchesSchema,
    'integrationGithubBranches'
)
const githubDetectionOps = standard.zod(
    integrationGithubDetectionSchema,
    'integrationGithubDetection'
)
const githubManifestStartOps = standard.zod(
    integrationGithubManifestStartSchema,
    'integrationGithubManifestStart'
)
const githubManifestFinishOps = standard.zod(
    integrationGithubManifestFinishSchema,
    'integrationGithubManifestFinish'
)
const githubInstallFinishOps = standard.zod(
    integrationGithubInstallFinishSchema,
    'integrationGithubInstallFinish'
)
const gitlabAccountOps = standard.zod(
    integrationGitlabAccountSchema,
    'integrationGitlabAccount'
)
const giteaAccountOps = standard.zod(
    integrationGiteaAccountSchema,
    'integrationGiteaAccount'
)
const bitbucketAccountOps = standard.zod(
    integrationBitbucketAccountSchema,
    'integrationBitbucketAccount'
)
const bitbucketPageQuerySchema = z.object({
    accountId: z.string().optional(),
    page: z.coerce.number().int().min(1).max(10_000).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
})
const bitbucketRepoQuerySchema = z.object({
    ...bitbucketPageQuerySchema.shape,
    /** Defaults to the account's own workspace. */
    workspace: z.string().optional(),
})

export const integrationBitbucketWorkspacesSchema = z.object({
    accountId: z.string(),
    workspaces: z.array(bitbucketWorkspaceSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})
export type IntegrationBitbucketWorkspaces = z.output<
    typeof integrationBitbucketWorkspacesSchema
>

export const integrationBitbucketReposSchema = z.object({
    accountId: z.string(),
    workspace: z.string(),
    repos: z.array(bitbucketRepoSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})
export type IntegrationBitbucketRepos = z.output<
    typeof integrationBitbucketReposSchema
>

export const integrationBitbucketBranchesSchema = z.object({
    accountId: z.string(),
    workspace: z.string(),
    repo: z.string(),
    branches: z.array(bitbucketBranchSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})
export type IntegrationBitbucketBranches = z.output<
    typeof integrationBitbucketBranchesSchema
>

export const integrationBitbucketTagsSchema = z.object({
    accountId: z.string(),
    workspace: z.string(),
    repo: z.string(),
    tags: z.array(bitbucketTagSchema),
    page: z.number(),
    limit: z.number(),
    nextPage: z.number().nullable(),
    truncated: z.boolean(),
})
export type IntegrationBitbucketTags = z.output<
    typeof integrationBitbucketTagsSchema
>
const bitbucketWorkspacesOps = standard.zod(
    integrationBitbucketWorkspacesSchema,
    'integrationBitbucketWorkspaces'
)
const bitbucketReposOps = standard.zod(
    integrationBitbucketReposSchema,
    'integrationBitbucketRepos'
)
const bitbucketBranchesOps = standard.zod(
    integrationBitbucketBranchesSchema,
    'integrationBitbucketBranches'
)
const bitbucketTagsOps = standard.zod(
    integrationBitbucketTagsSchema,
    'integrationBitbucketTags'
)
const deletedOps = standard.zod(integrationDeletedSchema, 'integrationDeleted')
const channelsOps = standard.zod(
    integrationChannelsSchema,
    'integrationChannels'
)
const channelSavedOps = standard.zod(
    integrationChannelSavedSchema,
    'integrationChannelSaved'
)
const channelTestOps = standard.zod(
    integrationChannelTestSchema,
    'integrationChannelTest'
)
const deliveriesOps = standard.zod(
    integrationDeliveriesSchema,
    'integrationDeliveries'
)
const webhooksOps = standard.zod(
    integrationWebhooksSchema,
    'integrationWebhooks'
)
const pushOps = standard.zod(integrationPushSchema, 'integrationPush')
const pushSubscribedOps = standard.zod(
    integrationPushSubscribedSchema,
    'integrationPushSubscribed'
)
const pushUnsubscribedOps = standard.zod(
    z.object({ removed: z.boolean() }),
    'integrationPushUnsubscribed'
)
const pushTestOps = standard.zod(
    integrationPushTestSchema,
    'integrationPushTest'
)

export const integrationsGitProvidersListContract = gitProvidersOps
    .list()
    .path('/integrations/git-providers')
    .input(z.object({}))
    .output(integrationGitProvidersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * One provider by id. A 404 here is real: the page no longer finds the entity
 * by scanning the whole list, and a source that did not answer is reported as
 * `notChecked` instead of a missing row.
 */
export const integrationsGitProviderGetContract = gitProviderDetailOps
    .read()
    .path('/integrations/git-providers/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(integrationGitProviderDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGitProvidersContract = oc.router({
    list: integrationsGitProvidersListContract,
    get: integrationsGitProviderGetContract,
})

export const integrationsGithubAppCheckContract = githubAppCheckOps
    .list()
    .input((b) =>
        b.params(
            (p) => p`/integrations/github-apps/${p('id', z.string())}/check`
        )
    )
    .output(integrationGithubAppCheckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Every repository the app's installation can read, for the source picker. */
export const integrationsGithubReposContract = githubReposOps
    .list()
    .input((b) =>
        b.params(
            (p) => p`/integrations/github-apps/${p('id', z.string())}/repos`
        )
    )
    .output(integrationGithubReposSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The branches of one repository, for the branch picker. */
export const integrationsGithubBranchesContract = githubBranchesOps
    .list()
    .input((b) =>
        b.params(
            (p) =>
                p`/integrations/github-apps/${p('id', z.string())}/repos/${p('owner', z.string())}/${p('repo', z.string())}/branches`
        )
    )
    .output(integrationGithubBranchesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Best-effort builder and runner hints for one repository. */
export const integrationsGithubDetectContract = githubDetectionOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/integrations/github-apps/${p('id', z.string())}/repos/${p('owner', z.string())}/${p('repo', z.string())}/detect`
            )
            .query(
                z.object({
                    ref: z.string().optional(),
                    composeFile: z.string().optional(),
                })
            )
    )
    .output(integrationGithubDetectionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGithubAppCreateContract = githubAppOps
    .create()
    .path('/integrations/github-apps')
    .input((b) => b.body(integrationGithubAppCreateBodySchema))
    .output(integrationGithubAppSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGithubTokenCreateContract = githubAppOps
    .create()
    .path('/integrations/github-apps/token')
    .input((b) => b.body(integrationGithubTokenCreateBodySchema))
    .output(integrationGithubAppSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGithubAppUpdateContract = githubAppOps
    .patch()
    .input((b) =>
        b
            .params((p) => p`/integrations/github-apps/${p('id', z.string())}`)
            .body(integrationGithubAppUpdateBodySchema)
    )
    .output(integrationGithubAppSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGithubAppDeleteContract = deletedOps
    .delete()
    .input((b) =>
        b.params((p) => p`/integrations/github-apps/${p('id', z.string())}`)
    )
    .output(integrationDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Step 1 of "Create with GitHub": the manifest the browser posts to GitHub. The
 * platform needs a public address GitHub can reach, and refuses when it has none.
 */
export const integrationsGithubManifestStartContract = githubManifestStartOps
    .create()
    .path('/integrations/github-apps/manifest/start')
    .input((b) => b.body(z.object({ redirectUrl: z.url() })))
    .output(integrationGithubManifestStartSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Step 2: GitHub sent the browser back with a code; turn it into a stored app. */
export const integrationsGithubManifestFinishContract = githubManifestFinishOps
    .create()
    .path('/integrations/github-apps/manifest/finish')
    .input((b) =>
        b.body(z.object({ code: z.string().min(1), state: z.string().min(1) }))
    )
    .output(integrationGithubManifestFinishSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Step 3: the app was installed; record which installation belongs to which app. */
export const integrationsGithubInstallFinishContract = githubInstallFinishOps
    .create()
    .path('/integrations/github-apps/install/finish')
    .input((b) =>
        b.body(
            z.object({
                appName: z.string().min(1),
                installationId: z.string().min(1),
                /** Single-use token minted at manifest start; see fleet. */
                state: z.string().min(1),
            })
        )
    )
    .output(integrationGithubInstallFinishSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGitlabAccountCreateContract = gitlabAccountOps
    .create()
    .path('/integrations/gitlab-accounts')
    .input((b) =>
        b.body(
            z.object({
                name: z.string().min(1).max(120),
                url: z.string().min(1),
                accessToken: z.string().min(1),
                /** Optional; without it the webhook endpoint fails closed for this account. */
                webhookSecret: z.string().min(1).optional(),
            })
        )
    )
    .output(integrationGitlabAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGitlabAccountUpdateContract = gitlabAccountOps
    .patch()
    .input((b) =>
        b
            .params(
                (p) => p`/integrations/gitlab-accounts/${p('id', z.string())}`
            )
            .body(
                z.object({
                    name: z.string().min(1).max(120).optional(),
                    url: z.string().min(1).optional(),
                    accessToken: z.string().min(1).optional(),
                    /** A new token, or null to clear it (webhooks then fail closed). */
                    webhookSecret: z.string().min(1).nullable().optional(),
                })
            )
    )
    .output(integrationGitlabAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGitlabAccountDeleteContract = deletedOps
    .delete()
    .input((b) =>
        b.params((p) => p`/integrations/gitlab-accounts/${p('id', z.string())}`)
    )
    .output(integrationDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGiteaAccountCreateContract = giteaAccountOps
    .create()
    .path('/integrations/gitea-accounts')
    .input((b) =>
        b.body(
            z.object({
                name: z.string().min(1).max(120),
                url: z.string().min(1),
                accessToken: z.string().min(1),
                /** Optional; without it the webhook endpoint fails closed for this account. */
                webhookSecret: z.string().min(1).optional(),
            })
        )
    )
    .output(integrationGiteaAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGiteaAccountUpdateContract = giteaAccountOps
    .patch()
    .input((b) =>
        b
            .params(
                (p) => p`/integrations/gitea-accounts/${p('id', z.string())}`
            )
            .body(
                z.object({
                    name: z.string().min(1).max(120).optional(),
                    url: z.string().min(1).optional(),
                    accessToken: z.string().min(1).optional(),
                    /** A new token, or null to clear it (webhooks then fail closed). */
                    webhookSecret: z.string().min(1).nullable().optional(),
                    isActive: z.boolean().optional(),
                })
            )
    )
    .output(integrationGiteaAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsGiteaAccountDeleteContract = deletedOps
    .delete()
    .input((b) =>
        b.params((p) => p`/integrations/gitea-accounts/${p('id', z.string())}`)
    )
    .output(integrationDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketAccountCreateContract = bitbucketAccountOps
    .create()
    .path('/integrations/bitbucket-accounts')
    .input((b) => b.body(createBitbucketAppInputSchema))
    .output(integrationBitbucketAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketAccountUpdateContract = bitbucketAccountOps
    .patch()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/integrations/bitbucket-accounts/${p('id', z.string())}`
            )
            .body(updateBitbucketAppInputSchema)
    )
    .output(integrationBitbucketAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketAccountDeleteContract = deletedOps
    .delete()
    .input((b) =>
        b.params(
            (p) => p`/integrations/bitbucket-accounts/${p('id', z.string())}`
        )
    )
    .output(integrationDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketWorkspacesContract = bitbucketWorkspacesOps
    .list()
    .path('/integrations/bitbucket/workspaces')
    .input((b) => b.query(bitbucketPageQuerySchema))
    .output(integrationBitbucketWorkspacesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketReposContract = bitbucketReposOps
    .list()
    .path('/integrations/bitbucket/repos')
    .input((b) => b.query(bitbucketRepoQuerySchema))
    .output(integrationBitbucketReposSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketBranchesContract = bitbucketBranchesOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/integrations/bitbucket/repos/${p('workspace', z.string())}/${p('repo', z.string())}/branches`
            )
            .query(bitbucketPageQuerySchema)
    )
    .output(integrationBitbucketBranchesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsBitbucketTagsContract = bitbucketTagsOps
    .list()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/integrations/bitbucket/repos/${p('workspace', z.string())}/${p('repo', z.string())}/tags`
            )
            .query(bitbucketPageQuerySchema)
    )
    .output(integrationBitbucketTagsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The inbound delivery endpoint, exposed under its fleet path. The public API
 * mounts a raw-body proxy for `/webhooks/*`, so this contract names the route
 * while the fleet verifies the signature and dispatches the event.
 */
export const integrationsBitbucketWebhookContract = bitbucketWebhookContract

export const integrationsChannelsContract = channelsOps
    .list()
    .path('/integrations/channels')
    .input(z.object({}))
    .output(integrationChannelsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsChannelCreateContract = channelSavedOps
    .create()
    .path('/integrations/channels')
    .input((b) => b.body(integrationChannelCreateBodySchema))
    .output(integrationChannelSavedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsChannelUpdateContract = channelSavedOps
    .patch()
    .input((b) =>
        b
            .params((p) => p`/integrations/channels/${p('id', z.string())}`)
            .body(integrationChannelUpdateBodySchema)
    )
    .output(integrationChannelSavedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsChannelDeleteContract = deletedOps
    .delete()
    .input((b) =>
        b.params((p) => p`/integrations/channels/${p('id', z.string())}`)
    )
    .output(integrationDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsChannelTestContract = channelTestOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/integrations/channels/${p('id', z.string())}/test`
            )
            .body(z.object({}).optional())
    )
    .output(integrationChannelTestSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsDeliveriesContract = deliveriesOps
    .list()
    .path('/integrations/deliveries')
    .input(
        z.object({
            channelId: z.uuid().optional(),
            /** From the previous page's `nextCursor`. */
            cursor: z.string().max(120).optional(),
        })
    )
    .output(integrationDeliveriesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsWebhooksContract = webhooksOps
    .list()
    .path('/integrations/webhooks')
    .input(z.object({}))
    .output(integrationWebhooksSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsPushContract = pushOps
    .list()
    .path('/integrations/push')
    .input(z.object({}))
    .output(integrationPushSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsPushSubscribeContract = pushSubscribedOps
    .create()
    .path('/integrations/push/subscribe')
    .input((b) => b.body(integrationPushSubscribeBodySchema))
    .output(integrationPushSubscribedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsPushUnsubscribeContract = pushUnsubscribedOps
    .create()
    .path('/integrations/push/unsubscribe')
    .input((b) => b.body(z.object({ endpoint: z.string().min(1) })))
    .output(z.object({ removed: z.boolean() }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsPushTestContract = pushTestOps
    .create()
    .path('/integrations/push/test')
    .input(z.object({}))
    .output(integrationPushTestSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const integrationsContract = oc.router({
    gitProviders: integrationsGitProvidersContract,
    githubAppCheck: integrationsGithubAppCheckContract,
    githubRepos: integrationsGithubReposContract,
    githubBranches: integrationsGithubBranchesContract,
    githubDetect: integrationsGithubDetectContract,
    githubAppCreate: integrationsGithubAppCreateContract,
    githubTokenCreate: integrationsGithubTokenCreateContract,
    githubAppUpdate: integrationsGithubAppUpdateContract,
    githubAppDelete: integrationsGithubAppDeleteContract,
    githubManifestStart: integrationsGithubManifestStartContract,
    githubManifestFinish: integrationsGithubManifestFinishContract,
    githubInstallFinish: integrationsGithubInstallFinishContract,
    gitlabAccountCreate: integrationsGitlabAccountCreateContract,
    gitlabAccountUpdate: integrationsGitlabAccountUpdateContract,
    gitlabAccountDelete: integrationsGitlabAccountDeleteContract,
    giteaAccountCreate: integrationsGiteaAccountCreateContract,
    giteaAccountUpdate: integrationsGiteaAccountUpdateContract,
    giteaAccountDelete: integrationsGiteaAccountDeleteContract,
    bitbucketAccountCreate: integrationsBitbucketAccountCreateContract,
    bitbucketAccountUpdate: integrationsBitbucketAccountUpdateContract,
    bitbucketAccountDelete: integrationsBitbucketAccountDeleteContract,
    bitbucketWorkspaces: integrationsBitbucketWorkspacesContract,
    bitbucketRepos: integrationsBitbucketReposContract,
    bitbucketBranches: integrationsBitbucketBranchesContract,
    bitbucketTags: integrationsBitbucketTagsContract,
    channels: integrationsChannelsContract,
    channelCreate: integrationsChannelCreateContract,
    channelUpdate: integrationsChannelUpdateContract,
    channelDelete: integrationsChannelDeleteContract,
    channelTest: integrationsChannelTestContract,
    deliveries: integrationsDeliveriesContract,
    webhooks: integrationsWebhooksContract,
    push: integrationsPushContract,
    pushSubscribe: integrationsPushSubscribeContract,
    pushUnsubscribe: integrationsPushUnsubscribeContract,
    pushTest: integrationsPushTestContract,
})
