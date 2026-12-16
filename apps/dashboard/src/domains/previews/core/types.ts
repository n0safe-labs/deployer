/**
 * PREVIEW MODE
 *
 * A preview is not an environment. An environment (production, staging, a customer's region) is
 * a long-lived place with its own data, its own domains and its own people. A preview is a MODE
 * a SERVICE opts into: "when a change to me needs looking at, run that change somewhere
 * throwaway, and tell me how to wire it". Everything else about the preview (where its
 * dependencies come from, whether it gets its own data, how long it lives) is that service's own
 * policy, written down once and explained wherever it is shown.
 *
 * Two sides, both owned by the service:
 *
 *  1. HOW I BEHAVE WHEN I AM PREVIEWED  (`PreviewPolicy`)
 *  2. WHAT I ALLOW OTHER PREVIEWS TO DO WITH ME  (`PreviewProvides`)
 *
 * Plain data and pure functions only. The settings are persisted through the tree's
 * `previews.*` group settings; this file has no store and no network.
 */

// ── conditions ───────────────────────────────────────────────────────────────

export type PreviewEvent =
    | 'pr_opened'
    | 'pr_updated'
    | 'pr_ready'
    | 'pr_labeled'
    | 'pr_closed'
    | 'pr_merged'
    | 'push'
    | 'tag'
    | 'comment'
    | 'schedule'
    | 'manual'
    | 'api'

export const PREVIEW_EVENTS: readonly { value: PreviewEvent; label: string }[] =
    [
        { value: 'pr_opened', label: 'Pull request opened' },
        { value: 'pr_updated', label: 'Pull request updated' },
        { value: 'pr_ready', label: 'Pull request marked ready for review' },
        { value: 'pr_labeled', label: 'Label added' },
        { value: 'pr_closed', label: 'Pull request closed' },
        { value: 'pr_merged', label: 'Pull request merged' },
        { value: 'push', label: 'Push to a branch' },
        { value: 'tag', label: 'Tag created' },
        { value: 'comment', label: 'Command in a comment' },
        { value: 'schedule', label: 'On a schedule' },
        { value: 'manual', label: 'Started by hand' },
        { value: 'api', label: 'Started through the API' },
    ]

/** Everything a condition can ask about the change that wants a preview. */
export interface PreviewContext {
    event: PreviewEvent
    /** The repository the change is in, so a linked ref can be written `org/api#12`. */
    repo: string
    branch: string
    baseBranch: string | null
    commit: string
    prNumber: number | null
    title: string
    author: string
    teams: string[]
    labels: string[]
    draft: boolean
    /** A pull request from a fork: its code is not trusted with secrets. */
    fork: boolean
    changedPaths: string[]
    /** The text of the comment for `comment` events ("/preview api"). */
    comment: string | null
    /** Refs this change says it needs ("Depends-on: org/api#12"), used to group previews across repos. */
    linkedRefs: string[]
    now: string
}

export type ConditionField =
    | 'event'
    | 'branch'
    | 'baseBranch'
    | 'label'
    | 'labels'
    | 'author'
    | 'team'
    | 'teams'
    | 'path'
    | 'paths'
    | 'title'
    | 'draft'
    | 'fork'
    | 'comment'
    | 'comments'

export type ConditionOp =
    'is' | 'is_not' | 'in' | 'glob' | 'regex' | 'contains' | 'exists'

/**
 * A small, explainable condition language: no code, nothing a person cannot read back in a
 * sentence. `label` and `path` match when ANY label or ANY changed path satisfies the test.
 */
export type Condition =
    | { type: 'always' }
    | { type: 'all'; of: Condition[] }
    | { type: 'any'; of: Condition[] }
    | { type: 'not'; of: Condition }
    | {
          type: 'match'
          field: ConditionField
          op: ConditionOp
          value: string | string[] | boolean
      }

export const ALWAYS: Condition = { type: 'always' }

// ── environments and services the preview is wired against ─────────────────

/** The environment kinds the tree declares. Kept local so this domain stays pure data. */
export type EnvironmentKind =
    'production' | 'staging' | 'development' | 'custom'

export interface EnvRef {
    id: string
    name: string
    kind: EnvironmentKind
}

/** How a preview may reach something that is not its own. */
export type Access = 'read-only' | 'read-write' | 'namespaced'

export const ACCESS_LABEL: Record<Access, string> = {
    'read-only': 'Read only',
    'read-write': 'Read and write',
    namespaced: 'Its own namespace',
}

/** What a namespace means for the kind of service it isolates. */
export type NamespaceBy =
    'schema' | 'database' | 'prefix' | 'topic' | 'bucket-prefix' | 'tenant'

// ── data ─────────────────────────────────────────────────────────────────────

/**
 * What happens to data when a preview needs a copy of something stateful.
 *  - clone    copy the baseline (copy-on-write when the engine supports it), optionally anonymised;
 *  - snapshot start from a named snapshot (a nightly anonymised export);
 *  - seed     start empty, run migrations, load fixtures;
 *  - empty    start empty and migrate;
 *  - branch   a database branch (Neon, PlanetScale style): instant, shares storage.
 */
export type DataStrategy =
    | {
          mode: 'clone'
          copyOnWrite: boolean
          anonymize: boolean
          maxSizeGb: number | null
      }
    | { mode: 'snapshot'; snapshot: string }
    | { mode: 'seed'; script: string }
    | { mode: 'empty'; migrate: boolean }
    | { mode: 'branch' }

// ── resolutions: how one dependency is wired ─────────────────────────────────

/**
 * A rule's answer to "where does this dependency come from for this preview?"
 *
 *  baseline     the dependency as it runs in the baseline environment this preview is cut from
 *  environment  the dependency in a specific other environment
 *  peer         the dependency's OWN preview from the same change; if it has none, `fallback`
 *  own          a dedicated copy created for this preview, with its own data strategy
 *  stub         a stand-in service (a mock, a recorded fixture)
 *  external     a sandbox URL outside the platform (a payment provider's test mode)
 *  deny         refuse to start: this dependency must not be reachable from a preview
 */
export type Resolution =
    | { kind: 'baseline'; access: Access; namespace: NamespaceBy | null }
    | {
          kind: 'environment'
          environmentId: string
          access: Access
          namespace: NamespaceBy | null
      }
    | { kind: 'peer'; fallback: Resolution }
    | { kind: 'own'; data: DataStrategy }
    | { kind: 'stub'; stubId: string }
    | { kind: 'external'; url: string }
    | { kind: 'deny'; reason: string }

export interface ResolutionRule {
    /** Shown to people: "Use the production sandbox for payments". */
    name: string
    when: Condition
    use: Resolution
}

export interface DependencyPolicy {
    /** A service id, or `*` for every dependency without a rule of its own. */
    dependencyId: string
    rules: ResolutionRule[]
    /** Used when no rule matches. */
    otherwise: Resolution
}

// ── the service's own policy ─────────────────────────────────────────────────

export interface TriggerRule {
    id: string
    name: string
    on: PreviewEvent[]
    when: Condition
    /** `create` makes or updates; `destroy` tears down; `pause` puts it to sleep. */
    action: 'create' | 'destroy' | 'pause'
}

export interface BaselineRule {
    name: string
    when: Condition
    environmentId: string
}

export type InstanceMode = 'dedicated' | 'slot'

export interface InstanceStrategy {
    /** `dedicated`: its own deployment per change. `slot`: one of a fixed pool, claimed and released. */
    mode: InstanceMode
    slots: string[]
    /**
     * Do not deploy a preview of this service when the change does not touch it: the preview of
     * everything else simply uses the baseline service. This is the cheapest preview there is.
     */
    skipWhenUnchanged: boolean
    watchPaths: string[]
    replicas: number
    /** Scale to zero after this many idle minutes and wake on the next request. */
    sleepAfterMinutes: number | null
}

export type Protection =
    'none' | 'password' | 'sign-in' | 'token' | 'ip-allow' | 'private-network'

export interface TrafficPolicy {
    /** `pr-{pr}.{service}.{domain}`, `{branch}--{service}.{domain}`. */
    urlPattern: string
    protection: Protection
    noIndex: boolean
    /**
     * Let people use the baseline domain with a header or cookie to be routed to this preview:
     * `shop.example.com` with `x-preview: pr-412`. Nothing public changes; testers see the change
     * on the real domain, with real cookies and CORS.
     */
    headerRouting: { enabled: boolean; header: string }
}

export type Expiry =
    | { mode: 'absolute'; hours: number }
    | { mode: 'idle'; hours: number }
    | { mode: 'until-closed' }
    | { mode: 'until-merged' }

export interface Lifecycle {
    expiry: Expiry
    destroyOn: ('closed' | 'merged')[]
    graceMinutes: number
    extendable: boolean
    maxAgeHours: number | null
}

export interface Limits {
    maxConcurrent: number | null
    perAuthor: number | null
    onLimit: 'reject' | 'evict-oldest' | 'queue'
    dailyBudget: number | null
}

/**
 * How previews of different services find each other. Previews of one change belong to a GROUP:
 * the pull request, a branch name, a label such as `group:checkout`, or the refs a description
 * links ("Depends-on"). Peer resolution only looks inside the group.
 */
export interface GroupPolicy {
    by: 'pr' | 'branch' | 'label' | 'linked'
    /** For `label`: the label prefix, e.g. `group:`. */
    labelPrefix: string
}

/** Background work in a preview must not eat production's queue or send real email. */
export interface JobsPolicy {
    schedulers: 'off' | 'once' | 'on'
    consumers: 'off' | 'namespaced' | 'on'
    webhooks: 'off' | 'rewrite' | 'on'
}

export type SecretClassification = 'secret' | 'non-secret' | 'sealed'

export interface SecretInheritancePolicy {
    mode: 'none' | 'allow-list' | 'all'
    allowKeys: string[]
}

export interface SecretsPolicy {
    source: 'preview-scoped' | 'inherit-baseline' | 'none'
    /** What a pull request from a fork gets. */
    forks: 'deny' | 'no-secrets' | 'approval'
    /** Explicit baseline inheritance rule; legacy `source` stays compatible. */
    inheritance: SecretInheritancePolicy
    /** Per-key classification; unclassified keys are treated as secrets. */
    classification: Record<string, SecretClassification>
}

export interface ApprovalPolicy {
    required: boolean
    /** Approval is waived when this holds (an author on the team, a trusted label). */
    unless: Condition | null
}

export interface NotifyPolicy {
    comment: boolean
    statusCheck: boolean
    includeWiring: boolean
}

export interface PreviewPolicy {
    enabled: boolean
    triggers: TriggerRule[]
    /** Vetoes any trigger: drafts, forks, `no-preview` label. */
    exclude: Condition | null
    approval: ApprovalPolicy
    instance: InstanceStrategy
    baseline: BaselineRule[]
    /** Environment used when no baseline rule matches. */
    defaultBaselineId: string | null
    dependencies: DependencyPolicy[]
    traffic: TrafficPolicy
    lifecycle: Lifecycle
    limits: Limits
    group: GroupPolicy
    jobs: JobsPolicy
    secrets: SecretsPolicy
    notify: NotifyPolicy
}

/** What this service lets someone else's preview do with it. Absent access means "never". */
export interface PreviewProvides {
    /** Another preview of the same change may use this service's own preview. */
    peer: boolean
    /** A preview may take a dedicated copy of this service. */
    own: boolean
    /** Which kinds of access a preview may have to the instance in each environment kind. */
    shared: { environmentKind: EnvironmentKind; access: Access[] }[]
    /** For `namespaced` access: how this service isolates one preview from another. */
    namespaceBy: NamespaceBy | null
}

export interface ServiceRef {
    id: string
    name: string
    kind: 'app' | 'worker' | 'database' | 'tool' | 'proxy' | 'job'
    /** Services this one talks to: what a preview of it has to wire. */
    dependsOn: string[]
    /** In which environments it runs. */
    environmentIds: string[]
    stateful: boolean
    preview: PreviewPolicy | null
    provides: PreviewProvides
}

// ── deployments and their wiring ─────────────────────────────────────────────

export interface PreviewRef {
    branch: string
    commit: string
    prNumber: number | null
    title: string
    author: string
    baseBranch: string | null
    labels: string[]
}

export type PreviewStatus =
    | 'planned'
    | 'awaiting-approval'
    | 'building'
    | 'live'
    | 'sleeping'
    | 'paused'
    | 'degraded'
    | 'failed'
    | 'destroying'

/** What a dependency was actually wired to. */
export type Resolved =
    | {
          kind: 'instance'
          serviceId: string
          environmentId: string
          access: Access
          namespace: NamespaceBy | null
      }
    | { kind: 'preview'; previewId: string }
    | { kind: 'own'; data: DataStrategy }
    | { kind: 'stub'; stubId: string }
    | { kind: 'external'; url: string }
    | { kind: 'denied'; reason: string }

export type WiringHealth = 'ok' | 'degraded' | 'missing'

export interface Wiring {
    dependencyId: string
    resolved: Resolved
    /** Who decided: a rule (by index), the policy default, a person, or the fallback of a peer rule. */
    chosenBy:
        | { type: 'rule'; index: number; name: string }
        | { type: 'default' }
        | { type: 'manual'; by: string }
        | { type: 'fallback'; from: string }
    /** One sentence a person can read: why this and not another. */
    reason: string
    /** A pinned wiring is not changed when conditions are re-evaluated. */
    pinned: boolean
    health: WiringHealth
}

export interface PreviewDeployment {
    id: string
    serviceId: string
    groupId: string
    ref: PreviewRef
    baselineEnvironmentId: string
    status: PreviewStatus
    createdAt: string
    updatedAt: string
    lastActivityAt: string
    expiresAt: string | null
    url: string | null
    wiring: Wiring[]
    /** Set when a person claimed a slot or pinned the whole deployment. */
    slot: string | null
    image: string | null
}

export interface PreviewGroup {
    id: string
    key: string
    by: GroupPolicy['by']
    label: string
    prNumber: number | null
}

export interface PreviewState {
    projectId: string
    environments: EnvRef[]
    services: ServiceRef[]
    deployments: PreviewDeployment[]
    groups: PreviewGroup[]
    /** Slots currently held: `serviceId:slot` to deployment id. */
    slots: Record<string, string>
}

// ── what a planner and a resolver report ─────────────────────────────────────

export interface PlannedPreview {
    serviceId: string
    action: 'create' | 'update' | 'destroy' | 'pause' | 'skip' | 'blocked'
    /** One sentence: why. Always present, also for a skip. */
    reason: string
    /** The trigger, lifecycle or safety rule that decided the action. */
    rule: string | null
    groupKey: string | null
    baselineEnvironmentId: string | null
    /** For `blocked`: what needs to happen (approval, a free slot, a lower limit). */
    needs: string | null
    /** The deployment to make room by removing, when the limit policy is `evict-oldest`. */
    evict: string | null
}

export interface Violation {
    severity: 'danger' | 'warn' | 'info'
    serviceId: string
    previewId: string | null
    message: string
}
