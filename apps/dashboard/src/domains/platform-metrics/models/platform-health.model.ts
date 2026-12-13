import type {
    ArtifactRef,
    PlatformHealthEngine,
    PlatformHealthIngress,
    PlatformHealthView,
    PlatformServiceHealth,
} from '@deployer/bff-contracts'

import { Fleet, NetworkRoutes, Releases } from '@/routes'

/**
 * The platform-health screen's pure half.
 *
 * `platform.health` already answers the operator's one question — "is this
 * deployment fine?" — with a three-state verdict and the evidence behind it.
 * This module does not re-derive the verdict. It only turns the evidence into
 * the rows a person reads: one state per subsystem, each with the sentence that
 * explains it and the page that can act on it.
 *
 * An absent source is not a health state. `platformOmissions` names it beside
 * the rows, so a partial answer is never rendered as an `unknown` health row and
 * never mistaken for a clean bill of health.
 */

export type SubsystemState =
    'healthy' | 'degraded' | 'unreachable' | 'configured'

export interface PlatformSubsystem {
    readonly key: string
    readonly label: string
    readonly state: SubsystemState
    readonly detail: string
    /** A dashboard route this screen can open; null for a probed service with no route. */
    readonly href: string | null
    /** A service's internal probe address. Rendered as text, never as a link. */
    readonly address: string | null
    /** True only for rows the server verdict was computed from. */
    readonly partOfVerdict: boolean
    /** A quiet qualifier for rows outside the verdict: "optional, not counted", "configuration only", "not in the verdict". */
    readonly note: string | null
}

export interface PlatformOmission {
    readonly key: string
    readonly label: string
    readonly detail: string
}

export type VerdictTone = 'live' | 'motion' | 'fault' | 'idle'

export interface PlatformVerdict {
    readonly tone: VerdictTone
    readonly word: string
    readonly description: string
}

const VERDICTS: Readonly<Record<PlatformHealthView['state'], PlatformVerdict>> =
    {
        healthy: {
            tone: 'live',
            word: 'Healthy',
            description:
                'Every required service answered. Optional services are listed but do not change the verdict.',
        },
        degraded: {
            tone: 'motion',
            word: 'Degraded',
            description:
                'The platform is reachable, but at least one required service is not ready or did not answer.',
        },
        unreachable: {
            tone: 'fault',
            word: 'Unreachable',
            description:
                'The edge could not reach the platform services. This is the strongest signal: start with the ingress and the API tier.',
        },
    }

export function platformVerdict(view: PlatformHealthView): PlatformVerdict {
    return VERDICTS[view.state]
}

/** The tone a subsystem state uses in the existing status vocabulary. */
export function subsystemTone(state: SubsystemState): VerdictTone {
    switch (state) {
        case 'healthy':
            return 'live'
        case 'degraded':
            return 'motion'
        case 'unreachable':
            return 'fault'
        case 'configured':
            return 'idle'
    }
}

export function subsystemStateLabel(state: SubsystemState): string {
    switch (state) {
        case 'healthy':
            return 'Healthy'
        case 'degraded':
            return 'Degraded'
        case 'unreachable':
            return 'Unreachable'
        case 'configured':
            return 'Configured'
    }
}

function serviceState(service: PlatformServiceHealth): SubsystemState {
    if (service.healthy) return 'healthy'
    // A service that did not answer at all carries no latency; one that answered
    // with a failure does. The distinction is the next step, not a nuance.
    return service.latencyMs === undefined ? 'unreachable' : 'degraded'
}

function serviceDetail(service: PlatformServiceHealth): string {
    if (service.healthy) {
        return service.latencyMs === undefined
            ? 'Answered.'
            : `Answered in ${String(Math.round(service.latencyMs))} ms.`
    }
    const reason = service.reason ?? 'It did not report a reason.'
    return service.latencyMs === undefined
        ? `No answer. ${reason}`
        : `Answered in ${String(Math.round(service.latencyMs))} ms. ${reason}`
}

function ingressDetail(ingress: PlatformHealthIngress): string {
    const publicUrl = ingress.public.url ?? 'not published'
    const privateUrl = ingress.private.url ?? 'not published'
    const edge = ingress.public.edge ?? 'no edge reported'
    return `Public ${publicUrl} via ${edge}; private ${privateUrl}.`
}

function engineState(engine: PlatformHealthEngine): SubsystemState {
    if (engine.docker === null && engine.swarm === null) return 'unreachable'
    return engine.swarm === null ? 'degraded' : 'healthy'
}

function engineDetail(engine: PlatformHealthEngine): string {
    return `Docker ${engine.docker ?? 'unknown'}; swarm ${engine.swarm ?? 'not a member'}; ${String(engine.managers ?? 0)} manager${engine.managers === 1 ? '' : 's'} / ${String(engine.nodes ?? 0)} node${engine.nodes === 1 ? '' : 's'}.`
}

function artifactsState(artifacts: readonly ArtifactRef[]): SubsystemState {
    return artifacts.every((artifact) => artifact.present)
        ? 'healthy'
        : 'degraded'
}

function artifactsDetail(artifacts: readonly ArtifactRef[]): string {
    const missing = artifacts.filter((artifact) => !artifact.present)
    if (missing.length === 0) {
        return `All ${String(artifacts.length)} resolved artifacts are present.`
    }
    return `Missing: ${missing.map((artifact) => artifact.name).join(', ')}.`
}

/**
 * Every row the screen renders, in one stable order: services first, then the
 * ingress, engine and artifacts. A source the roll-up did not report gets no
 * row; it is named by `platformOmissions` instead.
 */
export function platformSubsystems(
    view: PlatformHealthView
): readonly PlatformSubsystem[] {
    const rows: PlatformSubsystem[] = view.services.map(
        (service): PlatformSubsystem => ({
            key: `service:${service.name}`,
            label: service.name,
            state: serviceState(service),
            detail: serviceDetail(service),
            href: null,
            address: service.url,
            partOfVerdict: service.required,
            note: service.required ? null : 'optional, not counted',
        })
    )
    const { ingress } = view
    if (
        ingress !== null &&
        (ingress.public.url !== null || ingress.private.url !== null)
    ) {
        rows.push({
            key: 'ingress',
            label: 'Ingress',
            state: 'configured',
            detail: ingressDetail(ingress),
            href: NetworkRoutes(),
            address: null,
            partOfVerdict: false,
            note: 'configuration only',
        })
    }
    if (view.engine !== null) {
        rows.push({
            key: 'engine',
            label: 'Container engine',
            state: engineState(view.engine),
            detail: engineDetail(view.engine),
            href: Fleet(),
            address: null,
            partOfVerdict: false,
            note: 'not in the verdict',
        })
    }
    if (view.artifacts.length > 0) {
        rows.push({
            key: 'artifacts',
            label: 'Release artifacts',
            state: artifactsState(view.artifacts),
            detail: artifactsDetail(view.artifacts),
            href: Releases(),
            address: null,
            partOfVerdict: false,
            note: 'not in the verdict',
        })
    }
    return rows
}

/** The sources the roll-up did not report, named below the verdict. */
export function platformOmissions(
    view: PlatformHealthView
): readonly PlatformOmission[] {
    const omissions: PlatformOmission[] = []
    const { ingress } = view
    if (
        ingress === null ||
        (ingress.public.url === null && ingress.private.url === null)
    ) {
        omissions.push({
            key: 'ingress',
            label: 'Ingress',
            detail: 'The public roll-up did not report ingress addresses, so reachability is not shown.',
        })
    }
    if (view.engine === null) {
        omissions.push({
            key: 'engine',
            label: 'Container engine',
            detail: 'Engine facts need the authenticated fleet read; this public roll-up does not compose them.',
        })
    }
    if (view.artifacts.length === 0) {
        omissions.push({
            key: 'artifacts',
            label: 'Release artifacts',
            detail: 'Artifact presence is resolved by the CLI, not this endpoint.',
        })
    }
    return omissions
}

export interface SubsystemCounts {
    healthy: number
    degraded: number
    unreachable: number
}

/**
 * Counts the rows the verdict was computed from. Optional services and
 * configuration-only rows are listed, but never inflate the header.
 */
export function subsystemCounts(
    subsystems: readonly PlatformSubsystem[]
): SubsystemCounts {
    const counts: SubsystemCounts = {
        healthy: 0,
        degraded: 0,
        unreachable: 0,
    }
    for (const subsystem of subsystems) {
        if (!subsystem.partOfVerdict) continue
        if (subsystem.state === 'configured') continue
        counts[subsystem.state] += 1
    }
    return counts
}
