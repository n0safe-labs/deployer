'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    Checkbox,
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
import { RegistryBrowserSheet } from '@/domains/registries/components/registry-browser-sheet'
import { messageOf, splitRepository } from '@/domains/source/models/detect'
import {
    PROVIDER_FAMILY_LABEL,
    PROVIDERS,
    connectionsFor,
    imageRefOf,
    providerKind,
    repositoryLocationFor,
    splitImage,
    providersOf,
    refTypesFor,
    switchProvider,
    type ProviderFamily,
    type ProviderValue,
    type RefType,
    type SourceConnection,
    type SourceDecl,
    type TargetPlatform,
} from '@/domains/source/model'
import {
    policyForRefType,
    releaseModesFor,
    rewritePolicyRef,
    triggerForMode,
} from '@/domains/source/models/rules'
import { UploadArchiveField } from '@/domains/source/upload/upload-archive-field'
import { useTemplates } from '@/domains/templates/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { SettingsIntegrations, SettingsRegistries } from '@/routes'

const FAMILIES: readonly { value: ProviderFamily; label: string }[] = [
    { value: 'git', label: 'Git host' },
    { value: 'registry', label: 'Image' },
    { value: 'archive', label: 'Files' },
    { value: 'template', label: 'Template' },
    { value: 'platform', label: 'Service' },
]

const FAMILY_VALUES = FAMILIES.map((entry) => entry.value)
const PROVIDER_VALUES = PROVIDERS.map((entry) => entry.value)

function asFamily(value: string): ProviderFamily {
    return FAMILY_VALUES.find((entry) => entry === value) ?? 'git'
}
function asProvider(value: string, fallback: ProviderValue): ProviderValue {
    return PROVIDER_VALUES.find((entry) => entry === value) ?? fallback
}
function asRef(value: string, fallback: RefType): RefType {
    const all: RefType[] = [
        'branch',
        'tag',
        'commit',
        'version',
        'digest',
        'pattern',
        'latest',
    ]
    return all.find((entry) => entry === value) ?? fallback
}
function asPlatform(value: string): TargetPlatform {
    return value === 'linux/amd64' || value === 'linux/arm64' ? value : 'auto'
}

const LOCATION: Partial<
    Record<ProviderValue, { label: string; hint: string; placeholder: string }>
> = {
    github: {
        label: 'Repository',
        hint: 'Owner and name, as on github.com.',
        placeholder: 'acme/api',
    },
    gitlab: {
        label: 'Project',
        hint: 'The path of the project, group included.',
        placeholder: 'acme/platform/api',
    },
    bitbucket: {
        label: 'Repository',
        hint: 'Workspace and repository.',
        placeholder: 'acme/api',
    },
    gitea: {
        label: 'Repository URL',
        hint: 'The clone URL of the repository.',
        placeholder: 'https://git.example.com/acme/api.git',
    },
    'git-url': {
        label: 'Repository URL',
        hint: 'Any URL git can clone, over https or ssh.',
        placeholder: 'https://git.example.com/acme/api.git',
    },
    'docker-hub': {
        label: 'Image',
        hint: 'The name on Docker Hub. Official images have no owner.',
        placeholder: 'postgres or acme/api',
    },
    ghcr: {
        label: 'Image',
        hint: 'Owner and name; the host ghcr.io is added for you.',
        placeholder: 'acme/api',
    },
    'gitlab-registry': {
        label: 'Image',
        hint: 'The project path and image name.',
        placeholder: 'acme/platform/api',
    },
    quay: {
        label: 'Image',
        hint: 'Namespace and name; the host quay.io is added for you.',
        placeholder: 'acme/api',
    },
    ecr: {
        label: 'Repository',
        hint: 'The ECR repository name.',
        placeholder: 'acme/api',
    },
    gar: {
        label: 'Image',
        hint: 'Project, repository and image as in the console.',
        placeholder: 'my-project/images/api',
    },
    acr: {
        label: 'Repository',
        hint: 'The repository name in the registry.',
        placeholder: 'acme/api',
    },
    'registry-url': {
        label: 'Image',
        hint: 'The image path in your registry, without the host.',
        placeholder: 'team/api',
    },
    'archive-url': {
        label: 'Archive address',
        hint: 'A link to a .zip or .tar.gz that the platform can download without signing in.',
        placeholder: 'https://downloads.example.com/api-2.4.tar.gz',
    },
}

const HOST_HINT: Partial<Record<ProviderValue, string>> = {
    ecr: '123456789012.dkr.ecr.eu-west-1.amazonaws.com',
    gar: 'europe-docker.pkg.dev',
    acr: 'acme.azurecr.io',
    'registry-url': 'registry.example.com',
}

/**
 * Where a component comes from.
 *
 * Choosing a provider changes everything below it: a git host asks for a repository, a branch or
 * tag and what starts a release; a registry asks for an image and a tag (and never for a branch);
 * an upload asks for a file. Nothing here knows how the source is built; that is the next section.
 */
export function SourceEditor({
    source,
    onChange,
    connections,
    services,
}: {
    source: SourceDecl
    onChange: (next: SourceDecl) => void
    connections: readonly SourceConnection[]
    /** Other services of this project, for "the image of another service". */
    services: readonly { id: string; name: string }[]
}) {
    const kind = providerKind(source.provider)
    const accounts = connectionsFor(source.provider, connections)
    const registryHost =
        kind.family === 'registry' && source.connectionId !== null
            ? (accounts
                  .find((entry) => entry.id === source.connectionId)
                  ?.detail.trim() ?? '')
            : ''
    const registryAccount =
        kind.family === 'registry'
            ? (accounts.find((entry) => entry.id === source.connectionId) ??
              (accounts.length === 1 ? accounts[0] : undefined))
            : undefined
    const [browsing, setBrowsing] = useState(false)
    const set = (patch: Partial<SourceDecl>) => {
        onChange({ ...source, ...patch })
    }

    // One account that fits is the account: choosing it for the operator is what they would do.
    useEffect(() => {
        const only = accounts[0]
        if (
            kind.connection !== null &&
            source.connectionId === null &&
            accounts.length === 1 &&
            only !== undefined &&
            kind.connectionRequired
        ) {
            onChange({ ...source, connectionId: only.id })
        }
    }, [accounts, kind.connection, kind.connectionRequired, onChange, source])

    const locationCopy = LOCATION[source.provider]
    const refTypes = refTypesFor(source.provider)
    const family = kind.family
    const image = imageRefOf(source)
    const browsesRepository =
        family === 'git' &&
        kind.connection !== null &&
        kind.connection !== 'registry'
    const selectedConnection =
        accounts.find((entry) => entry.id === source.connectionId) ?? null
    const connectionRefusal = selectedConnection?.refusal ?? null
    const browseEnabled =
        browsesRepository &&
        source.connectionId !== null &&
        selectedConnection !== null &&
        connectionRefusal === null
    const repository = splitRepository(source.location)
    const repos = useConnectionRepositories(source.connectionId, browseEnabled)
    const branches = useConnectionBranches(
        source.connectionId,
        repository.owner,
        repository.repo,
        browseEnabled && source.refType === 'branch'
    )
    const templates = useTemplates()
    const templateOptions = (templates.data ?? []).map((entry) => ({
        value: entry.key,
        label: entry.name,
        description:
            entry.description === ''
                ? 'No description reported.'
                : entry.description,
    }))
    // A saved template the active catalogue no longer lists is still shown, so the form
    // never silently drops the choice when a template is archived.
    if (
        source.provider === 'template' &&
        source.location.trim() !== '' &&
        !templateOptions.some((entry) => entry.value === source.location)
    ) {
        templateOptions.unshift({
            value: source.location,
            label: source.location,
            description: 'Not in the current catalogue',
        })
    }
    const repositoryLocation = (fullName: string) =>
        repositoryLocationFor(source.provider, fullName, selectedConnection)
    const repoOptions = (repos.data?.repositories ?? []).map((entry) => ({
        value: repositoryLocation(entry.fullName),
        label: entry.fullName,
        description: `${entry.private ? 'Private' : 'Public'} · ${entry.defaultBranch}${entry.description === null || entry.description === '' ? '' : ` · ${entry.description}`}`,
    }))
    // A saved repository the listing does not contain (the app lost access, or a
    // different account is chosen) is still shown, so the form never silently drops it.
    if (
        source.location.trim() !== '' &&
        !repoOptions.some((entry) => entry.value === source.location)
    ) {
        repoOptions.unshift({
            value: source.location,
            label: source.location,
            description: 'Not in the current listing',
        })
    }
    const branchOptions = (branches.data?.branches ?? []).map((entry) => ({
        value: entry.name,
        label: entry.name,
        ...(entry.isDefault ? { description: 'Default branch' } : {}),
    }))
    if (
        source.refType === 'branch' &&
        source.ref.trim() !== '' &&
        !branchOptions.some((entry) => entry.value === source.ref)
    ) {
        branchOptions.unshift({
            value: source.ref,
            label: source.ref,
            description: 'Not in the current listing',
        })
    }
    const repoListReady =
        browseEnabled &&
        repos.data !== undefined &&
        repos.data.repositories.length > 0

    /** Keep a release policy's branch in step when the watched branch is the one changed. */
    const changeProvider = (provider: ProviderValue) => {
        const next = switchProvider(source, provider)
        const release = next.release
        if (
            release === undefined ||
            releaseModesFor(next).some((entry) => entry.value === release.mode)
        ) {
            onChange(next)
            return
        }
        // A git policy cannot survive a move to an image: keep its rules and scripts, but make
        // the mode legal for the new source instead of leaving an impossible release behind.
        onChange({
            ...next,
            release: { ...release, mode: 'manual' },
            trigger: 'manual',
        })
    }

    const changeRefType = (next: string) => {
        const refType = asRef(next, source.refType)
        const ref =
            refType === 'branch'
                ? 'main'
                : refType === 'version'
                  ? 'latest'
                  : ''
        const release =
            source.release === undefined
                ? undefined
                : policyForRefType(source.release, refType, ref)
        onChange({
            ...source,
            refType,
            ref,
            ...(release === undefined
                ? {}
                : { release, trigger: triggerForMode(release.mode) }),
        })
    }

    const defaultRefFor = (refType: RefType) =>
        refType === 'branch' ? 'main' : refType === 'version' ? 'latest' : ''

    const setRef = (next: string) => {
        const release = source.release
        set({
            ref: next,
            ...(release === undefined
                ? {}
                : { release: rewritePolicyRef(release, source.ref, next) }),
        })
    }

    /** Choosing a repository also chooses its default branch, as the provider reports it. */
    const chooseRepository = (location: string) => {
        const chosen = repos.data?.repositories.find(
            (entry) => repositoryLocation(entry.fullName) === location
        )
        const followsBranch = source.refType === 'branch'
        const nextRef =
            followsBranch && chosen !== undefined
                ? chosen.defaultBranch
                : source.ref
        const release = source.release
        set({
            location,
            ...(followsBranch && chosen !== undefined ? { ref: nextRef } : {}),
            ...(release === undefined
                ? {}
                : { release: rewritePolicyRef(release, source.ref, nextRef) }),
        })
    }

    /** A repository or image typed by hand resets the ref: a branch from the previous one is stale. */
    const changeLocation = (next: string) => {
        // An image typed with its tag (`nginx:alpine`) carries the tag in the name; splitting it keeps
        // the reference from becoming `nginx:alpine:latest`, which Docker refuses.
        if (family === 'registry' && next !== '') {
            const parts = splitImage(next)
            if (
                parts.refType === 'digest' ||
                parts.ref !== 'latest' ||
                next.includes(':')
            ) {
                const release = source.release
                set({
                    location: parts.location,
                    ...(parts.host === '' ? {} : { host: parts.host }),
                    refType: parts.refType,
                    ref: parts.ref,
                    ...(release === undefined
                        ? {}
                        : {
                              release: rewritePolicyRef(
                                  release,
                                  source.ref,
                                  parts.ref
                              ),
                          }),
                })
                return
            }
        }
        const ref = defaultRefFor(source.refType)
        const release = source.release
        set({
            location: next,
            ref,
            ...(release === undefined
                ? {}
                : { release: rewritePolicyRef(release, source.ref, ref) }),
        })
    }

    /** Another account cannot read the old repository or image: clear both and realign the rules. */
    const changeAccount = (nextId: string | null) => {
        const ref = defaultRefFor(source.refType)
        const release = source.release
        const account = accounts.find((entry) => entry.id === nextId)
        const suppliedHost =
            kind.family === 'registry' && account !== undefined
                ? account.detail.trim()
                : ''
        set({
            connectionId: nextId,
            location: '',
            ref,
            ...(suppliedHost === '' ? {} : { host: suppliedHost }),
            ...(release === undefined
                ? {}
                : { release: rewritePolicyRef(release, source.ref, ref) }),
        })
    }

    return (
        <div className="space-y-4">
            <Field label="Comes from" group>
                <SegmentedControl
                    aria-label="Where the component comes from"
                    value={family}
                    onValueChange={(next) => {
                        const target = providersOf(asFamily(next))[0]
                        if (target !== undefined) changeProvider(target.value)
                    }}
                    options={FAMILIES}
                />
            </Field>
            <p className="text-muted-foreground text-sm">
                {PROVIDER_FAMILY_LABEL[family]}.
            </p>

            {providersOf(family).length > 1 ? (
                <Field label="Provider" hint={kind.hint}>
                    <Select
                        value={source.provider}
                        onValueChange={(next) => {
                            changeProvider(asProvider(next, source.provider))
                        }}
                        options={providersOf(family).map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                        }))}
                    />
                </Field>
            ) : (
                <p className="text-muted-foreground text-sm">{kind.hint}</p>
            )}

            {kind.connection !== null ? (
                <Field
                    label={
                        kind.family === 'git' ? 'Account' : 'Registry account'
                    }
                    hint={
                        kind.connectionRequired
                            ? `The connected ${kind.label} account the platform reads it with.`
                            : 'Only for a private image. A public image needs no account.'
                    }
                    {...(kind.connectionRequired && source.connectionId === null
                        ? { required: true }
                        : { optional: !kind.connectionRequired })}
                >
                    {accounts.length === 0 ? (
                        <InlineAlert
                            tone={kind.connectionRequired ? 'warn' : 'info'}
                        >
                            No {kind.label} account is connected.{' '}
                            <AppLink
                                href={
                                    kind.connection === 'registry'
                                        ? SettingsRegistries()
                                        : SettingsIntegrations()
                                }
                                className="underline"
                            >
                                {kind.connection === 'registry'
                                    ? 'Add a registry'
                                    : 'Connect one in Integrations'}
                            </AppLink>
                            , then come back: your answers here stay.
                        </InlineAlert>
                    ) : (
                        <Select
                            value={source.connectionId ?? NONE}
                            onValueChange={(next) => {
                                changeAccount(next === NONE ? null : next)
                            }}
                            options={[
                                ...(kind.connectionRequired
                                    ? []
                                    : [
                                          {
                                              value: NONE,
                                              label: 'No account (public)',
                                          },
                                      ]),
                                ...accounts.map((entry) => ({
                                    value: entry.id,
                                    label: entry.name,
                                    description: entry.active
                                        ? entry.detail
                                        : `${entry.detail} · not working`,
                                })),
                            ]}
                            placeholder="Choose an account"
                        />
                    )}
                </Field>
            ) : null}

            {connectionRefusal !== null ? (
                <InlineAlert tone="warn" title={connectionRefusal}>
                    {selectedConnection?.baseUrl === undefined
                        ? 'The last probe did not prove this account. Open Integrations to probe or replace it.'
                        : `The last probe did not prove ${selectedConnection.baseUrl}. Open Integrations to probe or replace it.`}
                </InlineAlert>
            ) : null}

            {family === 'git' ||
            family === 'registry' ||
            source.provider === 'archive-url' ? (
                <>
                    {family === 'registry' && kind.host === null ? (
                        <Field
                            label="Registry host"
                            hint={
                                registryHost === ''
                                    ? 'Where the registry answers, without https://.'
                                    : `From the chosen account: ${registryHost}.`
                            }
                            required
                        >
                            <TextInput
                                value={
                                    registryHost === ''
                                        ? source.host
                                        : registryHost
                                }
                                onChange={(event) => {
                                    set({ host: event.target.value.trim() })
                                }}
                                placeholder={
                                    HOST_HINT[source.provider] ??
                                    'registry.example.com'
                                }
                                mono
                                autoComplete="off"
                                disabled={registryHost !== ''}
                            />
                        </Field>
                    ) : null}
                    {locationCopy !== undefined ? (
                        <Field
                            label={locationCopy.label}
                            hint={
                                browsesRepository
                                    ? 'The repositories the chosen account can read. Choosing one also chooses its default branch.'
                                    : locationCopy.hint
                            }
                            required
                        >
                            {repoListReady ? (
                                <Select
                                    value={
                                        source.location === ''
                                            ? undefined
                                            : source.location
                                    }
                                    onValueChange={chooseRepository}
                                    placeholder="Choose a repository"
                                    options={repoOptions}
                                />
                            ) : (
                                <TextInput
                                    value={source.location}
                                    onChange={(event) => {
                                        changeLocation(
                                            event.target.value.trim()
                                        )
                                    }}
                                    placeholder={locationCopy.placeholder}
                                    mono
                                    autoComplete="off"
                                />
                            )}
                            {family === 'registry' &&
                            registryAccount !== undefined ? (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        setBrowsing(true)
                                    }}
                                >
                                    Browse {registryAccount.name}
                                </Button>
                            ) : null}
                            {browseEnabled && repos.isFetching ? (
                                <p className="text-muted-foreground text-xs">
                                    Reading the repositories…
                                </p>
                            ) : null}
                            {browseEnabled && repos.error !== null ? (
                                <InlineAlert
                                    tone="warn"
                                    title="The repositories could not be listed"
                                >
                                    {messageOf(
                                        repos.error,
                                        `${kind.label} did not answer. You can still type the repository above.`
                                    )}
                                </InlineAlert>
                            ) : null}
                            {browseEnabled &&
                            repos.data?.repositories.length === 0 ? (
                                <p className="text-muted-foreground text-xs">
                                    This account can read no repository. Check
                                    the account&apos;s repository access, then
                                    come back.
                                </p>
                            ) : null}
                        </Field>
                    ) : null}
                </>
            ) : null}

            {refTypes.length > 0 ? (
                <div className="grid gap-4 sm:grid-cols-[minmax(0,12rem)_1fr]">
                    <Field
                        label={family === 'git' ? 'Follow' : 'Pick by'}
                        group
                    >
                        <Select
                            value={source.refType}
                            onValueChange={(next) => {
                                changeRefType(next)
                            }}
                            options={refTypes.map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                                description: entry.hint,
                            }))}
                        />
                    </Field>
                    <Field
                        label={
                            refTypes.find(
                                (entry) => entry.value === source.refType
                            )?.label ?? 'Reference'
                        }
                        hint={
                            refTypes.find(
                                (entry) => entry.value === source.refType
                            )?.hint
                        }
                        required
                    >
                        {browseEnabled &&
                        source.refType === 'branch' &&
                        branches.data !== undefined &&
                        branches.data.branches.length > 0 ? (
                            <Select
                                value={
                                    source.ref === '' ? undefined : source.ref
                                }
                                onValueChange={setRef}
                                placeholder="Choose a branch"
                                options={branchOptions}
                            />
                        ) : (
                            <TextInput
                                value={source.ref}
                                onChange={(event) => {
                                    setRef(event.target.value.trim())
                                }}
                                placeholder={REF_PLACEHOLDER[source.refType]}
                                mono
                                autoComplete="off"
                            />
                        )}
                        {browseEnabled &&
                        source.refType === 'branch' &&
                        branches.isFetching ? (
                            <p className="text-muted-foreground text-xs">
                                Reading the branches…
                            </p>
                        ) : null}
                        {browseEnabled &&
                        source.refType === 'branch' &&
                        branches.error !== null ? (
                            <InlineAlert
                                tone="warn"
                                title="The branches could not be listed"
                            >
                                {messageOf(
                                    branches.error,
                                    `${kind.label} did not answer. You can still type the branch above.`
                                )}
                            </InlineAlert>
                        ) : null}
                    </Field>
                </div>
            ) : null}

            {source.provider === 'upload' ? (
                <Field
                    label="Archive"
                    hint="A .zip or .tar.gz of the project folder. The bytes are kept in this tab and sent to the platform's preview store when it is available."
                    required
                >
                    <UploadArchiveField source={source} onChange={set} />
                </Field>
            ) : null}

            {source.provider === 'template' ? (
                <Field
                    label="Template"
                    hint="The template provides the code and the starting settings; you can change both afterwards."
                    required
                >
                    {templates.isPending ? (
                        <p className="text-muted-foreground text-xs">
                            Reading the template catalogue…
                        </p>
                    ) : templates.error !== null ? (
                        <InlineAlert
                            tone="warn"
                            title="The template catalogue could not be read"
                        >
                            {messageOf(
                                templates.error,
                                'The API did not answer. Try again in a moment.'
                            )}
                        </InlineAlert>
                    ) : templateOptions.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            The platform has no active template this form can
                            read.
                        </p>
                    ) : (
                        <Select
                            value={
                                source.location === ''
                                    ? undefined
                                    : source.location
                            }
                            onValueChange={(next) => {
                                set({ location: next })
                            }}
                            placeholder="Choose a template"
                            options={templateOptions}
                        />
                    )}
                </Field>
            ) : null}

            {source.provider === 'service' ? (
                <Field
                    label="Service"
                    hint="Runs the image that service builds, so a release of it can start a release here."
                    required
                >
                    {services.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            This project has no other service yet.
                        </p>
                    ) : (
                        <Select
                            value={
                                source.location === ''
                                    ? undefined
                                    : source.location
                            }
                            onValueChange={(next) => {
                                set({ location: next })
                            }}
                            placeholder="Choose a service"
                            options={services.map((entry) => ({
                                value: entry.id,
                                label: entry.name,
                            }))}
                        />
                    )}
                </Field>
            ) : null}

            {family === 'git' ? (
                <>
                    <Field
                        label="Folder in the repository"
                        hint="For a monorepo: where this component lives. Empty is the root."
                        optional
                    >
                        <TextInput
                            value={source.rootDirectory}
                            onChange={(event) => {
                                set({
                                    rootDirectory: event.target.value.trim(),
                                })
                            }}
                            placeholder="apps/api"
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    {source.trigger === 'push' ? (
                        <Field
                            label="Only for changes in"
                            hint="One path or glob per line. Empty releases on every push."
                            optional
                        >
                            <Textarea
                                value={source.watchPaths.join('\n')}
                                onChange={(event) => {
                                    set({
                                        watchPaths: event.target.value
                                            .split('\n')
                                            .map((line) => line.trim())
                                            .filter((line) => line !== ''),
                                    })
                                }}
                                rows={2}
                                placeholder={'apps/api/**\npackages/shared/**'}
                                className="font-mono"
                            />
                        </Field>
                    ) : null}
                    <Checkbox
                        checked={source.submodules}
                        onCheckedChange={(checked) => {
                            set({ submodules: checked })
                        }}
                        label="Fetch git submodules"
                        description="Needs the account to be able to read them too."
                    />
                </>
            ) : null}

            {family === 'registry' ? (
                <Field
                    label="Architecture"
                    hint="Auto uses the architecture of the node it runs on. Pick one only for an image that publishes just one."
                    optional
                >
                    <Select
                        value={source.platform}
                        onValueChange={(next) => {
                            set({ platform: asPlatform(next) })
                        }}
                        options={[
                            { value: 'auto', label: 'The node’s own' },
                            { value: 'linux/amd64', label: 'linux/amd64' },
                            { value: 'linux/arm64', label: 'linux/arm64' },
                        ]}
                    />
                </Field>
            ) : null}

            {image !== null && image !== '' ? (
                <p className="text-muted-foreground text-xs">
                    Pulls{' '}
                    <span className="text-foreground font-mono">{image}</span>
                </p>
            ) : null}

            {browsing && registryAccount !== undefined ? (
                <RegistryBrowserSheet
                    registry={{
                        id: registryAccount.id,
                        name: registryAccount.name,
                        host: registryAccount.detail,
                    }}
                    open
                    onOpenChange={(next) => {
                        if (!next) setBrowsing(false)
                    }}
                    onUseImage={(reference) => {
                        const parts = splitImage(reference)
                        onChange({
                            ...source,
                            location: parts.location,
                            host: parts.host,
                            refType: parts.refType,
                            ref: parts.ref,
                        })
                    }}
                />
            ) : null}
        </div>
    )
}

const NONE = '__none__'

const REF_PLACEHOLDER: Record<RefType, string> = {
    branch: 'main',
    tag: 'v2.4.0',
    commit: '3f9c2ab',
    version: '16-alpine',
    pattern: '2.*',
    digest: 'sha256:…',
    latest: '',
}
