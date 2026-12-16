'use client'

import { useEffect, useState } from 'react'

import {
    Button,
    Checkbox,
    Field,
    InlineAlert,
    RadioGroup,
    Select,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { useGithubDetect } from '@/domains/integrations/hooks'
import type { SourceConnection } from '@/domains/source/model'
import {
    bestDetection,
    detectSummary,
    messageOf,
    splitRepository,
    type DetectedBuilder,
} from '@/domains/source/models/detect'
import {
    BUILD_PLACES,
    BUILDER_FIELDS,
    BUILDER_KINDS,
    needsBuild,
    type BuildArgDecl,
    type BuildNetwork,
    type BuildSecretDecl,
    type BuilderKind,
    type BuildDecl,
    type SourceDecl,
    type TargetPlatform,
    type TrailingSlash,
} from '@/domains/source/model'
import {
    VARIABLE_CATEGORY_LABEL,
    VARIABLES,
    insertVariable,
    isDynamic,
    resolveValue,
    valueProblems,
    type VariableContext,
} from '@/domains/source/models/variables'

function asBuilder(value: string, fallback: BuilderKind): BuilderKind {
    return (
        BUILDER_KINDS.find((entry) => entry.value === value)?.value ?? fallback
    )
}

function asPlatform(value: string): TargetPlatform {
    return value === 'linux/amd64' || value === 'linux/arm64' ? value : 'auto'
}

function asNetwork(value: string): BuildNetwork {
    return value === 'host' || value === 'none' ? value : 'default'
}

function asTrailingSlash(value: string): TrailingSlash {
    return value === 'always' || value === 'never' ? value : 'ignore'
}

function errorMessage(error: unknown): string {
    return messageOf(error, 'The repository could not be read.')
}

/** Insert a `${{ … }}` token into a value; the catalogue is the platform's contract. */
function VariableSelect({ onPick }: { onPick: (key: string) => void }) {
    return (
        <Select
            value={undefined}
            onValueChange={onPick}
            placeholder="Insert a variable…"
            aria-label="Insert a variable"
            className="w-full sm:w-64"
            options={VARIABLES.map((entry) => ({
                value: entry.key,
                label: `${VARIABLE_CATEGORY_LABEL[entry.category]} · ${entry.label}`,
                description: entry.description,
            }))}
        />
    )
}

function DynamicValue({
    value,
    onChange,
    secret = false,
    context,
    placeholder,
    ariaLabel,
}: {
    value: string
    onChange: (next: string) => void
    secret?: boolean
    context: Record<string, string>
    placeholder?: string
    ariaLabel: string
}) {
    const problems = valueProblems(value)
    const dynamic = isDynamic(value)
    const resolved = dynamic ? resolveValue(value, context) : null
    return (
        <div className="space-y-1">
            <TextInput
                value={value}
                onChange={(event) => {
                    onChange(event.target.value)
                }}
                type={secret ? 'password' : 'text'}
                placeholder={placeholder}
                mono
                aria-label={ariaLabel}
                autoComplete="off"
            />
            <div className="flex flex-wrap items-center gap-2">
                <VariableSelect
                    onPick={(key) => {
                        onChange(insertVariable(value, key))
                    }}
                />
                {dynamic && resolved !== null ? (
                    <span className="text-muted-foreground text-xs">
                        ={' '}
                        <span className="text-foreground font-mono">
                            {secret ? '••••••' : resolved.text}
                        </span>
                    </span>
                ) : null}
            </div>
            {problems.map((problem) => (
                <p key={problem} className="text-destructive text-xs">
                    {problem}
                </p>
            ))}
        </div>
    )
}

/**
 * How a source becomes an image: the builder, and only the settings that builder reads.
 *
 * It is a different question from where the source is. A repository on GitHub and the same one
 * on GitLab build the same way; one repository can build with a Dockerfile today and Nixpacks
 * tomorrow. A source that is already an image skips this whole section.
 */
export function BuildEditor({
    build,
    source,
    onChange,
    onDetected,
    context,
    connections = [],
}: {
    build: BuildDecl
    source: SourceDecl
    onChange: (next: BuildDecl) => void
    /** The detector's answer, so the form can also fill the runner and the ports. */
    onDetected?: (detected: DetectedBuilder) => void
    /** The values a build will actually see, for the preview under a dynamic value. */
    context?: VariableContext
    /** Connected accounts, to resolve the legacy GitHub app id the detector keys on. */
    connections?: readonly SourceConnection[]
}) {
    const repository = splitRepository(source.location)
    const connection =
        source.connectionId === null
            ? undefined
            : connections.find((entry) => entry.id === source.connectionId)
    // The detector still reads the legacy GitHub app row; a unified connection
    // carries that mirror id. A connection with no mirror cannot run detection.
    const legacyAppId =
        source.connectionId === null
            ? null
            : connection === undefined
              ? source.connectionId
              : (connection.legacyAppId ?? null)
    const detect = useGithubDetect(
        legacyAppId,
        repository.owner,
        repository.repo,
        { ref: source.ref }
    )
    const [detected, setDetected] = useState<DetectedBuilder | null>(null)
    const [detectedRef, setDetectedRef] = useState<string | null>(null)
    const detectedRefLabel =
        detectedRef === null || detectedRef === ''
            ? 'the default branch'
            : detectedRef
    const currentRefLabel =
        source.ref.trim() === '' ? 'the default branch' : source.ref.trim()

    // A different repository, ref or folder invalidates the previous answer.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- a new source identity invalidates the previous detection
        setDetected(null)
    }, [
        source.connectionId,
        source.location,
        source.ref,
        source.refType,
        source.rootDirectory,
        source.submodules,
    ])
    const canDetect =
        source.provider === 'github' &&
        legacyAppId !== null &&
        repository.owner !== '' &&
        repository.repo !== ''

    async function runDetect() {
        setDetected(null)
        const result = await detect.refetch()
        if (result.error !== null) return
        const best = bestDetection(
            result.data ?? { detected: [], defaultBuilder: null }
        )
        if (best === null) return
        setDetected(best)
        setDetectedRef(source.ref)
        onDetected?.(best)
    }

    if (!needsBuild(source)) {
        return (
            <InlineAlert tone="info" title="Nothing to build">
                This source is already an image, so it is pulled and run as it
                is. To build it yourself, choose a git host, an archive or a
                template as the source.
            </InlineAlert>
        )
    }
    const fields = BUILDER_FIELDS[build.builder]
    const set = (patch: Partial<BuildDecl>) => {
        onChange({ ...build, ...patch })
    }
    const setArg = (index: number, patch: Partial<BuildArgDecl>) => {
        onChange({
            ...build,
            args: build.args.map((entry, at) =>
                at === index ? { ...entry, ...patch } : entry
            ),
        })
    }
    const setSecret = (index: number, patch: Partial<BuildSecretDecl>) => {
        onChange({
            ...build,
            secrets: build.secrets.map((entry, at) =>
                at === index ? { ...entry, ...patch } : entry
            ),
        })
    }
    const variables = context?.values ?? {}
    const composeServices =
        detected?.config?.composeServices?.map((entry) => entry.name) ?? []

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-64">
                    <Field label="Builder" group>
                        <RadioGroup
                            aria-label="Builder"
                            value={build.builder}
                            onValueChange={(next) => {
                                set({ builder: asBuilder(next, build.builder) })
                            }}
                            options={BUILDER_KINDS.filter(
                                (entry) => entry.value !== 'auto'
                            ).map((entry) => ({
                                value: entry.value,
                                label: entry.label,
                                description: entry.hint,
                            }))}
                        />
                    </Field>
                </div>
                {source.provider === 'github' ? (
                    <Button
                        size="sm"
                        loading={detect.isFetching}
                        disabled={!canDetect}
                        onClick={() => {
                            void runDetect()
                        }}
                    >
                        Detect build settings
                    </Button>
                ) : null}
            </div>

            {source.provider === 'github' && !canDetect ? (
                <p className="text-muted-foreground text-xs">
                    Choose a GitHub account and a repository in Provider, then
                    detect what the repository needs.
                </p>
            ) : null}

            {build.builder === 'auto' ? (
                <InlineAlert tone="info" title="No builder chosen yet">
                    Press Detect build settings to read the repository and
                    choose one. You can pick a builder yourself instead; every
                    field stays editable.
                </InlineAlert>
            ) : null}

            {detect.error !== null ? (
                <InlineAlert tone="warn" title="Detection failed">
                    {errorMessage(detect.error)}
                </InlineAlert>
            ) : null}

            {detected !== null ? (
                <InlineAlert tone="info" title="Detection applied">
                    {detectSummary(detected)}
                </InlineAlert>
            ) : null}

            {detectedRef !== null && detectedRef !== source.ref ? (
                <InlineAlert
                    tone="warn"
                    title="The detection came from another ref"
                >
                    The builder was detected at {detectedRefLabel}, but the
                    source now follows {currentRefLabel}. Detect again, or check
                    every field below before creating the service.
                </InlineAlert>
            ) : null}

            {detected === null &&
            detect.data !== undefined &&
            !detect.isFetching &&
            detect.error === null &&
            detect.data.detected.length === 0 ? (
                <InlineAlert tone="info" title="Nothing conclusive">
                    The detector did not recognise the stack. Choose a builder
                    below and fill only the fields it asks for.
                </InlineAlert>
            ) : null}

            {fields.includes('composeFile') ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Compose file"
                        hint="Relative to the folder of the component."
                        required
                    >
                        <TextInput
                            value={build.composeFile}
                            onChange={(event) => {
                                set({ composeFile: event.target.value.trim() })
                            }}
                            placeholder="docker-compose.yml"
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    <Field
                        label="Compose service"
                        hint={
                            composeServices.length > 0
                                ? 'The service of the file this component builds.'
                                : 'The service name inside the compose file. Empty builds the first.'
                        }
                        optional
                    >
                        {composeServices.length > 0 ? (
                            <Select
                                value={
                                    build.composeService === ''
                                        ? undefined
                                        : build.composeService
                                }
                                onValueChange={(next) => {
                                    set({ composeService: next })
                                }}
                                placeholder="The first service"
                                options={composeServices.map((name) => ({
                                    value: name,
                                    label: name,
                                }))}
                            />
                        ) : (
                            <TextInput
                                value={build.composeService}
                                onChange={(event) => {
                                    set({
                                        composeService:
                                            event.target.value.trim(),
                                    })
                                }}
                                mono
                                autoComplete="off"
                            />
                        )}
                    </Field>
                </div>
            ) : null}

            {fields.includes('dockerfilePath') ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Dockerfile"
                        hint="Relative to the folder of the component."
                        required
                    >
                        <TextInput
                            value={build.dockerfilePath}
                            onChange={(event) => {
                                set({
                                    dockerfilePath: event.target.value.trim(),
                                })
                            }}
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    {fields.includes('context') ? (
                        <Field
                            label="Build context"
                            hint="The folder the Dockerfile’s COPY can see."
                            optional
                        >
                            <TextInput
                                value={build.context}
                                onChange={(event) => {
                                    set({ context: event.target.value.trim() })
                                }}
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                    {fields.includes('target') ? (
                        <Field
                            label="Target stage"
                            hint="For a multi-stage Dockerfile. Empty builds the last stage."
                            optional
                        >
                            <TextInput
                                value={build.target}
                                onChange={(event) => {
                                    set({ target: event.target.value.trim() })
                                }}
                                placeholder="runner"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                </div>
            ) : null}

            {fields.includes('runImage') ? (
                <Field
                    label="Run image"
                    hint="For buildpacks: the image the built app runs on. Empty uses the builder’s default."
                    optional
                >
                    <TextInput
                        value={build.runImage}
                        onChange={(event) => {
                            set({ runImage: event.target.value.trim() })
                        }}
                        placeholder="paketobuildpacks/run-jammy-base"
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {fields.includes('installCommand') ||
            fields.includes('buildCommand') ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    {fields.includes('installCommand') ? (
                        <Field
                            label="Install command"
                            hint="Empty lets the builder choose from your lockfile."
                            optional
                        >
                            <TextInput
                                value={build.installCommand}
                                onChange={(event) => {
                                    set({ installCommand: event.target.value })
                                }}
                                placeholder="npm ci"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                    {fields.includes('buildCommand') ? (
                        <Field
                            label="Build command"
                            hint={
                                build.builder === 'static'
                                    ? 'Turns your sources into the files that are served.'
                                    : 'Empty lets the builder choose.'
                            }
                            optional={build.builder !== 'static'}
                        >
                            <TextInput
                                value={build.buildCommand}
                                onChange={(event) => {
                                    set({ buildCommand: event.target.value })
                                }}
                                placeholder="npm run build"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                </div>
            ) : null}

            {fields.includes('outputDirectory') ? (
                <Field
                    label="Output folder"
                    hint="The folder the build writes, relative to the component’s folder."
                    required
                >
                    <TextInput
                        value={build.outputDirectory}
                        onChange={(event) => {
                            set({ outputDirectory: event.target.value.trim() })
                        }}
                        placeholder="dist"
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}
            {fields.includes('spaFallback') ? (
                <div className="space-y-3">
                    <Checkbox
                        checked={build.spaFallback}
                        onCheckedChange={(checked) => {
                            set({ spaFallback: checked })
                        }}
                        label="Single-page app fallback"
                        description="Unknown paths serve the index file, so client-side routes work on reload."
                    />
                    <Checkbox
                        checked={build.cleanUrls}
                        onCheckedChange={(checked) => {
                            set({ cleanUrls: checked })
                        }}
                        label="Clean URLs"
                        description="Serve /about from about.html. Directory indexes always work."
                    />
                </div>
            ) : null}
            {fields.includes('trailingSlash') ? (
                <Field
                    label="Trailing slash"
                    hint="Always adds a slash to extensionless paths, never removes it, ignore serves both."
                >
                    <Select
                        value={build.trailingSlash}
                        onValueChange={(next) => {
                            set({ trailingSlash: asTrailingSlash(next) })
                        }}
                        options={[
                            { value: 'ignore', label: 'Ignore' },
                            { value: 'always', label: 'Always' },
                            { value: 'never', label: 'Never' },
                        ]}
                    />
                </Field>
            ) : null}
            {fields.includes('cacheControlDefault') ||
            fields.includes('cacheControlAssets') ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    {fields.includes('cacheControlDefault') ? (
                        <Field
                            label="Cache-Control (default)"
                            hint="HTML and files outside /assets/. Empty sends no cache header."
                            optional
                        >
                            <TextInput
                                value={build.cacheControlDefault}
                                onChange={(event) => {
                                    set({
                                        cacheControlDefault:
                                            event.target.value.trim(),
                                    })
                                }}
                                placeholder="public, max-age=0, must-revalidate"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                    {fields.includes('cacheControlAssets') ? (
                        <Field
                            label="Cache-Control (/assets/)"
                            hint="Hashed assets. Empty keeps the one-year immutable default."
                            optional
                        >
                            <TextInput
                                value={build.cacheControlAssets}
                                onChange={(event) => {
                                    set({
                                        cacheControlAssets:
                                            event.target.value.trim(),
                                    })
                                }}
                                placeholder="public, max-age=31536000, immutable"
                                mono
                                autoComplete="off"
                            />
                        </Field>
                    ) : null}
                </div>
            ) : null}

            {fields.includes('builderImage') ? (
                <Field
                    label="Builder image"
                    hint="A Cloud Native Buildpacks builder, such as the Paketo or Heroku one."
                    required
                >
                    <TextInput
                        value={build.builderImage}
                        onChange={(event) => {
                            set({ builderImage: event.target.value.trim() })
                        }}
                        mono
                        autoComplete="off"
                    />
                </Field>
            ) : null}

            {fields.includes('args') ? (
                <Field
                    label={
                        build.builder === 'dockerfile'
                            ? 'Build arguments'
                            : 'Build environment'
                    }
                    hint={
                        build.builder === 'dockerfile'
                            ? 'Passed as --build-arg. A value may contain ${{ … }} variables, resolved for each build.'
                            : 'Set while building, not while running. A value may contain ${{ … }} variables.'
                    }
                    optional
                    group
                >
                    <div className="space-y-3">
                        {build.args.map((arg, index) => (
                            <div
                                key={index}
                                className="border-border space-y-2 rounded-md border p-2"
                            >
                                <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
                                    <TextInput
                                        value={arg.key}
                                        onChange={(event) => {
                                            setArg(index, {
                                                key: event.target.value.trim(),
                                            })
                                        }}
                                        placeholder="NAME"
                                        mono
                                        aria-label={`Name of build variable ${String(index + 1)}`}
                                        autoComplete="off"
                                    />
                                    <Checkbox
                                        checked={arg.secret}
                                        onCheckedChange={(checked) => {
                                            setArg(index, { secret: checked })
                                        }}
                                        label="Mask"
                                    />
                                    <Button
                                        size="sm"
                                        variant="quiet"
                                        onClick={() => {
                                            onChange({
                                                ...build,
                                                args: build.args.filter(
                                                    (_, at) => at !== index
                                                ),
                                            })
                                        }}
                                    >
                                        Remove
                                    </Button>
                                </div>
                                <DynamicValue
                                    value={arg.value}
                                    onChange={(next) => {
                                        setArg(index, { value: next })
                                    }}
                                    secret={arg.secret}
                                    context={variables}
                                    placeholder="value, or ${{ deployment.commitShort }}"
                                    ariaLabel={`Value of build variable ${String(index + 1)}`}
                                />
                            </div>
                        ))}
                        <Button
                            size="sm"
                            onClick={() => {
                                onChange({
                                    ...build,
                                    args: [
                                        ...build.args,
                                        { key: '', value: '', secret: false },
                                    ],
                                })
                            }}
                        >
                            Add a variable
                        </Button>
                        <p className="text-muted-foreground text-xs">
                            A value can mix text and variables:{' '}
                            <span className="font-mono">
                                {'v1.${{ deployment.commitShort }}'}
                            </span>
                            . Use the picker to insert one.
                        </p>
                    </div>
                </Field>
            ) : null}

            {fields.includes('secrets') ? (
                <Field
                    label="Service secrets"
                    hint="Secrets of the service, exposed to the build by name. They are mounted as files or environment, never passed as build arguments."
                    optional
                    group
                >
                    <div className="space-y-2">
                        {build.secrets.map((secret, index) => (
                            <div
                                key={index}
                                className="grid gap-2 sm:grid-cols-[1fr_auto_auto]"
                            >
                                <TextInput
                                    value={secret.name}
                                    onChange={(event) => {
                                        setSecret(index, {
                                            name: event.target.value.trim(),
                                        })
                                    }}
                                    placeholder="SENTRY_AUTH_TOKEN"
                                    mono
                                    aria-label={`Name of build secret ${String(index + 1)}`}
                                    autoComplete="off"
                                />
                                <Checkbox
                                    checked={secret.required}
                                    onCheckedChange={(checked) => {
                                        setSecret(index, { required: checked })
                                    }}
                                    label="Required"
                                />
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    onClick={() => {
                                        onChange({
                                            ...build,
                                            secrets: build.secrets.filter(
                                                (_, at) => at !== index
                                            ),
                                        })
                                    }}
                                >
                                    Remove
                                </Button>
                            </div>
                        ))}
                        <Button
                            size="sm"
                            onClick={() => {
                                onChange({
                                    ...build,
                                    secrets: [
                                        ...build.secrets,
                                        { name: '', required: false },
                                    ],
                                })
                            }}
                        >
                            Add a secret
                        </Button>
                    </div>
                </Field>
            ) : null}

            {fields.includes('platform') ||
            fields.includes('network') ||
            fields.includes('pull') ||
            fields.includes('ssh') ||
            fields.includes('cacheFrom') ? (
                <div className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        {fields.includes('platform') ? (
                            <Field
                                label="Build platform"
                                hint="The architecture the image is built for."
                            >
                                <Select
                                    value={build.platform}
                                    onValueChange={(next) => {
                                        set({ platform: asPlatform(next) })
                                    }}
                                    options={[
                                        {
                                            value: 'auto',
                                            label: 'The node’s own',
                                        },
                                        {
                                            value: 'linux/amd64',
                                            label: 'linux/amd64',
                                        },
                                        {
                                            value: 'linux/arm64',
                                            label: 'linux/arm64',
                                        },
                                    ]}
                                />
                            </Field>
                        ) : null}
                        {fields.includes('network') ? (
                            <Field
                                label="Build network"
                                hint="Host shares the builder's network; none blocks downloads."
                            >
                                <Select
                                    value={build.network}
                                    onValueChange={(next) => {
                                        set({ network: asNetwork(next) })
                                    }}
                                    options={[
                                        {
                                            value: 'default',
                                            label: 'The builder’s network',
                                        },
                                        {
                                            value: 'host',
                                            label: 'Host network',
                                        },
                                        { value: 'none', label: 'No network' },
                                    ]}
                                />
                            </Field>
                        ) : null}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                        {fields.includes('pull') ? (
                            <Checkbox
                                checked={build.pull}
                                onCheckedChange={(checked) => {
                                    set({ pull: checked })
                                }}
                                label="Always pull base images"
                                description="Ignore a cached base image and fetch it again."
                            />
                        ) : null}
                        {fields.includes('ssh') ? (
                            <Checkbox
                                checked={build.ssh}
                                onCheckedChange={(checked) => {
                                    set({ ssh: checked })
                                }}
                                label="Forward the build agent’s SSH agent"
                                description="Needed for private git dependencies fetched during the build."
                            />
                        ) : null}
                    </div>
                    {fields.includes('cacheFrom') ? (
                        <Field
                            label="Cache from"
                            hint="Images to use as layer caches, one per line. Empty uses the service’s own cache."
                            optional
                        >
                            <Textarea
                                value={build.cacheFrom.join('\n')}
                                onChange={(event) => {
                                    set({
                                        cacheFrom: event.target.value
                                            .split('\n')
                                            .map((line) => line.trim())
                                            .filter((line) => line !== ''),
                                    })
                                }}
                                rows={2}
                                placeholder={'ghcr.io/acme/api:buildcache'}
                                className="font-mono"
                            />
                        </Field>
                    ) : null}
                </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Builds on"
                    hint={
                        BUILD_PLACES.find(
                            (entry) => entry.value === build.runsOn
                        )?.hint
                    }
                >
                    <Select
                        value={build.runsOn}
                        onValueChange={(next) => {
                            set({
                                runsOn:
                                    next === 'dedicated'
                                        ? 'dedicated'
                                        : 'shared',
                            })
                        }}
                        options={BUILD_PLACES.map((entry) => ({
                            value: entry.value,
                            label: entry.label,
                        }))}
                    />
                </Field>
                <div className="flex items-end pb-1">
                    <Checkbox
                        checked={build.cache}
                        onCheckedChange={(checked) => {
                            set({ cache: checked })
                        }}
                        label="Reuse layers from the last build"
                        description="Faster. Turn off to get a clean build."
                    />
                </div>
            </div>
        </div>
    )
}
