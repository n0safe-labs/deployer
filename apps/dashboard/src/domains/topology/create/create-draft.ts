import {
    buildProblems,
    defaultBuild,
    emptySource,
    imageRefOf,
    needsBuild,
    sourceFromImage,
    sourceProblems,
    type BuildDecl,
    type SourceConnection,
    type SourceDecl,
} from '../../source/model'
import {
    releasePolicyOf,
    releasePolicyProblems,
} from '../../source/models/rules'
import {
    defaultRunner,
    runnerProblems,
    type RunnerDecl,
} from '../../source/models/runner'
import { buildDynamicProblems } from '../../source/models/variables'

import {
    defaultConfig,
    describeSchedule,
    initialPorts,
    presetOf,
    profileFor,
    suggestLinks,
    type PortDraftSeed,
} from '../core/primitive-profile'
import {
    primitiveInfo,
    type PlacementMode,
    type Primitive,
    type RolloutStrategy,
    type ServiceOrigin,
} from '../core/types'

import type { ComposeSource } from '../compose/compose-source'
import type {
    ComponentLinkSpec,
    ComponentSpec,
    CreatedServiceSpec,
    ServiceDependencySpec,
} from './create'

/**
 * The create-service form's state, and the pure steps between it and the topology.
 *
 * A service is a list of components, each one primitive. The form edits that list: it adds a
 * component, asks it only what its primitive needs, proposes the wires between components, and
 * turns the whole thing into the `CreatedServiceSpec` that `addCreatedService` writes.
 */

export interface ComponentDraft {
    key: string
    name: string
    primitive: Primitive
    /** Where it comes from: a provider and where to look in it. */
    source: SourceDecl
    /** How the source becomes an image. Unused when the source already is one. */
    build: BuildDecl
    preset: string | null
    /** How its image is executed: kind, command, health probe, volumes, limits, how it stops. */
    runner: RunnerDecl
    replicas: string
    placement: PlacementMode
    rollout: RolloutStrategy
    ports: PortDraftSeed[]
    config: Record<string, string>
    /**
     * The values the compose file (or the operator) declared for this component. They are sent
     * with the create request; the topology graph does not read them.
     */
    environment: Record<string, string>
}

export interface LinkDraft {
    key: string
    from: string
    to: string
    alias: string
    envVar: string
    enabled: boolean
    why: string
}

let counter = 0
export function draftKey(): string {
    counter += 1
    return `c${String(counter)}`
}

export function slugOf(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
}

/** A name for a new component of this primitive that no sibling already uses: `db`, then `db-2`. */
export function freshName(
    primitive: Primitive,
    taken: readonly string[],
    wanted?: string
): string {
    const stem = slugOf(wanted ?? '') || DEFAULT_NAME[primitive]
    const used = new Set(taken.map(slugOf))
    if (!used.has(stem)) return stem
    for (let n = 2; ; n += 1) {
        const next = `${stem}-${String(n)}`
        if (!used.has(next)) return next
    }
}

const DEFAULT_NAME: Record<Primitive, string> = {
    webapp: 'web',
    api: 'api',
    'static-site': 'site',
    function: 'function',
    worker: 'worker',
    cron: 'schedule',
    job: 'job',
    database: 'db',
    cache: 'cache',
    queue: 'queue',
    'object-storage': 'storage',
    search: 'search',
    tool: 'tool',
    proxy: 'proxy',
    gateway: 'gateway',
}

export function newDraft(
    primitive: Primitive,
    name: string,
    composite: boolean,
    presetValue?: string
): ComponentDraft {
    const info = primitiveInfo(primitive)
    const profile = profileFor(primitive)
    const preset = presetOf(profile, presetValue ?? profile.defaultPreset)
    return {
        key: draftKey(),
        name,
        primitive,
        source: sourceForPreset(primitive, preset?.image ?? ''),
        build: defaultBuild(primitive === 'static-site'),
        preset: preset?.value ?? null,
        runner: defaultRunner({
            processType: info.processType,
            stateful: info.stateful,
            scalesToZero: primitive === 'function',
            staticSite: primitive === 'static-site',
            healthPath: profile.health?.default ?? '',
        }),
        replicas: String(profile.scalable ? info.defaultReplicas : 0),
        placement: info.stateful ? 'stateful' : 'replicated',
        rollout: info.stateful ? 'recreate' : 'rolling',
        ports: initialPorts(primitive, preset?.value ?? null, composite),
        config: defaultConfig(profile),
        environment: {},
    }
}

/** Data stores, tools and proxies come as a published image; code primitives start from a git host. */
function sourceForPreset(primitive: Primitive, image: string): SourceDecl {
    const profile = profileFor(primitive)
    if (profile.defaultSource === 'image')
        return image === '' ? emptySource('docker-hub') : sourceFromImage(image)
    return emptySource('github')
}

/** Choosing another product (MySQL instead of PostgreSQL) swaps the image and the ports, and keeps what the operator typed elsewhere. */
export function withPreset(
    draft: ComponentDraft,
    value: string,
    composite: boolean
): ComponentDraft {
    const preset = presetOf(profileFor(draft.primitive), value)
    if (preset === null) return draft
    return {
        ...draft,
        preset: preset.value,
        source:
            preset.image === ''
                ? { ...emptySource('docker-hub') }
                : {
                      ...sourceFromImage(preset.image),
                      connectionId: draft.source.connectionId,
                  },
        ports:
            preset.ports.length === 0 &&
            preset.value !== 'other' &&
            preset.value !== 'custom'
                ? draft.ports
                : initialPorts(draft.primitive, preset.value, composite),
    }
}

/**
 * When a component joins or leaves a stack, how far its ports reach shifts: a database is for its
 * siblings inside a stack and for the project on its own. Numbers, names and published ports are
 * kept; only the reach is recomputed.
 */
export function withComposite(
    draft: ComponentDraft,
    composite: boolean
): ComponentDraft {
    const fresh = initialPorts(draft.primitive, draft.preset, composite)
    return {
        ...draft,
        ports: draft.ports.map((port, at) => ({
            ...port,
            exposure: fresh[at]?.exposure ?? port.exposure,
        })),
    }
}

// ── links ────────────────────────────────────────────────────────────────────

export function proposeLinks(
    drafts: readonly ComponentDraft[],
    previous: readonly LinkDraft[] = []
): LinkDraft[] {
    const seeds = suggestLinks(
        drafts.map((draft) => ({
            name: draft.name,
            primitive: draft.primitive,
            preset: draft.preset,
        }))
    )
    const kept = new Map(
        previous.map((link) => [`${link.from}>${link.to}`, link])
    )
    const names = new Set(drafts.map((draft) => draft.name))
    const out: LinkDraft[] = seeds.map((seed) => {
        const before = kept.get(`${seed.from}>${seed.to}`)
        return (
            before ?? {
                key: draftKey(),
                from: seed.from,
                to: seed.to,
                alias: seed.alias,
                envVar: seed.envVar ?? '',
                enabled: true,
                why: seed.why,
            }
        )
    })
    // A link the operator typed by hand survives as long as both ends still exist.
    for (const link of previous) {
        if (
            out.some(
                (entry) => entry.from === link.from && entry.to === link.to
            )
        )
            continue
        if (link.why === '' && names.has(link.from) && names.has(link.to))
            out.push(link)
    }
    return out
}

/** Names changed: carry the links over to the new names. */
export function renameInLinks(
    links: readonly LinkDraft[],
    from: string,
    to: string
): LinkDraft[] {
    return links.map((link) => ({
        ...link,
        from: link.from === from ? to : link.from,
        to: link.to === from ? to : link.to,
    }))
}

// ── validation ───────────────────────────────────────────────────────────────

/** Every problem with one component, written for the person who has to fix it. */
export function draftProblems(
    draft: ComponentDraft,
    connections: readonly SourceConnection[],
    options: { environments?: readonly string[] } = {}
): string[] {
    const profile = profileFor(draft.primitive)
    const info = primitiveInfo(draft.primitive)
    const who =
        draft.name === ''
            ? 'A component'
            : draft.name === 'main'
              ? 'The service'
              : `“${draft.name}”`
    const problems: string[] = []
    if (
        !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(draft.name) ||
        draft.name.length > 63
    )
        problems.push(
            `${who} needs a name of lowercase letters, digits and dashes.`
        )
    problems.push(...sourceProblems(draft.source, connections, who))
    problems.push(
        ...releasePolicyProblems(releasePolicyOf(draft.source), draft.source, {
            who,
            ...(options.environments === undefined
                ? {}
                : { environments: options.environments }),
            runnerKind: draft.runner.kind,
            stateful: info.stateful,
        })
    )
    problems.push(...buildProblems(draft.build, draft.source, who))
    problems.push(...buildDynamicProblems(draft.build, who))
    problems.push(...runnerProblems(draft.runner, who))
    if (
        profile.command?.required === true &&
        draft.runner.command.trim() === '' &&
        draft.runner.entrypoint.trim() === '' &&
        !problems.some((entry) => entry.includes('command it runs'))
    )
        problems.push(`${who} needs the command it runs.`)

    const numbers = draft.ports.map((port) => port.number)
    if (
        draft.ports.some(
            (port) =>
                !Number.isInteger(port.number) ||
                port.number < 1 ||
                port.number > 65_535
        )
    )
        problems.push(`${who}: every port is a whole number from 1 to 65535.`)
    else if (new Set(numbers).size !== numbers.length)
        problems.push(`${who} has two ports with the same number.`)
    if (
        draft.ports.some(
            (port) =>
                port.publishedAs !== null &&
                (!Number.isInteger(port.publishedAs) ||
                    port.publishedAs < 1 ||
                    port.publishedAs > 65_535)
        )
    )
        problems.push(
            `${who}: a port published on the node is a number from 1 to 65535.`
        )

    if (profile.scalable) {
        const count = Number(draft.replicas)
        if (!Number.isInteger(count) || count < 0 || count > 100)
            problems.push(`${who}: copies is a whole number from 0 to 100.`)
        else if (draft.placement === 'stateful' && count < 1)
            problems.push(`${who} keeps data, so it needs at least one copy.`)
    }

    for (const field of profile.fields) {
        const value = draft.config[field.key] ?? field.default
        if (field.kind === 'number') {
            const number = Number(value)
            if (value.trim() === '' && field.optional === true) continue
            if (
                !Number.isFinite(number) ||
                !Number.isInteger(number) ||
                number < field.min ||
                number > field.max
            )
                problems.push(
                    `${who}: ${field.label.toLowerCase()} is a whole number from ${String(field.min)} to ${String(field.max)}.`
                )
        }
        if (
            field.kind === 'text' &&
            field.optional !== true &&
            value.trim() === ''
        )
            problems.push(`${who} needs ${field.label.toLowerCase()}.`)
    }
    if (draft.primitive === 'cron') {
        const described = describeSchedule(draft.config.schedule ?? '')
        if (!described.ok) problems.push(`${who}: ${described.reason}`)
    }
    return problems
}

export function stackProblems(
    drafts: readonly ComponentDraft[],
    links: readonly LinkDraft[]
): string[] {
    const problems: string[] = []
    if (drafts.length === 0) return ['Add at least one component.']
    const names = drafts.map((draft) => draft.name)
    const duplicates = names.filter(
        (name, at) => name !== '' && names.indexOf(name) !== at
    )
    for (const name of new Set(duplicates))
        problems.push(
            `Two components are called “${name}”. Names must be different inside a service.`
        )
    for (const link of links) {
        if (!link.enabled) continue
        if (!names.includes(link.from) || !names.includes(link.to))
            problems.push('A link points at a component that no longer exists.')
        else if (link.alias.trim() === '')
            problems.push(
                `The link from “${link.from}” to “${link.to}” needs a name.`
            )
    }
    return problems
}

// ── to the model ─────────────────────────────────────────────────────────────

export function componentSpecOf(draft: ComponentDraft): ComponentSpec {
    const profile = profileFor(draft.primitive)
    const runsToCompletion =
        draft.runner.kind === 'schedule' ||
        draft.runner.kind === 'job' ||
        draft.runner.kind === 'static'
    return {
        name: draft.name,
        primitive: draft.primitive,
        image: imageRefOf(draft.source),
        source: draft.source,
        build: needsBuild(draft.source) ? draft.build : null,
        command:
            draft.runner.command.trim() === ''
                ? null
                : draft.runner.command.trim(),
        runner: draft.runner,
        replicas: runsToCompletion
            ? 0
            : profile.scalable
              ? Number(draft.replicas)
              : 0,
        placement: draft.runner.kind === 'daemon' ? 'global' : draft.placement,
        rollout: draft.rollout,
        ports: draft.ports,
        config: configOf(draft),
    }
}

function configOf(draft: ComponentDraft): Record<string, string> {
    const config: Record<string, string> = {}
    for (const field of profileFor(draft.primitive).fields) {
        const value = draft.config[field.key] ?? field.default
        if (value !== '') config[field.key] = value
    }
    if (draft.preset !== null) config.product = draft.preset
    if (draft.primitive === 'cron') delete config.schedulePreset
    return config
}

function originOf(source: SourceDecl): ServiceOrigin {
    const image = imageRefOf(source)
    if (image !== null) return { type: 'image', ref: image }
    if (source.provider === 'template')
        return { type: 'template', ref: source.location.trim() }
    return { type: 'git', ref: source.location.trim() }
}

export interface SharedChoices {
    projectId: string
    name: string
    scope: 'project' | 'global'
    environments: readonly string[]
    dependencies: readonly ServiceDependencySpec[]
    baseDomain: string | null
    /** Tier and owner, stored as labels on the service. */
    tier?: string
    owner?: string
    /** The compose file this service came from, when it was imported. */
    compose?: ComposeSource
}

/** The topology write for the whole form. The first component is the service's primary one. */
export function specFromDrafts(
    drafts: readonly ComponentDraft[],
    links: readonly LinkDraft[],
    shared: SharedChoices
): Omit<CreatedServiceSpec, 'serviceId'> {
    const [first, ...rest] = drafts
    if (first === undefined)
        throw new Error('A service needs at least one component')
    const primary = componentSpecOf(first)
    const composite = drafts.length > 1
    const componentLinks: ComponentLinkSpec[] = links
        .filter((link) => link.enabled)
        .map((link) => {
            const target = drafts.find((draft) => draft.name === link.to)
            return {
                fromName: link.from,
                toName: link.to,
                toPort: target?.ports[0]?.number ?? null,
                alias: link.alias.trim(),
                envVar: link.envVar.trim() === '' ? null : link.envVar.trim(),
            }
        })
    return {
        projectId: shared.projectId,
        name: shared.name,
        primitive: first.primitive,
        scope: shared.scope,
        origin: originOf(first.source),
        image: primary.image === '' ? null : primary.image,
        source: first.source,
        build: primary.build ?? null,
        runner: first.runner,
        environments: shared.scope === 'global' ? [] : shared.environments,
        replicas: primary.replicas,
        placement: first.placement,
        rollout: first.rollout,
        ports: first.ports,
        dependencies: shared.dependencies,
        baseDomain: shared.baseDomain,
        ...(composite
            ? {
                  primaryName: first.name,
                  components: rest.map(componentSpecOf),
                  componentLinks,
              }
            : {}),
        command: primary.command,
        config: primary.config,
        labels: {
            ...(shared.tier !== undefined && shared.tier !== ''
                ? { tier: shared.tier }
                : {}),
            ...(shared.owner !== undefined && shared.owner.trim() !== ''
                ? { owner: shared.owner.trim() }
                : {}),
        },
        ...(shared.compose === undefined ? {} : { compose: shared.compose }),
    }
}
