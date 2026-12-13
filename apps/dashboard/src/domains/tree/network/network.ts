import { boundaryOf, canReach, exposureLabel } from './exposure'
import {
    ancestorChain,
    chainOfNode,
    groupById,
    pathOfNode,
    serviceById,
    servicesBelow,
} from '../core/path'
import { resolveSetting } from '../settings-previews/settings'

import type {
    Exposure,
    GroupNode,
    NetworkPolicy,
    ServicePort,
    TreeState,
} from '../core/types'

/** The networking rules, in one place: exposure, policies, bindings and the boundary stance. */

export interface NetworkVerdict {
    allowed: boolean
    reason: string
    steps: readonly {
        rule: string
        result: 'allow' | 'deny' | 'skip'
        detail: string
        /** The policy that decided a `deny` or `allow` step. */
        policyId?: string
        /** The binding that admitted the call. */
        bindingId?: string
        /** The boundary whose stance decided the call. */
        boundaryId?: string
    }[]
}

function matchingPolicy(
    state: TreeState,
    consumerId: string,
    providerId: string,
    port: ServicePort,
    effect: 'allow' | 'deny'
) {
    const groups = new Set(
        chainOfNode(state, providerId).map((group) => group.id)
    )
    return state.policies.find(
        (policy) =>
            policy.effect === effect &&
            groups.has(policy.groupId) &&
            (policy.fromServiceId === null ||
                policy.fromServiceId === consumerId) &&
            (policy.toServiceId === null ||
                policy.toServiceId === providerId) &&
            (policy.port === null || policy.port === port.number)
    )
}

/** Can `consumerId` reach `port`? Deny wins, then exposure, then an explicit allow, then a binding, then the stance. */
export function networkVerdict(
    state: TreeState,
    consumerId: string,
    port: ServicePort
): NetworkVerdict {
    const provider = serviceById(state, port.serviceId)
    if (provider === undefined)
        return {
            allowed: false,
            reason: 'The service that opens this port is gone.',
            steps: [],
        }
    const steps: NetworkVerdict['steps'][number][] = []

    const deny = matchingPolicy(state, consumerId, port.serviceId, port, 'deny')
    if (deny !== undefined) {
        steps.push({
            rule: 'deny',
            result: 'deny',
            detail: 'An explicit deny matches this pair.',
            policyId: deny.id,
        })
        return {
            allowed: false,
            reason: 'An explicit deny wins over everything.',
            steps,
        }
    }
    steps.push({ rule: 'deny', result: 'skip', detail: 'No explicit deny.' })

    const distance = canReach(state, port.serviceId, consumerId, port.exposure)
    steps.push({
        rule: 'exposure',
        result: distance ? 'allow' : 'deny',
        detail: `The port reaches ${exposureLabel(state, port.exposure).toLowerCase()}.`,
    })
    if (!distance)
        return {
            allowed: false,
            reason: 'The port does not reach that far.',
            steps,
        }

    const allow = matchingPolicy(
        state,
        consumerId,
        port.serviceId,
        port,
        'allow'
    )
    if (allow !== undefined) {
        steps.push({
            rule: 'allow',
            result: 'allow',
            detail: 'An explicit allow matches this pair.',
            policyId: allow.id,
        })
        return {
            allowed: true,
            reason: 'An explicit allow admits the call.',
            steps,
        }
    }
    steps.push({ rule: 'allow', result: 'skip', detail: 'No explicit allow.' })

    const binding = state.bindings.find(
        (entry) =>
            entry.consumerId === consumerId && entry.providerPortId === port.id
    )
    const bound = binding !== undefined
    steps.push({
        rule: 'binding',
        result: bound ? 'allow' : 'skip',
        detail: bound ? `Bound as ${binding.alias}.` : 'No binding.',
        ...(bound ? { bindingId: binding.id } : {}),
    })
    if (bound)
        return {
            allowed: true,
            reason: 'The consumer has a binding to this port.',
            steps,
        }

    const boundary = boundaryOf(state, port.serviceId)
    const stance =
        boundary === null
            ? null
            : resolveSetting(state, boundary.id, 'network.stance')?.value
    const open = stance !== 'deny-all'
    steps.push({
        rule: 'stance',
        result: open ? 'allow' : 'deny',
        detail:
            boundary === null
                ? 'No boundary above the provider.'
                : `${boundary.name} is ${open ? 'open inside' : 'deny by default'}.`,
        ...(boundary === null ? {} : { boundaryId: boundary.id }),
    })
    return open
        ? {
              allowed: true,
              reason: 'The nearest boundary is open inside.',
              steps,
          }
        : {
              allowed: false,
              reason: 'The nearest boundary denies by default and nothing allows this pair.',
              steps,
          }
}

export interface Crossing {
    bindingId: string
    consumerPath: string
    providerPath: string
    detail: string
}

/** Bindings that leave their group's boundary or cross an environment. */
export function crossings(state: TreeState): Crossing[] {
    const out: Crossing[] = []
    for (const binding of state.bindings) {
        const port = state.ports.find(
            (entry) => entry.id === binding.providerPortId
        )
        if (port === undefined) continue
        const consumer = serviceById(state, binding.consumerId)
        const provider = serviceById(state, port.serviceId)
        if (consumer === undefined || provider === undefined) continue
        const consumerBoundary = boundaryOf(state, consumer.id)
        const providerBoundary = boundaryOf(state, provider.id)
        const crossBoundary = consumerBoundary?.id !== providerBoundary?.id
        const crossEnv =
            binding.consumerEnvId !== null &&
            binding.providerEnvId !== null &&
            binding.consumerEnvId !== binding.providerEnvId
        if (!crossBoundary && !crossEnv) continue
        out.push({
            bindingId: binding.id,
            consumerPath: pathOfNode(state, consumer.id),
            providerPath: pathOfNode(state, provider.id),
            detail: crossEnv
                ? 'It joins two different environments.'
                : 'It leaves the provider’s boundary.',
        })
    }
    return out
}

/** The variables a service gets from its bindings, resolved to the provider's internal name. */
export function bindingVariables(
    state: TreeState,
    consumerId: string
): Record<string, string> {
    const out: Record<string, string> = {}
    for (const binding of state.bindings) {
        if (binding.consumerId !== consumerId || binding.envVar === null)
            continue
        const port = state.ports.find(
            (entry) => entry.id === binding.providerPortId
        )
        const provider =
            port === undefined ? undefined : serviceById(state, port.serviceId)
        if (port === undefined || provider === undefined) continue
        const host = pathOfNode(state, provider.id)
            .split('/')
            .reverse()
            .join('.')
        out[binding.envVar] =
            `${port.protocol}://${host}.internal:${String(port.number)}`
    }
    return out
}

// ── reading policies as sentences ────────────────────────────────────────────

/** A rule as the form holds it: everything a policy is except its id and where it lives. */
export type PolicyShape = Pick<
    NetworkPolicy,
    'effect' | 'fromServiceId' | 'toServiceId' | 'port'
>

/** A rule being written: the same fields as a stored policy, without its id. */
export type PolicyDraft = Omit<NetworkPolicy, 'id'>

/** What a person calls a service: its name, or its full path when two services share a name. */
export function serviceLabel(state: TreeState, serviceId: string): string {
    const service = serviceById(state, serviceId)
    if (service === undefined) return 'a service that no longer exists'
    const clash = state.services.some(
        (other) => other.id !== service.id && other.name === service.name
    )
    return clash ? pathOfNode(state, serviceId) : service.name
}

export interface PolicyParts {
    effect: 'Deny' | 'Allow'
    from: string
    to: string
    port: string
}

/** The four pieces of the sentence, so a card can emphasise them. */
export function policyParts(
    state: TreeState,
    policy: PolicyShape
): PolicyParts {
    return {
        effect: policy.effect === 'deny' ? 'Deny' : 'Allow',
        from:
            policy.fromServiceId === null
                ? 'any service'
                : serviceLabel(state, policy.fromServiceId),
        to:
            policy.toServiceId === null
                ? 'any service'
                : serviceLabel(state, policy.toServiceId),
        port: policy.port === null ? 'any port' : `port ${String(policy.port)}`,
    }
}

/** "Deny calls from any service to shop-db on any port". */
export function describePolicy(state: TreeState, policy: PolicyShape): string {
    const parts = policyParts(state, policy)
    return `${parts.effect} calls from ${parts.from} to ${parts.to} on ${parts.port}`
}

/** Why a rule cannot be added yet, or null. Said in plain words, shown beside the button. */
export function policyProblem(
    state: TreeState,
    draft: PolicyDraft
): string | null {
    if (groupById(state, draft.groupId) === undefined)
        return 'Choose the group this rule belongs to.'
    if (
        draft.fromServiceId !== null &&
        draft.fromServiceId === draft.toServiceId
    )
        return 'A service always reaches itself. Pick two different services.'
    if (
        draft.fromServiceId !== null &&
        serviceById(state, draft.fromServiceId) === undefined
    )
        return 'The calling service no longer exists.'
    if (draft.toServiceId !== null) {
        if (serviceById(state, draft.toServiceId) === undefined)
            return 'The target service no longer exists.'
        if (
            !servicesBelow(state, draft.groupId).some(
                (service) => service.id === draft.toServiceId
            )
        )
            return 'The target must sit in this group or below it.'
    }
    if (
        draft.port !== null &&
        (!Number.isInteger(draft.port) || draft.port < 1 || draft.port > 65535)
    )
        return 'A port is a number from 1 to 65535.'
    return null
}

// ── what a rule would change ─────────────────────────────────────────────────

export interface ConnectionChange {
    consumerId: string
    providerId: string
    portId: string
    portNumber: number
    portName: string
    before: boolean
    after: boolean
    /** The variable (or alias) the consumer reads this connection through, when it is bound. */
    bindingLabel: string | null
}

export interface PolicyImpact {
    /** How many consumer and port pairs the rule matches. */
    checked: number
    /** Allowed today, denied with the rule. */
    denied: ConnectionChange[]
    /** Denied today, allowed with the rule. */
    allowed: ConnectionChange[]
    /** The denied connections a binding relies on: these stop working. */
    brokenBindings: ConnectionChange[]
}

/** Every consumer and port pair the rule matches, between two different services. */
function pairsMatching(
    state: TreeState,
    draft: PolicyDraft
): { consumerId: string; port: ServicePort }[] {
    const below = new Set(
        servicesBelow(state, draft.groupId).map((service) => service.id)
    )
    const out: { consumerId: string; port: ServicePort }[] = []
    for (const port of state.ports) {
        if (!below.has(port.serviceId)) continue
        if (draft.toServiceId !== null && draft.toServiceId !== port.serviceId)
            continue
        if (draft.port !== null && draft.port !== port.number) continue
        for (const service of state.services) {
            if (service.id === port.serviceId) continue
            if (
                draft.fromServiceId !== null &&
                draft.fromServiceId !== service.id
            )
                continue
            out.push({ consumerId: service.id, port })
        }
    }
    return out
}

/** Which connections flip if this rule were added: computed with `networkVerdict`, nothing is written. */
export function policyImpact(
    state: TreeState,
    draft: PolicyDraft
): PolicyImpact {
    const pairs = pairsMatching(state, draft)
    const next: TreeState = {
        ...state,
        policies: [...state.policies, { ...draft, id: 'draft:rule' }],
    }
    const denied: ConnectionChange[] = []
    const allowed: ConnectionChange[] = []
    for (const pair of pairs) {
        const before = networkVerdict(state, pair.consumerId, pair.port).allowed
        const after = networkVerdict(next, pair.consumerId, pair.port).allowed
        if (before === after) continue
        const binding = state.bindings.find(
            (entry) =>
                entry.consumerId === pair.consumerId &&
                entry.providerPortId === pair.port.id
        )
        const change: ConnectionChange = {
            consumerId: pair.consumerId,
            providerId: pair.port.serviceId,
            portId: pair.port.id,
            portNumber: pair.port.number,
            portName: pair.port.name,
            before,
            after,
            bindingLabel:
                binding === undefined
                    ? null
                    : (binding.envVar ?? binding.alias),
        }
        if (after) allowed.push(change)
        else denied.push(change)
    }
    return {
        checked: pairs.length,
        denied,
        allowed,
        brokenBindings: denied.filter((change) => change.bindingLabel !== null),
    }
}

/** "shop → db (bound as DATABASE_URL)"; the port is named only when the target opens several. */
export function describeChange(
    state: TreeState,
    change: ConnectionChange
): string {
    const several =
        state.ports.filter((port) => port.serviceId === change.providerId)
            .length > 1
    const port = several ? ` on port ${String(change.portNumber)}` : ''
    const bound =
        change.bindingLabel === null ? '' : ` (bound as ${change.bindingLabel})`
    return `${serviceLabel(state, change.consumerId)} → ${serviceLabel(state, change.providerId)}${port}${bound}`
}

function count(n: number, noun: string): string {
    return `${String(n)} ${noun}${n === 1 ? '' : 's'}`
}

/** The impact in plain sentences, one per line. */
export function describeImpact(
    state: TreeState,
    impact: PolicyImpact
): string[] {
    if (impact.checked === 0)
        return [
            'No service opens a port this rule covers yet, so nothing changes today.',
        ]
    const lines: string[] = []
    if (impact.denied.length > 0) {
        const lead = impact.brokenBindings[0] ?? impact.denied[0]
        const head = `${count(impact.denied.length, 'connection')} would be denied`
        lines.push(
            impact.denied.length === 1 && lead !== undefined
                ? `${head}: ${describeChange(state, lead)}`
                : lead === undefined
                  ? head
                  : `${head}, including ${describeChange(state, lead)}`
        )
    }
    if (impact.allowed.length > 0) {
        const lead = impact.allowed[0]
        const head = `${count(impact.allowed.length, 'connection')} would be allowed`
        lines.push(
            impact.allowed.length === 1 && lead !== undefined
                ? `${head}: ${describeChange(state, lead)}`
                : lead === undefined
                  ? head
                  : `${head}, including ${describeChange(state, lead)}`
        )
    }
    if (impact.brokenBindings.length > 1)
        lines.push(
            `${count(impact.brokenBindings.length, 'binding')} would stop working.`
        )
    if (lines.length === 0) lines.push('No existing connection changes.')
    return lines
}

export interface PolicyRedundancy {
    kind: 'duplicate' | 'covered' | 'shadowed' | 'no-effect'
    message: string
}

/** Does `existing` already apply to everything `draft` would apply to? */
function covers(
    state: TreeState,
    existing: NetworkPolicy,
    draft: PolicyDraft
): boolean {
    return (
        ancestorChain(state, draft.groupId).some(
            (group) => group.id === existing.groupId
        ) &&
        (existing.fromServiceId === null ||
            existing.fromServiceId === draft.fromServiceId) &&
        (existing.toServiceId === null ||
            existing.toServiceId === draft.toServiceId) &&
        (existing.port === null || existing.port === draft.port)
    )
}

function groupName(state: TreeState, groupId: string): string {
    return groupById(state, groupId)?.name ?? 'a group above'
}

/** Why a rule would add nothing, or null when it matters. */
export function redundantPolicy(
    state: TreeState,
    draft: PolicyDraft
): PolicyRedundancy | null {
    const same = state.policies.find(
        (entry) =>
            entry.effect === draft.effect &&
            entry.groupId === draft.groupId &&
            entry.fromServiceId === draft.fromServiceId &&
            entry.toServiceId === draft.toServiceId &&
            entry.port === draft.port
    )
    if (same !== undefined)
        return {
            kind: 'duplicate',
            message: 'This rule already exists in this group.',
        }
    const covering = state.policies.find(
        (entry) => entry.effect === draft.effect && covers(state, entry, draft)
    )
    if (covering !== undefined)
        return {
            kind: 'covered',
            message: `Already covered by “${describePolicy(state, covering)}” in ${groupName(state, covering.groupId)}.`,
        }
    if (draft.effect === 'allow') {
        const blocking = state.policies.find(
            (entry) => entry.effect === 'deny' && covers(state, entry, draft)
        )
        if (blocking !== undefined)
            return {
                kind: 'shadowed',
                message: `A deny rule already wins over every call this would allow: “${describePolicy(state, blocking)}” in ${groupName(state, blocking.groupId)}.`,
            }
    }
    const impact = policyImpact(state, draft)
    if (impact.denied.length === 0 && impact.allowed.length === 0) {
        return {
            kind: 'no-effect',
            message:
                impact.checked === 0
                    ? 'No port exists yet that this rule covers. It will apply once one does.'
                    : 'Every connection this rule covers already has this outcome, so nothing changes today.',
        }
    }
    return null
}

// ── the boundary stance, in words ────────────────────────────────────────────

/** The nearest boundary above a service or group and whether it lets calls in by default. */
export function stanceOf(
    state: TreeState,
    nodeId: string
): { boundary: GroupNode | null; open: boolean } {
    const boundary = boundaryOf(state, nodeId)
    const stance =
        boundary === null
            ? null
            : resolveSetting(state, boundary.id, 'network.stance')?.value
    return { boundary, open: stance !== 'deny-all' }
}

export function stanceSentence(state: TreeState, nodeId: string): string {
    const { boundary, open } = stanceOf(state, nodeId)
    if (boundary === null)
        return 'no boundary is set above, so every call that exposure allows goes through.'
    if (open)
        return `${boundary.name} is open inside: calls that exposure allows go through.`
    return `${boundary.name} denies by default: only a rule or a binding lets a call through.`
}

// ── who can reach whom, in a grid ────────────────────────────────────────────

export type ReachState =
    'allowed' | 'denied' | 'bound' | 'partial' | 'same' | 'none'

export interface PortReach {
    port: ServicePort
    verdict: NetworkVerdict
    bound: boolean
}

export interface ReachCell {
    fromId: string
    toId: string
    state: ReachState
    ports: PortReach[]
    allowedCount: number
}

export interface ReachMatrix {
    /** Services of the group and below, sorted by path: both the callers (rows) and the targets (columns). */
    services: { id: string; label: string; path: string }[]
    /** `cells[row][column]`: the caller of the row against the target of the column. */
    cells: ReachCell[][]
}

/** Callers against targets for the services of one group, each cell decided by `networkVerdict`. */
export function reachMatrix(state: TreeState, groupId: string): ReachMatrix {
    const services = servicesBelow(state, groupId)
        .map((service) => ({
            id: service.id,
            label: serviceLabel(state, service.id),
            path: pathOfNode(state, service.id),
        }))
        .sort((a, b) => a.path.localeCompare(b.path))
    const cells = services.map((from) =>
        services.map((to): ReachCell => {
            if (from.id === to.id)
                return {
                    fromId: from.id,
                    toId: to.id,
                    state: 'same',
                    ports: [],
                    allowedCount: 0,
                }
            const ports: PortReach[] = state.ports
                .filter((port) => port.serviceId === to.id)
                .map((port) => ({
                    port,
                    verdict: networkVerdict(state, from.id, port),
                    bound: state.bindings.some(
                        (binding) =>
                            binding.consumerId === from.id &&
                            binding.providerPortId === port.id
                    ),
                }))
            const allowedCount = ports.filter(
                (entry) => entry.verdict.allowed
            ).length
            let status: ReachState
            if (ports.length === 0) status = 'none'
            else if (allowedCount === 0) status = 'denied'
            else if (allowedCount < ports.length) status = 'partial'
            else
                status = ports.some((entry) => entry.bound)
                    ? 'bound'
                    : 'allowed'
            return {
                fromId: from.id,
                toId: to.id,
                state: status,
                ports,
                allowedCount,
            }
        })
    )
    return { services, cells }
}

// ── one call, step by step ───────────────────────────────────────────────────

export type TrailRule = 'deny' | 'exposure' | 'allow' | 'binding' | 'stance'

export interface TrailTarget {
    kind: 'rules' | 'service' | 'boundary'
    nodeId: string
    label: string
}

export interface TrailStep {
    rule: TrailRule
    title: string
    /** One or two words: "No match", "Out of reach", "Denies by default". */
    outcome: string
    tone: 'live' | 'fault' | 'idle'
    sentence: string
    reached: boolean
    /** The step that decided the call. */
    decisive: boolean
    /** Where the setting behind this step lives. */
    target: TrailTarget | null
}

const TRAIL_ORDER: readonly TrailRule[] = [
    'deny',
    'exposure',
    'allow',
    'binding',
    'stance',
]

const TRAIL_TITLE: Record<TrailRule, string> = {
    deny: 'Deny rules',
    exposure: 'Exposure',
    allow: 'Allow rules',
    binding: 'Binding',
    stance: 'Boundary stance',
}

function exposureSentence(state: TreeState, exposure: Exposure): string {
    switch (exposure.kind) {
        case 'process':
            return 'The port can be reached from its own process only.'
        case 'service':
            return 'The port can be reached from its own service only.'
        case 'group':
            return 'The port can be reached from its own group.'
        case 'ancestor':
            return `The port can be reached from anything inside ${groupById(state, exposure.groupId)?.name ?? 'an ancestor group'}.`
        case 'public':
            return 'The port is public: any caller can reach it.'
    }
}

/** The verdict for one call as five steps in the order the platform checks them. */
export function decisionTrail(
    state: TreeState,
    consumerId: string,
    port: ServicePort
): { verdict: NetworkVerdict; steps: TrailStep[] } {
    const verdict = networkVerdict(state, consumerId, port)
    const last = verdict.steps[verdict.steps.length - 1]
    const consumer = serviceLabel(state, consumerId)
    const steps = TRAIL_ORDER.map((rule): TrailStep => {
        const title = TRAIL_TITLE[rule]
        const step = verdict.steps.find((entry) => entry.rule === rule)
        if (step === undefined) {
            return {
                rule,
                title,
                outcome: 'Not reached',
                tone: 'idle',
                sentence: 'The call was already decided above.',
                reached: false,
                decisive: false,
                target: null,
            }
        }
        const decisive = step === last
        const policy =
            step.policyId === undefined
                ? undefined
                : state.policies.find((entry) => entry.id === step.policyId)
        const rulesTarget: TrailTarget | null =
            policy === undefined
                ? null
                : {
                      kind: 'rules',
                      nodeId: policy.groupId,
                      label: `Open the rules of ${groupName(state, policy.groupId)}`,
                  }
        const base = { rule, title, reached: true, decisive }
        switch (rule) {
            case 'deny':
                return step.result === 'deny'
                    ? {
                          ...base,
                          outcome: 'Blocked',
                          tone: 'fault',
                          sentence:
                              policy === undefined
                                  ? 'A deny rule matches this call.'
                                  : `Blocked by the rule “${describePolicy(state, policy)}”.`,
                          target: rulesTarget,
                      }
                    : {
                          ...base,
                          outcome: 'No match',
                          tone: 'idle',
                          sentence: 'No deny rule matches this call.',
                          target: null,
                      }
            case 'exposure': {
                const inside = step.result === 'allow'
                return {
                    ...base,
                    outcome: inside ? 'Within reach' : 'Out of reach',
                    tone: inside ? 'live' : 'fault',
                    sentence: `${exposureSentence(state, port.exposure)} ${inside ? `${consumer} is inside that distance.` : `${consumer} is outside that distance.`}`,
                    target: {
                        kind: 'service',
                        nodeId: port.serviceId,
                        label: `Change the exposure of ${port.name}`,
                    },
                }
            }
            case 'allow':
                return step.result === 'allow'
                    ? {
                          ...base,
                          outcome: 'Allowed',
                          tone: 'live',
                          sentence:
                              policy === undefined
                                  ? 'An allow rule matches this call.'
                                  : `Admitted by the rule “${describePolicy(state, policy)}”.`,
                          target: rulesTarget,
                      }
                    : {
                          ...base,
                          outcome: 'No match',
                          tone: 'idle',
                          sentence: 'No allow rule matches this call.',
                          target: null,
                      }
            case 'binding': {
                const binding =
                    step.bindingId === undefined
                        ? undefined
                        : state.bindings.find(
                              (entry) => entry.id === step.bindingId
                          )
                return step.result === 'allow'
                    ? {
                          ...base,
                          outcome: 'Bound',
                          tone: 'live',
                          sentence: `${consumer} is bound to ${port.name}${
                              binding?.envVar == null
                                  ? ''
                                  : ` through ${binding.envVar}`
                          }.`,
                          target: {
                              kind: 'service',
                              nodeId: consumerId,
                              label: `Open the bindings of ${consumer}`,
                          },
                      }
                    : {
                          ...base,
                          outcome: 'No binding',
                          tone: 'idle',
                          sentence: `${consumer} has no binding to this port.`,
                          target: null,
                      }
            }
            case 'stance': {
                const { boundary, open } = stanceOf(state, port.serviceId)
                const sentence = stanceSentence(state, port.serviceId)
                return {
                    ...base,
                    outcome: open ? 'Open inside' : 'Denies by default',
                    tone: open ? 'live' : 'fault',
                    sentence: `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`,
                    target:
                        boundary === null
                            ? null
                            : {
                                  kind: 'boundary',
                                  nodeId: boundary.id,
                                  label: `Change the stance of ${boundary.name}`,
                              },
                }
            }
        }
    })
    return { verdict, steps }
}
