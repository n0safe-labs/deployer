import type { BuildDecl, BuilderKind } from '../model'
import type { RunnerDecl } from './runner'

/**
 * Turning a repository detection into a starting configuration.
 *
 * Detection is a hint, not a truth: it reads files GitHub already knows about and
 * guesses a builder. The person can change every field afterwards, and the button
 * can be pressed again. Keeping the mapping pure means the form is the only thing
 * that writes a draft, and a spec can check the mapping without rendering anything.
 */

/** One compose service as the detector read it. */
export interface DetectedComposeService {
    name: string
    image: string
    build?: {
        context?: string
        dockerfile?: string
        args?: Record<string, string>
    }
    ports?: number[]
    dependsOn?: string[]
    environment?: Record<string, string>
    replicas?: number
    command?: string
    entrypoint?: string
    volumes?: string[]
    networks?: string[]
    labels?: Record<string, string>
    secrets?: string[]
    restart?: string
    healthCheck?: {
        test?: string[]
        interval?: number
        timeout?: number
        retries?: number
        startPeriod?: number
    }
    resources?: { cpus?: number; memory?: string }
}

/** The hint fields the detector actually fills (a superset is allowed). */
export interface DetectionHints {
    language?: string
    framework?: string
    packageManager?: string
    nodeVersion?: string
    startCommand?: string
    buildCommand?: string
    installCommand?: string
    ports?: number[]
    rootPath?: string
    buildContext?: string
    dockerfilePath?: string
    composeFile?: string
    composeCandidates?: {
        path: string
        kind: string
        serviceCount?: number
    }[]
    outputDir?: string
    indexFile?: string
    composeServices?: DetectedComposeService[]
}

export interface DetectedBuilder {
    builderId: string
    name: string
    description: string
    confidence: number
    config?: DetectionHints
}

export interface DetectionResult {
    detected: DetectedBuilder[]
    defaultBuilder: string | null
}

/** The detector speaks the API's ids; the form speaks its own. */
const BUILDER_BY_DETECTED_ID: Readonly<Record<string, BuilderKind>> = {
    dockerfile: 'dockerfile',
    docker_compose: 'compose',
    nixpacks: 'nixpacks',
    railpack: 'railpack',
    buildpack: 'buildpacks',
    static: 'static',
}

export function builderFromDetectedId(id: string): BuilderKind | null {
    return BUILDER_BY_DETECTED_ID[id] ?? null
}

/** `acme/api`, `https://github.com/acme/api` and `acme/api.git` all mean owner `acme`, repo `api`. */
export function splitRepository(location: string): {
    owner: string
    repo: string
} {
    const clean = location
        .trim()
        .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\//i, '')
        .replace(/\.git$/, '')
        .replace(/\/+$/, '')
    const [owner = '', repo = ''] = clean.split('/')
    return { owner, repo }
}

/** A message out of whatever a query rejected with, for the inline alert. */
export function messageOf(
    error: unknown,
    fallback = 'The request failed.'
): string {
    if (typeof error === 'string' && error.trim() !== '') return error
    if (typeof error === 'object' && error !== null && 'message' in error) {
        const message = (error as { message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') return message
    }
    return fallback
}

/** The best candidate: the first one the detector ranked, else the default builder. */
export function bestDetection(result: DetectionResult): DetectedBuilder | null {
    const first = result.detected[0]
    if (first !== undefined) return first
    const id = result.defaultBuilder
    if (id === null) return null
    return {
        builderId: id,
        name: id,
        description: 'Detected from the repository',
        confidence: 0.5,
    }
}

/**
 * A builder configuration from the hints. The chosen builder is overwritten; the
 * settings that builder does not read are kept so switching back loses nothing.
 */
export function buildFromDetection(
    current: BuildDecl,
    detected: DetectedBuilder
): BuildDecl {
    const builder = builderFromDetectedId(detected.builderId)
    const hints = detected.config ?? {}
    const next: BuildDecl =
        builder === null ? { ...current } : { ...current, builder }
    if (next.builder === 'dockerfile') {
        next.dockerfilePath =
            (hints.dockerfilePath?.trim() ?? current.dockerfilePath) ||
            'Dockerfile'
        next.context = (hints.buildContext?.trim() ?? current.context) || '.'
    }
    if (next.builder === 'compose') {
        next.composeFile =
            (hints.composeFile?.trim() ?? next.composeFile) ||
            'docker-compose.yml'
        const services = hints.composeServices ?? []
        if (services.length === 1 && services[0] !== undefined)
            next.composeService = services[0].name
    }
    if (
        next.builder === 'nixpacks' ||
        next.builder === 'railpack' ||
        next.builder === 'static'
    ) {
        if (hints.installCommand?.trim())
            next.installCommand = hints.installCommand.trim()
        if (hints.buildCommand?.trim())
            next.buildCommand = hints.buildCommand.trim()
    }
    if (next.builder === 'static' && hints.outputDir?.trim()) {
        next.outputDirectory = hints.outputDir.trim()
        next.spaFallback = hints.indexFile === 'index.html'
    }
    return next
}

/**
 * Runner defaults from the hints: the start command and the first port's health path.
 * Only empty fields are filled, so pressing Detect never discards a command the person
 * already wrote.
 */
export function runnerFromDetection(
    current: RunnerDecl,
    hints: DetectionHints
): RunnerDecl {
    const next: RunnerDecl = { ...current, health: { ...current.health } }
    if (next.command.trim() === '' && hints.startCommand?.trim())
        next.command = hints.startCommand.trim()
    if (
        next.workingDir.trim() === '' &&
        hints.rootPath !== undefined &&
        hints.rootPath !== '/' &&
        hints.rootPath.trim() !== ''
    ) {
        next.workingDir = hints.rootPath.trim().startsWith('/')
            ? hints.rootPath.trim()
            : `/${hints.rootPath.trim()}`
    }
    if (
        next.health.type === 'none' &&
        hints.ports !== undefined &&
        hints.ports.length > 0
    ) {
        next.health = { ...next.health, type: 'http', path: '/' }
    }
    return next
}

/** Ports to offer when the component has none yet. HTTP-ish ports first, de-duplicated. */
export function portsFromDetection(hints: DetectionHints): number[] {
    const seen = new Set<number>()
    const out: number[] = []
    for (const port of hints.ports ?? []) {
        if (
            !Number.isInteger(port) ||
            port < 1 ||
            port > 65_535 ||
            seen.has(port)
        )
            continue
        seen.add(port)
        out.push(port)
    }
    return out
}

/** What to say after a detection, so the change is visible instead of silent. */
export function detectSummary(detected: DetectedBuilder): string {
    const hints = detected.config ?? {}
    const parts: string[] = []
    if (hints.framework !== undefined) parts.push(hints.framework)
    else if (hints.language !== undefined) parts.push(hints.language)
    if (hints.packageManager !== undefined)
        parts.push(`with ${hints.packageManager}`)
    const what = parts.length === 0 ? '' : ` (${parts.join(', ')})`
    const confidence = Math.round(detected.confidence * 100)
    return `Detected ${detected.name}${what} at ${String(confidence)}% confidence. Every field below stays editable.`
}
