'use client'

import { Download, KeyRound } from 'lucide-react'
import { useState } from 'react'

import type { ImportConfigApplyOutput } from '@deployer/bff-contracts'
import type { ConfigImportSource } from '@deployer/deployer-config'
import {
    Button,
    CodeBlock,
    FileDrop,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    Select,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import {
    STACKS_CLASSES,
    STACKS_COPY,
    STACKS_PATHS,
} from '@/domains/stacks/copy'
import { AppLink } from '@/lib/nav/app-link'

import {
    ImportApplyPlanPanel,
    ImportNeedsValuePanel,
    ImportWarningsPanel,
} from './_components/import-panels'
import { useApplyImport, useImportProjects, useLiveImport } from './hooks'
import {
    IMPORT_FILE_ACCEPT,
    IMPORT_PROVIDER_OPTIONS,
    IMPORT_SOURCE_OPTIONS,
    buildImportPreview,
    detectedSource,
    downloadText,
    errorMessage,
    importOptions,
    type ImportPreview,
} from './import-model'

type LivePreview = ImportPreview

export default function ImportPage() {
    const [source, setSource] = useState<ConfigImportSource>('compose')
    const [text, setText] = useState('')
    const [projectName, setProjectName] = useState('')
    const [groupName, setGroupName] = useState('')
    const [repository, setRepository] = useState('')
    const [previousManifest, setPreviousManifest] = useState('')
    const [preview, setPreview] = useState<LivePreview | null>(null)
    const [previewError, setPreviewError] = useState<string | null>(null)
    const [detectionNote, setDetectionNote] = useState<string | null>(null)

    const [liveProvider, setLiveProvider] =
        useState<(typeof IMPORT_PROVIDER_OPTIONS)[number]['value']>('heroku')
    const [liveToken, setLiveToken] = useState('')
    const [liveAppName, setLiveAppName] = useState('')
    const [liveError, setLiveError] = useState<string | null>(null)

    const [projectId, setProjectId] = useState('')
    const [confirmation, setConfirmation] = useState('')
    const [applyResult, setApplyResult] =
        useState<ImportConfigApplyOutput | null>(null)
    const [applyError, setApplyError] = useState<string | null>(null)

    const projects = useImportProjects()
    const apply = useApplyImport()
    const live = useLiveImport()

    const selectedSource = IMPORT_SOURCE_OPTIONS.find(
        (option) => option.value === source
    )

    function options() {
        return importOptions({ projectName, groupName, repository })
    }

    function runPreview(sourceValue: ConfigImportSource, textValue: string) {
        setPreviewError(null)
        setApplyError(null)
        setApplyResult(null)
        try {
            const next = buildImportPreview(
                sourceValue,
                textValue,
                options(),
                previousManifest
            )
            setPreview(next)
            setConfirmation('')
        } catch (caught: unknown) {
            setPreview(null)
            setPreviewError(errorMessage(caught))
        }
    }

    async function runLive() {
        setLiveError(null)
        setPreviewError(null)
        setApplyResult(null)
        setApplyError(null)
        try {
            const output = await live.mutateAsync({
                provider: liveProvider,
                token: liveToken,
                ...(liveAppName.trim() === ''
                    ? {}
                    : { appName: liveAppName.trim() }),
            })
            setPreview({
                source: liveProvider,
                origin: 'live',
                yaml: output.yaml,
                summary: `${String(output.warnings.length)} warning(s), ${String(output.needsValue.length)} value(s) need to be supplied.`,
                warnings: output.warnings,
                needsValue: output.needsValue,
                applyPlan: output.applyPlan,
            })
            setConfirmation('')
        } catch (caught: unknown) {
            setPreview(null)
            setLiveError(errorMessage(caught))
        } finally {
            // The token is write-only and never persisted anywhere.
            setLiveToken('')
        }
    }

    async function runApply() {
        if (preview === null) return
        setApplyError(null)
        setApplyResult(null)
        try {
            const result = await apply.mutateAsync({
                projectId,
                source: preview.source,
                yaml: preview.yaml,
                expectedPlanHash: preview.applyPlan.planHash,
                previousManifestYaml:
                    previousManifest.trim() === '' ? null : previousManifest,
            })
            setApplyResult(result)
            setConfirmation('')
        } catch (caught: unknown) {
            setApplyError(errorMessage(caught))
        }
    }

    const projectOptions = (projects.data?.items ?? []).map((project) => ({
        value: project.id,
        label: project.name,
    }))

    const applyBlocker =
        preview === null
            ? 'Generate a preview first.'
            : applyResult !== null
              ? 'The import was already submitted; inspect the server result below.'
              : preview.needsValue.length > 0
                ? `Replace every placeholder in "Values to supply" (${String(preview.needsValue.length)}) before apply.`
                : preview.applyPlan.summary.blocked > 0
                  ? 'The plan has blocked steps; resolve the warnings before apply.'
                  : projectId === ''
                    ? 'Choose the project that receives the import.'
                    : confirmation.trim() === ''
                      ? 'Type the plan hash to confirm the reviewed plan.'
                      : confirmation.trim() !== preview.applyPlan.planHash
                        ? 'The confirmation does not match the plan hash.'
                        : null

    const canApply = applyBlocker === null && !apply.isPending

    return (
        <PageFrame>
            <PageHeader
                title="Import configuration"
                description="Read a compose file, a Coolify/Dokploy export, or a Heroku/Render/Vercel/Fly configuration and preview the deployer.yaml it produces. Preview is not apply: the server result below is the only proof an import ran."
            />

            <div className={STACKS_CLASSES.meta}>
                <AppLink
                    className={STACKS_CLASSES.stackLink}
                    href={STACKS_PATHS.list}
                >
                    {STACKS_COPY.importLink}
                </AppLink>
            </div>

            <Panel
                title="Source"
                description="Paste the file or choose one. File-first preview needs no provider token and happens in your browser; the text is not uploaded."
                padded
            >
                <div className="grid gap-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">Source type</span>
                            <Select
                                value={source}
                                onValueChange={(value) => {
                                    setSource(value as ConfigImportSource)
                                    setPreview(null)
                                    setApplyResult(null)
                                    setDetectionNote(null)
                                }}
                                options={IMPORT_SOURCE_OPTIONS.map(
                                    (option) => ({
                                        value: option.value,
                                        label: option.label,
                                        description: option.hint,
                                    })
                                )}
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">
                                Project name (optional)
                            </span>
                            <TextInput
                                value={projectName}
                                onChange={(event) => {
                                    setProjectName(event.target.value)
                                }}
                                placeholder="Defaults to the source name"
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">
                                Group name (optional)
                            </span>
                            <TextInput
                                value={groupName}
                                onChange={(event) => {
                                    setGroupName(event.target.value)
                                }}
                                placeholder="Defaults to the source name"
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">
                                Git repository (optional)
                            </span>
                            <TextInput
                                value={repository}
                                onChange={(event) => {
                                    setRepository(event.target.value)
                                }}
                                placeholder="Only for files that do not name one"
                                mono
                            />
                        </label>
                    </div>

                    <FileDrop
                        accept={IMPORT_FILE_ACCEPT}
                        label="Choose a configuration file or drop it here"
                        hint={
                            selectedSource === undefined
                                ? undefined
                                : `${selectedSource.hint}. JSON, YAML and TOML are detected from the name and content.`
                        }
                        onFiles={(files) => {
                            const file = files[0]
                            if (file === undefined) return
                            void file.text().then((contents) => {
                                const detected = detectedSource(
                                    file.name,
                                    contents
                                )
                                const nextSource = detected ?? source
                                setSource(nextSource)
                                setText(contents)
                                setDetectionNote(
                                    detected === null
                                        ? 'The file could not be identified; the selected source type is used.'
                                        : `Detected ${detected} from ${file.name}.`
                                )
                                runPreview(nextSource, contents)
                            })
                        }}
                    />

                    {detectionNote === null ? null : (
                        <InlineAlert tone="info" title="Source detection">
                            {detectionNote}
                        </InlineAlert>
                    )}

                    <Textarea
                        aria-label="Configuration contents"
                        mono
                        rows={12}
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value)
                            setPreview(null)
                            setApplyResult(null)
                            setDetectionNote(null)
                        }}
                        placeholder={
                            source === 'compose'
                                ? 'name: shop\nservices:\n  web:\n    image: nginx:1.27'
                                : source === 'fly'
                                  ? 'app = "shop"\n[build]\n  image = "nginx:1.27"'
                                  : source === 'heroku'
                                    ? '{ "name": "shop", "repository": "https://github.com/acme/shop" }'
                                    : '{ "applications": [ ... ] }'
                        }
                    />

                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="primary"
                            onClick={() => {
                                runPreview(source, text)
                            }}
                            disabled={text.trim() === ''}
                        >
                            Generate preview
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                if (preview !== null) {
                                    downloadText('deployer.yaml', preview.yaml)
                                }
                            }}
                            disabled={preview === null}
                            iconStart={<Download aria-hidden />}
                        >
                            Download deployer.yaml
                        </Button>
                        {preview === null ? null : (
                            <span className="text-muted-foreground text-sm">
                                {preview.summary}
                            </span>
                        )}
                    </div>
                </div>
            </Panel>

            <Panel
                title="Live provider read (optional)"
                description="File-first import needs no token. Supply one only to read the provider's live configuration; the token is used once, never stored and cleared after the request."
                padded
            >
                <div className="grid gap-4">
                    <div className="grid gap-4 sm:grid-cols-3">
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">Provider</span>
                            <Select
                                value={liveProvider}
                                onValueChange={(value) => {
                                    setLiveProvider(
                                        value as (typeof IMPORT_PROVIDER_OPTIONS)[number]['value']
                                    )
                                }}
                                options={IMPORT_PROVIDER_OPTIONS.map(
                                    (option) => ({
                                        value: option.value,
                                        label: option.label,
                                        description: option.hint,
                                    })
                                )}
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">API token</span>
                            <TextInput
                                type="password"
                                autoComplete="off"
                                mono
                                value={liveToken}
                                onChange={(event) => {
                                    setLiveToken(event.target.value)
                                }}
                                placeholder="Write-only"
                            />
                        </label>
                        <label className="grid gap-1.5 text-sm">
                            <span className="font-medium">
                                App/project name (optional)
                            </span>
                            <TextInput
                                value={liveAppName}
                                onChange={(event) => {
                                    setLiveAppName(event.target.value)
                                }}
                                placeholder="First readable app"
                            />
                        </label>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="secondary"
                            onClick={() => {
                                void runLive()
                            }}
                            disabled={liveToken.trim() === '' || live.isPending}
                            iconStart={<KeyRound aria-hidden />}
                        >
                            {live.isPending
                                ? 'Reading…'
                                : 'Read live configuration'}
                        </Button>
                        <span className="text-muted-foreground text-sm">
                            The provider must return data for this token;
                            401/403 is shown as a rejected token.
                        </span>
                    </div>
                    {liveError === null ? null : (
                        <InlineAlert tone="danger" title="Live read failed">
                            <pre className="whitespace-pre-wrap font-mono text-xs">
                                {liveError}
                            </pre>
                        </InlineAlert>
                    )}
                </div>
            </Panel>

            {previewError === null ? null : (
                <InlineAlert tone="danger" title="Import failed">
                    <pre className="whitespace-pre-wrap font-mono text-xs">
                        {previewError}
                    </pre>
                </InlineAlert>
            )}

            {preview === null ? null : (
                <>
                    <ImportWarningsPanel warnings={preview.warnings} />
                    <ImportNeedsValuePanel needsValue={preview.needsValue} />
                    <ImportApplyPlanPanel plan={preview.applyPlan} />

                    <Panel
                        title="Generated deployer.yaml"
                        description="Preview only. Apply re-parses this text on the server; the plan hash must still match."
                    >
                        <div className="p-4">
                            <CodeBlock
                                code={preview.yaml}
                                label="Generated deployer.yaml"
                                lang="yaml"
                                maxHeight="36rem"
                            />
                        </div>
                    </Panel>

                    <Panel
                        title="Apply"
                        description="The BFF calls the project manifest plan, then apply with the hash you confirm. A moved plan is refused; nothing is claimed applied without the server result."
                        padded
                    >
                        <div className="grid gap-4">
                            <div className="grid gap-4 sm:grid-cols-2">
                                <label className="grid gap-1.5 text-sm">
                                    <span className="font-medium">Project</span>
                                    <Select
                                        value={
                                            projectId === ''
                                                ? undefined
                                                : projectId
                                        }
                                        onValueChange={setProjectId}
                                        placeholder="Choose a project"
                                        options={projectOptions}
                                    />
                                </label>
                                <label className="grid gap-1.5 text-sm">
                                    <span className="font-medium">
                                        Confirm the plan hash
                                    </span>
                                    <TextInput
                                        mono
                                        value={confirmation}
                                        onChange={(event) => {
                                            setConfirmation(event.target.value)
                                        }}
                                        placeholder={preview.applyPlan.planHash}
                                    />
                                </label>
                            </div>

                            {projects.isError ? (
                                <InlineAlert tone="warn" title="Projects">
                                    {errorMessage(projects.error)}
                                </InlineAlert>
                            ) : null}

                            <label className="grid gap-1.5 text-sm">
                                <span className="font-medium">
                                    Previous deployer.yaml (for rollback)
                                </span>
                                <Textarea
                                    mono
                                    rows={5}
                                    value={previousManifest}
                                    onChange={(event) => {
                                        setPreviousManifest(event.target.value)
                                    }}
                                    placeholder="Paste the manifest that was applied before this import to get a reapply-previous-manifest rollback instead of manual cleanup."
                                />
                                <span className="text-muted-foreground text-xs">
                                    Recompute the plan after changing this to
                                    update the previewed rollback strategy.
                                </span>
                            </label>

                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        void runApply()
                                    }}
                                    disabled={!canApply}
                                >
                                    {apply.isPending
                                        ? 'Applying…'
                                        : 'Apply reviewed import'}
                                </Button>
                                {preview.origin === 'file' ? (
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            runPreview(source, text)
                                        }}
                                        disabled={text.trim() === ''}
                                    >
                                        Recompute plan
                                    </Button>
                                ) : null}
                                {applyBlocker === null ? null : (
                                    <span className="text-muted-foreground text-sm">
                                        {applyBlocker}
                                    </span>
                                )}
                            </div>

                            {applyError === null ? null : (
                                <InlineAlert tone="danger" title="Apply failed">
                                    <pre className="whitespace-pre-wrap font-mono text-xs">
                                        {applyError}
                                    </pre>
                                </InlineAlert>
                            )}

                            {applyResult === null ? null : (
                                <div className="border-border grid gap-3 rounded-lg border p-4">
                                    <InlineAlert
                                        tone="info"
                                        title="Server result"
                                    >
                                        {String(applyResult.applied.length)}{' '}
                                        change(s) applied. Manifest plan hash{' '}
                                        <span className="font-mono text-xs">
                                            {applyResult.planHash}
                                        </span>
                                        .
                                    </InlineAlert>
                                    <ul className="list-disc space-y-1 pl-5 text-sm">
                                        {applyResult.applied.map((change) => (
                                            <li
                                                key={`${change.entity}-${change.name}`}
                                            >
                                                {change.action} {change.entity}{' '}
                                                <span className="font-mono text-xs">
                                                    {change.name}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                    <div className="text-sm">
                                        <p className="font-medium">
                                            Cutover steps returned by the server
                                        </p>
                                        <ol className="text-muted-foreground list-decimal space-y-1 pl-5 pt-1">
                                            {applyResult.cutoverSteps.map(
                                                (step) => (
                                                    <li
                                                        key={`${String(step.order)}-${step.target}`}
                                                    >
                                                        {step.action}{' '}
                                                        {step.target}:{' '}
                                                        {step.reason}
                                                    </li>
                                                )
                                            )}
                                        </ol>
                                    </div>
                                    <div className="text-sm">
                                        <p className="font-medium">
                                            Rollback manifest
                                        </p>
                                        {applyResult.rollback
                                            .previousManifestYaml === null ? (
                                            <p className="text-muted-foreground">
                                                No previous manifest was
                                                supplied; rollback is manual
                                                cleanup.
                                            </p>
                                        ) : (
                                            <div className="grid gap-2">
                                                <Button
                                                    variant="secondary"
                                                    iconStart={
                                                        <Download aria-hidden />
                                                    }
                                                    onClick={() => {
                                                        downloadText(
                                                            'deployer-rollback.yaml',
                                                            applyResult.rollback
                                                                .previousManifestYaml ??
                                                                ''
                                                        )
                                                    }}
                                                >
                                                    Download rollback
                                                    deployer.yaml
                                                </Button>
                                                <CodeBlock
                                                    code={
                                                        applyResult.rollback
                                                            .previousManifestYaml
                                                    }
                                                    label="Rollback deployer.yaml"
                                                    lang="yaml"
                                                    maxHeight="20rem"
                                                />
                                            </div>
                                        )}
                                    </div>
                                    <div className="text-sm">
                                        <p className="font-medium">
                                            Rollback steps
                                        </p>
                                        <ol className="text-muted-foreground list-decimal space-y-1 pl-5 pt-1">
                                            {applyResult.rollback.steps.map(
                                                (step) => (
                                                    <li
                                                        key={`${String(step.order)}-${step.target}`}
                                                    >
                                                        {step.action}{' '}
                                                        {step.target}:{' '}
                                                        {step.reason}
                                                    </li>
                                                )
                                            )}
                                        </ol>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Panel>
                </>
            )}
        </PageFrame>
    )
}
