'use client'

import { useParams } from 'next/navigation'
import { useState } from 'react'

import type {
    TemplateCompatibilityValidationInput,
    TemplateInstallation,
    TemplateNodeFacts,
} from '@deployer/contracts-entities'
import {
    Badge,
    Breadcrumbs,
    Button,
    EmptyState,
    InlineAlert,
    KeyValueList,
    Missing,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    SkeletonCard,
    SkeletonRows,
    Stack,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useApplyTemplateMigration,
    usePreviewTemplateMigration,
    useTemplate,
    useTemplateCompatibility,
    useTemplateInstallations,
    useTemplateValidation,
    useVersionMigrations,
} from '@/domains/templates/hooks'
import {
    compatibilitySummary,
    installationStanding,
    latestVersionForKind,
    templateVersionStanding,
    toTemplateEntry,
    validationSummary,
} from '@/domains/templates/model'
import { AppLink } from '@/lib/app-link'
import { isNotFound } from '@/lib/orpc'

import { InstallTemplateSheet } from './_components/install-template-sheet'
import { TargetFactsPanel } from './_components/target-facts-panel'
import { UpgradeDialog } from './_components/upgrade-dialog'

function hasFacts(facts: TemplateNodeFacts): boolean {
    return (
        (facts.architecture !== undefined && facts.architecture !== null) ||
        (facts.engineVersion !== undefined && facts.engineVersion !== null) ||
        (facts.os !== undefined && facts.os !== null) ||
        (facts.availableImages !== undefined &&
            facts.availableImages !== null &&
            facts.availableImages.length > 0)
    )
}

const INSTALLABLE = new Set(['app', 'database'])

export default function TemplatePage() {
    const params = useParams<{ templateId: string }>()
    const templateId = params.templateId
    const query = useTemplate(templateId)
    const installations = useTemplateInstallations(templateId)
    const migrations = useVersionMigrations()
    const [facts, setFacts] = useState<TemplateNodeFacts>({})
    const row = query.data
    const target = hasFacts(facts) ? facts : undefined
    const compatibilityInput: TemplateCompatibilityValidationInput = {
        ...(row === undefined ? {} : { templateId: row.id }),
        ...(target === undefined ? {} : { target }),
    }
    const compatibility = useTemplateCompatibility(compatibilityInput, {
        enabled: row !== undefined,
    })
    const validation = useTemplateValidation(row)
    const [installOpen, setInstallOpen] = useState(false)
    const [selected, setSelected] = useState<TemplateInstallation | null>(null)
    const preview = usePreviewTemplateMigration()
    const apply = useApplyTemplateMigration(() => {
        setSelected(null)
        preview.reset()
    })

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader title="Template" />
                <SkeletonCard lines={4} />
                <SkeletonRows rows={4} />
            </PageFrame>
        )
    }

    if (query.isError && row === undefined) {
        return (
            <PageFrame>
                <PageHeader
                    title="Template"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Templates', href: '/templates' },
                                { label: 'Template' },
                            ]}
                        />
                    }
                />
                {isNotFound(query.error) ? (
                    <Missing
                        what="this template"
                        action={{
                            label: 'Back to templates',
                            href: '/templates',
                        }}
                    />
                ) : (
                    <Panel>
                        <ReadError
                            what="the template"
                            onRetry={() => void query.refetch()}
                        />
                    </Panel>
                )}
            </PageFrame>
        )
    }

    if (row === undefined) return null

    const entry = toTemplateEntry(row)
    const transforms = migrations.data?.transforms ?? []
    const latest = latestVersionForKind(transforms, row.kind)
    const standing = templateVersionStanding(row.version, latest)
    const summary = compatibilitySummary(compatibility.data)
    const validationView = validationSummary(validation.data)
    const installable = INSTALLABLE.has(row.kind)
    const installs = installations.data?.data ?? []
    const validationIssues = validation.data?.issues ?? []
    const compatibilityChecks = compatibility.data?.checks ?? []

    const startUpgrade = (installation: TemplateInstallation) => {
        if (latest === null) return
        setSelected(installation)
        preview.reset()
        preview.mutate({
            templateId: row.id,
            installationId: installation.id,
            kind: row.kind,
            direction: 'up',
            sourceVersion: installation.templateVersion,
            targetVersion: latest,
            sourceConfig: row.config,
            ...(target === undefined ? {} : { target }),
        })
    }

    const confirmUpgrade = () => {
        if (selected === null || latest === null) return
        apply.mutate({
            templateId: row.id,
            installationId: selected.id,
            kind: row.kind,
            direction: 'up',
            sourceVersion: selected.templateVersion,
            targetVersion: latest,
            sourceConfig: row.config,
            expectedCurrentVersion: row.version,
            dryRun: false,
            confirm: true,
            ...(target === undefined ? {} : { target }),
        })
    }

    return (
        <PageFrame>
            <PageHeader
                title={row.name}
                description={row.description ?? undefined}
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Templates', href: '/templates' },
                            { label: row.name },
                        ]}
                    />
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge>{row.version}</Badge>
                        <StatusMark
                            tone={
                                standing === 'current'
                                    ? 'live'
                                    : standing === 'outdated'
                                      ? 'idle'
                                      : 'idle'
                            }
                            word={
                                standing === 'current'
                                    ? 'Current version'
                                    : standing === 'outdated'
                                      ? `Update available: ${latest ?? ''}`
                                      : standing === 'ahead'
                                        ? 'Newer than the registry'
                                        : 'Version unknown'
                            }
                        />
                        {installable ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setInstallOpen(true)
                                }}
                            >
                                Install template
                            </Button>
                        ) : null}
                    </div>
                }
            />

            {!installable ? (
                <InlineAlert tone="info" title="Not a standalone template">
                    The {row.kind} kind configures an existing service; only app
                    and database templates can be installed on their own.
                </InlineAlert>
            ) : null}

            <div className="grid gap-4 lg:grid-cols-2">
                <Panel
                    title="Validation"
                    description="Structural schema and the catalogue's semantic rules."
                    actions={
                        <StatusMark
                            tone={validationView.tone}
                            word={validationView.word}
                        />
                    }
                    padded
                >
                    {validation.isPending ? (
                        <SkeletonRows rows={2} />
                    ) : validation.isError && validation.data === undefined ? (
                        <ReadError
                            what="the validation result"
                            onRetry={() => void validation.refetch()}
                        />
                    ) : (
                        <Stack gap={3}>
                            {validationIssues.length === 0 ? (
                                <p className="text-muted-foreground">
                                    No issue was reported.
                                </p>
                            ) : (
                                <ul className="space-y-2">
                                    {validationIssues.map((issue, index) => (
                                        <li
                                            key={`${issue.code}:${String(index)}`}
                                            className="flex items-start gap-2"
                                        >
                                            <StatusMark
                                                tone={
                                                    issue.severity === 'error'
                                                        ? 'fault'
                                                        : issue.severity ===
                                                            'warning'
                                                          ? 'idle'
                                                          : 'live'
                                                }
                                                word={
                                                    issue.severity === 'error'
                                                        ? 'Error'
                                                        : issue.severity ===
                                                            'warning'
                                                          ? 'Warning'
                                                          : 'Note'
                                                }
                                            />
                                            <span>
                                                <span className="font-medium">
                                                    {issue.message}
                                                </span>
                                                {issue.path.length > 0 ? (
                                                    <span className="text-muted-foreground font-mono text-xs">
                                                        {' '}
                                                        {issue.path.join('.')}
                                                    </span>
                                                ) : null}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Stack>
                    )}
                </Panel>

                <Panel
                    title="Compatibility"
                    description="Evaluated against the target facts, never assumed."
                    actions={
                        <StatusMark tone={summary.tone} word={summary.word} />
                    }
                    padded
                >
                    {compatibility.isPending ? (
                        <SkeletonRows rows={2} />
                    ) : compatibility.isError &&
                      compatibility.data === undefined ? (
                        <ReadError
                            what="compatibility"
                            onRetry={() => void compatibility.refetch()}
                        />
                    ) : (
                        <Stack gap={3}>
                            {summary.reasons.length > 0 ? (
                                <InlineAlert
                                    tone="danger"
                                    title="The target fails a requirement"
                                >
                                    {summary.reasons.join('; ')}
                                </InlineAlert>
                            ) : null}
                            {summary.warnings.length > 0 ? (
                                <InlineAlert
                                    tone="warn"
                                    title="Some facts were not reported"
                                >
                                    {summary.warnings.join('; ')}
                                </InlineAlert>
                            ) : null}
                            {summary.reasons.length === 0 &&
                            summary.warnings.length === 0 ? (
                                <p className="text-muted-foreground">
                                    Every declared requirement passed, or the
                                    template declares none.
                                </p>
                            ) : null}
                            {compatibilityChecks.length > 0 ? (
                                <ul className="space-y-1">
                                    {compatibilityChecks.map((check) => (
                                        <li
                                            key={check.id}
                                            className="flex flex-wrap items-center gap-2"
                                        >
                                            <StatusMark
                                                tone={
                                                    check.status === 'fail'
                                                        ? 'fault'
                                                        : check.status ===
                                                            'pass'
                                                          ? 'live'
                                                          : 'idle'
                                                }
                                                word={
                                                    check.status === 'fail'
                                                        ? 'Fail'
                                                        : check.status ===
                                                            'pass'
                                                          ? 'Pass'
                                                          : 'Unknown'
                                                }
                                            />
                                            <span className="text-muted-foreground">
                                                {check.detail}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </Stack>
                    )}
                </Panel>
            </div>

            <TargetFactsPanel facts={facts} onChange={setFacts} />

            <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Provenance" padded>
                    <KeyValueList
                        items={[
                            { label: 'Key', value: row.key, mono: true },
                            { label: 'Kind', value: row.kind },
                            {
                                label: 'Version',
                                value: (
                                    <span className="flex items-center gap-2">
                                        <span className="font-mono">
                                            {row.version}
                                        </span>
                                        {latest === null ? null : (
                                            <span className="text-muted-foreground">
                                                latest {latest}
                                            </span>
                                        )}
                                    </span>
                                ),
                            },
                            {
                                label: 'Source',
                                value: row.isSystem
                                    ? 'Platform catalogue'
                                    : `Created by ${row.createdBy ?? 'an operator'}`,
                            },
                            {
                                label: 'Created',
                                value: <Time value={row.createdAt} />,
                            },
                            {
                                label: 'Updated',
                                value: <Time value={row.updatedAt} />,
                            },
                            {
                                label: 'Requirements',
                                value:
                                    entry?.requires === null ||
                                    entry?.requires === undefined
                                        ? 'None declared'
                                        : [
                                              ...entry.requires.architectures,
                                              ...entry.requires.engineVersions.map(
                                                  (range) => `engine ${range}`
                                              ),
                                              ...entry.requires.images.map(
                                                  (image) => `image ${image}`
                                              ),
                                              ...entry.requires
                                                  .operatingSystems,
                                          ].join(', ') || 'None declared',
                                hidden: !installable,
                            },
                        ]}
                    />
                </Panel>

                <Panel
                    title="Installations"
                    meta={installs.length > 0 ? installs.length : undefined}
                    description="The real project/environment/service rows this template produced and the version each installation records."
                    padded
                >
                    {installations.isPending ? (
                        <SkeletonRows rows={3} />
                    ) : installations.isError &&
                      installations.data === undefined ? (
                        <ReadError
                            what="the installations"
                            onRetry={() => void installations.refetch()}
                        />
                    ) : installs.length === 0 ? (
                        <EmptyState
                            title="Not installed yet"
                            hint={
                                installable
                                    ? 'Installing creates a real project, environment and service from this template.'
                                    : 'This kind configures an existing service and has no standalone install.'
                            }
                            action={
                                installable ? (
                                    <Button
                                        onClick={() => {
                                            setInstallOpen(true)
                                        }}
                                    >
                                        Install template
                                    </Button>
                                ) : undefined
                            }
                        />
                    ) : (
                        <Stack gap={3}>
                            {installs.map((installation) => {
                                const installState = installationStanding(
                                    installation,
                                    row.version,
                                    latest
                                )
                                return (
                                    <div
                                        key={installation.id}
                                        className="border-border flex flex-wrap items-start justify-between gap-3 rounded-lg border p-3"
                                    >
                                        <div className="min-w-0 space-y-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="font-medium">
                                                    {installation.name}
                                                </span>
                                                <Badge>
                                                    {
                                                        installation.templateVersion
                                                    }
                                                </Badge>
                                                <StatusMark
                                                    tone={
                                                        installState ===
                                                        'outdated'
                                                            ? 'idle'
                                                            : installState ===
                                                                'current'
                                                              ? 'live'
                                                              : 'idle'
                                                    }
                                                    word={
                                                        installState ===
                                                        'outdated'
                                                            ? latest === null
                                                                ? 'Outdated'
                                                                : `Upgrade to ${latest}`
                                                            : installState ===
                                                                'current'
                                                              ? 'Current'
                                                              : installState ===
                                                                  'mismatch'
                                                                ? 'Version mismatch'
                                                                : 'Version unknown'
                                                    }
                                                />
                                            </div>
                                            <p className="text-muted-foreground text-sm">
                                                Project{' '}
                                                <span className="font-mono text-xs">
                                                    {installation.projectId.slice(
                                                        0,
                                                        8
                                                    )}
                                                </span>
                                                {installation.serviceId === null
                                                    ? ''
                                                    : ` · service ${installation.serviceId.slice(0, 8)}`}
                                            </p>
                                            <p className="text-muted-foreground text-sm">
                                                Installed{' '}
                                                <Time
                                                    value={
                                                        installation.createdAt
                                                    }
                                                />
                                            </p>
                                            {installState === 'mismatch' ? (
                                                <p className="text-muted-foreground text-sm">
                                                    This installation records a
                                                    version the stored template
                                                    no longer carries; its
                                                    source config cannot be
                                                    reconstructed, so no
                                                    migration is offered.
                                                </p>
                                            ) : null}
                                        </div>
                                        {installState === 'outdated' &&
                                        latest !== null ? (
                                            <Button
                                                variant="secondary"
                                                onClick={() => {
                                                    startUpgrade(installation)
                                                }}
                                            >
                                                Preview upgrade
                                            </Button>
                                        ) : null}
                                    </div>
                                )
                            })}
                        </Stack>
                    )}
                </Panel>
            </div>

            {installable ? (
                <InstallTemplateSheet
                    template={row}
                    validation={validationView}
                    compatibility={summary}
                    target={target}
                    open={installOpen}
                    onOpenChange={setInstallOpen}
                />
            ) : null}

            {selected !== null && latest !== null ? (
                <UpgradeDialog
                    open
                    onOpenChange={(open) => {
                        if (open) return
                        setSelected(null)
                        preview.reset()
                        apply.reset()
                    }}
                    template={row}
                    installation={selected}
                    targetVersion={latest}
                    preview={preview.data}
                    previewing={preview.isPending}
                    previewError={preview.error}
                    applyPending={apply.pending}
                    applyError={apply.error}
                    onConfirm={confirmUpgrade}
                />
            ) : null}
        </PageFrame>
    )
}
