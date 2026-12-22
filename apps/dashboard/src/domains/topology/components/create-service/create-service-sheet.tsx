'use client'

import { Check } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Button, cn, Sheet, SheetContent } from '@deployer/ui/dashboard'

import { useSourceConnections } from '@/domains/source/hooks'
import {
    apiSourceOf,
    emptySource,
    needsBuild,
    providerKind,
    sourceFromImage,
    type BuilderKind,
    type SourceConnection,
} from '@/domains/source/model'
import { releasePolicyOf } from '@/domains/source/models/rules'
import { realProjectOf } from '@/domains/tree/components/path-crumbs'
import { useReadiness } from '@/domains/tree/components/setup/use-readiness'
import { markDraft } from '@/domains/tree/core/drafts-store'
import { draftSetupFor } from './draft-request'
import { visibleEnvironments } from '@/domains/tree/environments/environments'
import {
    groupById,
    nameProblem as slotProblemOf,
    rootGroup,
    slugOf,
} from '@/domains/tree/core/path'
import {
    blockers,
    needsBadge,
    readiness,
    type Intent,
} from '@/domains/tree/overview/readiness'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import {
    assignService,
    setServiceEnvironments,
    treeId,
} from '@/domains/tree/core/state'
import { useTree } from '@/domains/tree/core/store'
import { ServicesServiceId } from '@/routes'

import { addCreatedService } from '../../create/create'
import {
    draftProblems,
    proposeLinks,
    specFromDrafts,
    stackProblems,
    type ComponentDraft,
    type LinkDraft,
} from '../../create/create-draft'
import { renderManifest, TIERS, type Tier } from '../../create/manifest'
import { applySplitPlan } from '../../core/state'
import { topologyStore } from '../../core/store'
import { primitiveInfo } from '../../core/types'

import { ComponentsStep } from './steps/components-step'
import { ComposeSplitStep } from './steps/compose-split-step'
import {
    groupDefaults,
    retargetDraft,
    startDraft,
    type Tracked,
} from './group-defaults'
import { intentOfDrafts } from './intent'
import {
    draftsFor,
    LaunchStep,
    type Launch,
    type LaunchBadges,
} from './steps/launch-step'
import { NameStep } from './steps/name-step'
import { reachChoices } from './ports-editor'
import { SetupBox } from './setup-box'
import {
    useCreateComposeServicesWithVolumes,
    useCreateServiceWithVolumes,
    type CreateServiceBody,
} from './use-create-service-volumes'
import { WiringStep } from './steps/wiring-step'

import type { SplitPlan } from '../../compose/compose'
import type { ComposeSource } from '../../compose/compose-source'

type Step = 'launch' | 'name' | 'components' | 'wiring' | 'import'

const STEPS: readonly { id: Step; label: string }[] = [
    { id: 'launch', label: 'What' },
    { id: 'name', label: 'Name' },
    { id: 'components', label: 'Components' },
    { id: 'wiring', label: 'Wiring' },
]

/** A split import names its services from the file: it has no name, components or wiring step. */
const IMPORT_STEPS: readonly { id: Step; label: string }[] = [
    { id: 'launch', label: 'What' },
    { id: 'import', label: 'Import' },
]

type CreateBody = CreateServiceBody

/** The dashboard calls the buildpacks builder `buildpacks`; the create input calls it `buildpack`. */
function apiBuilderOf(
    builder: BuilderKind
): NonNullable<CreateBody['builder']> {
    return builder === 'buildpacks' ? 'buildpack' : builder
}

/** What the API row needs from the first component. The rest of the model goes to the topology. */
function bodyOf(
    name: string,
    draft: ComponentDraft,
    connections: readonly SourceConnection[],
    draftSetup?: CreateBody['draft']
): CreateBody {
    const info = primitiveInfo(draft.primitive)
    const kind =
        info.kind === 'database'
            ? 'database'
            : info.kind === 'worker' || info.kind === 'job'
              ? 'worker'
              : 'application'
    // The API understands a git URL or an image. A source the API cannot store yet (an
    // archive, a template, an empty quick-create) becomes its placeholder image instead
    // of a `source: git` row with no URL, which the API rejects.
    const api = apiSourceOf(draft.source, name)
    const repository = api.source === 'git' ? (api.repositoryUrl ?? '') : ''
    const image = api.source === 'image' ? (api.image ?? '') : ''
    const account =
        draft.source.connectionId === null
            ? undefined
            : connections.find(
                  (entry) => entry.id === draft.source.connectionId
              )
    // The runtime credential resolver still keys on the mirrored legacy
    // provider-app row, so prefer its id and fall back to the connection id.
    const credentialId =
        draft.source.connectionId === null
            ? null
            : (account?.legacyAppId ?? account?.id ?? draft.source.connectionId)
    const port = draft.ports[0]?.number
    const runner = draft.runner
    const builds = needsBuild(draft.source) && repository !== ''
    const builder = apiBuilderOf(draft.build.builder)
    const staticSite = builder === 'static'
    const composeBuild = builder === 'compose'
    const cacheControlDefault = draft.build.cacheControlDefault.trim()
    const cacheControlAssets = draft.build.cacheControlAssets.trim()
    return {
        name,
        kind,
        source: api.source,
        ...(image === '' ? {} : { image }),
        ...(repository === '' ? {} : { repositoryUrl: repository }),
        ...(repository !== '' && api.branch !== undefined && api.branch !== ''
            ? { branch: api.branch }
            : {}),
        ...(repository !== '' && api.provider !== undefined
            ? { provider: api.provider }
            : {}),
        // Without the app id a private repository cannot be cloned: the credential resolver has no
        // installation to mint a token for.
        ...(repository !== '' && credentialId !== null
            ? { providerAppId: credentialId }
            : {}),
        ...(builds
            ? {
                  builder,
                  ...(builder === 'dockerfile' &&
                  draft.build.dockerfilePath.trim() !== ''
                      ? { dockerfilePath: draft.build.dockerfilePath.trim() }
                      : {}),
                  ...(staticSite
                      ? {
                            ...(draft.build.buildCommand.trim() === ''
                                ? {}
                                : {
                                      buildCommand:
                                          draft.build.buildCommand.trim(),
                                  }),
                            ...(draft.build.outputDirectory.trim() === ''
                                ? {}
                                : {
                                      outputDir:
                                          draft.build.outputDirectory.trim(),
                                  }),
                            ...(draft.build.indexFile.trim() === ''
                                ? {}
                                : { indexFile: draft.build.indexFile.trim() }),
                            ...(draft.build.errorPage.trim() === ''
                                ? {}
                                : { errorPage: draft.build.errorPage.trim() }),
                            ...(draft.build.buildImage.trim() === ''
                                ? {}
                                : {
                                      buildImage: draft.build.buildImage.trim(),
                                  }),
                            spaFallback: draft.build.spaFallback,
                            trailingSlash: draft.build.trailingSlash,
                            cleanUrls: draft.build.cleanUrls,
                            ...(cacheControlDefault === '' &&
                            cacheControlAssets === ''
                                ? {}
                                : {
                                      cacheControl: {
                                          ...(cacheControlDefault === ''
                                              ? {}
                                              : {
                                                    default:
                                                        cacheControlDefault,
                                                }),
                                          ...(cacheControlAssets === ''
                                              ? {}
                                              : { assets: cacheControlAssets }),
                                      },
                                  }),
                        }
                      : {}),
                  ...(composeBuild
                      ? {
                            ...(draft.build.composeFile.trim() === ''
                                ? {}
                                : {
                                      composeFile:
                                          draft.build.composeFile.trim(),
                                  }),
                            ...(draft.build.composeProfiles.length === 0
                                ? {}
                                : {
                                      composeProfiles:
                                          draft.build.composeProfiles,
                                  }),
                        }
                      : {}),
              }
            : {}),
        ...(port !== undefined && Number.isInteger(port) ? { port } : {}),
        ...(runner.health.type === 'http' && runner.health.path.trim() !== ''
            ? { healthCheckPath: runner.health.path.trim() }
            : {}),
        ...(runner.command.trim() === ''
            ? {}
            : { startCommand: runner.command.trim() }),
        ...(runner.memory.trim() === ''
            ? {}
            : { memoryLimit: runner.memory.trim() }),
        ...(runner.cpu.trim() === '' ? {} : { cpuLimit: runner.cpu.trim() }),
        restartPolicy:
            runner.restart === 'always'
                ? 'any'
                : runner.restart === 'never'
                  ? 'none'
                  : 'on-failure',
        // The values the compose file (after interpolation) gives this service. Unresolved
        // `${VAR}` expressions never reach here: the import lists them and leaves them out.
        ...(Object.keys(draft.environment).length === 0
            ? {}
            : { environmentVariables: { ...draft.environment } }),
    }
}

interface Submitted {
    spec: ReturnType<typeof specFromDrafts>
    projectId: string
    groupId: string
    declarationIds: string[]
    /** Set when blockers remained: the service is saved as a draft with these unmet requirements. */
    draft: { unmet: string[]; intent: Intent } | null
}

/** What a split import needs after the rows exist: the plan, the ids and where the services go. */
interface SubmittedSplit {
    plan: SplitPlan
    projectId: string
    groupId: string
    declarationIds: string[]
    composeName: string
    compose?: ComposeSource
    environments: readonly string[]
    draft: { unmet: string[]; intent: Intent } | null
}

/**
 * Add a service: a short launcher in one sheet. What it is, a name and a place, then (if you want
 * to) its components and what they share. The quick path stops after the name; the rest is finished
 * later on the service page.
 */
export function CreateServiceSheet({
    open,
    onOpenChange,
    groupId,
    initialImage,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    groupId?: string
    /** FEAT-042: an image chosen in the registry browser, prefilled as the first component. */
    initialImage?: string | null
}) {
    const { state, apply } = useTree()
    const router = useRouter()
    const { connections } = useSourceConnections()

    const [step, setStep] = useState<Step>('launch')
    const [launch, setLaunch] = useState<Launch | null>(null)
    const [drafts, setDrafts] = useState<ComponentDraft[]>([])
    const [links, setLinks] = useState<LinkDraft[]>([])
    const [name, setName] = useState('')
    const [picked, setPicked] = useState<string | null>(null)
    const [tierEdit, setTierEdit] = useState<Tier | null>(null)
    const [ownerEdit, setOwnerEdit] = useState<string | null>(null)
    const [off, setOff] = useState<ReadonlySet<string>>(() => new Set())
    const [choosingGroup, setChoosingGroup] = useState(false)
    const submitted = useRef<Submitted | null>(null)
    const submittedSplit = useRef<SubmittedSplit | null>(null)
    /** Per draft: what it started with and what the group last gave it, to tell an edit from a default. */
    const tracked = useRef<Record<string, Tracked>>({})
    /** The image already prefilled for this opening; a re-render must not overwrite edits. */
    const prefilled = useRef<string | null>(null)

    const fallback = useMemo(() => {
        const rootId = rootGroup(state)?.id
        const top = state.groups.filter(
            (entry) => entry.parentId === rootId && !entry.reserved
        )
        return (top.find((entry) => entry.projectId !== null) ?? top[0])?.id
    }, [state])
    const group = picked ?? groupId ?? fallback ?? ''
    const project = realProjectOf(state, group)
    const projectId = project?.projectId ?? null

    const environments = visibleEnvironments(state, group)
    const chosenNames = environments
        .filter((entry) => !off.has(entry.name))
        .map((entry) => entry.name)
    const declarationIds = environments
        .filter((entry) => !off.has(entry.name))
        .flatMap((entry) => entry.declarationIds)
    const inheritedTier = resolveSetting(state, group, 'ownership.tier')?.value
    const inheritedOwner = resolveSetting(
        state,
        group,
        'ownership.owner'
    )?.value
    const tier: Tier =
        tierEdit ??
        TIERS.find((entry) => entry.value === inheritedTier)?.value ??
        'standard'
    const owner =
        ownerEdit ?? (typeof inheritedOwner === 'string' ? inheritedOwner : '')
    const choices = reachChoices(
        state,
        groupById(state, group)?.parentId ?? group
    )
    const projectServices = state.services
        .filter((entry) => projectId !== null && entry.projectId === projectId)
        .map((entry) => ({ id: entry.id, name: entry.name }))

    const slug = slugOf(name)
    const slotProblem =
        slug === ''
            ? 'Enter a name.'
            : group === ''
              ? 'Choose a group.'
              : slotProblemOf(state, group, slug)
    const componentProblems = [
        ...drafts.flatMap((entry) =>
            draftProblems(entry, connections, { environments: chosenNames })
        ),
        ...stackProblems(drafts, links),
    ]
    const quick = launch?.kind === 'app' || launch?.kind === 'template'
    const splitPlan = launch?.kind === 'compose-split' ? launch.plan : null
    const splitNames = new Map(
        (splitPlan?.services ?? []).map((service) => [
            service.name,
            slugOf(service.name),
        ])
    )
    const splitProblems =
        splitPlan === null
            ? []
            : group === ''
              ? ['Choose a group.']
              : splitPlan.services.flatMap((service) => {
                    const problem = slotProblemOf(
                        state,
                        group,
                        slugOf(service.name)
                    )
                    return problem === null
                        ? []
                        : [`${service.name}: ${problem}`]
                })
    // The drafts the plan becomes, so readiness and the create body read the same sources,
    // ports and health checks the launch step showed.
    const splitDrafts = useMemo(() => {
        if (launch?.kind !== 'compose-split') return []
        const defaults = groupDefaults(state, group)
        return launch.plan.services.flatMap((service) =>
            draftsFor({
                kind: 'compose',
                components: service.components,
                ...(launch.compose === undefined
                    ? {}
                    : { compose: launch.compose }),
                path: launch.path,
            }).map((draft) => startDraft(draft, defaults).draft)
        )
    }, [launch, state, group])
    const plannedDrafts = splitPlan === null ? drafts : splitDrafts

    /**
     * FEAT-042: an image picked in the registry browser starts a normal "app" draft with that
     * image as its source, at the name step. It runs once per image so a re-render after the
     * person edits the source does not reset it.
     */
    useEffect(() => {
        if (!open) {
            prefilled.current = null
            return
        }
        if (
            initialImage === null ||
            initialImage === undefined ||
            initialImage === '' ||
            launch !== null ||
            prefilled.current === initialImage
        ) {
            return
        }
        const defaults = groupDefaults(state, group)
        const started = draftsFor({ kind: 'app' }).map((entry) =>
            startDraft(
                { ...entry, source: sourceFromImage(initialImage) },
                defaults
            )
        )
        tracked.current = Object.fromEntries(
            started.map((entry) => [entry.draft.key, entry.tracked])
        )
        prefilled.current = initialImage
        setLaunch({ kind: 'app' })
        setDrafts(started.map((entry) => entry.draft))
        setLinks([])
        setStep('name')
    }, [group, initialImage, launch, open, state])

    const manifest = renderManifest({
        name: name.trim(),
        scope: 'project',
        environments: chosenNames,
        tier,
        owner,
        drafts,
        links,
        dependencies: [],
    })

    // What is about to be created decides what the group still needs. It follows the launch, a source
    // switched to an image and any port made public, and is asked again for another group.
    const intent = useMemo(() => intentOfDrafts(plannedDrafts), [plannedDrafts])
    const view = useReadiness(group, intent)
    const blocking = blockers(view.requirements)
    const blocked = !view.isPending && blocking.length > 0
    const readinessContext = view.context
    const checked = !view.isPending

    /** A quiet word on each launch choice: what it needs in this group, or "ready". */
    const badges = useMemo<LaunchBadges>(() => {
        if (!checked || group === '') return {}
        const wordFor = (launchChoice: Launch) =>
            needsBadge(
                readiness(
                    state,
                    group,
                    readinessContext,
                    intentOfDrafts(draftsFor(launchChoice))
                )
            )
        return {
            app: wordFor({ kind: 'app' }),
            template: wordFor({ kind: 'template' }),
            database: wordFor({
                kind: 'primitive',
                primitive: 'database',
                preset: 'postgres',
            }),
        }
    }, [checked, group, state, readinessContext])

    /** The other way in when there is no git host: a public image needs none. */
    const startFromImage =
        launch?.kind === 'app'
            ? () => {
                  setDrafts((current) =>
                      current.map((entry) =>
                          providerKind(entry.source.provider).family === 'git'
                              ? { ...entry, source: emptySource('docker-hub') }
                              : entry
                      )
                  )
              }
            : null

    const created = useCreateServiceWithVolumes(group, {
        onSuccess: (service) => {
            const sent = submitted.current
            if (sent === null) return
            submitted.current = null
            topologyStore(sent.projectId).update((current) =>
                addCreatedService(current, {
                    ...sent.spec,
                    serviceId: service.id,
                })
            )
            apply(
                (current) =>
                    setServiceEnvironments(
                        assignService(
                            current,
                            {
                                id: service.id,
                                name: service.name,
                                projectId: sent.projectId,
                            },
                            sent.groupId
                        ),
                        service.id,
                        sent.declarationIds
                    ),
                sent.draft === null
                    ? `Added service ${service.name}`
                    : `Saved service ${service.name} as a draft`
            )
            reset()
            onOpenChange(false)
            router.push(ServicesServiceId({ serviceId: service.id }))
        },
    })

    /**
     * The split import creates one row per compose service, then writes the whole plan (services,
     * ports, routes, bindings) to the topology under the ids the API returned.
     */
    const createdSplit = useCreateComposeServicesWithVolumes(group, {
        onSuccess: (createdList) => {
            const sent = submittedSplit.current
            if (sent === null) return
            submittedSplit.current = null
            const ids = new Map<string, string>()
            sent.plan.services.forEach((service, index) => {
                const row = createdList[index]
                if (row !== undefined) ids.set(service.name, row.id)
            })
            topologyStore(sent.projectId).update((current) =>
                applySplitPlan(
                    current,
                    sent.plan,
                    sent.composeName,
                    sent.compose,
                    { ids, environments: sent.environments }
                )
            )
            apply(
                (current) => {
                    let next = current
                    sent.plan.services.forEach((service, index) => {
                        const row = createdList[index]
                        if (row === undefined) return
                        next = setServiceEnvironments(
                            assignService(
                                next,
                                {
                                    id: row.id,
                                    name: row.name,
                                    projectId: sent.projectId,
                                },
                                sent.groupId
                            ),
                            row.id,
                            sent.declarationIds
                        )
                    })
                    return next
                },
                `Imported ${String(createdList.length)} compose ${createdList.length === 1 ? 'service' : 'services'}`
            )
            reset()
            onOpenChange(false)
            const first = createdList[0]
            if (first !== undefined)
                router.push(ServicesServiceId({ serviceId: first.id }))
        },
    })

    function reset() {
        tracked.current = {}
        submittedSplit.current = null
        setStep('launch')
        setLaunch(null)
        setDrafts([])
        setLinks([])
        setName('')
        setPicked(null)
        setTierEdit(null)
        setOwnerEdit(null)
        setOff(new Set())
        setChoosingGroup(false)
    }

    function changeOpen(next: boolean) {
        if (!next && (created.pending || createdSplit.pending)) return
        if (!next) reset()
        onOpenChange(next)
    }

    function pick(choice: Launch) {
        if (choice.kind === 'compose-split') {
            setLaunch(choice)
            setDrafts([])
            setLinks([])
            setName('')
            setStep('import')
            return
        }
        const defaults = groupDefaults(state, group)
        const started = draftsFor(choice).map((entry) =>
            startDraft(entry, defaults)
        )
        tracked.current = Object.fromEntries(
            started.map((entry) => [entry.draft.key, entry.tracked])
        )
        const next = started.map((entry) => entry.draft)
        setLaunch(choice)
        setDrafts(next)
        if (choice.kind === 'compose' && choice.links !== undefined) {
            // A compose name may be slugged for the component; carry the wires to the new names.
            const nameOf = new Map(
                choice.components.map((component, index) => [
                    component.name,
                    next[index]?.name ?? component.name,
                ])
            )
            setLinks(
                choice.links.map((link) => ({
                    ...link,
                    from: nameOf.get(link.from) ?? link.from,
                    to: nameOf.get(link.to) ?? link.to,
                }))
            )
        } else {
            setLinks(proposeLinks(next))
        }
        setStep('name')
    }

    /** Another group: its defaults replace the old ones, except in fields edited by hand in this sheet. */
    function changeGroup(next: string) {
        const defaults = groupDefaults(state, next)
        const retargeted = drafts.map((entry) => {
            const before = tracked.current[entry.key]
            return before === undefined
                ? { draft: entry, tracked: null }
                : retargetDraft(entry, before, defaults)
        })
        for (const entry of retargeted) {
            if (entry.tracked !== null)
                tracked.current[entry.draft.key] = entry.tracked
        }
        setDrafts(retargeted.map((entry) => entry.draft))
        setPicked(next)
    }

    /**
     * Never refused for a missing prerequisite: with nothing blocking the service is created; with
     * blockers it is saved as a draft that records them and cannot deploy until they are fixed. A
     * group with no project behind it can only hold a draft, kept in this browser (Preview).
     */
    function submit() {
        // Enter inside the form can submit again while the first request is still running.
        if (slotProblem !== null || view.isPending || created.pending) return
        const first = drafts[0]
        if (first === undefined) return
        const unmet = blocking.map((entry) => entry.id)
        const asDraft = unmet.length > 0
        if (projectId === null) {
            if (!asDraft) return
            const id = treeId('svc')
            apply(
                (current) =>
                    setServiceEnvironments(
                        assignService(
                            current,
                            { id, name: name.trim(), projectId: null },
                            group
                        ),
                        id,
                        declarationIds
                    ),
                `Saved ${name.trim()} as a draft`
            )
            const legacy = draftSetupFor(unmet, intent)
            if (legacy !== undefined) markDraft(id, legacy.unmet, legacy.intent)
            reset()
            onOpenChange(false)
            return
        }
        const compose = launch?.kind === 'compose' ? launch.compose : undefined
        const spec = specFromDrafts(drafts, links, {
            projectId,
            name: name.trim(),
            scope: 'project',
            environments: chosenNames,
            dependencies: [],
            baseDomain: null,
            tier,
            owner,
            ...(compose === undefined ? {} : { compose }),
        })
        submitted.current = {
            spec,
            projectId,
            groupId: group,
            declarationIds,
            draft: asDraft ? { unmet, intent } : null,
        }
        // The API row describes the service's first component; the compose volumes
        // of that component are persisted once the row has an id to name them.
        const volumes =
            launch?.kind === 'compose'
                ? (launch.components[0]?.volumes ?? [])
                : []
        created.mutate({
            body: bodyOf(
                name.trim(),
                first,
                connections,
                draftSetupFor(unmet, intent)
            ),
            projectId,
            volumes,
            releasePolicy: releasePolicyOf(first.source),
        })
    }

    /**
     * The split import: one row per compose service, each from its own component draft. A group
     * with no project behind it can only hold drafts, exactly like the single-service path.
     */
    function submitSplit() {
        if (launch?.kind !== 'compose-split') return
        if (splitProblems.length > 0 || view.isPending || createdSplit.pending)
            return
        const plan = launch.plan
        const unmet = blocking.map((entry) => entry.id)
        const asDraft = unmet.length > 0
        if (projectId === null) {
            if (!asDraft) return
            const createdDrafts = plan.services.map((service) => ({
                id: treeId('svc'),
                name: slugOf(service.name),
            }))
            apply(
                (current) =>
                    createdDrafts.reduce(
                        (next, service) =>
                            setServiceEnvironments(
                                assignService(
                                    next,
                                    {
                                        id: service.id,
                                        name: service.name,
                                        projectId: null,
                                    },
                                    group
                                ),
                                service.id,
                                declarationIds
                            ),
                        current
                    ),
                `Saved ${String(createdDrafts.length)} services as drafts`
            )
            const legacy = draftSetupFor(unmet, intent)
            if (legacy !== undefined)
                for (const service of createdDrafts)
                    markDraft(service.id, legacy.unmet, legacy.intent)
            reset()
            onOpenChange(false)
            return
        }
        const defaults = groupDefaults(state, group)
        const requests = plan.services.flatMap((service) => {
            const draft = draftsFor({
                kind: 'compose',
                components: service.components,
                ...(launch.compose === undefined
                    ? {}
                    : { compose: launch.compose }),
                path: launch.path,
            })[0]
            if (draft === undefined) return []
            const started = startDraft(draft, defaults).draft
            return [
                {
                    body: bodyOf(
                        slugOf(service.name),
                        started,
                        connections,
                        draftSetupFor(unmet, intent)
                    ),
                    projectId,
                    volumes: service.components[0]?.volumes ?? [],
                    releasePolicy: releasePolicyOf(started.source),
                },
            ]
        })
        if (requests.length !== plan.services.length) return
        submittedSplit.current = {
            plan,
            projectId,
            groupId: group,
            declarationIds,
            composeName: launch.path,
            ...(launch.compose === undefined
                ? {}
                : { compose: launch.compose }),
            environments: chosenNames,
            draft: asDraft ? { unmet, intent } : null,
        }
        createdSplit.mutate(requests)
    }

    const shownSteps = splitPlan === null ? STEPS : IMPORT_STEPS
    const index = shownSteps.findIndex((entry) => entry.id === step)
    const canCreate =
        splitPlan === null
            ? slotProblem === null && drafts.length > 0 && !view.isPending
            : splitProblems.length === 0 &&
              splitDrafts.length > 0 &&
              !view.isPending

    const setupBox = (
        <SetupBox
            view={view}
            groupId={group}
            onUseImage={startFromImage}
            onChooseGroup={() => {
                setStep('name')
                setChoosingGroup(true)
            }}
        />
    )

    const footer = (
        <>
            {step === 'launch' ? (
                <Button
                    onClick={() => {
                        changeOpen(false)
                    }}
                >
                    Cancel
                </Button>
            ) : (
                <Button
                    disabled={created.pending || createdSplit.pending}
                    onClick={() => {
                        setStep(
                            shownSteps[Math.max(index - 1, 0)]?.id ?? 'launch'
                        )
                    }}
                >
                    Back
                </Button>
            )}
            {step === 'name' ? (
                <>
                    <Button
                        disabled={slotProblem !== null}
                        onClick={() => {
                            setStep('components')
                        }}
                    >
                        Customise components
                    </Button>
                    <Button
                        type="submit"
                        variant="primary"
                        loading={created.pending}
                        disabled={!canCreate}
                    >
                        {blocked ? 'Create as draft' : 'Create now'}
                    </Button>
                </>
            ) : null}
            {step === 'components' ? (
                <Button type="submit" variant="primary">
                    Next: wiring
                </Button>
            ) : null}
            {step === 'wiring' ? (
                <Button
                    type="submit"
                    variant="primary"
                    loading={created.pending}
                    disabled={!canCreate}
                >
                    {blocked ? 'Create as draft' : 'Create service'}
                </Button>
            ) : null}
            {step === 'import' && splitPlan !== null ? (
                <Button
                    type="submit"
                    variant="primary"
                    loading={createdSplit.pending}
                    disabled={!canCreate}
                >
                    {blocked
                        ? `Save ${String(splitPlan.services.length)} services as drafts`
                        : `Import ${String(splitPlan.services.length)} ${splitPlan.services.length === 1 ? 'service' : 'services'}`}
                </Button>
            ) : null}
        </>
    )

    return (
        <Sheet open={open} onOpenChange={changeOpen}>
            <SheetContent
                title="Add a service"
                description={`Step ${String(index + 1)} of ${String(shownSteps.length)}: ${shownSteps[index]?.label ?? ''}`}
                size="xl"
                footer={footer}
                onSubmit={(event) => {
                    event.preventDefault()
                    if (step === 'components') {
                        // Advance even with problems: the wiring step lists them and offers
                        // "Create as draft". Refusing here was the one place the draft promise broke.
                        setStep('wiring')
                    } else if (step === 'import') {
                        submitSplit()
                    } else if (step === 'name' || step === 'wiring') {
                        submit()
                    }
                }}
            >
                <ol
                    aria-label="Steps"
                    className="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-sm"
                >
                    {shownSteps.map((entry, at) => (
                        <li
                            key={entry.id}
                            aria-current={
                                entry.id === step ? 'step' : undefined
                            }
                            className={cn(
                                'inline-flex items-center gap-1.5',
                                entry.id === step
                                    ? 'font-medium'
                                    : 'text-muted-foreground'
                            )}
                        >
                            {at < index ? (
                                <Check aria-hidden className="size-4" />
                            ) : (
                                <span aria-hidden>{String(at + 1)}.</span>
                            )}
                            {entry.label}
                            {at < index ? (
                                <span className="sr-only"> (done)</span>
                            ) : null}
                        </li>
                    ))}
                </ol>

                {step === 'launch' ? (
                    <LaunchStep onPick={pick} badges={badges} />
                ) : null}

                {step === 'import' && launch?.kind === 'compose-split' ? (
                    <ComposeSplitStep
                        plan={launch.plan}
                        path={launch.path}
                        names={splitNames}
                        problems={splitProblems}
                        unresolved={launch.unresolved ?? []}
                    />
                ) : null}

                {step === 'name' ? (
                    <NameStep
                        state={state}
                        name={name}
                        onName={setName}
                        nameProblem={slotProblem}
                        groupId={group}
                        onGroup={changeGroup}
                        quick={quick}
                        drafts={drafts}
                        setup={setupBox}
                        blocked={blocked}
                        groupPickerOpen={choosingGroup}
                        onGroupPickerOpen={setChoosingGroup}
                    />
                ) : null}

                {step === 'components' ? (
                    <ComponentsStep
                        drafts={drafts}
                        links={links}
                        onChange={(nextDrafts, nextLinks) => {
                            setDrafts(nextDrafts)
                            setLinks(nextLinks)
                        }}
                        connections={connections}
                        services={projectServices}
                        choices={choices}
                        problems={componentProblems}
                        environments={chosenNames}
                        serviceName={name}
                        groupName={groupById(state, group)?.name ?? ''}
                    />
                ) : null}

                {step === 'wiring' ? (
                    <WiringStep
                        drafts={drafts}
                        links={links}
                        onDrafts={setDrafts}
                        onLinks={setLinks}
                        choices={choices}
                        tier={tier}
                        onTier={setTierEdit}
                        owner={owner}
                        onOwner={setOwnerEdit}
                        environments={environments}
                        chosen={new Set(chosenNames)}
                        onToggleEnvironment={(envName) => {
                            setOff((current) => {
                                const next = new Set(current)
                                if (next.has(envName)) next.delete(envName)
                                else next.add(envName)
                                return next
                            })
                        }}
                        manifest={manifest}
                        problems={componentProblems}
                        setup={setupBox}
                        generatedHost={view.context.platformHost ?? null}
                        serviceName={name}
                    />
                ) : null}
            </SheetContent>
        </Sheet>
    )
}
