import { describeRunner, type RunnerDecl } from './models/runner'

import type { ReleasePolicy } from './models/rules'

import type {
    GitConnectionStatus,
    GitProvider,
    GitProviderConnection,
} from '@deployer/bff-contracts/modules/previews'

/**
 * Where a component comes from, and how it becomes something that runs.
 *
 * Two questions that used to be one ("git repository or container image?"):
 *
 *   SOURCE   Where does the thing come from? A provider (GitHub, GitLab, Docker Hub, an ECR
 *            registry, an uploaded archive, a template, another service's image) plus where to
 *            look inside it (repository and branch, image and tag) and what starts a release.
 *   BUILDER  What turns that into an image? Only a source that yields CODE needs one. A source that
 *            already yields an IMAGE (any registry) has no builder: the image is pulled as it is.
 *
 * The chain is SOURCE → BUILD → IMAGE → RUN. Each link is its own declaration, so changing the
 * builder never touches the provider and moving a repository from GitHub to GitLab never touches
 * how it builds. Every component of a composite service has its own chain: the web app from a
 * repository, the database from a public image, the worker from the same repository with another
 * start command.
 *
 * Pure data and functions: the form edits it, the Build tab shows it, a spec checks it, and a
 * backend receives the same shape.
 */

// ── providers ────────────────────────────────────────────────────────────────

export type ProviderFamily =
    'git' | 'registry' | 'archive' | 'template' | 'platform'

export type ProviderValue =
    | 'github'
    | 'gitlab'
    | 'bitbucket'
    | 'gitea'
    | 'git-url'
    | 'docker-hub'
    | 'ghcr'
    | 'gitlab-registry'
    | 'quay'
    | 'ecr'
    | 'gar'
    | 'acr'
    | 'registry-url'
    | 'upload'
    | 'archive-url'
    | 'template'
    | 'service'

/** Which list of connected accounts a provider draws from. */
export type ConnectionKind =
    'github' | 'gitlab' | 'bitbucket' | 'gitea' | 'registry' | null

export interface ProviderKind {
    value: ProviderValue
    family: ProviderFamily
    label: string
    hint: string
    connection: ConnectionKind
    /** Registry types (from the registries list) that count as this provider's accounts. */
    registryTypes?: readonly string[]
    /** A private source cannot be read without a connection; a public registry image can. */
    connectionRequired: boolean
    /** The host an image reference starts with, for registries. */
    host: string | null
    /** `code` needs a builder; `image` is pulled as it is. */
    yields: 'code' | 'image'
}

export const PROVIDERS: readonly ProviderKind[] = [
    {
        value: 'github',
        family: 'git',
        label: 'GitHub',
        hint: 'A repository your GitHub app or token can read. Pushes start deployments.',
        connection: 'github',
        connectionRequired: true,
        host: 'github.com',
        yields: 'code',
    },
    {
        value: 'gitlab',
        family: 'git',
        label: 'GitLab',
        hint: 'A project on gitlab.com or your own GitLab.',
        connection: 'gitlab',
        connectionRequired: true,
        host: 'gitlab.com',
        yields: 'code',
    },
    {
        value: 'bitbucket',
        family: 'git',
        label: 'Bitbucket',
        hint: 'A Bitbucket Cloud repository, through a connected account.',
        connection: 'bitbucket',
        connectionRequired: true,
        host: 'bitbucket.org',
        yields: 'code',
    },
    {
        value: 'gitea',
        family: 'git',
        label: 'Gitea or Forgejo',
        hint: 'A self-hosted Gitea, Forgejo or Codeberg repository.',
        connection: 'gitea',
        connectionRequired: true,
        host: null,
        yields: 'code',
    },
    {
        value: 'git-url',
        family: 'git',
        label: 'Any git server',
        hint: 'A repository by URL, read with a deploy key or a token you paste.',
        connection: null,
        connectionRequired: false,
        host: null,
        yields: 'code',
    },
    {
        value: 'docker-hub',
        family: 'registry',
        label: 'Docker Hub',
        hint: 'A public or private image on Docker Hub.',
        connection: 'registry',
        registryTypes: ['dockerhub'],
        connectionRequired: false,
        host: 'docker.io',
        yields: 'image',
    },
    {
        value: 'ghcr',
        family: 'registry',
        label: 'GitHub Container Registry',
        hint: 'An image published to ghcr.io.',
        connection: 'registry',
        registryTypes: ['ghcr'],
        connectionRequired: false,
        host: 'ghcr.io',
        yields: 'image',
    },
    {
        value: 'gitlab-registry',
        family: 'registry',
        label: 'GitLab Container Registry',
        hint: 'An image in a GitLab project registry.',
        connection: 'registry',
        registryTypes: ['gitlab'],
        connectionRequired: false,
        host: 'registry.gitlab.com',
        yields: 'image',
    },
    {
        value: 'quay',
        family: 'registry',
        label: 'Quay',
        hint: 'An image on quay.io.',
        connection: 'registry',
        registryTypes: ['quay'],
        connectionRequired: false,
        host: 'quay.io',
        yields: 'image',
    },
    {
        value: 'ecr',
        family: 'registry',
        label: 'Amazon ECR',
        hint: 'An image in an AWS Elastic Container Registry.',
        connection: 'registry',
        registryTypes: ['custom'],
        connectionRequired: true,
        host: null,
        yields: 'image',
    },
    {
        value: 'gar',
        family: 'registry',
        label: 'Google Artifact Registry',
        hint: 'An image in Google Artifact Registry or gcr.io.',
        connection: 'registry',
        registryTypes: ['custom'],
        connectionRequired: true,
        host: null,
        yields: 'image',
    },
    {
        value: 'acr',
        family: 'registry',
        label: 'Azure Container Registry',
        hint: 'An image in an Azure container registry.',
        connection: 'registry',
        registryTypes: ['custom'],
        connectionRequired: true,
        host: null,
        yields: 'image',
    },
    {
        value: 'registry-url',
        family: 'registry',
        label: 'Private registry',
        hint: 'Any registry that speaks the Docker registry API.',
        connection: 'registry',
        registryTypes: ['custom'],
        connectionRequired: true,
        host: null,
        yields: 'image',
    },
    {
        value: 'upload',
        family: 'archive',
        label: 'Uploaded archive',
        hint: 'A .zip or .tar.gz of your project, uploaded now. No repository needed.',
        connection: null,
        connectionRequired: false,
        host: null,
        yields: 'code',
    },
    {
        value: 'archive-url',
        family: 'archive',
        label: 'Archive from a URL',
        hint: 'A tarball or zip downloaded at each deployment.',
        connection: null,
        connectionRequired: false,
        host: null,
        yields: 'code',
    },
    {
        value: 'template',
        family: 'template',
        label: 'Template',
        hint: 'Start from a platform template: its code and its settings.',
        connection: null,
        connectionRequired: false,
        host: null,
        yields: 'code',
    },
    {
        value: 'service',
        family: 'platform',
        label: 'Another service',
        hint: 'Run the image another service in this project builds. Deployments follow it.',
        connection: null,
        connectionRequired: false,
        host: null,
        yields: 'image',
    },
]

export const PROVIDER_FAMILY_LABEL: Record<ProviderFamily, string> = {
    git: 'Code from a git host',
    registry: 'A ready-made image',
    archive: 'Files you provide',
    template: 'A template',
    platform: 'From this platform',
}

export function providerKind(value: ProviderValue): ProviderKind {
    const fallback = PROVIDERS[0]
    if (fallback === undefined) throw new Error('No providers are defined')
    return PROVIDERS.find((entry) => entry.value === value) ?? fallback
}

export function providersOf(family: ProviderFamily): ProviderKind[] {
    return PROVIDERS.filter((entry) => entry.family === family)
}

// ── a connected account a source can use ─────────────────────────────────────

export interface SourceConnection {
    id: string
    kind: Exclude<ConnectionKind, null>
    name: string
    /** For a registry: its type and host. For Git: account login or API address. */
    detail: string
    registryType?: string
    active: boolean
    /** The mirrored legacy provider-app row id the runtime credential resolver keys on. */
    legacyAppId?: string | null
    /** The API base URL of a git connection, used to build a Gitea repository URL. */
    baseUrl?: string
    /** Why the last probe did not prove this connection usable, in provider-aware words. */
    refusal?: string | null
}

const GIT_PROVIDER_LABEL: Record<GitProvider, string> = {
    github: 'GitHub',
    gitlab: 'GitLab',
    bitbucket: 'Bitbucket',
    gitea: 'Gitea',
}

/** Provider-aware words for a connection that cannot run a provider read. */
export function gitConnectionRefusalLabel(
    status: GitConnectionStatus,
    provider: GitProvider
): string | null {
    const label = GIT_PROVIDER_LABEL[provider]
    switch (status) {
        case 'connected':
            return null
        case 'not_configured':
            return `${label} not connected`
        case 'unauthorized':
            return `${label} refused the credential`
        case 'error':
            return `${label} did not answer as configured`
    }
}

/**
 * Map one canonical unified git connection onto the source picker's account
 * vocabulary. Both the legacy GitHub/GitLab account endpoints and the unified
 * connection list feed this one shape, but the picker reads only the unified
 * list so there is one source of truth.
 */
export function sourceConnectionFromGit(
    connection: GitProviderConnection
): SourceConnection {
    const connectionRefusal = gitConnectionRefusalLabel(
        connection.status,
        connection.provider
    )
    const refusal =
        connectionRefusal ??
        (connection.isActive
            ? null
            : `${GIT_PROVIDER_LABEL[connection.provider]} connection is switched off`)
    return {
        id: connection.id,
        kind: connection.provider,
        name: connection.name,
        detail:
            connection.accountLogin ??
            connection.username ??
            connection.baseUrl,
        active: connection.isActive && refusal === null,
        legacyAppId: connection.legacyAppId,
        baseUrl: connection.baseUrl,
        refusal,
    }
}

/** The location a picked repository is stored as: `owner/name`, or a URL for Gitea. */
export function repositoryLocationFor(
    provider: ProviderValue,
    fullName: string,
    connection?: Pick<SourceConnection, 'baseUrl'> | null
): string {
    if (provider !== 'gitea') return fullName
    const base = connection?.baseUrl?.trim() ?? ''
    if (base === '') return fullName
    try {
        const parsed = new URL(base)
        const prefix = parsed.pathname.replace(/\/+$/, '')
        return `${parsed.origin}${prefix}/${fullName.replace(/^\/+/, '')}`
    } catch {
        return fullName
    }
}

/** The connected accounts that can serve this provider. */
export function connectionsFor(
    provider: ProviderValue,
    all: readonly SourceConnection[]
): SourceConnection[] {
    const kind = providerKind(provider)
    if (kind.connection === null) return []
    return all.filter((entry) => {
        if (entry.kind !== kind.connection) return false
        if (kind.connection !== 'registry') return true
        if (!(kind.registryTypes ?? []).includes(entry.registryType ?? ''))
            return false
        // A custom registry is one account for several providers; its host tells them apart.
        if (provider === 'ecr') return entry.detail.includes('.dkr.ecr.')
        if (provider === 'gar')
            return /(^|\.)(gcr\.io|pkg\.dev)$/.test(entry.detail)
        if (provider === 'acr') return entry.detail.endsWith('.azurecr.io')
        if (provider === 'registry-url')
            return !/\.dkr\.ecr\.|gcr\.io|pkg\.dev|\.azurecr\.io/.test(
                entry.detail
            )
        return true
    })
}

// ── the source ───────────────────────────────────────────────────────────────

export type RefType =
    'branch' | 'tag' | 'commit' | 'version' | 'digest' | 'pattern' | 'latest'

/** What starts a release. */
export type Trigger = 'push' | 'tag' | 'new-image' | 'upstream' | 'manual'

export const TRIGGERS: Record<Trigger, { label: string; hint: string }> = {
    push: {
        label: 'Every push to the branch',
        hint: 'The platform builds and deploys on each commit.',
    },
    tag: {
        label: 'Every new tag',
        hint: 'A deployment starts when a tag matching the pattern is pushed.',
    },
    'new-image': {
        label: 'When the tag gets a new image',
        hint: 'The platform watches the tag and deploys when its digest changes.',
    },
    upstream: {
        label: 'When the other service deploys',
        hint: 'Follows the service this one runs the image of.',
    },
    manual: {
        label: 'Only when I start it',
        hint: 'Nothing happens until you press Deploy.',
    },
}

export type TargetPlatform = 'auto' | 'linux/amd64' | 'linux/arm64'

export interface SourceDecl {
    provider: ProviderValue
    /** The connected account used to read it, or null for a public source or a pasted credential. */
    connectionId: string | null
    /**
     * Where to look inside the provider: `owner/repo`, a git URL, an image name without host or
     * tag, an archive URL, a template id, a service id.
     */
    location: string
    /** The registry host, when it is not implied by the provider (a private registry, ECR). */
    host: string
    refType: RefType
    ref: string
    /** For a monorepo: the folder the service lives in. */
    rootDirectory: string
    /** Globs; only a change under one of them starts a release. Empty means every change. */
    watchPaths: string[]
    submodules: boolean
    trigger: Trigger
    platform: TargetPlatform
    /** When a release starts, beyond the single `trigger`: rules, webhooks, scripts. */
    release?: ReleasePolicy
}

export function emptySource(provider: ProviderValue): SourceDecl {
    const kind = providerKind(provider)
    return {
        provider,
        connectionId: null,
        location: '',
        host: '',
        refType:
            kind.family === 'git'
                ? 'branch'
                : kind.family === 'registry'
                  ? 'version'
                  : 'latest',
        ref:
            kind.family === 'git'
                ? 'main'
                : kind.family === 'registry'
                  ? 'latest'
                  : '',
        rootDirectory: '',
        watchPaths: [],
        submodules: false,
        trigger:
            kind.family === 'git'
                ? 'push'
                : kind.family === 'registry'
                  ? 'manual'
                  : kind.family === 'platform'
                    ? 'upstream'
                    : 'manual',
        platform: 'auto',
    }
}

/**
 * Changing provider keeps what still means the same thing. Within a family the location and the
 * reference carry over (GitHub to GitLab keeps `acme/api` and `main`); across families nothing
 * does, because a repository path is not an image name. The connected account never carries over:
 * an account belongs to one provider.
 */
export function switchProvider(
    source: SourceDecl,
    provider: ProviderValue
): SourceDecl {
    const next = emptySource(provider)
    if (providerKind(provider).family !== providerKind(source.provider).family)
        return next
    return {
        ...next,
        location: source.location,
        refType: refTypesFor(provider).some(
            (entry) => entry.value === source.refType
        )
            ? source.refType
            : next.refType,
        ref: source.ref,
        rootDirectory: source.rootDirectory,
        watchPaths: source.watchPaths,
        submodules: source.submodules,
        trigger: triggersFor(provider).includes(source.trigger)
            ? source.trigger
            : next.trigger,
        platform: source.platform,
        ...(source.release === undefined ? {} : { release: source.release }),
    }
}

/** Reference kinds that make sense for a provider, in the order a form lists them. */
export function refTypesFor(
    provider: ProviderValue
): { value: RefType; label: string; hint: string }[] {
    const family = providerKind(provider).family
    if (family === 'git') {
        return [
            {
                value: 'branch',
                label: 'Branch',
                hint: 'Follows the newest commit of the branch.',
            },
            {
                value: 'tag',
                label: 'Tag',
                hint: 'Stays on one tag, such as v2.4.0.',
            },
            {
                value: 'commit',
                label: 'Commit',
                hint: 'Pinned to one commit. Nothing moves until you change it.',
            },
        ]
    }
    if (family === 'registry') {
        return [
            {
                value: 'version',
                label: 'Tag',
                hint: 'A tag such as 16-alpine or v2.4.0.',
            },
            {
                value: 'pattern',
                label: 'Newest tag matching',
                hint: 'A pattern like 2.* or v1.x; the newest match is used.',
            },
            {
                value: 'digest',
                label: 'Digest',
                hint: 'Pinned to the exact bytes: sha256:…. It can never change under you.',
            },
        ]
    }
    return []
}

export function triggersFor(provider: ProviderValue): Trigger[] {
    const family = providerKind(provider).family
    if (family === 'git') return ['push', 'tag', 'manual']
    if (family === 'registry') return ['new-image', 'manual']
    if (family === 'platform') return ['upstream', 'manual']
    return ['manual']
}

// ── image references ─────────────────────────────────────────────────────────

export interface ImageParts {
    host: string
    location: string
    refType: Extract<RefType, 'version' | 'digest'>
    ref: string
}

/** `ghcr.io/acme/api:2.1` → host, name, tag. No host means Docker Hub; no tag means `latest`. */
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

/** Which provider an image reference's host points at. */
export function providerFromHost(host: string): ProviderValue {
    if (host === '') return 'docker-hub'
    if (host === 'ghcr.io') return 'ghcr'
    if (host === 'quay.io') return 'quay'
    if (host === 'registry.gitlab.com') return 'gitlab-registry'
    if (host.includes('.dkr.ecr.')) return 'ecr'
    if (/(^|\.)(gcr\.io|pkg\.dev)$/.test(host)) return 'gar'
    if (host.endsWith('.azurecr.io')) return 'acr'
    return 'registry-url'
}

/** A whole source from one image reference, the way a preset or a pasted image arrives. */
export function sourceFromImage(reference: string): SourceDecl {
    const parts = splitImage(reference)
    const provider = providerFromHost(parts.host)
    return {
        ...emptySource(provider),
        location: parts.location,
        host: parts.host,
        refType: parts.refType,
        ref: parts.ref,
    }
}

/** The image a registry source pulls, or null when the source yields code. */
export function imageRefOf(source: SourceDecl): string | null {
    const kind = providerKind(source.provider)
    if (kind.family !== 'registry') return null
    if (source.location.trim() === '') return ''
    const host =
        source.host.trim() !== ''
            ? source.host.trim()
            : kind.host !== null && kind.host !== 'docker.io'
              ? kind.host
              : ''
    const name = `${host === '' ? '' : `${host}/`}${source.location.trim()}`
    if (source.refType === 'digest') return `${name}@${source.ref.trim()}`
    const ref = source.ref.trim() === '' ? 'latest' : source.ref.trim()
    // A name that already carries its tag must not get a second one (`nginx:alpine:latest` is not a
    // valid reference). The editor splits the tag out when it is typed; this guards other paths.
    const tagged = name.lastIndexOf(':') > name.lastIndexOf('/')
    if (tagged && ref === 'latest') return name
    return `${name}:${source.refType === 'pattern' ? ref : ref}`
}

// ── building ─────────────────────────────────────────────────────────────────

export type BuilderKind =
    | 'auto'
    | 'dockerfile'
    | 'nixpacks'
    | 'railpack'
    | 'buildpacks'
    | 'static'
    | 'compose'

export const BUILDER_KINDS: readonly {
    value: BuilderKind
    label: string
    hint: string
}[] = [
    {
        value: 'auto',
        label: 'Detect',
        hint: 'The platform looks for a Dockerfile, then a known framework, and picks the builder. You see its choice in the build log.',
    },
    {
        value: 'dockerfile',
        label: 'Dockerfile',
        hint: 'Builds the Dockerfile you wrote. Full control; you own the base image and its updates.',
    },
    {
        value: 'nixpacks',
        label: 'Nixpacks',
        hint: 'Reads your language and package files and builds an image without a Dockerfile.',
    },
    {
        value: 'railpack',
        label: 'Railpack',
        hint: 'The successor to Nixpacks: reads your language and package files, builds a smaller image, no Dockerfile.',
    },
    {
        value: 'buildpacks',
        label: 'Cloud Native Buildpacks',
        hint: 'Heroku-style builds from a builder image of your choice.',
    },
    {
        value: 'static',
        label: 'Static site',
        hint: 'Runs a build command, then serves a folder of files. No server code.',
    },
    {
        value: 'compose',
        label: 'Docker Compose',
        hint: 'Builds the services of a compose file. Use the compose import to split them.',
    },
]

export interface BuildArgDecl {
    key: string
    value: string
    secret: boolean
}

export interface BuildSecretDecl {
    /** The environment variable the build gets from the service's secrets. */
    name: string
    /** Fail the build when the secret is missing instead of passing an empty value. */
    required: boolean
}

export type BuildNetwork = 'default' | 'host' | 'none'

export type TrailingSlash = 'always' | 'never' | 'ignore'

export interface BuildDecl {
    builder: BuilderKind
    dockerfilePath: string
    /** For the compose builder: the file, relative to the component folder. */
    composeFile: string
    /** For the compose builder: which service of the file this component builds. */
    composeService: string
    /** The folder the build sees, relative to the root directory. */
    context: string
    /** A multi-stage Dockerfile's target stage. */
    target: string
    installCommand: string
    buildCommand: string
    outputDirectory: string
    /** For static sites: the document served when a path has no file. Empty uses index.html. */
    indexFile: string
    /** For static sites: the document served for a 404. Empty uses the SPA fallback. */
    errorPage: string
    /** For static sites: the toolchain image the build command runs in. Empty uses the platform's default. */
    buildImage: string
    /** For static sites: serve indexFile for unknown paths, so client-side routes reload. */
    spaFallback: boolean
    /** For static sites: canonical trailing slash. Ignore serves both forms. */
    trailingSlash: TrailingSlash
    /** For static sites: serve /about from /about.html. */
    cleanUrls: boolean
    /** For static sites: Cache-Control for HTML and files outside /assets/. Empty sends none. */
    cacheControlDefault: string
    /** For static sites: Cache-Control for /assets/. Empty keeps the immutable default. */
    cacheControlAssets: string
    /** For buildpacks. */
    builderImage: string
    /** For compose: the profiles activated for the stack. */
    composeProfiles: string[]
    /** For buildpacks: the image the built app runs on. Empty uses the builder's default. */
    runImage: string
    /** The architecture to build for. */
    platform: TargetPlatform
    /** The build container's network. */
    network: BuildNetwork
    /** Always pull the base images, even when a layer cache says they are current. */
    pull: boolean
    /** Mount the build agent's SSH socket, for private git dependencies. */
    ssh: boolean
    /** Images to use as a layer cache, in order. */
    cacheFrom: string[]
    /** Service secrets exposed to the build as files or environment, never as arguments. */
    secrets: BuildSecretDecl[]
    /** Where the build runs. */
    runsOn: 'shared' | 'dedicated'
    cache: boolean
    /** Build arguments and environment. A value may contain ${{ … }} variables. */
    args: BuildArgDecl[]
}

export const BUILD_PLACES: readonly {
    value: BuildDecl['runsOn']
    label: string
    hint: string
}[] = [
    {
        value: 'shared',
        label: 'The shared builder',
        hint: 'Fine for most services. Builds queue behind other projects at busy times.',
    },
    {
        value: 'dedicated',
        label: 'A dedicated builder',
        hint: 'A builder only your organization uses: no queue, and layer cache stays warm.',
    },
]

export function defaultBuild(staticSite = false): BuildDecl {
    return {
        builder: staticSite ? 'static' : 'auto',
        dockerfilePath: 'Dockerfile',
        composeFile: 'docker-compose.yml',
        composeService: '',
        context: '.',
        target: '',
        installCommand: '',
        buildCommand: '',
        outputDirectory: staticSite ? 'dist' : '',
        indexFile: staticSite ? 'index.html' : '',
        errorPage: '',
        buildImage: '',
        spaFallback: staticSite,
        trailingSlash: 'ignore',
        cleanUrls: false,
        cacheControlDefault: '',
        cacheControlAssets: '',
        builderImage: 'paketobuildpacks/builder-jammy-base',
        composeProfiles: [],
        runImage: '',
        platform: 'auto',
        network: 'default',
        pull: false,
        ssh: false,
        cacheFrom: [],
        secrets: [],
        runsOn: 'shared',
        cache: true,
        args: [],
    }
}

/** A build written by an older form still reads: every missing field falls back to the default. */
export function normalizeBuild(
    build: Partial<BuildDecl> | null | undefined,
    staticSite = false
): BuildDecl {
    const merged = { ...defaultBuild(staticSite), ...(build ?? {}) }
    return {
        ...merged,
        args: merged.args,
        secrets: merged.secrets,
        cacheFrom: merged.cacheFrom,
    }
}

/** Whether a source needs a builder at all. An image is pulled as it is. */
export function needsBuild(source: SourceDecl): boolean {
    return providerKind(source.provider).yields === 'code'
}

export type BuildField =
    | 'dockerfilePath'
    | 'composeFile'
    | 'composeService'
    | 'context'
    | 'target'
    | 'installCommand'
    | 'buildCommand'
    | 'outputDirectory'
    | 'spaFallback'
    | 'trailingSlash'
    | 'cleanUrls'
    | 'cacheControlDefault'
    | 'cacheControlAssets'
    | 'builderImage'
    | 'runImage'
    | 'args'
    | 'secrets'
    | 'platform'
    | 'network'
    | 'pull'
    | 'cacheFrom'
    | 'ssh'

const COMMON_BUILD_FIELDS: readonly BuildField[] = [
    'args',
    'secrets',
    'platform',
    'network',
    'pull',
    'cacheFrom',
    'ssh',
]

/** The fields each builder reads, so the form shows exactly those. */
export const BUILDER_FIELDS: Record<BuilderKind, readonly BuildField[]> = {
    auto: [],
    dockerfile: ['dockerfilePath', 'context', 'target', ...COMMON_BUILD_FIELDS],
    nixpacks: ['installCommand', 'buildCommand', ...COMMON_BUILD_FIELDS],
    railpack: ['installCommand', 'buildCommand', ...COMMON_BUILD_FIELDS],
    buildpacks: ['builderImage', 'runImage', ...COMMON_BUILD_FIELDS],
    static: [
        'installCommand',
        'buildCommand',
        'outputDirectory',
        'spaFallback',
        'trailingSlash',
        'cleanUrls',
        'cacheControlDefault',
        'cacheControlAssets',
        'platform',
    ],
    compose: ['composeFile', 'composeService', ...COMMON_BUILD_FIELDS],
}

// ── checking ─────────────────────────────────────────────────────────────────

const GIT_URL = /^(https?:\/\/|git@|ssh:\/\/|git:\/\/|git\+ssh:\/\/)\S+$/
const OWNER_REPO = /^[\w.-]+(\/[\w.-]+)+$/
const REGISTRY_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?$/
const BRANCH_NAME = /^[A-Za-z0-9._/-]+$/

export function sourceProblems(
    source: SourceDecl,
    connections: readonly SourceConnection[],
    who = 'The source'
): string[] {
    const kind = providerKind(source.provider)
    const problems: string[] = []
    const location = source.location.trim()
    if (kind.family === 'git') {
        const url = source.provider === 'git-url' || source.provider === 'gitea'
        if (location === '')
            problems.push(
                `${who} needs ${url ? 'the repository URL' : 'a repository, like acme/api'}.`
            )
        else if (url && !GIT_URL.test(location))
            problems.push(
                `${who}: the repository URL should start with https://, git@ or ssh://.`
            )
        else if (!url) {
            const segments = location
                .split('/')
                .filter((segment) => segment !== '')
            if (location.includes('..'))
                problems.push(`${who}: the repository path cannot contain ...`)
            else if (!OWNER_REPO.test(location))
                problems.push(
                    `${who}: write the repository as owner/name, like acme/api.`
                )
            else if (
                (source.provider === 'github' ||
                    source.provider === 'bitbucket') &&
                segments.length !== 2
            )
                problems.push(
                    `${who}: ${providerKind(source.provider).label} repositories are exactly owner/name.`
                )
        }
        if (source.ref.trim() === '')
            problems.push(`${who} needs a ${source.refType}.`)
        else if (
            source.refType === 'branch' &&
            (!BRANCH_NAME.test(source.ref.trim()) ||
                source.ref.trim().includes('..'))
        )
            problems.push(
                `${who}: a branch is letters, digits, dots, dashes, underscores and slashes, without ...`
            )
        else if (
            source.refType === 'commit' &&
            !/^[0-9a-f]{7,64}$/i.test(source.ref.trim())
        )
            problems.push(`${who}: a commit is 7 to 64 hexadecimal characters.`)
        else if (source.refType === 'tag' && /\s/.test(source.ref.trim()))
            problems.push(`${who}: a tag has no spaces.`)
    }
    if (kind.family === 'registry') {
        if (location === '')
            problems.push(`${who} needs an image name, like acme/api.`)
        else if (/\s/.test(location) || /[A-Z]/.test(location))
            problems.push(`${who}: an image name is lowercase with no spaces.`)
        else if (location.startsWith('/') || location.endsWith('/'))
            problems.push(
                `${who}: an image name does not start or end with a slash.`
            )
        const host = source.host.trim()
        if (host !== '') {
            if (/^[a-z]+:\/\//i.test(host))
                problems.push(
                    `${who}: the registry host has no scheme; write registry.example.com.`
                )
            else if (host.endsWith('/'))
                problems.push(
                    `${who}: the registry host has no trailing slash.`
                )
            else if (!REGISTRY_HOST.test(host))
                problems.push(
                    `${who}: the registry host is lowercase, like registry.example.com or localhost:5000.`
                )
        }
        if (kind.host === null && host === '')
            problems.push(
                `${who} needs the registry host, like registry.example.com.`
            )
        if (
            source.refType === 'digest' &&
            !/^sha(256|512):[0-9a-f]{64,128}$/i.test(source.ref.trim())
        )
            problems.push(
                `${who}: a digest looks like sha256: followed by 64 hexadecimal characters (or sha512: with 128).`
            )
        if (source.refType !== 'digest' && source.ref.trim() === '')
            problems.push(`${who} needs a tag.`)
    }
    if (
        source.provider === 'archive-url' &&
        !/^https?:\/\/\S+\.(zip|tar|tgz|tar\.gz)(\?\S*)?$/i.test(location)
    )
        problems.push(`${who} needs the address of a .zip or .tar.gz file.`)
    if (source.provider === 'upload') {
        if (location === '')
            problems.push(`${who} needs an archive. Choose a file to upload.`)
        else if (!/\.(zip|tar|tgz|gz)$/i.test(location))
            problems.push(`${who}: the archive is a .zip or .tar.gz file.`)
    }
    if (source.provider === 'template' && location === '')
        problems.push(`${who} needs a template.`)
    if (source.provider === 'service' && location === '')
        problems.push(`${who} needs the service whose image it runs.`)
    if (kind.connectionRequired && source.connectionId === null) {
        const available = connectionsFor(source.provider, connections)
        problems.push(
            available.length === 0
                ? `${who} needs a connected ${kind.label} account. Connect one in Settings, then come back.`
                : `${who} needs a ${kind.label} account chosen.`
        )
    }
    const chosenConnection =
        source.connectionId === null
            ? undefined
            : connections.find((entry) => entry.id === source.connectionId)
    if (source.connectionId !== null && chosenConnection === undefined)
        problems.push(`${who}: the connected account no longer exists.`)
    if (chosenConnection !== undefined && !chosenConnection.active)
        problems.push(
            `${who}: ${chosenConnection.refusal ?? `${kind.label} connection is not working`}. Probe it again or choose another account.`
        )
    const registryAccount = connections.find(
        (entry) => entry.id === source.connectionId && entry.kind === 'registry'
    )
    if (
        registryAccount !== undefined &&
        registryAccount.detail.trim() !== '' &&
        source.host.trim() !== '' &&
        source.host.trim() !== registryAccount.detail.trim()
    ) {
        problems.push(
            `${who}: the registry host is ${registryAccount.detail.trim()}, the host the chosen account authenticates to.`
        )
    }
    return problems
}

export function buildProblems(
    build: BuildDecl,
    source: SourceDecl,
    who = 'The build'
): string[] {
    if (!needsBuild(source)) return []
    const problems: string[] = []
    const fields = BUILDER_FIELDS[build.builder]
    if (fields.includes('dockerfilePath') && build.dockerfilePath.trim() === '')
        problems.push(`${who} needs the Dockerfile path.`)
    if (fields.includes('composeFile') && build.composeFile.trim() === '')
        problems.push(`${who} needs the compose file.`)
    if (
        fields.includes('outputDirectory') &&
        build.outputDirectory.trim() === ''
    )
        problems.push(`${who} needs the folder the site is built into.`)
    if (fields.includes('builderImage') && build.builderImage.trim() === '')
        problems.push(`${who} needs a buildpack builder image.`)
    if (fields.includes('target') && /\s/.test(build.target.trim()))
        problems.push(`${who}: a target stage has no spaces.`)
    const usedArgs = build.args.filter(
        (arg) => arg.key.trim() !== '' || arg.value.trim() !== '' || arg.secret
    )
    if (
        usedArgs.some(
            (arg) =>
                arg.key.trim() === '' ||
                !/^[A-Za-z_][A-Za-z0-9_]*$/.test(arg.key.trim())
        )
    )
        problems.push(
            `${who}: a build argument name is letters, digits and underscores, not starting with a digit.`
        )
    const keys = usedArgs.map((arg) => arg.key.trim().toUpperCase())
    if (new Set(keys).size !== keys.length)
        problems.push(`${who} has two build arguments with the same name.`)
    if (
        build.secrets.some(
            (secret) =>
                secret.name.trim() === '' ||
                !/^[A-Za-z_][A-Za-z0-9_]*$/.test(secret.name.trim())
        )
    )
        problems.push(
            `${who}: a service secret name is letters, digits and underscores, not starting with a digit.`
        )
    const secretNames = build.secrets.map((secret) =>
        secret.name.trim().toUpperCase()
    )
    if (new Set(secretNames).size !== secretNames.length)
        problems.push(`${who} has two service secrets with the same name.`)
    if (secretNames.some((name) => keys.includes(name)))
        problems.push(
            `${who}: a name is both a build argument and a service secret.`
        )
    if (
        build.cacheFrom.some(
            (image) =>
                image.trim() === '' || /\s/.test(image) || /[A-Z]/.test(image)
        )
    )
        problems.push(
            `${who}: a cache image is a lowercase image reference without spaces.`
        )
    return problems
}

// ── words ────────────────────────────────────────────────────────────────────

/** "acme/api @ main on GitHub", "postgres:16-alpine from Docker Hub". */
export function describeSource(source: SourceDecl): string {
    const kind = providerKind(source.provider)
    if (kind.family === 'registry')
        return `${imageRefOf(source) ?? ''} from ${kind.label}`
    if (kind.family === 'git')
        return `${source.location.trim() === '' ? 'No repository yet' : source.location.trim()} @ ${source.ref.trim() === '' ? '…' : source.ref.trim()} on ${kind.label}`
    if (source.provider === 'upload')
        return source.location.trim() === ''
            ? 'No archive yet'
            : `${source.location.trim()} (uploaded)`
    if (source.provider === 'archive-url')
        return source.location.trim() === ''
            ? 'No address yet'
            : source.location.trim()
    if (source.provider === 'template')
        return `Template ${source.location.trim() === '' ? '…' : source.location.trim()}`
    return `The image of ${source.location.trim() === '' ? 'another service' : source.location.trim()}`
}

export function describeBuilder(build: BuildDecl, source: SourceDecl): string {
    if (!needsBuild(source))
        return 'Nothing to build: the image is pulled as it is.'
    const label =
        BUILDER_KINDS.find((entry) => entry.value === build.builder)?.label ??
        build.builder
    return `${label} on ${build.runsOn === 'dedicated' ? 'a dedicated builder' : 'the shared builder'}${build.cache ? ', with layer cache' : ', without cache'}`
}

export interface PipelineStep {
    id: 'source' | 'build' | 'image' | 'run'
    title: string
    detail: string
    /** The step does not exist for this source (no build for an image). */
    skipped: boolean
}

/**
 * The chain a release goes through, in words, for the form's summary and the Build tab:
 * provider, builder, image, runner. `runs` is how many copies; `runner` is how they are executed.
 */
export function pipeline(
    source: SourceDecl,
    build: BuildDecl,
    runs: string,
    runner?: RunnerDecl
): PipelineStep[] {
    const builds = needsBuild(source)
    return [
        {
            id: 'source',
            title: 'Provider',
            detail: describeSource(source),
            skipped: false,
        },
        {
            id: 'build',
            title: 'Builder',
            detail: describeBuilder(build, source),
            skipped: !builds,
        },
        {
            id: 'image',
            title: 'Image',
            detail: builds
                ? 'Stored by the platform, one per deployment.'
                : (imageRefOf(source) ?? ''),
            skipped: false,
        },
        {
            id: 'run',
            title: 'Runner',
            detail:
                runner === undefined
                    ? runs
                    : `${describeRunner(runner)}. ${runs}`,
            skipped: false,
        },
    ]
}

export function describeTrigger(source: SourceDecl): string {
    const release = source.release
    if (release !== undefined) {
        if (release.mode === 'push') {
            const branch = release.branch.trim()
            const watch =
                source.watchPaths.length > 0
                    ? `, only for changes in ${source.watchPaths.join(', ')}`
                    : ''
            return `${TRIGGERS.push.label}${branch === '' ? '' : ` (${branch})`}${watch}`
        }
        if (release.mode === 'tag') {
            return `Every tag matching ${release.tag.trim() === '' ? 'any pattern' : release.tag.trim()}`
        }
        if (release.mode === 'image') return `When the tag gets a new image`
        if (release.mode === 'rules')
            return `When one of ${String(release.rules.filter((rule) => rule.enabled).length)} release rules matches`
        if (release.mode === 'webhook')
            return `When a webhook calls in (${String(release.webhooks.length)})`
        if (release.mode === 'schedule')
            return `On the schedule ${release.schedule.trim()} (${release.timezone})`
        return TRIGGERS.manual.label
    }
    const base = TRIGGERS[source.trigger].label
    if (source.trigger === 'push' && source.watchPaths.length > 0)
        return `${base}, only for changes in ${source.watchPaths.join(', ')}`
    return base
}

// ── what the platform API understands today ──────────────────────────────────

export type GitServiceProvider = 'github' | 'gitlab' | 'bitbucket' | 'gitea'

export interface ApiSource {
    source: 'git' | 'image'
    repositoryUrl?: string
    branch?: string
    /** Which git provider owns the repository; absent for a generic git URL. */
    provider?: GitServiceProvider
    image?: string
    /** False when the API cannot hold this provider yet: the row is created as a placeholder and the model keeps the truth. */
    native: boolean
}

const GIT_HOSTS: Partial<Record<ProviderValue, string>> = {
    github: 'https://github.com/',
    gitlab: 'https://gitlab.com/',
    bitbucket: 'https://bitbucket.org/',
}

/** The part of the source the project API stores: a git repository or an image. Everything richer lives in the topology. */
export function apiSourceOf(
    source: SourceDecl,
    serviceName: string
): ApiSource {
    const kind = providerKind(source.provider)
    // Nothing chosen yet (a service added by name only): a placeholder row, finished on the service page.
    if (source.location.trim() === '')
        return {
            source: 'image',
            image: `${serviceName}:pending`,
            native: false,
        }
    if (kind.family === 'git') {
        const base = GIT_HOSTS[source.provider]
        const url =
            base !== undefined
                ? `${base}${source.location.trim()}`
                : source.location.trim()
        const provider =
            source.provider === 'github' ||
            source.provider === 'gitlab' ||
            source.provider === 'bitbucket' ||
            source.provider === 'gitea'
                ? source.provider
                : undefined
        return {
            source: 'git',
            repositoryUrl: url,
            ...(provider === undefined ? {} : { provider }),
            ...(source.refType === 'branch' && source.ref.trim() !== ''
                ? { branch: source.ref.trim() }
                : {}),
            native: true,
        }
    }
    if (kind.family === 'registry')
        return {
            source: 'image',
            image: imageRefOf(source) ?? '',
            native: true,
        }
    return { source: 'image', image: `${serviceName}:pending`, native: false }
}
