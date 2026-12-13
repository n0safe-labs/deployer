import { IMAGE_PORTS, NODE_FRAMEWORKS, RUNTIME_HINTS } from '../core/catalog'
import { globMatch, imageRepository } from './glob'

import type {
    DetectionSource,
    PortProtocol,
    ProcessType,
    ServiceKind,
} from '../core/types'

/**
 * Port and process detection.
 *
 * Nobody should have to type that Postgres listens on 5432. The detector reads every clue a
 * service leaves (its image, its Dockerfile, a compose file, a Procfile, environment variables,
 * package.json, labels, and sockets seen listening at run time) and returns CANDIDATES with the
 * evidence for each. Nothing is applied by this file: a candidate stays a suggestion until an
 * operator confirms it.
 *
 * Confidence is the honest part: a socket seen listening is nearly certain, a framework default
 * is a guess. The UI shows both the number and the evidence sentence.
 */

export interface DetectInput {
    name: string
    image?: string | null
    dockerfile?: string | null
    compose?: string | null
    procfile?: string | null
    env?: Record<string, string>
    labels?: Record<string, string>
    packageJson?: {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        scripts?: Record<string, string>
    } | null
    /** Sockets seen listening inside the running container. */
    listening?: { port: number; protocol?: PortProtocol; command?: string }[]
}

export interface DetectedPort {
    number: number
    name: string
    protocol: PortProtocol
    source: DetectionSource
    confidence: number
    /** One sentence, no jargon: why the platform thinks so. */
    evidence: string
}

export interface DetectedProcess {
    name: string
    type: ProcessType
    command: string
    evidence: string
}

const CONFIDENCE: Record<DetectionSource, number> = {
    declared: 1,
    listening: 0.97,
    label: 0.95,
    env: 0.9,
    compose: 0.9,
    dockerfile: 0.88,
    procfile: 0.8,
    image: 0.85,
    probe: 0.8,
    framework: 0.6,
}

// ── single-source parsers ────────────────────────────────────────────────────

/** `EXPOSE 3000 8080/tcp 53/udp` lines. */
export function parseDockerfileExpose(
    dockerfile: string
): { number: number; protocol: PortProtocol }[] {
    const found: { number: number; protocol: PortProtocol }[] = []
    for (const line of dockerfile.split(/\r?\n/)) {
        const match = /^\s*EXPOSE\s+(.+)$/i.exec(line)
        if (!match) continue
        for (const token of (match[1] ?? '').trim().split(/\s+/)) {
            const [rawPort, rawProto] = token.split('/')
            const number = Number(rawPort)
            if (!Number.isInteger(number) || number < 1 || number > 65535)
                continue
            found.push({
                number,
                protocol: rawProto?.toLowerCase() === 'udp' ? 'udp' : 'tcp',
            })
        }
    }
    return found
}

/** `ports:` entries of a compose file: `"8080:80"`, `3000`, `127.0.0.1:5432:5432/tcp`. */
export function parseComposePorts(
    compose: string
): { container: number; published: number | null }[] {
    const found: { container: number; published: number | null }[] = []
    let inPorts = false
    let indent = -1
    for (const line of compose.split(/\r?\n/)) {
        if (/^\s*#/.test(line) || line.trim() === '') continue
        const lead = line.length - line.trimStart().length
        if (/^\s*ports:\s*$/.test(line)) {
            inPorts = true
            indent = lead
            continue
        }
        if (inPorts) {
            if (lead <= indent && !/^\s*-/.test(line)) inPorts = false
            else {
                const item = /^\s*-\s*["']?([^"'\s#]+)["']?/.exec(line)
                if (item) {
                    const parts =
                        (item[1] ?? '').split('/')[0]?.split(':') ?? []
                    const container = Number(parts[parts.length - 1])
                    const published =
                        parts.length > 1
                            ? Number(parts[parts.length - 2])
                            : null
                    if (Number.isInteger(container) && container > 0) {
                        found.push({
                            container,
                            published:
                                published !== null &&
                                Number.isInteger(published)
                                    ? published
                                    : null,
                        })
                    }
                }
                continue
            }
        }
    }
    return found
}

/** `web: bundle exec puma -p $PORT` lines of a Procfile. */
export function parseProcfile(procfile: string): DetectedProcess[] {
    const found: DetectedProcess[] = []
    for (const line of procfile.split(/\r?\n/)) {
        const match = /^([A-Za-z][\w-]*):\s*(.+)$/.exec(line.trim())
        if (!match) continue
        const name = match[1] ?? 'web'
        found.push({
            name,
            type: processTypeOf(name),
            command: (match[2] ?? '').trim(),
            evidence: `The Procfile declares a “${name}” process.`,
        })
    }
    return found
}

function processTypeOf(name: string): ProcessType {
    const lower = name.toLowerCase()
    if (lower === 'web' || lower === 'app' || lower === 'server') return 'web'
    if (lower === 'release' || lower === 'migrate') return 'release'
    if (lower === 'cron' || lower === 'clock' || lower === 'scheduler')
        return 'cron'
    if (lower === 'worker' || lower === 'queue' || lower === 'jobs')
        return 'worker'
    return 'sidecar'
}

// ── image knowledge ──────────────────────────────────────────────────────────

export function knownImage(image: string | null | undefined) {
    if (!image) return null
    const repository = imageRepository(image)
    return (
        IMAGE_PORTS.find((entry) => globMatch(entry.pattern, repository)) ??
        null
    )
}

// ── the detector ─────────────────────────────────────────────────────────────

export function detectPorts(input: DetectInput): DetectedPort[] {
    const candidates: DetectedPort[] = []
    const push = (
        candidate: Omit<DetectedPort, 'confidence'> & { confidence?: number }
    ) => {
        candidates.push({
            ...candidate,
            confidence: candidate.confidence ?? CONFIDENCE[candidate.source],
        })
    }

    for (const socket of input.listening ?? []) {
        push({
            number: socket.port,
            name: portName(socket.port),
            protocol: socket.protocol ?? guessProtocol(socket.port),
            source: 'listening',
            evidence: `A process${socket.command ? ` (${socket.command})` : ''} is listening on ${String(socket.port)} right now.`,
        })
    }

    for (const [key, value] of Object.entries(input.labels ?? {})) {
        const match = /^(?:deployer\.)?port(?:\.([\w-]+))?$/.exec(key)
        const number = Number(value)
        if (match && Number.isInteger(number)) {
            push({
                number,
                name: match[1] ?? portName(number),
                protocol: guessProtocol(number),
                source: 'label',
                evidence: `The label “${key}” names this port.`,
            })
        }
    }

    const envPort = input.env?.PORT
    if (envPort !== undefined && Number.isInteger(Number(envPort))) {
        push({
            number: Number(envPort),
            name: 'http',
            protocol: 'http',
            source: 'env',
            evidence: 'The PORT variable tells the app which port to open.',
        })
    }

    if (input.compose) {
        for (const entry of parseComposePorts(input.compose)) {
            push({
                number: entry.container,
                name: portName(entry.container),
                protocol: guessProtocol(entry.container),
                source: 'compose',
                evidence: `The compose file maps container port ${String(entry.container)}.`,
            })
        }
    }

    if (input.dockerfile) {
        for (const entry of parseDockerfileExpose(input.dockerfile)) {
            push({
                number: entry.number,
                name: portName(entry.number),
                protocol:
                    entry.protocol === 'udp'
                        ? 'udp'
                        : guessProtocol(entry.number),
                source: 'dockerfile',
                evidence: `The Dockerfile has EXPOSE ${String(entry.number)}.`,
            })
        }
    }

    const known = knownImage(input.image)
    if (known) {
        for (const port of known.ports) {
            push({
                number: port.number,
                name: port.name,
                protocol: port.protocol,
                source: 'image',
                evidence: `${imageRepository(input.image ?? '')} listens on ${String(port.number)} (${port.name}).`,
            })
        }
    }

    const framework = detectFramework(input)
    if (framework) {
        push({
            number: framework.port,
            name: 'http',
            protocol: 'http',
            source: 'framework',
            evidence: `${framework.framework} normally listens on ${String(framework.port)}.`,
        })
    }

    return mergeCandidates(candidates)
}

/** Same port from several clues becomes one candidate, with the strongest confidence and a bonus for agreement. */
export function mergeCandidates(
    candidates: readonly DetectedPort[]
): DetectedPort[] {
    const byPort = new Map<string, DetectedPort[]>()
    for (const candidate of candidates) {
        const key = `${String(candidate.number)}/${candidate.protocol === 'udp' ? 'udp' : 'tcp'}`
        byPort.set(key, [...(byPort.get(key) ?? []), candidate])
    }
    const merged: DetectedPort[] = []
    for (const group of byPort.values()) {
        const best = [...group].sort((a, b) => b.confidence - a.confidence)[0]
        if (!best) continue
        const agreement = Math.min(0.05 * (group.length - 1), 0.1)
        // Prefer a specific name ("postgres") over the generic one ("http") when any clue gave it.
        const named =
            group.find(
                (entry) => entry.name !== 'http' && entry.name !== 'tcp'
            ) ?? best
        merged.push({
            ...best,
            name: named.name,
            confidence: Math.min(
                0.99,
                Math.round((best.confidence + agreement) * 100) / 100
            ),
            evidence:
                group.length === 1
                    ? best.evidence
                    : `${best.evidence} ${String(group.length - 1)} other clue${group.length === 2 ? '' : 's'} agree.`,
        })
    }
    return merged.sort(
        (a, b) => b.confidence - a.confidence || a.number - b.number
    )
}

export function detectFramework(
    input: DetectInput
): { framework: string; port: number } | null {
    const dependencies = {
        ...(input.packageJson?.dependencies ?? {}),
        ...(input.packageJson?.devDependencies ?? {}),
    }
    for (const entry of NODE_FRAMEWORKS) {
        if (entry.dependency in dependencies)
            return { framework: entry.framework, port: entry.port }
    }
    const text = [
        input.dockerfile ?? '',
        input.image ?? '',
        ...Object.values(input.packageJson?.scripts ?? {}),
    ].join('\n')
    for (const hint of RUNTIME_HINTS) {
        if (hint.match.test(text))
            return { framework: hint.framework, port: hint.port }
    }
    return null
}

export function detectProcesses(input: DetectInput): DetectedProcess[] {
    if (input.procfile) {
        const fromProcfile = parseProcfile(input.procfile)
        if (fromProcfile.length > 0) return fromProcfile
    }
    const processes: DetectedProcess[] = []
    const scripts = input.packageJson?.scripts ?? {}
    if (scripts.start) {
        processes.push({
            name: 'web',
            type: 'web',
            command: scripts.start,
            evidence: 'package.json has a “start” script.',
        })
    }
    if (scripts.worker) {
        processes.push({
            name: 'worker',
            type: 'worker',
            command: scripts.worker,
            evidence: 'package.json has a “worker” script.',
        })
    }
    if (processes.length === 0) {
        processes.push({
            name: 'main',
            type: 'web',
            command: '',
            evidence: 'No process file found: assuming one main process.',
        })
    }
    return processes
}

export function inferKind(input: DetectInput): ServiceKind {
    const known = knownImage(input.image)
    if (known?.kind === 'database') return 'database'
    if (known?.kind === 'proxy') return 'proxy'
    if (known?.kind === 'tool') return 'tool'
    const processes = detectProcesses(input)
    if (processes.every((entry) => entry.type === 'worker')) return 'worker'
    if (processes.every((entry) => entry.type === 'cron')) return 'job'
    return 'app'
}

// ── small helpers ────────────────────────────────────────────────────────────

const WELL_KNOWN: Record<number, string> = {
    22: 'ssh',
    25: 'smtp',
    53: 'dns',
    80: 'http',
    443: 'https',
    1025: 'smtp',
    3306: 'mysql',
    5432: 'postgres',
    5672: 'amqp',
    6379: 'redis',
    8025: 'ui',
    9090: 'http',
    11211: 'memcached',
    15672: 'management',
    27017: 'mongo',
}

export function portName(port: number): string {
    return WELL_KNOWN[port] ?? (port >= 3000 ? 'http' : 'tcp')
}

export function guessProtocol(port: number): PortProtocol {
    if (port === 443 || port === 8443) return 'https'
    if (port === 53) return 'udp'
    const name = WELL_KNOWN[port]
    if (
        name === 'postgres' ||
        name === 'mysql' ||
        name === 'redis' ||
        name === 'mongo' ||
        name === 'amqp' ||
        name === 'smtp' ||
        name === 'memcached' ||
        name === 'ssh'
    )
        return 'tcp'
    return 'http'
}
