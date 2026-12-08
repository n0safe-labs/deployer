import type {
    ArtifactRef,
    PlatformHealthEngine,
    PlatformHealthIngress,
    PlatformHealthView,
    PlatformServiceHealth,
} from '@deployer/bff-contracts'

/**
 * The platform-health screen's pure half.
 *
 * `platform.health` already answers the operator's one question — "is this
 * deployment fine?" — with a three-state verdict and the evidence behind it.
 * This module does not re-derive the verdict. It only turns the evidence into
 * the rows a person reads: one state per subsystem, each with the sentence that
 * explains it and the page that can act on it.
 *
 * `unknown` is a first-class state. A subsystem the roll-up did not report is
 * not healthy, and rendering it as one would make a partial answer look like a
 * clean bill of health.
 */

export type SubsystemState = 'healthy' | 'degraded' | 'unreachable' | 'unknown'

export interface PlatformSubsystem {
    readonly key: string
    readonly label: string
    readonly state: SubsystemState
    readonly detail: string
    readonly href: string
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
                'Every reported service answered, and the ingress and engine report a converged platform.',
        },
        degraded: {
            tone: 'motion',
            word: 'Degraded',
            description:
                'The platform is reachable, but at least one subsystem is not ready or did not answer.',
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
        case 'unknown':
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
        case 'unknown':
            return 'Unknown'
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

function ingressState(ingress: PlatformHealthIngress | null): SubsystemState {
    if (ingress === null) return 'unknown'
    if (ingress.public.url === null && ingress.private.url === null) {
        return 'unreachable'
    }
    return 'healthy'
}

function ingressDetail(ingress: PlatformHealthIngress | null): string {
    if (ingress === null) return 'The roll-up did not report the ingress.'
    const publicUrl = ingress.public.url ?? 'not published'
    const privateUrl = ingress.private.url ?? 'not published'
    const edge = ingress.public.edge ?? 'no edge reported'
    return `Public ${publicUrl} via ${edge}; private ${privateUrl}.`
}

function engineState(engine: PlatformHealthEngine | null): SubsystemState {
    if (engine === null) return 'unknown'
    if (engine.docker === null && engine.swarm === null) return 'unreachable'
    return engine.swarm === null ? 'degraded' : 'healthy'
}

function engineDetail(engine: PlatformHealthEngine | null): string {
    if (engine === null) return 'The roll-up did not report the engine.'
    return `Docker ${engine.docker ?? 'unknown'}; swarm ${engine.swarm ?? 'not a member'}; ${String(engine.managers ?? 0)} manager${engine.managers === 1 ? '' : 's'} / ${String(engine.nodes ?? 0)} node${engine.nodes === 1 ? '' : 's'}.`
}

function artifactsState(artifacts: readonly ArtifactRef[]): SubsystemState {
    if (artifacts.length === 0) return 'unknown'
    return artifacts.every((artifact) => artifact.present)
        ? 'healthy'
        : 'degraded'
}

function artifactsDetail(artifacts: readonly ArtifactRef[]): string {
    if (artifacts.length === 0) {
        return 'No resolved artifacts were reported; a local CLI merges its own list.'
    }
    const missing = artifacts.filter((artifact) => !artifact.present)
    if (missing.length === 0) {
        return `All ${String(artifacts.length)} resolved artifacts are present.`
    }
    return `Missing: ${missing.map((artifact) => artifact.name).join(', ')}.`
}

/**
 * Every row the screen renders, in one stable order: services first, then the
 * ingress, engine and artifacts. A caller never has to guess which subsystems
 * were reported — an absent one is an `unknown` row.
 */
export function platformSubsystems(
    view: PlatformHealthView
): readonly PlatformSubsystem[] {
    return [
        ...view.services.map((service): PlatformSubsystem => ({
            key: `service:${service.name}`,
            label: service.name,
            state: serviceState(service),
            detail: serviceDetail(service),
            href: service.url,
        })),
        {
            key: 'ingress',
            label: 'Ingress',
            state: ingressState(view.ingress),
            detail: ingressDetail(view.ingress),
            href: '/network/routes',
        },
        {
            key: 'engine',
            label: 'Container engine',
            state: engineState(view.engine),
            detail: engineDetail(view.engine),
            href: '/fleet/nodes',
        },
        {
            key: 'artifacts',
            label: 'Release artifacts',
            state: artifactsState(view.artifacts),
            detail: artifactsDetail(view.artifacts),
            href: '/releases',
        },
    ]
}

export interface SubsystemCounts {
    healthy: number
    degraded: number
    unreachable: number
    unknown: number
}

export function subsystemCounts(
    subsystems: readonly PlatformSubsystem[]
): SubsystemCounts {
    const counts: SubsystemCounts = {
        healthy: 0,
        degraded: 0,
        unreachable: 0,
        unknown: 0,
    }
    for (const subsystem of subsystems) counts[subsystem.state] += 1
    return counts
}
