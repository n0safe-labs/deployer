import { GroupsPath, ServicesServiceId } from '@/routes'

import { instancesOf, visibleEnvironments } from '../environments/environments'
import { boundaryOf } from '../network/exposure'
import {
    ancestorChain,
    depthOf,
    pathOfGroup,
    pathOfService,
} from '../core/path'
import {
    ANY_SERVICE,
    ATTENTION_ADVICE,
    readiness,
    type Fix,
    type ReadinessContext,
    type Requirement,
} from './readiness'
import { EMPTY_CONTEXT } from '../schema/types'

import type { GroupNode, ServiceNode, TreeState } from '../core/types'

/**
 * What the Groups page says about the whole company: a few figures and a short list of things worth
 * a look. Everything here is a pure function of the tree; groups reserved for the platform (and
 * everything below them) are left out, because nobody edits them.
 */

/** Past this many levels (the company is level 1, a service sits one below its group) a path gets hard to read. */
export const SUGGESTED_DEPTH = 6

export interface OverviewFigures {
    /** Groups below the company, reserved ones left out. */
    groups: number
    services: number
    /** Distinct environment names declared anywhere; the same name on two groups counts once. */
    environments: number
    /** Groups that mark themselves as a network boundary. */
    boundaries: number
    /** Settings and environments that nothing below may change. */
    enforced: number
}

export type AttentionKind =
    'setup' | 'no-environment' | 'too-deep' | 'preview' | 'no-owner' | 'empty'

export interface AttentionItem {
    id: string
    kind: AttentionKind
    /** A short word for the kind, shown beside the sentence so colour is never the only signal. */
    label: string
    /** One plain sentence. */
    message: string
    actionLabel: string
    href: string
    /** The path the sentence is about, for sorting and for a quiet mono line. */
    path: string
    /** `setup` only: the group, the requirements the sentence is about (blocking first), and whether any blocks services. */
    setup?: { groupId: string; requirementIds: string[]; blocking: boolean }
}

export const ATTENTION_LABEL: Record<AttentionKind, string> = {
    setup: 'Setup',
    'no-environment': 'No environment',
    'too-deep': 'Too deep',
    preview: 'Preview group',
    'no-owner': 'No owner',
    empty: 'Empty',
}

const KIND_ORDER: readonly AttentionKind[] = [
    'setup',
    'no-environment',
    'too-deep',
    'preview',
    'no-owner',
    'empty',
]

function plural(count: number, one: string, many: string): string {
    return `${String(count)} ${count === 1 ? one : many}`
}

function groupHref(path: string): string {
    return GroupsPath({
        path: path.split('/').filter((part) => part !== ''),
    })
}

/** True for a reserved group, anything below one, and a group whose chain to the root is broken. */
function isHidden(state: TreeState, groupId: string): boolean {
    const chain = ancestorChain(state, groupId)
    return chain.length === 0 || chain.some((entry) => entry.reserved)
}

function shownGroups(state: TreeState): GroupNode[] {
    return state.groups.filter((entry) => !isHidden(state, entry.id))
}

function shownServices(state: TreeState): ServiceNode[] {
    return state.services.filter((entry) => !isHidden(state, entry.groupId))
}

/** `no-owner` is a view of the `owner.set` requirement: the same answer the Setup card gives. */
function lacksOwner(
    state: TreeState,
    groupId: string,
    ctx: ReadinessContext
): boolean {
    return readiness(state, groupId, ctx, ANY_SERVICE).some(
        (entry) => entry.id === 'owner.set' && entry.state === 'unmet'
    )
}

export function figuresOf(state: TreeState): OverviewFigures {
    const groups = shownGroups(state)
    const shown = new Set(groups.map((entry) => entry.id))
    const names = new Set(
        state.environments
            .filter((entry) => shown.has(entry.nodeId))
            .map((entry) => entry.name)
    )
    return {
        groups: groups.filter((entry) => entry.parentId !== null).length,
        services: shownServices(state).length,
        environments: names.size,
        boundaries: groups.filter(
            (entry) => boundaryOf(state, entry.id)?.id === entry.id
        ).length,
        enforced:
            state.settings.filter(
                (entry) => entry.enforced && shown.has(entry.nodeId)
            ).length +
            state.environments.filter(
                (entry) => entry.enforced && shown.has(entry.nodeId)
            ).length,
    }
}

/** Services that see two or more environments while the service has chosen none (with one environment a service simply runs in it). */
function withoutEnvironment(state: TreeState): AttentionItem[] {
    const byGroup = new Map<string, ServiceNode[]>()
    for (const service of shownServices(state)) {
        if (visibleEnvironments(state, service.id).length === 0) continue
        if (instancesOf(state, service.id)[0]?.environment !== null) continue
        byGroup.set(service.groupId, [
            ...(byGroup.get(service.groupId) ?? []),
            service,
        ])
    }
    const items: AttentionItem[] = []
    for (const [groupId, services] of byGroup) {
        const group = state.groups.find((entry) => entry.id === groupId)
        const first = services[0]
        if (group === undefined || first === undefined) continue
        const names = visibleEnvironments(state, first.id)
            .map((entry) => entry.name)
            .join(', ')
        const path = pathOfGroup(state, groupId)
        const single = services.length === 1
        items.push({
            id: `no-environment:${groupId}`,
            kind: 'no-environment',
            label: ATTENTION_LABEL['no-environment'],
            message: single
                ? `${first.name} has no environment chosen. ${group.name} declares ${names}.`
                : `${plural(services.length, 'service', 'services')} in ${group.name} have no environment chosen. The group declares ${names}.`,
            actionLabel: single ? 'Choose environments' : 'Open group',
            href: single
                ? ServicesServiceId({ serviceId: first.id })
                : groupHref(path),
            path,
        })
    }
    return items
}

function tooDeep(state: TreeState): AttentionItem[] {
    return shownServices(state)
        .map((service) => ({
            service,
            level: depthOf(state, service.groupId) + 1,
        }))
        .filter((entry) => entry.level > SUGGESTED_DEPTH)
        .map(({ service, level }) => ({
            id: `too-deep:${service.id}`,
            kind: 'too-deep' as const,
            label: ATTENTION_LABEL['too-deep'],
            message: `${service.name} sits ${String(level)} levels down. Paths deeper than ${String(SUGGESTED_DEPTH)} levels are hard to read and to move.`,
            actionLabel: 'Open service',
            href: ServicesServiceId({ serviceId: service.id }),
            path: pathOfService(state, service.id),
        }))
}

/** Groups below the company that hold services but are not backed by a project: they live in this browser only. */
function previewGroups(state: TreeState): AttentionItem[] {
    const items: AttentionItem[] = []
    for (const group of shownGroups(state)) {
        if (group.parentId === null) continue
        if (
            ancestorChain(state, group.id).some(
                (entry) => entry.projectId !== null
            )
        )
            continue
        const count = state.services.filter(
            (entry) => entry.groupId === group.id
        ).length
        if (count === 0) continue
        const path = pathOfGroup(state, group.id)
        items.push({
            id: `preview:${group.id}`,
            kind: 'preview',
            label: ATTENTION_LABEL.preview,
            message: `${group.name} holds ${plural(count, 'service', 'services')} but exists only in this browser, as a Preview group.`,
            actionLabel: 'Open group',
            href: groupHref(path),
            path,
        })
    }
    return items
}

/** The highest groups with no owner; a group under one of them is counted in its sentence, not listed again. */
function withoutOwner(
    state: TreeState,
    ctx: ReadinessContext
): AttentionItem[] {
    const unowned = shownGroups(state).filter((entry) =>
        lacksOwner(state, entry.id, ctx)
    )
    const ids = new Set(unowned.map((entry) => entry.id))
    const items: AttentionItem[] = []
    for (const group of unowned) {
        if (group.parentId !== null && ids.has(group.parentId)) continue
        const below = unowned.filter(
            (entry) =>
                entry.id !== group.id &&
                ancestorChain(state, entry.id).some((up) => up.id === group.id)
        ).length
        const path = pathOfGroup(state, group.id)
        items.push({
            id: `no-owner:${group.id}`,
            kind: 'no-owner',
            label: ATTENTION_LABEL['no-owner'],
            message:
                below === 0
                    ? `${group.name} has no owner, so nobody is named to ask about it.`
                    : `${group.name} has no owner, and neither do ${plural(below, 'group', 'groups')} below it.`,
            actionLabel: 'Open group',
            href: groupHref(path),
            path,
        })
    }
    return items
}

function emptyGroups(state: TreeState): AttentionItem[] {
    return shownGroups(state)
        .filter((group) => group.parentId !== null)
        .filter(
            (group) =>
                !state.groups.some((entry) => entry.parentId === group.id) &&
                !state.services.some((entry) => entry.groupId === group.id)
        )
        .map((group) => {
            const path = pathOfGroup(state, group.id)
            return {
                id: `empty:${group.id}`,
                kind: 'empty' as const,
                label: ATTENTION_LABEL.empty,
                message: `${group.name} is empty. Add a service or a group to it, or delete it.`,
                actionLabel: 'Open group',
                href: groupHref(path),
                path,
            }
        })
}

// ── setup, from readiness ────────────────────────────────────────────────────

/** "An alert channel" becomes "alert channel". */
function nounOf(entry: Requirement): string {
    return entry.label.replace(/^(An?|The) /, '').toLowerCase()
}

function actionOf(fix: Fix | null): string {
    switch (fix?.kind) {
        case 'choose-provider':
            return 'Choose'
        case 'connect-provider':
            return 'Connect'
        case 'declare-environment':
            return 'Declare'
        case 'set-setting':
            return 'Set'
        default:
            return 'Open group'
    }
}

/** Where a requirement is fixed: the right tab, or the Settings section, of the group it is about. */
function setupHref(path: string, fix: Fix | null): string {
    const segments = path.split('/').filter((part) => part !== '')
    const section = fix !== null && 'section' in fix ? fix.section : undefined
    if (section === undefined) return GroupsPath({ path: segments })
    if (section === 'environments' || section === 'access')
        return GroupsPath({ path: segments }, { tab: section })
    return GroupsPath({ path: segments }, { tab: 'settings', section })
}

/**
 * What each group still needs for any service, listed once: at the highest group where it is unmet
 * (a group below with the same unmet row is counted by the sentence above it, not listed again).
 * A blocking row (a missing environment, a provider that was disconnected) is always listed; a
 * recommended one (an alert channel) only for a group that holds services. The owner is the
 * `no-owner` kind. Nothing is listed while the connected providers are unknown.
 */
function setupItems(state: TreeState, ctx: ReadinessContext): AttentionItem[] {
    if (ctx.providersChecked === false) return []
    const groups = shownGroups(state)
    const services = shownServices(state)
    const countBelow = (groupId: string): number =>
        services.filter((service) =>
            ancestorChain(state, service.groupId).some(
                (entry) => entry.id === groupId
            )
        ).length
    const unmetBy = new Map<string, Requirement[]>()
    for (const group of groups) {
        const holds = countBelow(group.id) > 0
        unmetBy.set(
            group.id,
            readiness(state, group.id, ctx, ANY_SERVICE).filter(
                (entry) =>
                    entry.state === 'unmet' &&
                    entry.id !== 'owner.set' &&
                    (entry.blocking ||
                        (holds && ATTENTION_ADVICE.includes(entry.id)))
            )
        )
    }
    const items: AttentionItem[] = []
    for (const group of groups) {
        const above =
            group.parentId === null ? [] : (unmetBy.get(group.parentId) ?? [])
        const own = (unmetBy.get(group.id) ?? []).filter(
            (entry) => !above.some((up) => up.id === entry.id)
        )
        if (own.length === 0) continue
        const ordered = [
            ...own.filter((entry) => entry.blocking),
            ...own.filter((entry) => !entry.blocking),
        ]
        const drift = ordered.filter((entry) => entry.drift === true)
        const missing = ordered.filter((entry) => entry.drift !== true)
        const affected = countBelow(group.id)
        const sentences: string[] = []
        if (drift.length > 0)
            sentences.push(
                `${group.name}: ${drift.map((entry) => entry.why).join(' ')}${affected > 0 ? ` ${plural(affected, 'service', 'services')} below may be affected.` : ''}`
            )
        if (missing.length > 0)
            sentences.push(
                `${group.name} has no ${missing.map(nounOf).join(' and no ')}.`
            )
        const path = pathOfGroup(state, group.id)
        const first = ordered[0]
        items.push({
            id: `setup:${group.id}`,
            kind: 'setup',
            label: ATTENTION_LABEL.setup,
            message: sentences.join(' '),
            actionLabel: actionOf(first?.fix ?? null),
            href: setupHref(path, first?.fix ?? null),
            path,
            setup: {
                groupId: group.id,
                requirementIds: ordered.map((entry) => entry.id),
                blocking: ordered.some((entry) => entry.blocking),
            },
        })
    }
    return items
}

function attentionOrder(a: AttentionItem, b: AttentionItem): number {
    const kinds = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)
    if (kinds !== 0) return kinds
    // Setup that stops services comes before setup that only helps.
    const blocking =
        Number(b.setup?.blocking === true) - Number(a.setup?.blocking === true)
    return blocking || a.path.localeCompare(b.path)
}

/**
 * Everything worth a look, most useful kinds first, then by path. Pass the readiness context (the
 * connected providers, once they are loaded) to include `setup` items; without it only the
 * tree-only kinds are listed, so nothing is claimed about providers that were not read.
 */
export function attentionOf(
    state: TreeState,
    ctx?: ReadinessContext
): AttentionItem[] {
    const context = ctx ?? EMPTY_CONTEXT
    return [
        ...(ctx === undefined ? [] : setupItems(state, ctx)),
        ...withoutEnvironment(state),
        ...tooDeep(state),
        ...previewGroups(state),
        ...withoutOwner(state, context),
        ...emptyGroups(state),
    ].sort(attentionOrder)
}
