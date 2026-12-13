import { matchesAny, imageRepository } from './glob'
import { EXPOSURES } from '../core/types'

import type {
    Binding,
    Exposure,
    PortDecl,
    RunsOn,
    ServiceTopology,
    ToolDecl,
} from '../core/types'

/**
 * Which tools run on which services, and how services name each other.
 *
 * A tool declares a `runsOn` selector. A service matches when EVERY clause the selector states
 * is satisfied (an absent clause matches anything), and the result says which clauses did the
 * matching so the screen can show "matched because: image is postgres, port 5432".
 */

export interface ToolMatch {
    matched: boolean
    /** Plain-language reasons, one per clause that matched; or why it did not. */
    reasons: string[]
    /** How specific the match was: more clauses matched means a stronger suggestion. */
    score: number
}

export function matchRunsOn(
    runsOn: RunsOn,
    service: ServiceTopology
): ToolMatch {
    const reasons: string[] = []
    let score = 0

    if (runsOn.kinds && runsOn.kinds.length > 0) {
        if (!runsOn.kinds.includes(service.kind)) {
            return {
                matched: false,
                reasons: [
                    `It runs on ${runsOn.kinds.join(' or ')} services; this is ${service.kind}.`,
                ],
                score: 0,
            }
        }
        reasons.push(`The service is a ${service.kind}.`)
        score += 1
    }

    if (runsOn.imagePatterns && runsOn.imagePatterns.length > 0) {
        const repository = service.image ? imageRepository(service.image) : ''
        if (
            repository === '' ||
            !matchesAny(runsOn.imagePatterns, repository)
        ) {
            return {
                matched: false,
                reasons: ['The image does not match.'],
                score: 0,
            }
        }
        reasons.push(`The image is ${repository}.`)
        score += 2
    }

    if (runsOn.portNumbers && runsOn.portNumbers.length > 0) {
        const hit = service.ports.find((port) =>
            runsOn.portNumbers?.includes(port.number)
        )
        if (!hit) {
            return {
                matched: false,
                reasons: [`No port ${runsOn.portNumbers.join(' or ')}.`],
                score: 0,
            }
        }
        reasons.push(`It listens on ${String(hit.number)}.`)
        score += 2
    }

    if (runsOn.portNames && runsOn.portNames.length > 0) {
        const hit = service.ports.find((port) =>
            runsOn.portNames?.includes(port.name)
        )
        if (!hit)
            return {
                matched: false,
                reasons: [`No port named ${runsOn.portNames.join(' or ')}.`],
                score: 0,
            }
        reasons.push(`It has a port named ${hit.name}.`)
        score += 1
    }

    if (runsOn.protocols && runsOn.protocols.length > 0) {
        const hit = service.ports.find((port) =>
            runsOn.protocols?.includes(port.protocol)
        )
        if (!hit)
            return {
                matched: false,
                reasons: [`No ${runsOn.protocols.join(' or ')} port.`],
                score: 0,
            }
        reasons.push(`It speaks ${hit.protocol}.`)
        score += 1
    }

    if (runsOn.labels) {
        for (const [key, value] of Object.entries(runsOn.labels)) {
            if (service.labels[key] !== value) {
                return {
                    matched: false,
                    reasons: [`The label ${key} is not ${value}.`],
                    score: 0,
                }
            }
        }
        if (Object.keys(runsOn.labels).length > 0) {
            reasons.push('The labels match.')
            score += 2
        }
    }

    if (runsOn.nameGlobs && runsOn.nameGlobs.length > 0) {
        if (!matchesAny(runsOn.nameGlobs, service.name)) {
            return {
                matched: false,
                reasons: ['The name does not match.'],
                score: 0,
            }
        }
        reasons.push(`The name ${service.name} matches.`)
        score += 1
    }

    // A selector that states nothing matches nothing on its own: it would attach to every service.
    if (reasons.length === 0) {
        return {
            matched: false,
            reasons: ['The tool does not say what it runs on.'],
            score: 0,
        }
    }
    return { matched: true, reasons, score }
}

/** Every tool that fits a service, strongest match first. */
export function toolsFor(
    service: ServiceTopology,
    catalog: readonly ToolDecl[]
): { tool: ToolDecl; match: ToolMatch }[] {
    return catalog
        .map((tool) => ({ tool, match: matchRunsOn(tool.runsOn, service) }))
        .filter((entry) => entry.match.matched)
        .sort(
            (a, b) =>
                b.match.score - a.match.score ||
                a.tool.name.localeCompare(b.tool.name)
        )
}

/** Every service a tool fits. */
export function targetsFor(
    tool: ToolDecl,
    services: readonly ServiceTopology[]
): { service: ServiceTopology; match: ToolMatch }[] {
    return services
        .filter(
            (service) => service.kind !== 'tool' || tool.mode === 'standalone'
        )
        .map((service) => ({
            service,
            match: matchRunsOn(tool.runsOn, service),
        }))
        .filter((entry) => entry.match.matched)
}

/** Fills `${target.host}` and `${target.port}` in a tool's environment. */
export function renderToolEnv(
    env: Record<string, string>,
    target: { host: string; port: number }
): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(env)) {
        out[key] = value
            .replaceAll('${target.host}', target.host)
            .replaceAll('${target.port}', String(target.port))
    }
    return out
}

// ── exposure and reachability ────────────────────────────────────────────────

export function exposureRank(exposure: Exposure): number {
    return EXPOSURES.indexOf(exposure)
}

export type ReachVerdict =
    | {
          reachable: true
          via: 'same-service' | 'project' | 'binding' | 'public'
      }
    | { reachable: false; reason: string }

/**
 * Can `consumer` open a connection to `port` of `provider`?
 *
 * Rules, narrowest first:
 *  - same service: the port must be at least `service` wide (or `process` when same process; we
 *    only know services here, so `process` ports are not shared even inside the service);
 *  - same project: the port must be at least `project` wide;
 *  - another project: the port must be `global`, and a `global` binding must grant the project;
 *  - nobody is "public" here: the internet reaches a port only through a router (see `route.ts`).
 */
export function canReach(
    consumer: Pick<ServiceTopology, 'serviceId' | 'projectId'>,
    provider: Pick<ServiceTopology, 'serviceId' | 'projectId'>,
    port: Pick<PortDecl, 'id' | 'exposure'>,
    bindings: readonly Binding[]
): ReachVerdict {
    if (consumer.serviceId === provider.serviceId) {
        return exposureRank(port.exposure) >= exposureRank('service')
            ? { reachable: true, via: 'same-service' }
            : {
                  reachable: false,
                  reason: 'The port is open to its own process only.',
              }
    }
    if (consumer.projectId === provider.projectId) {
        return exposureRank(port.exposure) >= exposureRank('project')
            ? { reachable: true, via: 'project' }
            : {
                  reachable: false,
                  reason: `The port is open to ${port.exposure === 'process' ? 'its process' : 'its service'} only.`,
              }
    }
    if (exposureRank(port.exposure) < exposureRank('global')) {
        return {
            reachable: false,
            reason: 'The port is not shared with other projects.',
        }
    }
    const granted = bindings.some(
        (binding) =>
            binding.providerPortId === port.id &&
            binding.scope === 'global' &&
            (binding.grantedProjects.includes('*') ||
                binding.grantedProjects.includes(consumer.projectId))
    )
    return granted
        ? { reachable: true, via: 'binding' }
        : {
              reachable: false,
              reason: 'The owner has not granted this project access.',
          }
}

// ── names ────────────────────────────────────────────────────────────────────

const ALIAS_RE =
    /^[a-z]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z]([a-z0-9-]{0,61}[a-z0-9])?)*$/

/** An alias is a DNS name: lowercase letters, digits, dashes, dots between labels. */
export function validateAlias(alias: string): string | null {
    if (alias.trim() === '') return 'Enter a name'
    if (alias.length > 120) return 'Use at most 120 characters'
    if (!ALIAS_RE.test(alias))
        return 'Use lowercase letters, numbers and dashes, starting with a letter'
    return null
}

/** `REDIS_URL` for a redis port, `DATABASE_URL` for postgres: what an app expects to find. */
export function suggestEnvVar(
    provider: Pick<ServiceTopology, 'name' | 'kind'>,
    port: Pick<PortDecl, 'name'>
): string {
    const byPort: Record<string, string> = {
        postgres: 'DATABASE_URL',
        mysql: 'DATABASE_URL',
        mongo: 'MONGODB_URL',
        redis: 'REDIS_URL',
        amqp: 'AMQP_URL',
        smtp: 'SMTP_HOST',
        s3: 'S3_ENDPOINT',
        nats: 'NATS_URL',
        kafka: 'KAFKA_BROKERS',
    }
    const direct = byPort[port.name]
    if (direct) return direct
    return `${provider.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_URL`
}

/** The URL an app would put in that variable. */
export function connectionUrl(
    alias: string,
    port: Pick<PortDecl, 'number' | 'protocol' | 'name'>
): string {
    const scheme =
        port.name === 'postgres'
            ? 'postgres'
            : port.name === 'mysql'
              ? 'mysql'
              : port.name === 'redis'
                ? 'redis'
                : port.name === 'mongo'
                  ? 'mongodb'
                  : port.name === 'amqp'
                    ? 'amqp'
                    : port.protocol
    return `${scheme}://${alias}:${String(port.number)}`
}
