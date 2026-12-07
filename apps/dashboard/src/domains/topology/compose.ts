import { detectPorts, guessProtocol, knownImage, portName } from './detect'
import { parseYaml, type YamlValue } from './miniyaml'

import type { Exposure, Primitive, PortProtocol } from './types'
import type { DetectedComposeService } from '../source/detect'

/**
 * Reading a docker-compose file and turning it into platform services.
 *
 * A compose file is already a small topology: services, the ports they publish, who depends on
 * whom, which volumes they keep. Importing it should not make you retype that, and it should not
 * force "one compose file = one service" either. `planSplit` offers both shapes:
 *
 *  - SPLIT: every compose service becomes its own platform service (own replicas, own routes,
 *    own deploys). The default, because it is how teams actually operate a stack.
 *  - GROUP: several compose services become COMPONENTS of one composite service (a web app, its
 *    worker and its cache deployed and named together).
 *  - A compose service that itself runs several things (several ports, a Procfile-style command
 *    list) can be split further into components with `splitComponents`.
 *
 * For every port the plan says how far to expose it and why. Nothing here touches a server: the
 * result is a plan the wizard shows, the operator edits, and only then applies.
 */

export interface ComposeService {
    name: string
    image: string | null
    build: string | null
    /** The Dockerfile the compose file names for the build, relative to the build context. */
    dockerfile: string | null
    command: string | null
    ports: {
        container: number
        published: number | null
        protocol: PortProtocol
    }[]
    expose: number[]
    dependsOn: string[]
    environment: Record<string, string>
    volumes: { source: string; target: string; named: boolean }[]
    replicas: number | null
    healthcheck: string | null
    labels: Record<string, string>
    profiles: string[]
    restart: string | null
}

export interface ParsedCompose {
    services: ComposeService[]
    namedVolumes: string[]
    networks: string[]
    errors: string[]
}

function asRecord(value: YamlValue | undefined): Record<string, YamlValue> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value
        : {}
}

function asList(value: YamlValue | undefined): YamlValue[] {
    return Array.isArray(value) ? value : []
}

function asText(value: YamlValue | undefined): string | null {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    return null
}

/** `environment` is a map or a list of `KEY=value`. */
function readEnvironment(value: YamlValue | undefined): Record<string, string> {
    const out: Record<string, string> = {}
    if (Array.isArray(value)) {
        for (const entry of value) {
            const text = asText(entry)
            if (text === null) continue
            const at = text.indexOf('=')
            if (at > 0) out[text.slice(0, at)] = text.slice(at + 1)
            else out[text] = ''
        }
    } else {
        for (const [key, entry] of Object.entries(asRecord(value)))
            out[key] = asText(entry) ?? ''
    }
    return out
}

function readPort(entry: YamlValue): ComposeService['ports'][number] | null {
    if (typeof entry === 'number')
        return {
            container: entry,
            published: null,
            protocol: guessProtocol(entry),
        }
    if (typeof entry === 'string') {
        const [spec = '', proto] = entry.split('/')
        const parts = spec.split(':')
        const container = Number(parts[parts.length - 1])
        if (!Number.isInteger(container) || container < 1) return null
        const published =
            parts.length > 1 ? Number(parts[parts.length - 2]) : null
        return {
            container,
            published:
                published !== null && Number.isInteger(published)
                    ? published
                    : null,
            protocol: proto === 'udp' ? 'udp' : guessProtocol(container),
        }
    }
    const long = asRecord(entry)
    const container = Number(long.target)
    if (!Number.isInteger(container)) return null
    const published = Number(long.published)
    return {
        container,
        published: Number.isInteger(published) ? published : null,
        protocol: long.protocol === 'udp' ? 'udp' : guessProtocol(container),
    }
}

export function parseCompose(source: string): ParsedCompose {
    const parsed = parseYaml(source)
    if (!parsed.ok) {
        return {
            services: [],
            namedVolumes: [],
            networks: [],
            errors: [`Line ${String(parsed.line)}: ${parsed.error}`],
        }
    }
    const root = asRecord(parsed.value)
    const servicesNode = asRecord(root.services)
    const errors: string[] = []
    if (Object.keys(servicesNode).length === 0)
        errors.push('The file has no “services:” section.')

    const services: ComposeService[] = []
    for (const [name, raw] of Object.entries(servicesNode)) {
        const node = asRecord(raw)
        const build = node.build
        const dependsRaw = node.depends_on
        const dependsOn = Array.isArray(dependsRaw)
            ? dependsRaw
                  .map((entry) => asText(entry) ?? '')
                  .filter((entry) => entry !== '')
            : Object.keys(asRecord(dependsRaw))
        const healthcheck = asRecord(node.healthcheck)
        const testNode = healthcheck.test
        const deploy = asRecord(node.deploy)
        const volumes = asList(node.volumes).map((entry) => {
            const text =
                typeof entry === 'string'
                    ? entry
                    : `${asText(asRecord(entry).source) ?? ''}:${asText(asRecord(entry).target) ?? ''}`
            const [source = '', target = ''] = text.split(':')
            return {
                source,
                target,
                named: source !== '' && !/^[./~]/.test(source),
            }
        })
        services.push({
            name,
            image: asText(node.image),
            build:
                typeof build === 'string'
                    ? build
                    : asText(asRecord(build).context),
            dockerfile: asText(asRecord(build).dockerfile),
            command: Array.isArray(node.command)
                ? node.command.map((part) => asText(part) ?? '').join(' ')
                : asText(node.command),
            ports: asList(node.ports)
                .map(readPort)
                .filter(
                    (port): port is NonNullable<typeof port> => port !== null
                ),
            expose: asList(node.expose)
                .map((entry) => Number(entry))
                .filter((entry) => Number.isInteger(entry)),
            dependsOn,
            environment: readEnvironment(node.environment),
            volumes,
            replicas:
                Number.isInteger(Number(deploy.replicas)) &&
                deploy.replicas !== undefined
                    ? Number(deploy.replicas)
                    : null,
            healthcheck: Array.isArray(testNode)
                ? testNode.map((part) => asText(part) ?? '').join(' ')
                : asText(testNode),
            labels: readEnvironment(node.labels),
            profiles: asList(node.profiles)
                .map((entry) => asText(entry) ?? '')
                .filter((entry) => entry !== ''),
            restart: asText(node.restart),
        })
    }
    for (const service of services) {
        for (const dependency of service.dependsOn) {
            if (!services.some((entry) => entry.name === dependency)) {
                errors.push(
                    `${service.name} depends on “${dependency}”, which is not defined in the file.`
                )
            }
        }
    }
    return {
        services,
        namedVolumes: Object.keys(asRecord(root.volumes)),
        networks: Object.keys(asRecord(root.networks)),
        errors,
    }
}

// ── classifying a compose service ────────────────────────────────────────────

export function primitiveOf(service: ComposeService): Primitive {
    const known = knownImage(service.image)
    const image = (service.image ?? '').toLowerCase()
    if (known?.kind === 'database') {
        if (/redis|valkey|memcached/.test(image)) return 'cache'
        if (/rabbitmq|kafka|nats/.test(image)) return 'queue'
        if (/elasticsearch|opensearch|meilisearch|typesense/.test(image))
            return 'search'
        return 'database'
    }
    if (/minio|seaweed/.test(image)) return 'object-storage'
    if (known?.kind === 'proxy')
        return /traefik|haproxy|envoy|kong|nginx|caddy/.test(image)
            ? 'proxy'
            : 'gateway'
    if (known?.kind === 'tool') return 'tool'
    const command = (service.command ?? '').toLowerCase()
    if (
        /\bcron\b|crond|supercronic/.test(command) ||
        service.name.toLowerCase().includes('cron')
    )
        return 'cron'
    if (
        /worker|celery|sidekiq|queue:work|consumer/.test(
            `${service.name} ${command}`.toLowerCase()
        )
    )
        return 'worker'
    if (/migrate|seed|init/.test(service.name.toLowerCase())) return 'job'
    if (
        service.ports.length === 0 &&
        service.expose.length === 0 &&
        service.image === null
    )
        return 'worker'
    return 'webapp'
}

// ── references between services ──────────────────────────────────────────────

/**
 * Services a compose service talks to without saying so in `depends_on`: its environment mentions
 * `redis://cache:6379` or `db:5432`. Those become bindings with the variable that carried them.
 */
export function findReferences(
    service: ComposeService,
    all: readonly ComposeService[]
): { target: string; envVar: string; port: number | null }[] {
    const found: { target: string; envVar: string; port: number | null }[] = []
    for (const [envVar, value] of Object.entries(service.environment)) {
        for (const other of all) {
            if (other.name === service.name) continue
            const pattern = new RegExp(
                `(^|[/@\\s=,])${other.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(:(\\d+))?([/\\s,?]|$)`
            )
            const match = pattern.exec(value)
            if (match) {
                found.push({
                    target: other.name,
                    envVar,
                    port: match[3] === undefined ? null : Number(match[3]),
                })
            }
        }
    }
    return found
}

// ── the plan ─────────────────────────────────────────────────────────────────

export interface PlannedPort {
    number: number
    name: string
    protocol: PortProtocol
    exposure: Exposure
    publishedAs: number | null
    /** Why this exposure: shown beside the choice so it can be changed with eyes open. */
    why: string
}

export interface PlannedComponent {
    name: string
    primitive: Primitive
    image: string | null
    build: string | null
    /** The Dockerfile named by the compose file, relative to the build context. */
    dockerfile: string | null
    command: string | null
    replicas: number
    ports: PlannedPort[]
    composeService: string
    stateful: boolean
    volumes: { source: string; target: string }[]
}

export interface PlannedService {
    name: string
    components: PlannedComponent[]
}

export interface PlannedBinding {
    consumer: string
    provider: string
    port: number | null
    alias: string
    envVar: string | null
    why: string
}

export interface SplitPlan {
    services: PlannedService[]
    bindings: PlannedBinding[]
    warnings: string[]
}

export type SplitMode =
    | { type: 'split' }
    | { type: 'group'; groups: Record<string, string> }
    | { type: 'single'; name: string }

function exposureFor(
    service: ComposeService,
    primitive: Primitive,
    port: ComposeService['ports'][number]
): { exposure: Exposure; why: string } {
    if (
        primitive === 'database' ||
        primitive === 'cache' ||
        primitive === 'queue' ||
        primitive === 'search'
    ) {
        return port.published !== null
            ? {
                  exposure: 'project',
                  why: `A ${primitive} is shared with the project, not the internet. The compose file publishes ${String(port.published)} to the host; that is kept only if you opt in.`,
              }
            : {
                  exposure: 'project',
                  why: `A ${primitive} port is shared with the project, not the internet.`,
              }
    }
    if (primitive === 'worker' || primitive === 'cron' || primitive === 'job') {
        return {
            exposure: 'service',
            why: 'A worker is not meant to be called from outside its own service.',
        }
    }
    if (primitive === 'tool')
        return {
            exposure: 'project',
            why: 'A tool is for the people and services of the project.',
        }
    const http = port.protocol === 'http' || port.protocol === 'https'
    if (
        http &&
        (port.published === 80 ||
            port.published === 443 ||
            port.published === 8080 ||
            primitive === 'webapp' ||
            primitive === 'static-site' ||
            primitive === 'gateway' ||
            primitive === 'proxy')
    ) {
        return {
            exposure: 'public',
            why:
                port.published !== null
                    ? `The compose file publishes ${String(port.published)} to the host: a router will serve it.`
                    : 'It is a web-facing service: a router will serve it.',
        }
    }
    if (service.expose.includes(port.container) || http)
        return {
            exposure: 'project',
            why: 'Other services of the project call it; nothing public.',
        }
    return { exposure: 'project', why: 'Shared with the project by default.' }
}

export function planSplit(
    parsed: ParsedCompose,
    mode: SplitMode = { type: 'split' }
): SplitPlan {
    const warnings: string[] = [...parsed.errors]
    const componentOf = (service: ComposeService): PlannedComponent => {
        const primitive = primitiveOf(service)
        const detected = detectPorts({
            name: service.name,
            image: service.image,
            env: service.environment,
        })
        const ports: PlannedPort[] = service.ports.map((port) => {
            const decision = exposureFor(service, primitive, port)
            return {
                number: port.container,
                name:
                    detected.find((entry) => entry.number === port.container)
                        ?.name ?? portName(port.container),
                protocol: port.protocol,
                exposure: decision.exposure,
                publishedAs: port.published,
                why: decision.why,
            }
        })
        for (const number of service.expose) {
            if (!ports.some((port) => port.number === number)) {
                ports.push({
                    number,
                    name: portName(number),
                    protocol: guessProtocol(number),
                    exposure: 'project',
                    publishedAs: null,
                    why: 'Listed under “expose:”: reachable by other services only.',
                })
            }
        }
        if (
            ports.length === 0 &&
            primitive !== 'worker' &&
            primitive !== 'cron' &&
            primitive !== 'job'
        ) {
            const guess = detected[0]
            const webFacing = primitive === 'webapp' || primitive === 'api'
            if (guess) {
                // A guessed web port stays inside the project until an operator opens it; a data store's
                // well-known port gets the exposure its primitive normally has.
                const decision = webFacing
                    ? { exposure: 'project' as const }
                    : exposureFor(service, primitive, {
                          container: guess.number,
                          published: null,
                          protocol: guess.protocol,
                      })
                ports.push({
                    number: guess.number,
                    name: guess.name,
                    protocol: guess.protocol,
                    exposure: decision.exposure,
                    publishedAs: null,
                    why: `No port is declared; ${guess.evidence}`,
                })
                if (webFacing)
                    warnings.push(
                        `${service.name} declares no port: ${String(guess.number)} was detected. Check it.`
                    )
            } else if (webFacing) {
                warnings.push(
                    `${service.name} declares no port and none could be detected. Add one before it can be routed.`
                )
            }
        }
        const stateful =
            primitive === 'database' ||
            primitive === 'queue' ||
            primitive === 'search' ||
            primitive === 'object-storage'
        return {
            name: service.name,
            primitive,
            image: service.image,
            build: service.build,
            dockerfile: service.dockerfile,
            command: service.command,
            replicas:
                service.replicas ??
                (stateful
                    ? 1
                    : primitive === 'cron' || primitive === 'job'
                      ? 0
                      : 1),
            ports,
            composeService: service.name,
            stateful,
            volumes: service.volumes
                .filter((volume) => volume.target !== '')
                .map((volume) => ({
                    source: volume.source,
                    target: volume.target,
                })),
        }
    }

    const active = parsed.services.filter(
        (service) => service.profiles.length === 0
    )
    const skipped = parsed.services.filter(
        (service) => service.profiles.length > 0
    )
    if (skipped.length > 0) {
        warnings.push(
            `${skipped.map((service) => service.name).join(', ')} use compose profiles and were left out. Add them back if you want them.`
        )
    }

    let services: PlannedService[]
    if (mode.type === 'single') {
        services = [{ name: mode.name, components: active.map(componentOf) }]
    } else if (mode.type === 'group') {
        const byGroup = new Map<string, PlannedComponent[]>()
        for (const service of active) {
            const group = mode.groups[service.name] ?? service.name
            byGroup.set(group, [
                ...(byGroup.get(group) ?? []),
                componentOf(service),
            ])
        }
        services = [...byGroup.entries()].map(([name, components]) => ({
            name,
            components,
        }))
    } else {
        services = active.map((service) => ({
            name: service.name,
            components: [componentOf(service)],
        }))
    }

    const serviceOfCompose = (composeName: string): string | undefined =>
        services.find((service) =>
            service.components.some(
                (component) => component.composeService === composeName
            )
        )?.name

    const bindings: PlannedBinding[] = []
    // One binding per consumer and provider. A later clue (an environment variable that names the
    // provider) fills in what an earlier one (depends_on) could not say: the port and the variable.
    const add = (binding: PlannedBinding) => {
        if (binding.consumer === binding.provider) return
        const existing = bindings.find(
            (entry) =>
                entry.consumer === binding.consumer &&
                entry.provider === binding.provider
        )
        if (!existing) {
            bindings.push(binding)
            return
        }
        existing.port ??= binding.port
        existing.envVar ??= binding.envVar
        if (!existing.why.includes(binding.why))
            existing.why = `${existing.why} ${binding.why}`
    }
    for (const service of active) {
        const consumer = serviceOfCompose(service.name)
        if (!consumer) continue
        for (const dependency of service.dependsOn) {
            const provider = serviceOfCompose(dependency)
            if (provider)
                add({
                    consumer,
                    provider,
                    port: null,
                    alias: dependency,
                    envVar: null,
                    why: 'It is listed under depends_on.',
                })
        }
        for (const reference of findReferences(service, active)) {
            const provider = serviceOfCompose(reference.target)
            if (provider) {
                add({
                    consumer,
                    provider,
                    port: reference.port,
                    alias: reference.target,
                    envVar: reference.envVar,
                    why: `${reference.envVar} points at ${reference.target}.`,
                })
            }
        }
    }
    return { services, bindings, warnings }
}

/**
 * Splits ONE compose service into several components: one per Procfile-style process it runs, or
 * one per listening port when it serves several protocols (an app with an HTTP port and a gRPC
 * port, a broker with its AMQP and management ports). Each component keeps the image; they
 * differ by command and ports.
 */
export function splitComponents(
    component: PlannedComponent,
    by: 'port' | { processes: { name: string; command: string }[] }
): PlannedComponent[] {
    if (by === 'port') {
        if (component.ports.length < 2) return [component]
        return component.ports.map((port) => ({
            ...component,
            name: `${component.name}-${port.name}`,
            ports: [port],
            volumes: [],
        }))
    }
    if (by.processes.length < 2) return [component]
    return by.processes.map((process, index) => ({
        ...component,
        name: `${component.name}-${process.name}`,
        command: process.command,
        primitive: /worker|queue|consumer/.test(process.name)
            ? 'worker'
            : /cron|schedule|clock/.test(process.name)
              ? 'cron'
              : /release|migrate/.test(process.name)
                ? 'job'
                : component.primitive,
        // Only the first keeps the ports and volumes: the others are background processes of the same image.
        ports: index === 0 ? component.ports : [],
        volumes: index === 0 ? component.volumes : [],
        replicas: index === 0 ? component.replicas : 1,
    }))
}

// ── a compose file read through a provider ───────────────────────────────────

/**
 * Turn the detector's compose services into the same shape `parseCompose` produces, so a
 * compose file read from a repository goes through exactly the same planner as one pasted
 * into the form.
 */
export function composeServicesFromDetection(input: {
    composeServices?: readonly DetectedComposeService[]
}): ComposeService[] {
    return (input.composeServices ?? []).map((service) => ({
        name: service.name,
        image: service.image.trim() === '' ? null : service.image,
        build: service.build?.context ?? service.build?.dockerfile ?? null,
        dockerfile: service.build?.dockerfile ?? null,
        command: service.command ?? null,
        ports: (service.ports ?? []).map((port) => ({
            container: port,
            published: null,
            protocol: guessProtocol(port),
        })),
        expose: [],
        dependsOn: [...(service.dependsOn ?? [])],
        environment: { ...(service.environment ?? {}) },
        volumes: (service.volumes ?? []).map((text) => {
            const [source = '', target = ''] = text.split(':')
            return {
                source,
                target,
                named: source !== '' && !/^[./~]/.test(source),
            }
        }),
        replicas: service.replicas ?? null,
        healthcheck: (service.healthCheck?.test ?? []).join(' ') || null,
        labels: { ...(service.labels ?? {}) },
        profiles: [],
        restart: service.restart ?? null,
    }))
}

/** A whole parsed file from a provider detection, for `planSplit`. */
export function composeFromDetection(input: {
    composeServices?: readonly DetectedComposeService[]
    composeFile?: string
}): ParsedCompose {
    const services = composeServicesFromDetection(input)
    return {
        services,
        namedVolumes: [],
        networks: [],
        errors:
            services.length === 0
                ? [
                      'The compose file declares no service the platform can read.',
                  ]
                : [],
    }
}

/** The proposal a repository-read compose file produces, for the chosen shape. */
export function planFromDetection(
    input: {
        composeServices?: readonly DetectedComposeService[]
        composeFile?: string
    },
    mode: SplitMode = { type: 'single', name: 'main' }
): { plan: SplitPlan; parsed: ParsedCompose } {
    const parsed = composeFromDetection(input)
    if (parsed.services.length === 0) {
        return {
            parsed,
            plan: { services: [], bindings: [], warnings: parsed.errors },
        }
    }
    return { plan: planSplit(parsed, mode), parsed }
}
