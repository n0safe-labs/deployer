import {
    Network,
    NetworkProviders,
    SettingsAlerts,
    SettingsIntegrations,
    SettingsRegistries,
} from '@/routes'

import { keyDef } from '../core/catalog'
import { visibleEnvironments } from '../environments/environments'
import { ancestorChain, groupById, serviceById } from '../core/path'
import { allowedProviderIds, evaluate } from '../schema/availability'
import {
    PROVIDER_KINDS,
    type Condition,
    type ProviderKind,
    type SchemaContext,
} from '../schema/types'
import { resolveSetting } from '../settings-previews/settings'

import type { SectionId, TreeState } from '../core/types'

/**
 * Readiness: what a group still needs for what you are about to create.
 *
 * A pure function over the tree (no network, clock or storage), so the Setup card, the Add service
 * sheet, Needs attention and the specs all read the same answer. The catalogue below is plain data
 * in the shape of the settings schema, reusing its `evaluate` for every condition it can express.
 * See `docs/architecture/drafts/04-setup-first.md`.
 *
 * A requirement is BLOCKING when a service of that kind cannot run without it, and RECOMMENDED
 * (blocking false) when it only makes things better. A group is ready for an intent when no
 * applicable requirement is both unmet and blocking.
 */

export type RunnerKind = 'container' | 'function' | 'job'

/** Where the one thing a service reads from lives. */
export type SourceKind = 'git' | 'image' | 'template' | 'none'

/** What is about to be created. The gate is as light as this intent allows. */
export type Intent =
    /** The union of what any service might need: the group-level summary behind the Setup card. */
    | { kind: 'any-service' }
    | {
          kind: 'service'
          primitive: string
          source: SourceKind
          /** An image that needs a connected registry to be pulled. */
          privateImage?: boolean
          /** At least one port is exposed to the public internet. */
          publicPorts: boolean
          runner?: RunnerKind
          /** Variables refer to secrets held in a secret manager. */
          secrets?: boolean
      }

export const ANY_SERVICE: Intent = { kind: 'any-service' }

/** What the platform and the viewer add to the schema context. Every extra is optional: unknown means "do not block". */
export interface ReadinessContext extends SchemaContext {
    /** False while the connected providers could not be read: provider rows then say so instead of "none connected". */
    providersChecked?: boolean
    /** The runner kinds the platform can run. Missing: assume it can run what is asked. */
    runners?: readonly RunnerKind[]
    /** How many nodes can host a service. Missing: unknown. */
    nodes?: number
    /** The base of the generated address (`name.<host>`), or null when the install has none. */
    platformHost?: string | null
    /** Whether the viewer may change settings on a group. Missing: yes. */
    canEdit?: (nodeId: string) => boolean
    /** Whether the group or an ancestor names someone who can manage access. Missing: the row does not apply. */
    hasAccessOwner?: (state: TreeState, groupId: string) => boolean
}

// ── the catalogue: serialisable data ─────────────────────────────────────────

export type IntentField =
    | 'scope'
    | 'primitive'
    | 'source'
    | 'public'
    | 'registry'
    | 'runner'
    | 'secrets'

/** The schema's conditions plus one op that reads the intent. */
export type ReqCondition =
    | Condition
    | { all: readonly ReqCondition[] }
    | { any: readonly ReqCondition[] }
    | { not: ReqCondition }
    | { op: 'intent'; field: IntentField; in: readonly string[] }

type CheckSpec =
    | { kind: 'backed' }
    | { kind: 'environment' }
    | { kind: 'runner' }
    | { kind: 'placement' }
    | { kind: 'provider'; provider: ProviderKind; key: string }
    | { kind: 'domain' }
    | { kind: 'generated' }
    | { kind: 'owner' }
    | { kind: 'access' }

export interface CatalogueEntry {
    id: string
    label: string
    /** One sentence: what this is for. Situation-specific words are added when it is unmet. */
    why: string
    /** Blocks a service of the matching intent. False: recommended, never blocking for anyone. */
    blocking: boolean
    appliesWhen: ReqCondition
    check: CheckSpec
}

const intentIs = (field: IntentField, ...values: string[]): ReqCondition => ({
    op: 'intent',
    field,
    in: values,
})
const concrete = intentIs('scope', 'service')
const anyScope = intentIs('scope', 'any')

export const CATALOGUE: readonly CatalogueEntry[] = [
    {
        id: 'group.backed',
        label: 'A project behind the group',
        why: 'A service needs a real project for its releases and containers.',
        blocking: true,
        appliesWhen: concrete,
        check: { kind: 'backed' },
    },
    {
        id: 'env.declared',
        label: 'An environment',
        why: 'Services run in an environment. Declare one, such as production.',
        blocking: true,
        appliesWhen: { all: [] },
        check: { kind: 'environment' },
    },
    {
        id: 'runner.available',
        label: 'Somewhere to run',
        why: 'The platform needs a runner for this kind of service.',
        blocking: true,
        appliesWhen: concrete,
        check: { kind: 'runner' },
    },
    {
        id: 'placement.node',
        label: 'A node with room',
        why: 'A service needs a node to be placed on.',
        blocking: true,
        appliesWhen: concrete,
        check: { kind: 'placement' },
    },
    {
        id: 'source.git',
        label: 'A git host',
        why: 'Code is read from a git host.',
        blocking: true,
        appliesWhen: { any: [anyScope, intentIs('source', 'git')] },
        check: { kind: 'provider', provider: 'git', key: 'providers.gitHost' },
    },
    {
        id: 'source.registry',
        label: 'A container registry',
        why: 'A private image is pulled from a connected registry.',
        blocking: true,
        appliesWhen: {
            all: [intentIs('source', 'image'), intentIs('registry', 'private')],
        },
        check: {
            kind: 'provider',
            provider: 'registry',
            key: 'providers.registry',
        },
    },
    {
        id: 'source.registry.advice',
        label: 'A registry for built images',
        why: 'Built images are pushed to a registry so releases can be rolled back.',
        blocking: false,
        appliesWhen: { all: [concrete, intentIs('source', 'git')] },
        check: {
            kind: 'provider',
            provider: 'registry',
            key: 'providers.registry',
        },
    },
    {
        id: 'net.generated',
        label: 'A generated address',
        why: 'The service gets an address on the platform until you add your own domain.',
        blocking: false,
        appliesWhen: {
            all: [
                intentIs('public', 'yes'),
                { op: 'unset', scope: 'self', key: 'domains.domain' },
            ],
        },
        check: { kind: 'generated' },
    },
    {
        id: 'net.domain',
        label: 'A domain',
        why: 'A public port needs a domain to be reached on.',
        blocking: true,
        appliesWhen: intentIs('public', 'yes'),
        check: { kind: 'domain' },
    },
    {
        id: 'net.dns',
        label: 'A DNS provider',
        why: 'A DNS provider writes the records for the domain.',
        blocking: true,
        appliesWhen: {
            all: [
                intentIs('public', 'yes'),
                { op: 'set', scope: 'self', key: 'domains.domain' },
            ],
        },
        check: {
            kind: 'provider',
            provider: 'dns',
            key: 'domains.dnsProvider',
        },
    },
    {
        id: 'owner.set',
        label: 'An owner',
        why: 'Someone is named to ask about it.',
        blocking: false,
        appliesWhen: { all: [] },
        check: { kind: 'owner' },
    },
    {
        id: 'access.owner',
        label: 'Someone who manages access',
        why: 'At least one person can grant and remove access here.',
        blocking: false,
        appliesWhen: { all: [] },
        check: { kind: 'access' },
    },
    {
        id: 'secrets.manager',
        label: 'A secret manager',
        why: 'Secrets are read from a secret manager, never stored in the service.',
        blocking: false,
        appliesWhen: intentIs('secrets', 'yes'),
        check: {
            kind: 'provider',
            provider: 'secrets',
            key: 'providers.secretManager',
        },
    },
    {
        id: 'ops.alerts',
        label: 'An alert channel',
        why: 'Someone is told when something breaks.',
        blocking: false,
        appliesWhen: {
            all: [
                { op: 'has-environment', kind: 'production' },
                {
                    not: {
                        op: 'eq',
                        scope: 'self',
                        key: 'ownership.tier',
                        value: 'best-effort',
                    },
                },
            ],
        },
        check: {
            kind: 'provider',
            provider: 'notification',
            key: 'operations.alertChannel',
        },
    },
]

/**
 * The recommended requirements Needs attention may list, and only for groups that hold services.
 * The owner is left out on purpose: it is already the `no-owner` kind, a view of `owner.set`.
 */
export const ATTENTION_ADVICE: readonly string[] = ['ops.alerts']

// ── what a requirement looks like ────────────────────────────────────────────

export type RequirementState = 'met' | 'unmet' | 'not-applicable'

/** How to fix it. `target` is the highest sensible group: the root by default, so a value is set once. */
export type Fix =
    | {
          kind: 'choose-provider'
          provider: ProviderKind
          settingKey: string
          target: string
          section: SectionId
      }
    | {
          kind: 'connect-provider'
          provider: ProviderKind
          settingKey: string
          target: string
          section: SectionId
          href: string
          label: string
      }
    | {
          kind: 'set-setting'
          settingKey: string
          target: string
          section: SectionId
      }
    | { kind: 'declare-environment'; target: string; section: SectionId }
    | { kind: 'open'; target: string; section?: SectionId }
    /** The viewer cannot change it: name who can. */
    | { kind: 'ask'; target: string; who: string; section?: SectionId }

export interface Requirement {
    id: string
    label: string
    state: RequirementState
    /** One sentence, shown when unmet and on hover when met. */
    why: string
    /** Met: where it comes from (the group itself or an ancestor). */
    satisfiedBy?: { nodeId: string; value?: string }
    fix: Fix | null
    /** Blocks a service of THIS intent. Only meaningful while unmet. */
    blocking: boolean
    appliesWhen: ReqCondition
    /** A value is set but no longer valid (a provider was disconnected or is no longer allowed). */
    drift?: boolean
}

const CONNECT: Record<ProviderKind, { href: string; label: string }> = {
    git: { href: SettingsIntegrations(), label: 'Connect a git host' },
    registry: { href: SettingsRegistries(), label: 'Add a registry' },
    dns: { href: NetworkProviders(), label: 'Connect DNS' },
    secrets: {
        href: SettingsIntegrations(),
        label: 'Connect a secret manager',
    },
    notification: { href: SettingsAlerts(), label: 'Add an alert channel' },
    certificate: { href: Network(), label: 'Add a certificate issuer' },
}

function providerLabel(provider: ProviderKind): string {
    return (
        PROVIDER_KINDS.find((entry) => entry.kind === provider)?.label ??
        provider
    )
}

function lower(text: string): string {
    return text.charAt(0).toLowerCase() + text.slice(1)
}

function sectionOf(key: string): SectionId {
    return keyDef(key)?.section ?? 'providers'
}

// ── evaluating conditions ────────────────────────────────────────────────────

function intentFields(intent: Intent): Record<IntentField, string> {
    if (intent.kind === 'any-service')
        return {
            scope: 'any',
            primitive: '',
            source: '',
            public: 'no',
            registry: '',
            runner: 'container',
            secrets: 'no',
        }
    return {
        scope: 'service',
        primitive: intent.primitive,
        source: intent.source,
        public: intent.publicPorts ? 'yes' : 'no',
        registry: intent.privateImage === true ? 'private' : 'public',
        runner: intent.runner ?? 'container',
        secrets: intent.secrets === true ? 'yes' : 'no',
    }
}

/** The schema's `evaluate`, extended with the one op that reads the intent. */
export function appliesTo(
    condition: ReqCondition,
    state: TreeState,
    nodeId: string,
    ctx: SchemaContext,
    intent: Intent
): boolean {
    if ('all' in condition)
        return (condition.all as readonly ReqCondition[]).every((entry) =>
            appliesTo(entry, state, nodeId, ctx, intent)
        )
    if ('any' in condition)
        return (condition.any as readonly ReqCondition[]).some((entry) =>
            appliesTo(entry, state, nodeId, ctx, intent)
        )
    if ('not' in condition)
        return !appliesTo(condition.not, state, nodeId, ctx, intent)
    if (condition.op === 'intent')
        return condition.in.includes(intentFields(intent)[condition.field])
    return evaluate(condition, state, nodeId, ctx)
}

// ── checks ───────────────────────────────────────────────────────────────────

interface Check {
    state: 'met' | 'unmet'
    why: string
    satisfiedBy?: { nodeId: string; value?: string }
    fix: Fix | null
    drift?: boolean
    /** Not blocking even when the entry is: a generated address stands in for a domain. */
    soft?: boolean
    /** Reported as not applicable although the condition held: the platform cannot do it at all. */
    skip?: boolean
}

function nameOf(
    ctx: ReadinessContext,
    provider: ProviderKind,
    id: string
): string {
    return (
        ctx.providers[provider].find((option) => option.value === id)?.label ??
        id
    )
}

function whoCanFix(
    state: TreeState,
    ctx: ReadinessContext,
    groupId: string
): string {
    const value = resolveSetting(state, groupId, 'ownership.owner')?.value
    if (typeof value !== 'string' || value.trim() === '')
        return 'an administrator'
    return ctx.owners.find((option) => option.value === value)?.label ?? value
}

function providerCheck(
    entry: CatalogueEntry,
    spec: Extract<CheckSpec, { kind: 'provider' }>,
    state: TreeState,
    groupId: string,
    ctx: ReadinessContext
): Check {
    const provider = spec.provider
    const label = providerLabel(provider)
    const root = ancestorChain(state, groupId)[0]?.id ?? groupId
    const fixKind = {
        provider,
        settingKey: spec.key,
        section: sectionOf(spec.key),
    }
    if (ctx.providersChecked === false) {
        return {
            state: 'unmet',
            why: `Could not check the ${lower(label)}s that are connected. Try again.`,
            fix: { kind: 'open', target: groupId, section: fixKind.section },
        }
    }
    const connected = ctx.providers[provider]
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- readiness has no SettingsSchema; the catalogue key is exactly the legacy allow-list
    const allowed = allowedProviderIds(state, groupId, provider, true)
    const usable = connected.filter(
        (option) => allowed === null || allowed.includes(option.value)
    )
    const resolved = resolveSetting(state, groupId, spec.key)
    const value =
        resolved !== null &&
        typeof resolved.value === 'string' &&
        resolved.value.trim() !== ''
            ? resolved.value
            : null

    if (value !== null && resolved !== null) {
        const name = nameOf(ctx, provider, value)
        const isConnected = connected.some((option) => option.value === value)
        const isAllowed = allowed === null || allowed.includes(value)
        if (isConnected && isAllowed)
            return {
                state: 'met',
                why: `Using ${name}.`,
                satisfiedBy: { nodeId: resolved.fromNodeId, value },
                fix: null,
            }
        const reason = isConnected
            ? `${label} "${name}" is not allowed here.`
            : `${label} "${name}" is disconnected.`
        if (resolved.locked)
            return {
                state: 'unmet',
                drift: true,
                why: `${reason} ${resolved.enforcedBy === null ? 'A group above' : (groupById(state, resolved.enforcedBy)?.name ?? 'A group above')} enforces it.`,
                fix: {
                    kind: 'ask',
                    target: resolved.enforcedBy ?? root,
                    who: whoCanFix(state, ctx, resolved.enforcedBy ?? root),
                },
            }
        if (usable.length > 0)
            return {
                state: 'unmet',
                drift: true,
                why: `${reason} Choose another one.`,
                fix: { kind: 'choose-provider', target: root, ...fixKind },
            }
        return {
            state: 'unmet',
            drift: true,
            why: `${reason} ${entry.why}`,
            fix:
                connected.length === 0
                    ? {
                          kind: 'connect-provider',
                          target: root,
                          ...CONNECT[provider],
                          ...fixKind,
                      }
                    : {
                          kind: 'ask',
                          target: root,
                          who: whoCanFix(state, ctx, root),
                      },
        }
    }

    if (usable.length > 0)
        return {
            state: 'unmet',
            why: `${entry.why} Choose which one to use.`,
            fix: { kind: 'choose-provider', target: root, ...fixKind },
        }
    if (connected.length === 0)
        return {
            state: 'unmet',
            why: `${entry.why} None is connected yet.`,
            fix: {
                kind: 'connect-provider',
                target: root,
                ...CONNECT[provider],
                ...fixKind,
            },
        }
    return {
        state: 'unmet',
        why: `${entry.why} The groups above allow none of the ones that are connected.`,
        fix: { kind: 'ask', target: root, who: whoCanFix(state, ctx, root) },
    }
}

function runCheck(
    entry: CatalogueEntry,
    state: TreeState,
    groupId: string,
    ctx: ReadinessContext,
    intent: Intent
): Check {
    const check = entry.check
    const root = ancestorChain(state, groupId)[0]?.id ?? groupId
    switch (check.kind) {
        case 'backed': {
            const project = [...ancestorChain(state, groupId)]
                .reverse()
                .find((group) => group.projectId !== null)
            if (project !== undefined)
                return {
                    state: 'met',
                    why: `Backed by ${project.name}.`,
                    satisfiedBy: { nodeId: project.id },
                    fix: null,
                }
            return {
                state: 'unmet',
                why: 'This group exists only in your browser. Choose a group under a project to create services.',
                fix: { kind: 'open', target: groupId },
            }
        }
        case 'environment': {
            const visible = visibleEnvironments(state, groupId)
            const first = visible[0]
            if (first !== undefined)
                return {
                    state: 'met',
                    why: `Runs in ${visible.map((env) => env.name).join(', ')}.`,
                    satisfiedBy: { nodeId: first.declaredBy },
                    fix: null,
                }
            return {
                state: 'unmet',
                why: entry.why,
                fix: {
                    kind: 'declare-environment',
                    target: root,
                    section: 'environments',
                },
            }
        }
        case 'runner': {
            const kind =
                intent.kind === 'service'
                    ? (intent.runner ?? 'container')
                    : 'container'
            if (ctx.runners === undefined || ctx.runners.includes(kind))
                return {
                    state: 'met',
                    why: 'The platform can run it.',
                    fix: null,
                }
            return {
                state: 'unmet',
                why: `This platform has no runner for a ${kind} yet.`,
                fix: {
                    kind: 'ask',
                    target: root,
                    who: whoCanFix(state, ctx, root),
                    section: 'placement',
                },
            }
        }
        case 'placement': {
            if (ctx.nodes === undefined || ctx.nodes > 0)
                return { state: 'met', why: 'A node can host it.', fix: null }
            return {
                state: 'unmet',
                why: 'No node is available to place a service on.',
                fix: {
                    kind: 'ask',
                    target: root,
                    who: whoCanFix(state, ctx, root),
                    section: 'placement',
                },
            }
        }
        case 'provider':
            return providerCheck(entry, check, state, groupId, ctx)
        case 'domain': {
            const resolved = resolveSetting(state, groupId, 'domains.domain')
            if (
                resolved !== null &&
                typeof resolved.value === 'string' &&
                resolved.value.trim() !== ''
            )
                return {
                    state: 'met',
                    why: `Using ${resolved.value}.`,
                    satisfiedBy: {
                        nodeId: resolved.fromNodeId,
                        value: resolved.value,
                    },
                    fix: null,
                }
            const host = ctx.platformHost ?? null
            return {
                state: 'unmet',
                soft: host !== null,
                why:
                    host === null
                        ? entry.why
                        : 'A public app needs an address. A generated one works now, and you can add your own domain any time.',
                fix: {
                    kind: 'set-setting',
                    settingKey: 'domains.domain',
                    target: root,
                    section: 'domains',
                },
            }
        }
        case 'generated': {
            const host = ctx.platformHost ?? null
            if (host === null)
                return { state: 'unmet', skip: true, why: entry.why, fix: null }
            return {
                state: 'met',
                why: `It will be reachable at name.${host} until you add a domain.`,
                fix: null,
            }
        }
        case 'owner': {
            const resolved = resolveSetting(state, groupId, 'ownership.owner')
            if (
                resolved !== null &&
                typeof resolved.value === 'string' &&
                resolved.value.trim() !== ''
            )
                return {
                    state: 'met',
                    why: `Owned by ${ctx.owners.find((option) => option.value === resolved.value)?.label ?? resolved.value}.`,
                    satisfiedBy: {
                        nodeId: resolved.fromNodeId,
                        value: resolved.value,
                    },
                    fix: null,
                }
            return {
                state: 'unmet',
                why: entry.why,
                fix:
                    ctx.owners.length > 0
                        ? {
                              kind: 'set-setting',
                              settingKey: 'ownership.owner',
                              target: root,
                              section: 'ownership',
                          }
                        : {
                              kind: 'open',
                              target: groupId,
                              section: 'ownership',
                          },
            }
        }
        case 'access': {
            if (ctx.hasAccessOwner === undefined)
                return { state: 'unmet', skip: true, why: entry.why, fix: null }
            if (ctx.hasAccessOwner(state, groupId))
                return {
                    state: 'met',
                    why: 'Someone can manage access.',
                    fix: null,
                }
            return {
                state: 'unmet',
                why: entry.why,
                fix: { kind: 'open', target: groupId, section: 'access' },
            }
        }
    }
}

/** Someone who cannot change the target is never offered an inline control for it, only who to ask. */
function forViewer(
    fix: Fix | null,
    state: TreeState,
    ctx: ReadinessContext
): Fix | null {
    if (
        fix === null ||
        fix.kind === 'ask' ||
        fix.kind === 'open' ||
        ctx.canEdit === undefined ||
        ctx.canEdit(fix.target)
    )
        return fix
    return {
        kind: 'ask',
        target: fix.target,
        who: whoCanFix(state, ctx, fix.target),
        ...('section' in fix ? { section: fix.section } : {}),
    }
}

/**
 * Everything the group needs for this intent, one entry per catalogue row in catalogue order.
 * Rows that do not apply are present with `not-applicable`, so the list is the same shape every time.
 * Unknown nodes give an empty list.
 */
export function readiness(
    state: TreeState,
    nodeId: string,
    ctx: ReadinessContext,
    intent: Intent = ANY_SERVICE
): Requirement[] {
    const groupId =
        groupById(state, nodeId) !== undefined
            ? nodeId
            : serviceById(state, nodeId)?.groupId
    if (groupId === undefined || ancestorChain(state, groupId).length === 0)
        return []
    const concreteIntent = intent.kind === 'service'
    return CATALOGUE.map((entry): Requirement => {
        const base = {
            id: entry.id,
            label: entry.label,
            appliesWhen: entry.appliesWhen,
        }
        if (!appliesTo(entry.appliesWhen, state, groupId, ctx, intent))
            return {
                ...base,
                state: 'not-applicable',
                why: entry.why,
                fix: null,
                blocking: false,
            }
        const result = runCheck(entry, state, groupId, ctx, intent)
        if (result.skip === true)
            return {
                ...base,
                state: 'not-applicable',
                why: entry.why,
                fix: null,
                blocking: false,
            }
        // For the group-level summary only drift (and a missing environment) blocks; the rest is a capability.
        const blocking =
            entry.blocking &&
            result.soft !== true &&
            (concreteIntent ||
                result.drift === true ||
                entry.check.kind === 'environment')
        return {
            ...base,
            state: result.state,
            why: result.why,
            ...(result.satisfiedBy === undefined
                ? {}
                : { satisfiedBy: result.satisfiedBy }),
            fix:
                result.state === 'met'
                    ? null
                    : forViewer(result.fix, state, ctx),
            blocking,
            ...(result.drift === true ? { drift: true } : {}),
        }
    })
}

// ── reading a list of requirements ───────────────────────────────────────────

export const isUnmet = (entry: Requirement): boolean => entry.state === 'unmet'

/** Unmet and blocking: the service cannot run until these are fixed. */
export const blockers = (reqs: readonly Requirement[]): Requirement[] =>
    reqs.filter((entry) => entry.state === 'unmet' && entry.blocking)

/** Unmet and not blocking: advice that never stops anyone. */
export const advice = (reqs: readonly Requirement[]): Requirement[] =>
    reqs.filter((entry) => entry.state === 'unmet' && !entry.blocking)

export const applicable = (reqs: readonly Requirement[]): Requirement[] =>
    reqs.filter((entry) => entry.state !== 'not-applicable')

/** A group is ready for an intent when nothing blocks it. */
export const isReady = (reqs: readonly Requirement[]): boolean =>
    blockers(reqs).length === 0

export function progressOf(reqs: readonly Requirement[]): {
    met: number
    total: number
} {
    const rows = applicable(reqs)
    return {
        met: rows.filter((entry) => entry.state === 'met').length,
        total: rows.length,
    }
}

// ── intents ──────────────────────────────────────────────────────────────────

/** A service intent with the lightest defaults: no public port, a container, no secrets. */
export function serviceIntent(
    partial: Partial<Extract<Intent, { kind: 'service' }>> & {
        source: SourceKind
    }
): Intent {
    return {
        kind: 'service',
        primitive: partial.primitive ?? 'webapp',
        publicPorts: partial.publicPorts ?? false,
        ...partial,
    }
}

/** Short words for a launch choice: what it needs, or "ready". Derived from the same requirements. */
export function needsBadge(reqs: readonly Requirement[]): string {
    const open = blockers(reqs)
    if (open.length === 0) return 'ready'
    const first = open[0]
    if (first === undefined) return 'ready'
    if (open.length > 1) return `needs ${String(open.length)} things`
    return `needs ${lower(first.label)}`
}
