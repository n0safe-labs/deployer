'use client'

import {
    Box,
    Database,
    FileText,
    Layers,
    LayoutTemplate,
    MoreHorizontal,
} from 'lucide-react'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'

import {
    Button,
    Checkbox,
    cn,
    Field,
    InlineAlert,
    SegmentedControl,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import {
    useConnectionBranches,
    useConnectionRepositories,
} from '@/domains/previews/git-connections/hooks'
import {
    bestDetection,
    messageOf,
    splitRepository,
} from '@/domains/source/models/detect'
import { useSourceConnections } from '@/domains/source/hooks'
import {
    defaultBuild,
    emptySource,
    providerKind,
    sourceFromImage,
    type SourceConnection,
} from '@/domains/source/model'
import { useTemplates } from '@/domains/templates/hooks'
import type { TemplateEntry, TemplateService } from '@/domains/templates/model'
import { AppLink } from '@/lib/nav/app-link'
import { SettingsIntegrations } from '@/routes'
import { orpcClient } from '@/lib/orpc'

import {
    composeFromDetection,
    healthFromCompose,
    parseCompose,
    parseDotEnv,
    planSplit,
    volumesFromCompose,
    type ComposeInterpolationIssue,
    type PlannedComponent,
    type SplitPlan,
} from '../../../compose/compose'
import {
    composeSourceFrom,
    snapshotOfCompose,
    type ComposeSnapshot,
    type ComposeSource,
} from '../../../compose/compose-source'
import {
    freshName,
    newDraft,
    type ComponentDraft,
    type LinkDraft,
} from '../../../create/create-draft'
import {
    profileFor,
    STACKS,
    type PortDraftSeed,
} from '../../../core/primitive-profile'
import {
    PRIMITIVE_GROUP_LABEL,
    PRIMITIVES,
    primitiveInfo,
    type Primitive,
    type PrimitiveGroup,
} from '../../../core/types'

/** What the person chose on the first screen. The sheet turns it into component drafts. */
export type Launch =
    | { kind: 'app' }
    | { kind: 'stack'; stackId: string }
    | { kind: 'template'; template?: TemplateEntry }
    | {
          kind: 'compose'
          components: PlannedComponent[]
          compose?: ComposeSource
          links?: LinkDraft[]
          /** The file the services came from, kept on each created service. */
          path: string
      }
    | {
          kind: 'compose-split'
          /** One service per compose service, with its own ports, build, volumes and health check. */
          plan: SplitPlan
          compose?: ComposeSource
          path: string
          /** Variables the file interpolates that nothing supplies. */
          unresolved?: ComposeInterpolationIssue[]
      }
    | { kind: 'primitive'; primitive: Primitive; preset?: string }

const DATABASE_QUICK: readonly {
    label: string
    primitive: Primitive
    preset: string
}[] = [
    { label: 'PostgreSQL', primitive: 'database', preset: 'postgres' },
    { label: 'MySQL', primitive: 'database', preset: 'mysql' },
    { label: 'MongoDB', primitive: 'database', preset: 'mongo' },
    { label: 'Redis', primitive: 'cache', preset: 'redis' },
]

const GROUP_ORDER: readonly PrimitiveGroup[] = [
    'serve',
    'run',
    'data',
    'support',
    'edge',
]

const HTTP_PORTS = new Set([
    80, 443, 2368, 3000, 5678, 8000, 8001, 8080, 8123, 8888, 9000,
])

const PRESET_BY_IMAGE: readonly {
    match: RegExp
    primitive: Primitive
    preset: string
}[] = [
    { match: /^postgres/, primitive: 'database', preset: 'postgres' },
    { match: /^mysql/, primitive: 'database', preset: 'mysql' },
    { match: /^mariadb/, primitive: 'database', preset: 'mariadb' },
    { match: /^mongo/, primitive: 'database', preset: 'mongo' },
    { match: /^clickhouse/, primitive: 'database', preset: 'clickhouse' },
    { match: /^redis/, primitive: 'cache', preset: 'redis' },
    { match: /^valkey/, primitive: 'cache', preset: 'valkey' },
    { match: /^memcached/, primitive: 'cache', preset: 'memcached' },
    { match: /^minio/, primitive: 'object-storage', preset: 'minio' },
    { match: /^garage/, primitive: 'object-storage', preset: 'garage' },
    { match: /^rabbitmq/, primitive: 'queue', preset: 'rabbitmq' },
    { match: /^nats/, primitive: 'queue', preset: 'nats' },
    { match: /^redpanda/, primitive: 'queue', preset: 'redpanda' },
]

/**
 * A template service becomes the primitive that runs it. Its image decides a data
 * service (Redis is a cache, MinIO object storage); the template's category decides
 * an application.
 */
function templatePrimitive(
    template: TemplateEntry,
    service: TemplateService
): Primitive {
    const image = service.image.trim().toLowerCase()
    if (service.kind === 'database') {
        return (
            PRESET_BY_IMAGE.find((entry) => entry.match.test(image))
                ?.primitive ?? 'database'
        )
    }
    switch (template.category) {
        case 'api':
            return 'api'
        case 'static':
            return 'static-site'
        case 'worker':
            return 'worker'
        case 'database':
            return /^(minio|garage)/.test(image) ? 'object-storage' : 'database'
        case 'queue':
            return /^(rabbitmq|nats|redpanda)/.test(image) ? 'queue' : 'cache'
        default:
            return /^nginx|^httpd/.test(image) ? 'static-site' : 'webapp'
    }
}

function presetForImage(primitive: Primitive, image: string): string | null {
    const found = PRESET_BY_IMAGE.find(
        (entry) =>
            entry.primitive === primitive &&
            entry.match.test(image.trim().toLowerCase())
    )
    if (found !== undefined) return found.preset
    return profileFor(primitive).presets.some(
        (entry) => entry.value === 'other'
    )
        ? 'other'
        : null
}

/** The source a template service runs: the prebuilt image the stored template carries. */
function templateSource(service: TemplateService) {
    return sourceFromImage(service.image.trim())
}

function templatePorts(
    service: TemplateService,
    primitive: Primitive,
    seeded: readonly PortDraftSeed[],
    composite: boolean
): PortDraftSeed[] {
    if (service.port === null) return []
    const match =
        profileFor(primitive).ports.find(
            (port) => port.number === service.port
        ) ?? seeded.find((port) => port.number === service.port)
    const protocol =
        seeded.find((port) => port.number === service.port)?.protocol ??
        (HTTP_PORTS.has(service.port) ? 'http' : 'tcp')
    // The stored template names a port but not its reach. An unreported exposure keeps the
    // primitive's own default instead of claiming a public route the template never declared.
    const primitiveExposure =
        seeded.find((port) => port.number === service.port)?.exposure ??
        (composite ? 'service' : 'project')
    const exposure =
        service.exposed === null
            ? primitiveExposure
            : service.exposed
              ? 'public'
              : composite
                ? 'service'
                : 'project'
    return [
        {
            number: service.port,
            name: match?.name ?? 'http',
            protocol,
            exposure,
            publishedAs: null,
        },
    ]
}

function draftsFromTemplate(template: TemplateEntry): ComponentDraft[] {
    const composite = template.services.length > 1
    return template.services.map((service) => {
        const primitive = templatePrimitive(template, service)
        const preset = presetForImage(primitive, service.image)
        const base = newDraft(
            primitive,
            composite ? service.name : 'main',
            composite,
            preset ?? undefined
        )
        const config = { ...base.config }
        if (service.storageGb !== null && 'storageGiB' in config)
            config.storageGiB = String(service.storageGb)
        return {
            ...base,
            source: templateSource(service),
            runner: {
                ...base.runner,
                ...(service.command.trim() === ''
                    ? {}
                    : { command: service.command }),
                ...(service.cpu === null ? {} : { cpu: String(service.cpu) }),
                ...(service.memoryMb === null
                    ? {}
                    : { memory: `${String(service.memoryMb)}m` }),
            },
            ports: templatePorts(service, primitive, base.ports, composite),
            config,
        }
    })
}

/** The drafts a choice starts from. The group's settings are applied afterwards by the sheet
 * (`group-defaults.ts`), so this stays the same whichever group is picked.
 */
export function draftsFor(launch: Launch): ComponentDraft[] {
    switch (launch.kind) {
        case 'app':
            return [newDraft('webapp', 'main', false)]
        case 'template':
            return launch.template === undefined
                ? []
                : draftsFromTemplate(launch.template)
        case 'primitive':
            return [newDraft(launch.primitive, 'main', false, launch.preset)]
        case 'stack': {
            const stack = STACKS.find((entry) => entry.id === launch.stackId)
            if (stack === undefined) return []
            const taken: string[] = []
            return stack.parts.map((part) => {
                const name = freshName(part.primitive, taken, part.name)
                taken.push(name)
                return newDraft(part.primitive, name, true, part.preset)
            })
        }
        case 'compose': {
            const composite = launch.components.length > 1
            const taken: string[] = []
            const repo = launch.compose
            return launch.components.map((planned) => {
                const name = freshName(planned.primitive, taken, planned.name)
                taken.push(name)
                const base = newDraft(
                    planned.primitive,
                    composite ? name : 'main',
                    composite
                )
                // A service the compose file BUILDS comes from the repository the file came from;
                // one it only names an image for is pulled as that image.
                const builds = repo !== undefined && planned.build !== null
                const source = builds
                    ? {
                          ...emptySource('github'),
                          connectionId: repo.connectionId ?? repo.appId,
                          location: `${repo.owner}/${repo.repo}`,
                          refType: 'branch' as const,
                          ref:
                              repo.branch.trim() === ''
                                  ? 'main'
                                  : repo.branch.trim(),
                          rootDirectory: planned.build ?? '',
                      }
                    : planned.image === null || planned.image === ''
                      ? base.source
                      : sourceFromImage(planned.image)
                const health = healthFromCompose(planned.healthcheck)
                return {
                    ...base,
                    source,
                    build: builds
                        ? {
                              ...defaultBuild(),
                              builder: 'dockerfile' as const,
                              dockerfilePath:
                                  planned.dockerfile ?? 'Dockerfile',
                              context: '.',
                          }
                        : base.build,
                    runner: {
                        ...base.runner,
                        command: planned.command ?? '',
                        ...(health === null ? {} : { health }),
                        volumes: volumesFromCompose(planned.volumes),
                    },
                    replicas: String(planned.replicas),
                    environment: { ...planned.environment },
                    ports: planned.ports.map((port) => ({
                        number: port.number,
                        name: port.name,
                        protocol: port.protocol,
                        exposure: port.exposure,
                        publishedAs: port.publishedAs,
                    })),
                }
            })
        }
        case 'compose-split':
            // A split is several services: the import step creates them from the plan instead of
            // editing one draft list.
            return []
    }
}

/** A quiet word on a launch choice: what it needs here ("needs a git host"), or "ready". */
function NeedBadge({ text }: { text: string | undefined }) {
    if (text === undefined) return null
    return (
        <span className="border-border text-muted-foreground inline-flex h-5 items-center rounded-md border px-1.5 text-xs whitespace-nowrap">
            {text}
        </span>
    )
}

/** What each launch choice needs in the chosen group, from readiness. Missing while it is still being read. */
export interface LaunchBadges {
    app?: string
    template?: string
    database?: string
}

interface ComposeProposal {
    /** One platform service per compose service: the default shape. */
    plan: SplitPlan
    /** The whole file as components of one service: the other shape. */
    components: PlannedComponent[]
    bindings: {
        consumer: string
        provider: string
        envVar: string | null
    }[]
    warnings: string[]
    /** Variables the `.env` values and defaults do not resolve, with their place in the file. */
    unresolved: ComposeInterpolationIssue[]
    /** `.env` lines that are not `KEY=value`. */
    problems: string[]
    snapshot: ComposeSnapshot
    path: string
}

function Choice({
    icon: Icon,
    title,
    hint,
    onClick,
    highlighted = false,
    badge,
    children,
}: {
    icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
    title: string
    hint: string
    onClick: () => void
    highlighted?: boolean
    badge?: string | undefined
    children?: ReactNode
}) {
    return (
        <div
            className={cn(
                'border-border bg-card flex flex-col rounded-lg border',
                highlighted && 'border-primary'
            )}
        >
            <button
                type="button"
                onClick={onClick}
                className="hover:bg-muted flex flex-1 items-start gap-3 rounded-lg p-4 text-left"
            >
                <Icon
                    aria-hidden
                    className="text-muted-foreground mt-0.5 size-5 shrink-0"
                />
                <span className="min-w-0 space-y-1">
                    <span className="block font-medium">{title}</span>
                    <span className="text-muted-foreground block text-sm">
                        {hint}
                    </span>
                    <NeedBadge text={badge} />
                </span>
            </button>
            {children}
        </div>
    )
}

function TemplateChooser({ onPick }: { onPick: (launch: Launch) => void }) {
    const [templateId, setTemplateId] = useState('')
    const templates = useTemplates()
    const entries = templates.data ?? []
    const template = entries.find((entry) => entry.id === templateId)
    const variableKeys =
        template?.variables.map((variable) => variable.key) ?? []

    return (
        <section aria-label="Template" className="space-y-3">
            <h3 className="font-display text-lg font-semibold">
                Pick a template
            </h3>
            {templates.isPending ? (
                <p className="text-muted-foreground text-sm">
                    Reading the template catalogue…
                </p>
            ) : null}
            {templates.error === null ? null : (
                <InlineAlert
                    tone="warn"
                    title="The template catalogue could not be read"
                >
                    {messageOf(
                        templates.error,
                        'The API did not answer. Try again in a moment.'
                    )}
                </InlineAlert>
            )}
            {!templates.isPending &&
            templates.error === null &&
            entries.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    The platform has no active template this form can read.
                </p>
            ) : null}
            {entries.length === 0 ? null : (
                <ul className="grid gap-2 sm:grid-cols-2">
                    {entries.map((entry) => (
                        <li key={entry.id}>
                            <button
                                type="button"
                                aria-pressed={entry.id === templateId}
                                onClick={() => {
                                    setTemplateId(entry.id)
                                }}
                                className={cn(
                                    'border-border bg-card hover:bg-muted w-full rounded-lg border p-3 text-left',
                                    entry.id === templateId && 'border-primary'
                                )}
                            >
                                <span className="block font-medium">
                                    {entry.name}
                                </span>
                                <span className="text-muted-foreground block text-sm">
                                    {entry.description === ''
                                        ? 'No description reported.'
                                        : entry.description}
                                </span>
                                <span className="text-muted-foreground mt-1 block text-xs">
                                    {entry.services
                                        .map((service) => service.name)
                                        .join(', ')}{' '}
                                    · v{entry.version}
                                </span>
                            </button>
                        </li>
                    ))}
                </ul>
            )}

            {template === undefined ? null : (
                <div className="border-border bg-card space-y-3 rounded-lg border p-4">
                    <p className="text-muted-foreground text-sm">
                        {template.about === ''
                            ? 'No description reported.'
                            : template.about}
                    </p>
                    <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                        {template.services.map((service) => (
                            <li key={service.name}>
                                {service.name}: {service.image}
                                {service.port === null
                                    ? ', no port reported'
                                    : `, port ${String(service.port)}`}
                            </li>
                        ))}
                    </ul>
                    {variableKeys.length === 0 ? null : (
                        <p className="text-muted-foreground text-sm">
                            The template declares {variableKeys.join(', ')}.
                            This form creates the service from the image and
                            does not copy them; set them on the service&apos;s
                            variables after it is created.
                        </p>
                    )}
                    <Button
                        type="button"
                        onClick={() => {
                            onPick({ kind: 'template', template })
                        }}
                    >
                        Use {template.name}
                    </Button>
                </div>
            )}
        </section>
    )
}

/**
 * The first screen: a few short choices, not a form. These are ways to start; once the service
 * exists, everything about it is a setting, finished later on its own page.
 */
export function LaunchStep({
    onPick,
    badges = {},
}: {
    onPick: (launch: Launch) => void
    badges?: LaunchBadges
}) {
    const [stacksOpen, setStacksOpen] = useState(false)
    const [templatesOpen, setTemplatesOpen] = useState(false)
    const [moreOpen, setMoreOpen] = useState(false)
    const [composeOpen, setComposeOpen] = useState(false)
    const [composeMode, setComposeMode] = useState<'paste' | 'repository'>(
        'paste'
    )
    const [composeText, setComposeText] = useState('')
    const [dotenvText, setDotenvText] = useState('')
    const [composeShape, setComposeShape] = useState<'split' | 'group'>('split')
    const [composeError, setComposeError] = useState<string | null>(null)
    const [composeProposal, setComposeProposal] =
        useState<ComposeProposal | null>(null)
    const [composeCandidates, setComposeCandidates] = useState<
        { path: string; kind: string; serviceCount?: number }[]
    >([])
    const [composePath, setComposePath] = useState('')
    const [selected, setSelected] = useState<ReadonlySet<string>>(
        () => new Set()
    )
    const [accountId, setAccountId] = useState('')
    const [repository, setRepository] = useState('')
    const [branch, setBranch] = useState('')
    const [reading, setReading] = useState(false)

    const { connections } = useSourceConnections()
    const accounts = connections.filter(
        (
            entry
        ): entry is SourceConnection & {
            kind: 'github' | 'gitlab' | 'bitbucket' | 'gitea'
        } =>
            entry.kind === 'github' ||
            entry.kind === 'gitlab' ||
            entry.kind === 'bitbucket' ||
            entry.kind === 'gitea'
    )
    const account =
        accountId === ''
            ? undefined
            : accounts.find((entry) => entry.id === accountId)
    const accountLabel =
        account === undefined
            ? 'Git provider'
            : providerKind(account.kind).label
    const browseEnabled = account !== undefined && account.refusal == null
    const location = splitRepository(repository)
    const repos = useConnectionRepositories(
        accountId === '' ? null : accountId,
        browseEnabled
    )
    const branches = useConnectionBranches(
        accountId === '' ? null : accountId,
        location.owner,
        location.repo,
        browseEnabled && location.repo !== ''
    )

    // The one connected account is the account, as everywhere else in the form.
    useEffect(() => {
        if (accountId !== '' || accounts.length !== 1) return
        const only = accounts[0]
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the only connected account becomes the selection once accounts load
        if (only !== undefined) setAccountId(only.id)
    }, [accountId, accounts])

    const chooseRepository = (fullName: string) => {
        setRepository(fullName)
        setComposeProposal(null)
        setComposeError(null)
        const chosen = repos.data?.repositories.find(
            (entry) => entry.fullName === fullName
        )
        setBranch(chosen?.defaultBranch ?? '')
    }

    const chooseBranch = (next: string) => {
        setBranch(next)
        setComposeProposal(null)
        setComposeError(null)
    }

    const toggleName = (name: string) => {
        setSelected((current) => {
            const next = new Set(current)
            if (next.has(name)) next.delete(name)
            else next.add(name)
            return next
        })
    }

    const namesIn = (proposal: ComposeProposal, shape: 'split' | 'group') =>
        new Set(
            shape === 'split'
                ? proposal.plan.services.map((service) => service.name)
                : proposal.components.map((component) => component.name)
        )

    const chooseShape = (next: 'split' | 'group') => {
        setComposeShape(next)
        if (composeProposal !== null)
            setSelected(namesIn(composeProposal, next))
    }

    const propose = (
        parsed: ReturnType<typeof parseCompose>,
        path: string,
        problems: string[] = [],
        snapshotSource: ReturnType<typeof parseCompose> = parsed
    ) => {
        const split = planSplit(parsed, { type: 'split' })
        const grouped = planSplit(parsed, { type: 'single', name: 'main' })
        const components = grouped.services[0]?.components ?? []
        if (split.services.length === 0 || components.length === 0) {
            setComposeError(
                'The file declares no service the platform can read. Check the services section.'
            )
            return
        }
        const unresolvedMessages = new Set(
            parsed.unresolved.map((issue) => issue.message)
        )
        const proposal: ComposeProposal = {
            plan: split,
            components,
            bindings: split.bindings.map((binding) => ({
                consumer: binding.consumer,
                provider: binding.provider,
                envVar: binding.envVar,
            })),
            warnings: split.warnings.filter(
                (warning) => !unresolvedMessages.has(warning)
            ),
            unresolved: parsed.unresolved,
            problems,
            snapshot: snapshotOfCompose(
                path,
                snapshotSource.services,
                snapshotSource.namedVolumes,
                snapshotSource.networks
            ),
            path,
        }
        setComposeProposal(proposal)
        setSelected(namesIn(proposal, composeShape))
    }

    const readPasted = () => {
        setComposeError(null)
        setComposeProposal(null)
        const dotenv = parseDotEnv(dotenvText)
        const parsed = parseCompose(composeText, {
            environment: dotenv.values,
        })
        if (parsed.errors.length > 0) {
            setComposeError(parsed.errors.join(' '))
            return
        }
        // The recorded snapshot is the file as written; the plan above is what the .env resolves.
        propose(
            parsed,
            'compose.yaml',
            dotenv.problems,
            parseCompose(composeText)
        )
    }

    /**
     * Read the compose file through the provider. The same detector the Builder uses also
     * parses a compose file and returns its services, so the proposal is built from what
     * the repository actually contains, not from a paste that might be stale.
     */
    const readRepository = async (options: { composeFile?: string } = {}) => {
        if (accountId === '' || location.owner === '' || location.repo === '') {
            setComposeError('Choose an account and a repository first.')
            return
        }
        if (account === undefined) {
            setComposeError(
                'Choose a connected git account before reading a repository.'
            )
            return
        }
        if (account.kind !== 'github') {
            setComposeError(
                `${accountLabel} repositories can be browsed, but reading a compose file from a repository is only available for GitHub connections. Paste the compose file instead.`
            )
            return
        }
        const credentialId = account.legacyAppId ?? account.id
        setReading(true)
        setComposeError(null)
        setComposeProposal(null)
        try {
            const data = await orpcClient.integrations.githubDetect({
                params: {
                    id: credentialId,
                    owner: location.owner,
                    repo: location.repo,
                },
                query: {
                    ...(branch.trim() === '' ? {} : { ref: branch.trim() }),
                    ...(options.composeFile === undefined ||
                    options.composeFile === ''
                        ? {}
                        : { composeFile: options.composeFile }),
                },
            })
            const best = bestDetection(data)
            const config = best?.config
            if (
                config === undefined ||
                (config.composeServices ?? []).length === 0
            ) {
                setComposeCandidates(config?.composeCandidates ?? [])
                setComposeError(
                    best?.builderId === 'docker_compose'
                        ? 'That compose file declares no service the platform can read.'
                        : 'No compose file was found in this repository at that branch. Choose another file or paste it instead.'
                )
                return
            }
            const dotenv = parseDotEnv(dotenvText)
            const parsed = composeFromDetection({
                ...(config.composeServices === undefined
                    ? {}
                    : { composeServices: config.composeServices }),
                environment: dotenv.values,
            })
            const path =
                config.composeFile ?? options.composeFile ?? 'compose.yaml'
            setComposeCandidates(config.composeCandidates ?? [])
            setComposePath(path)
            // The snapshot keeps the file as written, so the review gate compares like with like
            // when it reads the file again without the .env this import used.
            const raw = composeFromDetection({
                ...(config.composeServices === undefined
                    ? {}
                    : { composeServices: config.composeServices }),
            })
            propose(parsed, path, dotenv.problems, raw)
        } catch (error) {
            setComposeError(
                messageOf(error, 'The repository could not be read.')
            )
        } finally {
            setReading(false)
        }
    }

    const selectedComponents =
        composeProposal?.components.filter((entry) =>
            selected.has(entry.name)
        ) ?? []
    const selectedServices =
        composeProposal?.plan.services.filter((entry) =>
            selected.has(entry.name)
        ) ?? []

    const useCompose = () => {
        if (composeProposal === null) return
        const compose =
            composeMode === 'repository' &&
            account !== undefined &&
            account.kind === 'github' &&
            location.repo !== ''
                ? composeSourceFrom({
                      appId: account.legacyAppId ?? account.id,
                      connectionId: account.id,
                      owner: location.owner,
                      repo: location.repo,
                      branch,
                      snapshot: composeProposal.snapshot,
                      at: new Date().toISOString(),
                  })
                : undefined
        if (composeShape === 'split') {
            if (selectedServices.length === 0) return
            const kept = new Set(
                selectedServices.map((service) => service.name)
            )
            const keptCompose = new Set(
                selectedServices.flatMap((service) =>
                    service.components.map(
                        (component) => component.composeService
                    )
                )
            )
            onPick({
                kind: 'compose-split',
                plan: {
                    services: selectedServices,
                    bindings: composeProposal.plan.bindings.filter(
                        (binding) =>
                            kept.has(binding.consumer) &&
                            kept.has(binding.provider)
                    ),
                    warnings: composeProposal.warnings,
                },
                ...(compose === undefined ? {} : { compose }),
                path: composeProposal.path,
                unresolved: composeProposal.unresolved.filter(
                    (issue) =>
                        issue.path.startsWith('.env') ||
                        [...keptCompose].some((name) =>
                            issue.path.startsWith(`services.${name}.`)
                        )
                ),
            })
            return
        }
        if (selectedComponents.length === 0) return
        // The file's own dependencies become the wires, so the imported service starts from what
        // the compose author declared instead of a guess from the primitives.
        const links: LinkDraft[] = composeProposal.bindings
            .filter(
                (binding) =>
                    selected.has(binding.consumer) &&
                    selected.has(binding.provider)
            )
            .map((binding, index) => ({
                key: `compose-${String(index)}`,
                from: binding.consumer,
                to: binding.provider,
                alias: binding.provider,
                envVar: binding.envVar ?? '',
                enabled: true,
                why:
                    binding.envVar === null
                        ? 'The compose file declares the dependency.'
                        : `${binding.envVar} points at ${binding.provider}.`,
            }))
        onPick({
            kind: 'compose',
            components: selectedComponents,
            links,
            ...(compose === undefined ? {} : { compose }),
            path: composeProposal.path,
        })
    }

    return (
        <div className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-2">
                <Choice
                    icon={Box}
                    title="Application"
                    hint="One thing you build from code or run from an image: a website, an API, a worker."
                    badge={badges.app}
                    onClick={() => {
                        onPick({ kind: 'app' })
                    }}
                />
                <Choice
                    icon={Layers}
                    title="Several things together"
                    hint="A web app with its database, a worker and a cache, released and removed as one."
                    onClick={() => {
                        setStacksOpen((open) => !open)
                    }}
                />
                <Choice
                    icon={LayoutTemplate}
                    title="Template"
                    hint="Start from a ready-made project. Once it exists you edit its settings like any other service."
                    badge={badges.template}
                    onClick={() => {
                        setTemplatesOpen((open) => !open)
                    }}
                />
                <Choice
                    icon={FileText}
                    title="Compose file"
                    hint="Paste a docker-compose file and we read its services, ports and links."
                    onClick={() => {
                        setComposeOpen((open) => !open)
                    }}
                />
            </div>

            {templatesOpen ? <TemplateChooser onPick={onPick} /> : null}

            {stacksOpen ? (
                <section aria-label="Combinations" className="space-y-2">
                    <h3 className="font-display text-lg font-semibold">
                        Pick a combination
                    </h3>
                    <ul className="grid gap-2 sm:grid-cols-2">
                        {STACKS.map((stack) => (
                            <li key={stack.id}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        onPick({
                                            kind: 'stack',
                                            stackId: stack.id,
                                        })
                                    }}
                                    className="border-border bg-card hover:bg-muted w-full rounded-lg border p-3 text-left"
                                >
                                    <span className="block font-medium">
                                        {stack.label}
                                    </span>
                                    <span className="text-muted-foreground block text-sm">
                                        {stack.hint}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            {composeOpen ? (
                <section aria-label="Compose file" className="space-y-4">
                    <SegmentedControl
                        aria-label="Where the compose file comes from"
                        value={composeMode}
                        onValueChange={(next) => {
                            setComposeMode(
                                next === 'repository' ? 'repository' : 'paste'
                            )
                            setComposeProposal(null)
                            setComposeError(null)
                        }}
                        options={[
                            { value: 'paste', label: 'Paste it' },
                            { value: 'repository', label: 'From a repository' },
                        ]}
                    />

                    {composeMode === 'paste' ? (
                        <>
                            <Field
                                label="Compose file"
                                hint="Paste the text of your docker-compose.yml. A pasted file is read now; it cannot be watched for changes later."
                            >
                                <Textarea
                                    value={composeText}
                                    mono
                                    rows={8}
                                    placeholder={
                                        'services:\n  web:\n    image: ghcr.io/acme/web:latest\n    ports:\n      - "3000:3000"'
                                    }
                                    onChange={(event) => {
                                        setComposeText(event.target.value)
                                        setComposeProposal(null)
                                        setComposeError(null)
                                    }}
                                />
                            </Field>
                            <Button
                                disabled={composeText.trim() === ''}
                                onClick={readPasted}
                            >
                                Read the file
                            </Button>
                        </>
                    ) : accounts.length === 0 ? (
                        <InlineAlert tone="warn" title="No git account">
                            Connect a Git provider in{' '}
                            <AppLink
                                href={SettingsIntegrations()}
                                className="underline"
                            >
                                Integrations
                            </AppLink>{' '}
                            so the compose file can be read from its repository
                            and watched for changes.
                        </InlineAlert>
                    ) : (
                        <div className="space-y-4">
                            {account?.refusal === null ||
                            account?.refusal === undefined ? null : (
                                <InlineAlert
                                    tone="warn"
                                    title={account.refusal}
                                >
                                    The last probe did not prove this account.
                                    Probe it again in Integrations, or choose
                                    another account.
                                </InlineAlert>
                            )}
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field
                                    label="Account"
                                    hint="The connected git account that can read the repository."
                                >
                                    <Select
                                        value={
                                            accountId === ''
                                                ? undefined
                                                : accountId
                                        }
                                        onValueChange={(next) => {
                                            setAccountId(next)
                                            setRepository('')
                                            setBranch('')
                                            setComposeProposal(null)
                                            setComposeError(null)
                                        }}
                                        placeholder="Choose an account"
                                        options={accounts.map((entry) => ({
                                            value: entry.id,
                                            label: entry.name,
                                            description: `${providerKind(entry.kind).label} · ${entry.detail}`,
                                        }))}
                                    />
                                </Field>
                                <Field
                                    label="Repository"
                                    hint="The repository that holds the compose file."
                                >
                                    {browseEnabled &&
                                    repos.data !== undefined &&
                                    repos.data.repositories.length > 0 ? (
                                        <Select
                                            value={
                                                repository === ''
                                                    ? undefined
                                                    : repository
                                            }
                                            onValueChange={chooseRepository}
                                            placeholder="Choose a repository"
                                            options={repos.data.repositories.map(
                                                (entry) => ({
                                                    value: entry.fullName,
                                                    label: entry.fullName,
                                                    description: `${entry.private ? 'Private' : 'Public'} · ${entry.defaultBranch}`,
                                                })
                                            )}
                                        />
                                    ) : (
                                        <TextInput
                                            value={repository}
                                            onChange={(event) => {
                                                setRepository(
                                                    event.target.value.trim()
                                                )
                                                setBranch('')
                                                setComposeProposal(null)
                                                setComposeError(null)
                                            }}
                                            placeholder="acme/api"
                                            mono
                                            autoComplete="off"
                                        />
                                    )}
                                </Field>
                            </div>
                            <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
                                <Field
                                    label="Branch"
                                    hint="The file is read at this branch and watched there."
                                >
                                    {browseEnabled &&
                                    branches.data !== undefined &&
                                    branches.data.branches.length > 0 ? (
                                        <Select
                                            value={
                                                branch === ''
                                                    ? undefined
                                                    : branch
                                            }
                                            onValueChange={chooseBranch}
                                            placeholder="The repository’s default branch"
                                            options={branches.data.branches.map(
                                                (entry) => ({
                                                    value: entry.name,
                                                    label: entry.name,
                                                })
                                            )}
                                        />
                                    ) : (
                                        <TextInput
                                            value={branch}
                                            onChange={(event) => {
                                                chooseBranch(
                                                    event.target.value.trim()
                                                )
                                            }}
                                            placeholder="main"
                                            mono
                                            autoComplete="off"
                                        />
                                    )}
                                </Field>
                                <div className="flex items-end pb-1">
                                    <Button
                                        loading={reading}
                                        disabled={
                                            accountId === '' ||
                                            location.repo === ''
                                        }
                                        onClick={() => {
                                            void readRepository()
                                        }}
                                    >
                                        Read the compose file
                                    </Button>
                                </div>
                            </div>
                            {browseEnabled && repos.error !== null ? (
                                <InlineAlert
                                    tone="warn"
                                    title="The repositories could not be listed"
                                >
                                    {messageOf(
                                        repos.error,
                                        `${accountLabel} did not answer. Type the repository above.`
                                    )}
                                </InlineAlert>
                            ) : null}
                            {composeCandidates.length > 1 ? (
                                <Field
                                    label="Compose file"
                                    hint="The repository has several compose files. The one read is selected."
                                >
                                    <Select
                                        value={
                                            composePath === ''
                                                ? undefined
                                                : composePath
                                        }
                                        onValueChange={(path) => {
                                            setComposePath(path)
                                            void readRepository({
                                                composeFile: path,
                                            })
                                        }}
                                        placeholder="Choose a compose file"
                                        options={composeCandidates.map(
                                            (entry) => ({
                                                value: entry.path,
                                                label: entry.path,
                                                description: `${entry.kind}${entry.serviceCount === undefined ? '' : ` · ${String(entry.serviceCount)} services`}`,
                                            })
                                        )}
                                    />
                                </Field>
                            ) : null}
                        </div>
                    )}

                    <Field
                        label=".env (optional)"
                        hint="Values for ${VAR} and ${VAR:-default}. Paste the file's .env here; a variable nothing supplies is listed below, never silently blank."
                    >
                        <Textarea
                            value={dotenvText}
                            mono
                            rows={4}
                            placeholder={
                                'DATABASE_URL=${DATABASE_URL}\nTAG=latest'
                            }
                            onChange={(event) => {
                                setDotenvText(event.target.value)
                                setComposeProposal(null)
                                setComposeError(null)
                            }}
                        />
                    </Field>

                    {composeError !== null ? (
                        <InlineAlert
                            tone="warn"
                            title="The file could not be read"
                        >
                            {composeError}
                        </InlineAlert>
                    ) : null}

                    {composeProposal === null ? null : (
                        <div className="space-y-3" role="status">
                            {composeProposal.problems.map((problem) => (
                                <InlineAlert key={problem} tone="warn">
                                    {problem}
                                </InlineAlert>
                            ))}
                            {composeProposal.unresolved.length === 0 ? null : (
                                <InlineAlert
                                    tone="warn"
                                    title={`${String(composeProposal.unresolved.length)} variable${composeProposal.unresolved.length === 1 ? '' : 's'} need a value`}
                                >
                                    <ul className="list-disc space-y-1 pl-4">
                                        {composeProposal.unresolved.map(
                                            (issue) => (
                                                <li
                                                    key={`${issue.path}:${issue.expression}`}
                                                >
                                                    <span className="font-mono">
                                                        {issue.path}
                                                    </span>{' '}
                                                    uses {issue.expression}. It
                                                    is not written to the
                                                    service; supply it on the
                                                    service&rsquo;s variables
                                                    after import.
                                                </li>
                                            )
                                        )}
                                    </ul>
                                </InlineAlert>
                            )}
                            {composeProposal.warnings.map((warning) => (
                                <InlineAlert key={warning} tone="warn">
                                    {warning}
                                </InlineAlert>
                            ))}
                            <SegmentedControl
                                aria-label="How many services the file becomes"
                                value={composeShape}
                                onValueChange={(next) => {
                                    chooseShape(
                                        next === 'group' ? 'group' : 'split'
                                    )
                                }}
                                options={[
                                    {
                                        value: 'split',
                                        label: 'Separate services',
                                    },
                                    {
                                        value: 'group',
                                        label: 'One service',
                                    },
                                ]}
                            />
                            <p className="text-sm">
                                Found {composeProposal.plan.services.length}{' '}
                                compose{' '}
                                {composeProposal.plan.services.length === 1
                                    ? 'service'
                                    : 'services'}{' '}
                                in{' '}
                                <span className="font-mono">
                                    {composeProposal.path}
                                </span>
                                .{' '}
                                {composeShape === 'split'
                                    ? 'Each one becomes its own service with its own copies, routes and releases.'
                                    : 'They become the components of one service, released and removed together.'}
                            </p>
                            {composeShape === 'split' ? (
                                <ul className="divide-border divide-y rounded-lg border">
                                    {composeProposal.plan.services.map(
                                        (service) => {
                                            const component =
                                                service.components[0]
                                            if (component === undefined)
                                                return null
                                            return (
                                                <li
                                                    key={service.name}
                                                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
                                                >
                                                    <Checkbox
                                                        checked={selected.has(
                                                            service.name
                                                        )}
                                                        onCheckedChange={() => {
                                                            toggleName(
                                                                service.name
                                                            )
                                                        }}
                                                        label={
                                                            <span>
                                                                {service.name}{' '}
                                                                <span className="text-muted-foreground">
                                                                    (
                                                                    {primitiveInfo(
                                                                        component.primitive
                                                                    ).label.toLowerCase()}
                                                                    )
                                                                </span>
                                                            </span>
                                                        }
                                                    />
                                                    <span className="text-muted-foreground font-mono text-xs">
                                                        {component.image ??
                                                            component.build ??
                                                            'build from the repository'}
                                                        {component.ports
                                                            .length === 0
                                                            ? ''
                                                            : ` · ${component.ports.map((port) => `${port.name} ${String(port.number)} (${port.exposure})`).join(', ')}`}
                                                        {component.volumes
                                                            .length === 0
                                                            ? ''
                                                            : ` · ${String(component.volumes.length)} volume${component.volumes.length === 1 ? '' : 's'}`}
                                                        {component.healthcheck ===
                                                        null
                                                            ? ''
                                                            : ' · health check'}
                                                    </span>
                                                </li>
                                            )
                                        }
                                    )}
                                </ul>
                            ) : (
                                <ul className="divide-border divide-y rounded-lg border">
                                    {composeProposal.components.map(
                                        (component) => (
                                            <li
                                                key={component.name}
                                                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
                                            >
                                                <Checkbox
                                                    checked={selected.has(
                                                        component.name
                                                    )}
                                                    onCheckedChange={() => {
                                                        toggleName(
                                                            component.name
                                                        )
                                                    }}
                                                    label={
                                                        <span>
                                                            {component.name}{' '}
                                                            <span className="text-muted-foreground">
                                                                (
                                                                {primitiveInfo(
                                                                    component.primitive
                                                                ).label.toLowerCase()}
                                                                )
                                                            </span>
                                                        </span>
                                                    }
                                                />
                                                <span className="text-muted-foreground font-mono text-xs">
                                                    {component.image ??
                                                        component.build ??
                                                        'build from the repository'}
                                                    {component.ports.length ===
                                                    0
                                                        ? ''
                                                        : ` · ${component.ports.map((port) => `${port.name} ${String(port.number)}`).join(', ')}`}
                                                </span>
                                            </li>
                                        )
                                    )}
                                </ul>
                            )}
                            {composeProposal.bindings.length === 0 ? null : (
                                <p className="text-muted-foreground text-xs">
                                    Connections the file declares:{' '}
                                    {composeProposal.bindings
                                        .map(
                                            (binding) =>
                                                `${binding.consumer} → ${binding.provider}${binding.envVar === null ? '' : ` (${binding.envVar})`}`
                                        )
                                        .join(', ')}
                                    .
                                </p>
                            )}
                            {(composeShape === 'split'
                                ? selectedServices.length
                                : selectedComponents.length) === 0 ? (
                                <InlineAlert tone="warn">
                                    Choose at least one compose service to
                                    continue.
                                </InlineAlert>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-3">
                                <Button
                                    variant="primary"
                                    disabled={
                                        (composeShape === 'split'
                                            ? selectedServices.length
                                            : selectedComponents.length) === 0
                                    }
                                    onClick={useCompose}
                                >
                                    {composeShape === 'split'
                                        ? `Import ${String(selectedServices.length)} ${selectedServices.length === 1 ? 'service' : 'services'}`
                                        : `Use ${String(selectedComponents.length)} ${selectedComponents.length === 1 ? 'component' : 'components'} as one service`}
                                </Button>
                                <span className="text-muted-foreground text-xs">
                                    {composeMode === 'repository'
                                        ? 'The file is recorded as each service’s source. Later changes to it must be reviewed before a release.'
                                        : 'A pasted file is not watched for changes.'}
                                </span>
                            </div>
                        </div>
                    )}
                </section>
            ) : null}

            <section aria-label="Databases" className="space-y-2">
                <h3 className="font-display flex items-center gap-2 text-lg font-semibold">
                    <Database aria-hidden className="size-5" />
                    Just a database
                    <NeedBadge text={badges.database} />
                </h3>
                <div className="flex flex-wrap gap-2">
                    {DATABASE_QUICK.map((entry) => (
                        <Button
                            key={entry.label}
                            onClick={() => {
                                onPick({
                                    kind: 'primitive',
                                    primitive: entry.primitive,
                                    preset: entry.preset,
                                })
                            }}
                        >
                            {entry.label}
                        </Button>
                    ))}
                    <Button
                        variant="quiet"
                        iconStart={<MoreHorizontal aria-hidden />}
                        aria-expanded={moreOpen}
                        onClick={() => {
                            setMoreOpen((open) => !open)
                        }}
                    >
                        More types
                    </Button>
                </div>
            </section>

            {moreOpen ? (
                <section aria-label="More types" className="space-y-4">
                    {GROUP_ORDER.map((group) => (
                        <div key={group} className="space-y-2">
                            <h3 className="text-muted-foreground text-sm font-medium">
                                {PRIMITIVE_GROUP_LABEL[group]}
                            </h3>
                            <ul className="grid gap-2 sm:grid-cols-2">
                                {PRIMITIVES.filter(
                                    (entry) => entry.group === group
                                ).map((entry) => (
                                    <li key={entry.value}>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                onPick({
                                                    kind: 'primitive',
                                                    primitive: entry.value,
                                                })
                                            }}
                                            className="border-border bg-card hover:bg-muted w-full rounded-lg border p-3 text-left"
                                        >
                                            <span className="block font-medium">
                                                {entry.label}
                                            </span>
                                            <span className="text-muted-foreground block text-sm">
                                                {entry.hint}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </section>
            ) : null}
        </div>
    )
}
