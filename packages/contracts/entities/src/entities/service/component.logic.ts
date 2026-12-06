import {
    componentBuildSchema,
    componentPlacementSchema,
    componentRolloutSchema,
    componentRunnerSchema,
    componentSourceSchema,
    type ComponentInput,
    type ComponentPrimitive,
    type ComponentProvider,
    type ComponentReleaseAction,
    type ComponentRefType,
    type ComponentSource,
    type ComponentTrigger,
} from './component.schema'

/**
 * Pure logic over the component shapes. Mirrors the dashboard's `source/model.ts` and
 * `source/release-plan.ts` so that what the form shows is what the platform does.
 */

// ── providers ────────────────────────────────────────────────────────────────

export type ProviderFamily =
    'git' | 'registry' | 'archive' | 'template' | 'platform'

const FAMILY: Record<ComponentProvider, ProviderFamily> = {
    github: 'git',
    gitlab: 'git',
    bitbucket: 'git',
    gitea: 'git',
    'git-url': 'git',
    'docker-hub': 'registry',
    ghcr: 'registry',
    'gitlab-registry': 'registry',
    quay: 'registry',
    ecr: 'registry',
    gar: 'registry',
    acr: 'registry',
    'registry-url': 'registry',
    upload: 'archive',
    'archive-url': 'archive',
    template: 'template',
    service: 'platform',
}

export function componentProviderFamily(
    provider: ComponentProvider
): ProviderFamily {
    return FAMILY[provider]
}

/** A source that yields an image is pulled as it is; the rest yield code and need a builder. */
export function componentNeedsBuild(
    source: Pick<ComponentSource, 'provider'>
): boolean {
    const family = FAMILY[source.provider]
    return family === 'git' || family === 'archive' || family === 'template'
}

const GIT_BASE: Partial<Record<ComponentProvider, string>> = {
    github: 'https://github.com/',
    gitlab: 'https://gitlab.com/',
    bitbucket: 'https://bitbucket.org/',
}

/** The registry host a provider implies, `''` for Docker Hub and for providers that need one typed. */
const REGISTRY_HOST: Partial<Record<ComponentProvider, string>> = {
    'docker-hub': '',
    ghcr: 'ghcr.io',
    'gitlab-registry': 'registry.gitlab.com',
    quay: 'quay.io',
}

export interface ImageParts {
    host: string
    location: string
    refType: Extract<ComponentRefType, 'version' | 'digest'>
    ref: string
}

/** `ghcr.io/acme/api:2.1` becomes host, name and tag. No host means Docker Hub; no tag means `latest`. */
export function splitImage(reference: string): ImageParts {
    let rest = reference.trim()
    let refType: ImageParts['refType'] = 'version'
    let ref = 'latest'
    const digest = rest.indexOf('@')
    if (digest >= 0) {
        refType = 'digest'
        ref = rest.slice(digest + 1)
        rest = rest.slice(0, digest)
    }
    const firstSlash = rest.indexOf('/')
    let host = ''
    if (firstSlash > 0) {
        const head = rest.slice(0, firstSlash)
        if (head.includes('.') || head.includes(':') || head === 'localhost') {
            host = head
            rest = rest.slice(firstSlash + 1)
        }
    }
    const colon = rest.lastIndexOf(':')
    if (refType === 'version' && colon > rest.lastIndexOf('/')) {
        ref = rest.slice(colon + 1)
        rest = rest.slice(0, colon)
    }
    return {
        host:
            host === 'docker.io' || host === 'registry-1.docker.io' ? '' : host,
        location: rest,
        refType,
        ref,
    }
}

/** Which provider an image reference's host points at (the dashboard's `providerFromHost`). */
export function providerFromHost(host: string): ComponentProvider {
    if (host === '') return 'docker-hub'
    if (host === 'ghcr.io') return 'ghcr'
    if (host === 'quay.io') return 'quay'
    if (host === 'registry.gitlab.com') return 'gitlab-registry'
    if (host.includes('.dkr.ecr.')) return 'ecr'
    if (/(^|\.)(gcr\.io|pkg\.dev)$/.test(host)) return 'gar'
    if (host.endsWith(".azurecr.io")) return 'acr'
    return 'registry-url'
}

export function triggersFor(provider: ComponentProvider): ComponentTrigger[] {
    switch (FAMILY[provider]) {
        case 'git':
            return ['push', 'tag', 'manual']
        case 'registry':
            return ['new-image', 'manual']
        case 'platform':
            return ['upstream', 'manual']
        default:
            return ['manual']
    }
}

export function emptyComponentSource(
    provider: ComponentProvider
): ComponentSource {
    const family = FAMILY[provider]
    return componentSourceSchema.parse({
        provider,
        refType:
            family === 'git'
                ? 'branch'
                : family === 'registry'
                  ? 'version'
                  : 'latest',
        ref: family === 'git' ? 'main' : family === 'registry' ? 'latest' : '',
        trigger:
            family === 'git'
                ? 'push'
                : family === 'platform'
                  ? 'upstream'
                  : 'manual',
    })
}

/** A whole source from one image reference. */
export function sourceFromImage(reference: string): ComponentSource {
    const parts = splitImage(reference)
    return {
        ...emptyComponentSource(providerFromHost(parts.host)),
        location: parts.location,
        host: parts.host,
        refType: parts.refType,
        ref: parts.ref,
    }
}

/** The image a registry source pulls, `null` when the source yields code. */
export function componentImageRef(source: ComponentSource): string | null {
    if (FAMILY[source.provider] !== 'registry') return null
    const location = source.location.trim()
    if (location === '') return ''
    const implied = REGISTRY_HOST[source.provider] ?? ''
    const host = source.host.trim() !== '' ? source.host.trim() : implied
    const name = `${host === '' ? '' : `${host}/`}${location}`
    const ref = source.ref.trim()
    if (source.refType === 'digest') return `${name}@${ref}`
    return `${name}:${ref === '' ? 'latest' : ref}`
}

/** The repository URL of a git source, the form the existing deploy path reads. */
export function componentRepositoryUrl(source: ComponentSource): string | null {
    if (FAMILY[source.provider] !== 'git') return null
    const base = GIT_BASE[source.provider]
    return base === undefined
        ? source.location.trim()
        : `${base}${source.location.trim()}`
}

// ── migration of the legacy source ───────────────────────────────────────────

export interface LegacyServiceSource {
    name: string
    type?: string | null
    providerId: string
    providerConfig?: Record<string, unknown> | null
    builderId?: string | null
    builderConfig?: Record<string, unknown> | null
    port?: number | null
    replicas?: number | null
    healthCheckPath?: string | null
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** `https://github.com/acme/api.git` to `github`, `acme/api`. Anything else is a generic git URL. */
export function splitRepositoryUrl(url: string): {
    provider: ComponentProvider
    location: string
} {
    const trimmed = url.trim()
    for (const [provider, base] of Object.entries(GIT_BASE) as [
        ComponentProvider,
        string,
    ][]) {
        if (trimmed.startsWith(base)) {
            return {
                provider,
                location: trimmed
                    .slice(base.length)
                    .replace(/\.git$/, '')
                    .replace(/\/$/, ''),
            }
        }
    }
    return { provider: 'git-url', location: trimmed }
}

/**
 * The one component every existing service gets: its current git or image source, with the
 * provider inferred from the image host. The SQL migration does the same thing in bulk; this is
 * the reference the spec checks it against and what a create-without-components uses.
 */
export function componentFromLegacyService(
    service: LegacyServiceSource
): ComponentInput {
    const config = service.providerConfig ?? {}
    const image = str(config.image)
    const sourceUrl = str(config.sourceUrl)
    const isImage =
        service.providerId === 'container-registry' ||
        service.providerId === 'artifact-bundle' ||
        (image !== '' && sourceUrl === '')
    let source: ComponentSource
    if (isImage) {
        source = { ...sourceFromImage(image), watchPaths: [] }
    } else {
        const split = splitRepositoryUrl(sourceUrl)
        const provider =
            service.providerId === 'github' ||
            service.providerId === 'gitlab' ||
            service.providerId === 'gitea' ||
            service.providerId === 'bitbucket'
                ? (service.providerId as ComponentProvider)
                : split.provider
        source = {
            ...emptyComponentSource(provider),
            location: provider === split.provider ? split.location : sourceUrl,
            ref: str(config.branch) || 'main',
            rootDirectory:
                str(config.rootPath) === '.' ? '' : str(config.rootPath),
            watchPaths: Array.isArray(config.watchPaths)
                ? (config.watchPaths as string[])
                : [],
            connectionId: null,
            credentialRef: str(config.authSecretRef) || null,
        }
    }
    const kind =
        service.type === 'worker'
            ? 'worker'
            : service.type === 'database'
              ? 'database'
              : 'webapp'
    const stateful = kind === 'database'
    const build = componentNeedsBuild(source)
        ? componentBuildSchema.parse({
              builder: legacyBuilder(service.builderId),
              dockerfilePath: str(config.dockerfilePath) || 'Dockerfile',
              context: str(config.buildContext) || '.',
          })
        : null
    return {
        name: 'main',
        primitive: kind,
        source,
        build,
        runner: componentRunnerSchema.parse({
            kind: 'service',
            graceSeconds: stateful ? 60 : 30,
            health:
                kind === 'worker' ||
                kind === 'database' ||
                !service.healthCheckPath
                    ? { type: 'none' }
                    : { type: 'http', path: service.healthCheckPath },
        }),
        placement: componentPlacementSchema.parse({
            mode: stateful ? 'stateful' : 'replicated',
            replicas: service.replicas ?? 1,
        }),
        rollout: componentRolloutSchema.parse({}),
        config: {},
        ports:
            service.port === null || service.port === undefined
                ? []
                : [
                      {
                          name: 'main',
                          number: service.port,
                          protocol: 'http',
                          exposure: kind === 'webapp' ? 'public' : 'service',
                          publishedAs: null,
                      },
                  ],
        composeService: null,
    }
}

function legacyBuilder(
    builderId: string | null | undefined
): 'auto' | 'compose' {
    return builderId === 'compose' || builderId === 'orchestrator'
        ? 'compose'
        : 'auto'
}

// ── checking ─────────────────────────────────────────────────────────────────

const OWNER_REPO = /^[\w.-]+(\/[\w.-]+)+$/
const GIT_URL = /^(https?:\/\/|git@|ssh:\/\/)\S+$/

/** What makes a source unusable. Server-side twin of the dashboard's `sourceProblems`. */
export function componentSourceProblems(
    source: ComponentSource,
    who = 'The source'
): string[] {
    const problems: string[] = []
    const location = source.location.trim()
    const family = FAMILY[source.provider]
    if (family === 'git') {
        const url = source.provider === 'git-url' || source.provider === 'gitea'
        if (location === '')
            problems.push(
                `${who} needs ${url ? 'the repository URL' : 'a repository, like acme/api'}.`
            )
        else if (url && !GIT_URL.test(location))
            problems.push(
                `${who}: the repository URL should start with https:// or git@.`
            )
        else if (!url && !OWNER_REPO.test(location))
            problems.push(`${who}: write the repository as owner/name.`)
        if (source.ref.trim() === '')
            problems.push(`${who} needs a ${source.refType}.`)
        if (
            source.refType === 'commit' &&
            !/^[0-9a-f]{7,40}$/i.test(source.ref.trim())
        )
            problems.push(`${who}: a commit is 7 to 40 hexadecimal characters.`)
    }
    if (family === 'registry') {
        if (location === '') problems.push(`${who} needs an image name.`)
        else if (/\s/.test(location) || /[A-Z]/.test(location))
            problems.push(`${who}: an image name is lowercase with no spaces.`)
        if (
            source.refType === 'digest' &&
            !/^sha256:[0-9a-f]{64}$/.test(source.ref.trim())
        )
            problems.push(
                `${who}: a digest is sha256: followed by 64 hexadecimal characters.`
            )
        if (source.refType !== 'digest' && source.ref.trim() === '')
            problems.push(`${who} needs a tag.`)
        if (
            REGISTRY_HOST[source.provider] === undefined &&
            source.host.trim() === ''
        )
            problems.push(`${who} needs the registry host.`)
    }
    if (
        source.provider === 'archive-url' &&
        !/^https?:\/\/\S+\.(zip|tar|tgz|tar\.gz)(\?\S*)?$/i.test(location)
    )
        problems.push(`${who} needs the address of a .zip or .tar.gz file.`)
    if (source.provider === 'upload' && location === '')
        problems.push(`${who} needs an uploaded archive.`)
    if (source.provider === 'template' && location === '')
        problems.push(`${who} needs a template.`)
    if (source.provider === 'service' && location === '')
        problems.push(`${who} needs the service whose image it runs.`)
    if (!triggersFor(source.provider).includes(source.trigger))
        problems.push(
            `${who}: the trigger "${source.trigger}" does not apply to ${source.provider}.`
        )
    return problems
}

/** All problems of a component draft, so a write is refused with the reasons. */
export function componentProblems(component: ComponentInput): string[] {
    const problems = componentSourceProblems(
        component.source,
        `Component ${component.name}`
    )
    const needs = componentNeedsBuild(component.source)
    if (needs && component.build === null)
        problems.push(
            `Component ${component.name} builds from code and needs a build.`
        )
    if (!needs && component.build !== null && component.build !== undefined)
        problems.push(
            `Component ${component.name} pulls an image and has no build.`
        )
    const runner = component.runner
    if (
        (runner.kind === 'schedule' || runner.kind === 'job') &&
        runner.command.trim() === '' &&
        runner.entrypoint.trim() === ''
    )
        problems.push(`Component ${component.name} needs the command it runs.`)
    if (
        runner.kind === 'schedule' &&
        (component.config.schedule ?? '').trim() === ''
    )
        problems.push(`Component ${component.name} needs a schedule.`)
    const ports = component.ports.map((port) => port.name)
    if (new Set(ports).size !== ports.length)
        problems.push(
            `Component ${component.name} has two ports with the same name.`
        )
    return problems
}

// ── release plan ─────────────────────────────────────────────────────────────

const RANK: Record<ComponentPrimitive, number> = {
    job: 0,
    database: 1,
    cache: 1,
    queue: 1,
    'object-storage': 1,
    search: 1,
    tool: 2,
    worker: 3,
    cron: 4,
    function: 5,
    api: 6,
    webapp: 7,
    'static-site': 7,
    gateway: 8,
    proxy: 8,
}

export function componentReleaseRank(primitive: ComponentPrimitive): number {
    return RANK[primitive]
}

export interface PlannableComponent {
    id: string
    name: string
    primitive: ComponentPrimitive
    source: ComponentSource
    placement: { mode: string }
    config: Record<string, string>
}

export interface PlannedStep {
    componentId: string
    name: string
    primitive: ComponentPrimitive
    rank: number
    action: ComponentReleaseAction
    text: string
}

function stepFor(
    component: PlannableComponent
): Pick<PlannedStep, 'action' | 'text'> {
    const { source } = component
    if (component.primitive === 'cron')
        return {
            action: 'schedule',
            text: 'Updates the schedule and the command. It runs next when it is due.',
        }
    if (component.primitive === 'job') {
        return component.config.trigger === 'manual'
            ? {
                  action: 'leave',
                  text: 'Not run by a release. Start it yourself when you need it.',
              }
            : {
                  action: 'run-first',
                  text: 'Runs before the others. If it fails, the release stops and nothing else changes.',
              }
    }
    const stateful = component.placement.mode === 'stateful'
    const family = FAMILY[source.provider]
    if (family === 'platform')
        return {
            action: 'follow',
            text: 'Follows the service it runs the image of; it changes when that one releases.',
        }
    if (family === 'registry') {
        const image = componentImageRef(source) ?? ''
        const floating =
            source.refType === 'pattern' ||
            (source.refType === 'version' && source.ref === 'latest')
        if (!floating)
            return {
                action: 'leave',
                text: `Left as it is: pinned to ${source.ref}. Change the tag to update it.`,
            }
        return {
            action: 'pull',
            text: `Pulls the newest ${image}${stateful ? ' and restarts it. Its data stays on its volume.' : ' and replaces the running copies.'}`,
        }
    }
    const pinned = source.refType === 'commit' || source.refType === 'tag'
    return {
        action: 'build',
        text: pinned
            ? `Builds ${source.ref} (pinned) and replaces the running copies.`
            : `Builds the latest commit of ${source.ref} and replaces the running copies.`,
    }
}

/** Jobs first, data next, then tools, workers, schedules, functions, apps, edge. Ties keep their order. */
export function planComponentRelease(
    components: readonly PlannableComponent[]
): PlannedStep[] {
    return components
        .map((component, index) => ({ component, index }))
        .sort(
            (a, b) =>
                RANK[a.component.primitive] - RANK[b.component.primitive] ||
                a.index - b.index
        )
        .map(({ component }) => ({
            componentId: component.id,
            name: component.name,
            primitive: component.primitive,
            rank: RANK[component.primitive],
            ...stepFor(component),
        }))
}

export interface RollbackTarget {
    componentId: string
    /** The image the component ran before the release being undone, or null if it had none. */
    previousImage: string | null
    /** The image the release put on it. */
    image: string | null
}

/**
 * One rollback for the whole service: every component that the release changed goes back to the
 * image it had, in REVERSE release order (apps first, data last), so nothing is left pointing at a
 * schema its data store no longer has. A component the release left alone is not touched.
 */
export function planServiceRollback(
    steps: readonly {
        componentId: string
        rank: number
        status: string
        image: string | null
        previousImage: string | null
    }[]
): RollbackTarget[] {
    return [...steps]
        .filter(
            (step) =>
                (step.status === 'succeeded' ||
                    step.status === 'failed' ||
                    step.status === 'running') &&
                step.image !== step.previousImage
        )
        .sort((a, b) => b.rank - a.rank)
        .map((step) => ({
            componentId: step.componentId,
            previousImage: step.previousImage,
            image: step.image,
        }))
}
