import { GroupsPath } from '@/routes'

import { visibleEnvironments } from '../environments/environments'
import { canReach, EXPOSURE_ORDER, exposureLabel } from '../network/exposure'
import {
    bindingVariables,
    crossings,
    networkVerdict,
    type NetworkVerdict,
} from '../network/network'
import {
    chainOfNode,
    groupById,
    internalName,
    pathOfNode,
    serviceById,
    servicesBelow,
    slugOf,
} from '../core/path'
import { CATALOGUE, readiness, serviceIntent } from '../overview/readiness'
import { EMPTY_CONTEXT } from '../schema/types'
import { resolveSetting } from '../settings-previews/settings'
import { FALLBACK_DOMAIN, generatedRoutes } from './traefik'

import type { Route } from 'next'

import type {
    Exposure,
    GroupNode,
    ServiceBinding,
    ServicePort,
    SettingValue,
    TreeState,
} from '../core/types'

/** A setting value as words: text as it is, anything else as JSON (never "[object Object]"). */
function valueText(value: SettingValue | undefined): string {
    if (value === undefined) return ''
    return typeof value === 'string' ? value : JSON.stringify(value)
}

/**
 * The ten layers of a request, generated from what the tree already says. A layer names the
 * setting it came from; taking one over is a later write, never a hand-built path first.
 */

export interface RouteLayer {
    layer: string
    value: string
    from: string
}

export function routingLayers(
    state: TreeState,
    serviceId: string
): RouteLayer[] {
    const domain = resolveSetting(state, serviceId, 'domains.domain')
    const stance = resolveSetting(state, serviceId, 'network.stance')
    const rollout = resolveSetting(state, serviceId, 'releases.rollout')
    const environments = visibleEnvironments(state, serviceId).map(
        (environment) => environment.name
    )
    const port = state.ports.find(
        (entry) =>
            entry.serviceId === serviceId && entry.exposure.kind === 'public'
    )
    const path = pathOfNode(state, serviceId)

    return [
        {
            layer: 'Domain',
            value:
                typeof domain?.value === 'string'
                    ? domain.value
                    : 'generated under the nearest group domain',
            from:
                domain === null
                    ? 'group domain'
                    : `domain: ${valueText(domain.value)}`,
        },
        {
            layer: 'Address',
            value: 'regional, IPv6 on',
            from: 'platform default',
        },
        {
            layer: 'Listener',
            value:
                port === undefined
                    ? 'no public port'
                    : `:443 TLS, :80 redirects; ${port.protocol} ${String(port.number)}`,
            from: port === undefined ? 'ports' : `port ${port.name}`,
        },
        {
            layer: 'Edge policy',
            value:
                stance?.value === 'deny-all'
                    ? 'deny by default, managed rules on'
                    : 'managed rules on',
            from:
                stance === null
                    ? 'root baseline'
                    : `${valueText(stance.value)}, from ${path}`,
        },
        {
            layer: 'Route map',
            value: 'one host, / to the primary component',
            from: 'domain + public port',
        },
        {
            layer: 'Route actions',
            value: 'X-Request-Id, forwarding headers, compression',
            from: 'platform default',
        },
        {
            layer: 'Traffic split',
            value: '100% to the live release',
            from:
                rollout === null ? 'release policy' : valueText(rollout.value),
        },
        {
            layer: 'Backend',
            value: 'healthy copies, health probe from the runner',
            from: 'component health',
        },
        {
            layer: 'Endpoint group',
            value:
                environments.length === 0
                    ? 'one shared instance'
                    : environments.join(', '),
            from: 'environments',
        },
        {
            layer: 'Replica',
            value:
                port === undefined
                    ? 'no routed port'
                    : `component port ${String(port.number)}`,
            from: 'port exposure',
        },
    ]
}

// ── links to settings ────────────────────────────────────────────────────────

export const SETTINGS_PAGES = [
    'domains',
    'build',
    'runtime',
    'network',
    'releases',
    'variables',
    'operations',
] as const
export type SettingsPageId = (typeof SETTINGS_PAGES)[number]

/** The settings page of a group or service, opened on one page. */
export function settingsHref(path: string, page: SettingsPageId): Route {
    return GroupsPath(
        { path: path.split('/').filter((part) => part !== '') },
        { tab: 'settings', section: page }
    )
}

export function plural(count: number, one: string, many: string): string {
    return count === 1 ? one : many
}

// ── the request path, as steps ───────────────────────────────────────────────

export interface PathStep {
    /** 1 to 10, in the order a request travels. */
    index: number
    title: string
    value: string
    from: string
    /** The settings page that decides this step, or null when the platform decides it. */
    page: SettingsPageId | null
}

const STEP_META: Record<
    string,
    { title: string; page: SettingsPageId | null }
> = {
    Domain: { title: 'Domain', page: 'domains' },
    Address: { title: 'Address', page: null },
    Listener: { title: 'Listener', page: 'network' },
    'Edge policy': { title: 'Edge policy', page: 'network' },
    'Route map': { title: 'Route map', page: null },
    'Route actions': { title: 'Actions', page: null },
    'Traffic split': { title: 'Traffic split', page: 'releases' },
    Backend: { title: 'Backend', page: 'runtime' },
    'Endpoint group': { title: 'Endpoint group', page: null },
    Replica: { title: 'Replica', page: null },
}

export function pathSteps(state: TreeState, serviceId: string): PathStep[] {
    return routingLayers(state, serviceId).map((layer, index) => {
        const meta = STEP_META[layer.layer]
        return {
            index: index + 1,
            title: meta?.title ?? layer.layer,
            value: layer.value,
            from: layer.from,
            page: meta?.page ?? null,
        }
    })
}

// ── hosts ────────────────────────────────────────────────────────────────────

export interface HostPreview {
    host: string
    /** The domain the host sits under, or null while only the placeholder base is used. */
    domain: string | null
}

/** The host a public port of this service gets. The same rule as `generatedRoutes`. */
export function previewHost(state: TreeState, serviceId: string): HostPreview {
    const service = serviceById(state, serviceId)
    if (service === undefined) return { host: '', domain: null }
    const value = resolveSetting(state, serviceId, 'domains.domain')?.value
    const domain = typeof value === 'string' ? value : null
    return { host: `${service.slug}.${domain ?? FALLBACK_DOMAIN}`, domain }
}

export interface ExposePreview {
    serviceId: string
    serviceName: string
    port: number
    host: string
    domain: string | null
}

/** What "Expose a port" would do first: the first service of the group, its first port (8080 when it has none). */
export function exposePreview(
    state: TreeState,
    groupId: string
): ExposePreview | null {
    const first = [...servicesBelow(state, groupId)].sort((a, b) =>
        a.name.localeCompare(b.name)
    )[0]
    if (first === undefined) return null
    const port =
        state.ports.find((entry) => entry.serviceId === first.id)?.number ??
        8080
    const { host, domain } = previewHost(state, first.id)
    return { serviceId: first.id, serviceName: first.name, port, host, domain }
}

// ── what a public route still needs ──────────────────────────────────────────

export interface SetupItem {
    id: 'domain' | 'dns'
    label: string
    met: boolean
    detail: string
    page: SettingsPageId
    action: string
}

/** The two things a public route needs, read from the readiness requirements (a domain, a DNS provider). */
export function routeSetup(state: TreeState, groupId: string): SetupItem[] {
    const reqs = readiness(
        state,
        groupId,
        EMPTY_CONTEXT,
        serviceIntent({ source: 'none', publicPorts: true })
    )
    const domainReq = reqs.find((entry) => entry.id === 'net.domain')
    const domainValue = resolveSetting(state, groupId, 'domains.domain')?.value
    const domainMet =
        domainReq === undefined
            ? typeof domainValue === 'string' && domainValue.trim() !== ''
            : domainReq.state === 'met'
    const dnsValue = resolveSetting(
        state,
        groupId,
        'domains.dnsProvider'
    )?.value
    const dnsMet = typeof dnsValue === 'string' && dnsValue.trim() !== ''
    const dnsWhy =
        CATALOGUE.find((entry) => entry.id === 'net.dns')?.why ??
        'A DNS provider writes the records for the domain.'
    const domainWhy =
        CATALOGUE.find((entry) => entry.id === 'net.domain')?.why ??
        'A public port needs a domain to be reached on.'
    return [
        {
            id: 'domain',
            label: 'A domain',
            met: domainMet,
            detail: domainMet
                ? (domainReq?.why ?? 'A domain is set.')
                : (domainReq?.why ?? domainWhy),
            page: 'domains',
            action: 'Set a domain',
        },
        {
            id: 'dns',
            label: 'A DNS provider',
            met: dnsMet,
            detail: dnsMet ? `Using ${valueText(dnsValue)}.` : dnsWhy,
            page: 'domains',
            action: 'Choose a DNS provider',
        },
    ]
}

// ── route cards ──────────────────────────────────────────────────────────────

export interface RouteChip {
    label: string
    value: string
    page: SettingsPageId
}

export interface RouteHealth {
    tone: 'live' | 'idle'
    word: string
}

export interface RouteCardModel {
    key: string
    serviceId: string
    serviceName: string
    /** The service path, for links to its settings. */
    path: string
    host: string
    url: string
    port: number
    protocol: string
    internal: string
    chips: RouteChip[]
    health: RouteHealth
    /** The host sits under the placeholder base, so it cannot be opened yet. */
    placeholder: boolean
    steps: PathStep[]
}

export function routeCards(
    state: TreeState,
    groupId: string
): RouteCardModel[] {
    const dns = routeSetup(state, groupId).find((entry) => entry.id === 'dns')
    return generatedRoutes(state, groupId).map((route) => {
        const service = serviceById(state, route.serviceId)
        const { domain } = previewHost(state, route.serviceId)
        const rollout = resolveSetting(
            state,
            route.serviceId,
            'releases.rollout'
        )?.value
        const health: RouteHealth =
            domain === null
                ? { tone: 'idle', word: 'Needs a domain' }
                : dns?.met === false
                  ? { tone: 'idle', word: 'Needs DNS' }
                  : { tone: 'live', word: 'Configured' }
        return {
            key: `${route.serviceId}:${String(route.port)}`,
            serviceId: route.serviceId,
            serviceName: service?.name ?? route.path,
            path: route.path,
            host: route.host,
            url: `https://${route.host}`,
            port: route.port,
            protocol: route.protocol,
            internal: route.internal,
            chips: [
                {
                    label: 'Domain',
                    value: domain ?? 'not set',
                    page: 'domains',
                },
                { label: 'Certificate', value: 'automatic', page: 'domains' },
                {
                    label: 'Backend',
                    value: `${service?.slug ?? route.path}:${String(route.port)}`,
                    page: 'runtime',
                },
                {
                    label: 'Release',
                    value:
                        rollout === undefined ? 'rolling' : valueText(rollout),
                    page: 'releases',
                },
            ],
            health,
            placeholder: domain === null,
            steps: pathSteps(state, route.serviceId),
        }
    })
}

// ── who can reach a port ─────────────────────────────────────────────────────

/** Other services that may call a port of this service at this exposure. */
export function reachCount(
    state: TreeState,
    serviceId: string,
    exposure: Exposure
): number {
    return state.services.filter(
        (service) =>
            service.id !== serviceId &&
            canReach(state, serviceId, service.id, exposure)
    ).length
}

/** The groups above the service's own group, nearest first. */
export function ancestorChoices(
    state: TreeState,
    serviceId: string
): GroupNode[] {
    const service = serviceById(state, serviceId)
    if (service === undefined) return []
    return chainOfNode(state, serviceId)
        .filter((group) => group.id !== service.groupId)
        .reverse()
}

export function reachSentence(
    kind: Exposure['kind'],
    count: number,
    scope: string
): string {
    switch (kind) {
        case 'process':
            return 'Only its own process can call it.'
        case 'service':
            return 'Only this service can call it.'
        case 'group':
        case 'ancestor':
            return count === 0
                ? `No other service in ${scope} can call this.`
                : `${String(count)} other ${plural(count, 'service', 'services')} in ${scope} can call this.`
        case 'public':
            return count === 0
                ? 'Anyone on the internet can reach it.'
                : `Anyone on the internet can reach it, and so can ${String(count)} ${plural(count, 'service', 'services')} inside.`
    }
}

/** A few words for a row: who is reached. */
export function reachShort(kind: Exposure['kind'], count: number): string {
    switch (kind) {
        case 'process':
        case 'service':
            return 'No other service'
        case 'group':
        case 'ancestor':
            return count === 0
                ? 'No other service'
                : `${String(count)} ${plural(count, 'service', 'services')}`
        case 'public':
            return count === 0
                ? 'The internet'
                : `The internet and ${String(count)} ${plural(count, 'service', 'services')}`
    }
}

export interface ReachRung {
    kind: Exposure['kind']
    /** Null when the rung does not exist for this service (no group above it). */
    exposure: Exposure | null
    label: string
    who: string
    count: number
}

function rungExposure(
    kind: Exposure['kind'],
    ancestor: GroupNode | undefined
): Exposure | null {
    switch (kind) {
        case 'process':
            return { kind: 'process' }
        case 'service':
            return { kind: 'service' }
        case 'group':
            return { kind: 'group' }
        case 'ancestor':
            return ancestor === undefined
                ? null
                : { kind: 'ancestor', groupId: ancestor.id }
        case 'public':
            return { kind: 'public' }
    }
}

/** The five steps of reach for a service, narrowest first, each with who it lets in. */
export function reachLadder(
    state: TreeState,
    serviceId: string,
    ancestorId: string | null = null
): ReachRung[] {
    const service = serviceById(state, serviceId)
    const own = groupById(state, service?.groupId ?? null)
    const choices = ancestorChoices(state, serviceId)
    const chosen =
        choices.find((group) => group.id === ancestorId) ?? choices[0]
    return EXPOSURE_ORDER.map((kind) => {
        const exposure = rungExposure(kind, chosen)
        const count =
            exposure === null ? 0 : reachCount(state, serviceId, exposure)
        const scope =
            kind === 'group'
                ? (own?.name ?? 'its group')
                : (chosen?.name ?? 'a group above')
        return {
            kind,
            exposure,
            label:
                exposure === null
                    ? 'Everything in a group above'
                    : exposureLabel(state, exposure),
            who:
                exposure === null
                    ? 'This service sits at the top, so no group is above it.'
                    : reachSentence(kind, count, scope),
            count,
        }
    })
}

/** Change how far a port reaches. The bindings of the port stay. */
export function setPortExposure(
    state: TreeState,
    portId: string,
    exposure: Exposure
): TreeState {
    const port = state.ports.find((entry) => entry.id === portId)
    if (
        port === undefined ||
        JSON.stringify(port.exposure) === JSON.stringify(exposure)
    )
        return state
    return {
        ...state,
        ports: state.ports.map((entry) =>
            entry.id === portId
                ? { ...entry, exposure, confirmed: true }
                : entry
        ),
    }
}

// ── ports: checks ────────────────────────────────────────────────────────────

export const PORT_NAME = /^[a-z][a-z0-9-]{0,31}$/

export interface PortDraft {
    name: string
    number: string
    protocol: ServicePort['protocol']
}

export interface PortProblems {
    name?: string
    number?: string
}

export function portProblems(
    state: TreeState,
    serviceId: string,
    draft: PortDraft
): PortProblems {
    const out: PortProblems = {}
    const name = draft.name.trim()
    const own = state.ports.filter((entry) => entry.serviceId === serviceId)
    if (name === '') out.name = 'Enter a name.'
    else if (!PORT_NAME.test(name))
        out.name =
            'Use lowercase letters, digits and dashes, starting with a letter.'
    else if (own.some((entry) => entry.name === name))
        out.name = `This service already has a port named ${name}.`

    const text = draft.number.trim()
    const number = Number(text)
    if (!/^\d+$/.test(text) || number < 1 || number > 65535)
        out.number = 'Use a whole number from 1 to 65535.'
    else if (
        own.some(
            (entry) =>
                entry.number === number && entry.protocol === draft.protocol
        )
    )
        out.number = `This service already opens ${draft.protocol} ${String(number)}.`
    return out
}

// ── bindings: checks, suggestions, preview ───────────────────────────────────

export const BINDING_ALIAS = /^[a-z][a-z0-9-]{0,62}$/
export const BINDING_VARIABLE = /^[A-Z][A-Z0-9_]{0,63}$/

export interface BindingDraft {
    consumerId: string
    providerPortId: string
    alias: string
    /** Empty injects no variable. */
    envVar: string
    consumerEnvId?: string | null
    providerEnvId?: string | null
}

export interface BindingProblems {
    consumer?: string
    port?: string
    alias?: string
    envVar?: string
}

export function bindingProblems(
    state: TreeState,
    draft: BindingDraft
): BindingProblems {
    const out: BindingProblems = {}
    if (serviceById(state, draft.consumerId) === undefined)
        out.consumer = 'Choose the service that calls.'
    const port = state.ports.find((entry) => entry.id === draft.providerPortId)
    if (port === undefined) out.port = 'Choose a port.'
    else if (port.serviceId === draft.consumerId)
        out.port = 'A service cannot call itself.'

    const alias = draft.alias.trim()
    const sameBinding = state.bindings.some(
        (entry) =>
            entry.consumerId === draft.consumerId &&
            entry.providerPortId === draft.providerPortId &&
            entry.alias === alias
    )
    if (alias === '') out.alias = 'Enter a name.'
    else if (!BINDING_ALIAS.test(alias))
        out.alias =
            'Use lowercase letters, digits and dashes, starting with a letter.'
    else if (sameBinding) out.alias = 'This connection already exists.'

    const variable = draft.envVar.trim()
    if (variable !== '') {
        const taken = state.bindings.find(
            (entry) =>
                entry.consumerId === draft.consumerId &&
                entry.envVar === variable
        )
        if (!BINDING_VARIABLE.test(variable))
            out.envVar =
                'Use capital letters, digits and underscores, starting with a letter.'
        else if (taken !== undefined && !sameBinding)
            out.envVar = `${variable} is already filled by ${taken.alias}.`
    }
    return out
}

export function suggestAlias(name: string): string {
    return slugOf(name)
}

export function suggestVariable(name: string): string {
    const base = name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
    if (base === '') return ''
    return `${/^[0-9]/.test(base) ? 'SERVICE_' : ''}${base}_URL`
}

export interface BindingPreview {
    /** The variable the consumer will receive, or null when none is injected. */
    variable: { name: string; value: string } | null
    /** The internal name the provider answers to. */
    internal: string
    verdict: NetworkVerdict | null
    crossing: { kind: 'boundary' | 'environment'; detail: string } | null
}

const PREVIEW_ID = 'binding:preview'

function crossingKind(binding: ServiceBinding): 'boundary' | 'environment' {
    return binding.consumerEnvId !== null &&
        binding.providerEnvId !== null &&
        binding.consumerEnvId !== binding.providerEnvId
        ? 'environment'
        : 'boundary'
}

/** What a binding would do before it is written: the variable, the verdict and any crossing. */
export function bindingPreview(
    state: TreeState,
    draft: BindingDraft
): BindingPreview {
    const port = state.ports.find((entry) => entry.id === draft.providerPortId)
    const provider =
        port === undefined ? undefined : serviceById(state, port.serviceId)
    if (
        port === undefined ||
        provider === undefined ||
        serviceById(state, draft.consumerId) === undefined
    )
        return { variable: null, internal: '', verdict: null, crossing: null }
    const binding: ServiceBinding = {
        id: PREVIEW_ID,
        consumerId: draft.consumerId,
        providerPortId: port.id,
        alias: draft.alias.trim(),
        envVar: draft.envVar.trim() === '' ? null : draft.envVar.trim(),
        consumerEnvId: draft.consumerEnvId ?? null,
        providerEnvId: draft.providerEnvId ?? null,
    }
    const next: TreeState = { ...state, bindings: [...state.bindings, binding] }
    const name = binding.envVar
    const value =
        name === null
            ? undefined
            : bindingVariables(next, draft.consumerId)[name]
    const crossing = crossings(next).find(
        (entry) => entry.bindingId === PREVIEW_ID
    )
    return {
        variable: name === null || value === undefined ? null : { name, value },
        internal: internalName(pathOfNode(state, provider.id)),
        verdict: networkVerdict(state, draft.consumerId, port),
        crossing:
            crossing === undefined
                ? null
                : { kind: crossingKind(binding), detail: crossing.detail },
    }
}

export interface BindingRow {
    id: string
    consumerName: string
    providerName: string
    portNumber: number | null
    alias: string
    envVar: string | null
    sentence: string
    reachable: boolean
    reason: string
    /** The two environments, only when they differ. */
    envPair: { consumer: string; provider: string } | null
    crossing: 'boundary' | 'environment' | null
}

function environmentName(state: TreeState, id: string): string {
    return (
        state.environments.find((entry) => entry.id === id)?.name ??
        'another environment'
    )
}

/** The bindings of one service as sentences ("shop calls payments:5432 as DATABASE_URL"). */
export function bindingRows(state: TreeState, serviceId: string): BindingRow[] {
    const crossed = new Set(crossings(state).map((entry) => entry.bindingId))
    const consumer = serviceById(state, serviceId)
    return state.bindings
        .filter((binding) => binding.consumerId === serviceId)
        .map((binding) => {
            const port = state.ports.find(
                (entry) => entry.id === binding.providerPortId
            )
            const provider =
                port === undefined
                    ? undefined
                    : serviceById(state, port.serviceId)
            const consumerName = consumer?.name ?? 'This service'
            const differs =
                binding.consumerEnvId !== null &&
                binding.providerEnvId !== null &&
                binding.consumerEnvId !== binding.providerEnvId
            const verdict =
                port === undefined
                    ? null
                    : networkVerdict(state, serviceId, port)
            const target =
                provider === undefined || port === undefined
                    ? null
                    : `${provider.name}:${String(port.number)}`
            return {
                id: binding.id,
                consumerName,
                providerName: provider?.name ?? 'a service that is gone',
                portNumber: port?.number ?? null,
                alias: binding.alias,
                envVar: binding.envVar,
                sentence:
                    target === null
                        ? `${consumerName} calls a port that no longer exists`
                        : `${consumerName} calls ${target}${binding.envVar === null ? '' : ` as ${binding.envVar}`}`,
                reachable: verdict?.allowed ?? false,
                reason: verdict?.reason ?? 'The port is gone.',
                envPair:
                    differs &&
                    binding.consumerEnvId !== null &&
                    binding.providerEnvId !== null
                        ? {
                              consumer: environmentName(
                                  state,
                                  binding.consumerEnvId
                              ),
                              provider: environmentName(
                                  state,
                                  binding.providerEnvId
                              ),
                          }
                        : null,
                crossing: crossed.has(binding.id)
                    ? crossingKind(binding)
                    : null,
            }
        })
}

// ── findings ─────────────────────────────────────────────────────────────────

export type FindingSeverity = 'problem' | 'warning'

export const FINDING_SEVERITIES: readonly FindingSeverity[] = [
    'problem',
    'warning',
]

export type FindingFix =
    | { kind: 'raise-reach'; portId: string; exposure: Exposure; label: string }
    | { kind: 'open'; page: SettingsPageId; label: string }

export interface Finding {
    id: string
    severity: FindingSeverity
    title: string
    sentence: string
    fix: FindingFix | null
}

function lowerFirst(text: string): string {
    return text.charAt(0).toLowerCase() + text.slice(1)
}

/** The narrowest wider reach that lets the consumer in, or null when the port already reaches it. */
export function nearestReach(
    state: TreeState,
    port: ServicePort,
    consumerId: string
): Exposure | null {
    if (canReach(state, port.serviceId, consumerId, port.exposure)) return null
    const candidates: Exposure[] = [
        { kind: 'group' },
        ...ancestorChoices(state, port.serviceId).map((group): Exposure => ({
            kind: 'ancestor',
            groupId: group.id,
        })),
        { kind: 'public' },
    ]
    return (
        candidates.find((candidate) =>
            canReach(state, port.serviceId, consumerId, candidate)
        ) ?? null
    )
}

/** What deserves a look on one service: calls that cannot get through, boundary crossings, public ports with no domain. */
export function networkFindings(
    state: TreeState,
    serviceId: string
): Finding[] {
    const out: Finding[] = []
    const crossed = new Map(
        crossings(state).map((entry) => [entry.bindingId, entry])
    )
    for (const row of bindingRows(state, serviceId)) {
        const binding = state.bindings.find((entry) => entry.id === row.id)
        const port =
            binding === undefined
                ? undefined
                : state.ports.find(
                      (entry) => entry.id === binding.providerPortId
                  )
        if (binding === undefined || port === undefined) continue
        if (!row.reachable) {
            const wider = nearestReach(state, port, serviceId)
            out.push({
                id: `unreachable:${binding.id}`,
                severity: 'problem',
                title: `${binding.alias} cannot reach its port`,
                sentence: `${row.sentence.replace(/ as [A-Z0-9_]+$/, '')}, but ${lowerFirst(row.reason)}`,
                fix:
                    wider === null
                        ? {
                              kind: 'open',
                              page: 'network',
                              label: 'Review the rules',
                          }
                        : {
                              kind: 'raise-reach',
                              portId: port.id,
                              exposure: wider,
                              label: `Widen reach to ${lowerFirst(exposureLabel(state, wider))}`,
                          },
            })
        }
        const crossing = crossed.get(binding.id)
        if (crossing !== undefined) {
            out.push({
                id: `crossing:${binding.id}`,
                severity: 'warning',
                title:
                    row.crossing === 'environment'
                        ? 'A binding joins two environments'
                        : 'A binding crosses a boundary',
                sentence: `${row.sentence.replace(/ as [A-Z0-9_]+$/, '')}. ${crossing.detail}`,
                fix: {
                    kind: 'open',
                    page: 'network',
                    label: 'Review the boundary',
                },
            })
        }
    }
    for (const port of state.ports.filter(
        (entry) =>
            entry.serviceId === serviceId && entry.exposure.kind === 'public'
    )) {
        const { host, domain } = previewHost(state, serviceId)
        if (domain !== null) continue
        out.push({
            id: `no-domain:${port.id}`,
            severity: 'warning',
            title: 'A public port has no domain',
            sentence: `Port ${port.name} (${String(port.number)}) is public, but no domain is set, so ${host} is only a placeholder.`,
            fix: { kind: 'open', page: 'domains', label: 'Set a domain' },
        })
    }
    return out.sort(
        (a, b) =>
            FINDING_SEVERITIES.indexOf(a.severity) -
            FINDING_SEVERITIES.indexOf(b.severity)
    )
}
