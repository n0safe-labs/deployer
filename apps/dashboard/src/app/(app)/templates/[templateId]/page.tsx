'use client'

import { useParams, useRouter } from 'next/navigation'
import { useState } from 'react'

import type {
    TemplateRollout,
    TemplateVersionDescriptor,
} from '@deployer/bff-contracts'
import type {
    TemplateInstallation,
    TemplateNodeFacts,
} from '@deployer/contracts-entities'
import {
    Badge,
    Breadcrumbs,
    Button,
    EmptyState,
    InlineAlert,
    Missing,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    SkeletonCard,
    SkeletonRows,
    Stack,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    usePreviewTemplateMigration,
    useTemplateDetail,
    useTemplateRollout,
} from '@/domains/templates/hooks'
import {
    compatibilitySummary,
    installationOverrideCount,
    installationStanding,
    sourceVersionForInstallation,
    templateMigrationOf,
    templateVersionStanding,
    toTemplateEntry,
    upgradeTargetFor,
    validationSummary,
    versionPickerOptions,
    versionStandingView,
    type TemplateEntry,
} from '@/domains/templates/model'
import { AppLink } from '@/lib/nav/app-link'
import { isNotFound } from '@/lib/orpc'
import {
    ServicesServiceId,
    ServicesServiceIdVariables,
    Templates,
    TemplatesTemplateId,
} from '@/routes'
import { usePush } from '@/routes/hooks'

import { InstallationRolloutStatus } from './_components/installation-rollout-status'
import { InstallTemplateSheet } from './_components/install-template-sheet'
import { TargetFactsPanel } from './_components/target-facts-panel'
import { TemplateManagementPanel } from './_components/template-management-panel'
import { TemplateConfigPanel } from './_components/template-config-panel'
import { UpgradeDialog } from './_components/upgrade-dialog'
import { VersionChangesPanel } from './_components/version-changes-panel'
import { VerificationPanel } from './_components/verification-panel'
import { VersionPanel } from './_components/version-panel'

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

function requirementsOf(entry: TemplateEntry | null): string | null {
    if (entry?.requires == null) return null
    const parts = [
        ...entry.requires.architectures,
        ...entry.requires.engineVersions.map((range) => `engine ${range}`),
        ...entry.requires.images.map((image) => `image ${image}`),
        ...entry.requires.operatingSystems,
    ]
    return parts.length === 0 ? null : parts.join(', ')
}

const INSTALLABLE = new Set(['app', 'database'])

export default function TemplatePage() {
    const params = useParams<{ templateId: string }>()
    const router = useRouter()
    const templateId = params.templateId
    const pushTemplate = usePush(TemplatesTemplateId)
    const [facts, setFacts] = useState<TemplateNodeFacts>({})
    const target = hasFacts(facts) ? facts : undefined
    const query = useTemplateDetail(templateId, target)
    const detail = query.data
    // The sheet and dialog carry the template that opened them. A version-picker
    // navigation changes `templateId`, so the stored id no longer matches and the
    // old open state is inert for the new route — no effect reset, and no window
    // where the sheet or dialog renders against the wrong template.
    const [installFor, setInstallFor] = useState<{
        templateId: string
        epoch: number
    } | null>(null)
    const installOpen = installFor?.templateId === templateId
    const installEpoch =
        installFor !== null && installFor.templateId === templateId
            ? installFor.epoch
            : 0
    const openInstall = () => {
        setInstallFor({
            templateId,
            epoch:
                (installFor?.templateId === templateId ? installFor.epoch : 0) +
                1,
        })
    }
    const [upgradeFor, setUpgradeFor] = useState<{
        templateId: string
        plan: {
            installation: TemplateInstallation
            source: TemplateVersionDescriptor
            target: TemplateVersionDescriptor
        }
    } | null>(null)
    const upgrade =
        upgradeFor?.templateId === templateId ? upgradeFor.plan : null
    const setUpgrade = (
        plan: {
            installation: TemplateInstallation
            source: TemplateVersionDescriptor
            target: TemplateVersionDescriptor
        } | null
    ) => {
        setUpgradeFor(plan === null ? null : { templateId, plan })
    }
    const [lastRollout, setLastRollout] = useState<TemplateRollout | null>(null)
    const preview = usePreviewTemplateMigration()
    const apply = useTemplateRollout((result) => {
        setLastRollout(result.rollout)
        if (result.rollout.state === 'applied') {
            setUpgrade(null)
            preview.reset()
        }
    })

    const loading = (
        <PageFrame>
            <PageHeader title="Template" />
            <SkeletonCard lines={4} />
            <SkeletonRows rows={4} />
        </PageFrame>
    )

    if (
        query.isPending ||
        (query.isPlaceholderData && detail?.template.id !== templateId)
    ) {
        return loading
    }

    if (query.isError && detail?.template.id !== templateId) {
        return (
            <PageFrame>
                <PageHeader
                    title="Template"
                    breadcrumbs={
                        <Breadcrumbs
                            link={AppLink}
                            items={[
                                { label: 'Templates', href: Templates() },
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
                            href: Templates(),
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

    if (detail === undefined) return null
    if (detail.template.id !== templateId) return loading

    const row = detail.template
    const versions = detail.versions
    const latest = versions[0]?.version ?? null
    const selectedVersion =
        versions.find((version) => version.version === row.version) ?? null
    const standing = versionStandingView(
        templateVersionStanding(row.version, latest),
        row.version,
        latest
    )
    const entry = toTemplateEntry(row)
    const installable =
        INSTALLABLE.has(row.kind) && (selectedVersion?.installable ?? true)
    const installs = detail.installations
    const transforms = detail.migrations.transforms
    const compatibility = detail.compatibility ?? undefined
    const installCompatibility = detail.installCompatibility ?? undefined
    const validation = detail.validation ?? undefined
    const compatibilitySource = detail.compatibilitySource
    const summary = compatibilitySummary(compatibility)
    const installSummary = compatibilitySummary(installCompatibility)
    const validationView = validationSummary(validation)
    const validationIssues = validation?.issues ?? []
    const compatibilityChecks = compatibility?.checks ?? []

    const openVersion = (version: string) => {
        const chosen = versions.find(
            (versionRow) => versionRow.version === version
        )
        if (chosen === undefined) return
        pushTemplate({ templateId: chosen.templateId })
    }

    const startUpgrade = (installation: TemplateInstallation) => {
        const pair = upgradeTargetFor(
            versions,
            transforms,
            row.kind,
            installation
        )
        if (pair === null) return
        setUpgrade({
            installation,
            source: pair.source,
            target: pair.target,
        })
        setLastRollout(null)
        apply.reset()
        preview.reset()
        preview.mutate({
            templateId: pair.source.templateId,
            installationId: installation.id,
            kind: row.kind,
            direction: 'up',
            sourceVersion: pair.source.version,
            targetVersion: pair.target.version,
            sourceConfig: pair.source.config,
            ...(target === undefined ? {} : { target }),
        })
    }

    const confirmUpgrade = (mode: 'record-only' | 'apply-service') => {
        if (upgrade === null) return
        apply.mutate({
            templateId: upgrade.source.templateId,
            installationId: upgrade.installation.id,
            kind: row.kind,
            direction: 'up',
            sourceVersion: upgrade.source.version,
            targetVersion: upgrade.target.version,
            sourceConfig: upgrade.source.config,
            expectedCurrentVersion: upgrade.source.version,
            mode,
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
                            { label: 'Templates', href: Templates() },
                            { label: row.name },
                        ]}
                    />
                }
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        {versions.length > 0 ? (
                            <Select
                                value={row.version}
                                onValueChange={openVersion}
                                options={versionPickerOptions(versions)}
                                aria-label="Template version"
                                className="w-44"
                            />
                        ) : (
                            <Badge>v{row.version}</Badge>
                        )}
                        <StatusMark tone={standing.tone} word={standing.word} />
                        {INSTALLABLE.has(row.kind) ? (
                            <Button
                                variant="primary"
                                disabled={
                                    selectedVersion?.installable === false
                                }
                                onClick={() => {
                                    openInstall()
                                }}
                            >
                                Install template
                            </Button>
                        ) : null}
                    </div>
                }
            />

            {!INSTALLABLE.has(row.kind) ? (
                <InlineAlert tone="info" title="Not a standalone template">
                    The {row.kind} kind configures an existing service; only app
                    and database templates can be installed on their own.
                </InlineAlert>
            ) : null}

            {INSTALLABLE.has(row.kind) &&
            selectedVersion?.installable === false ? (
                <InlineAlert
                    tone="info"
                    title="This version cannot be installed"
                >
                    {latest === null
                        ? 'Legacy versions are kept so installations on them can still be compared and upgraded. Install the newest stored version instead.'
                        : `Legacy versions are kept so installations on them can still be compared and upgraded. Install version ${latest} instead.`}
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
                    {validation === undefined ? (
                        <p className="text-muted-foreground">
                            The validation result was not read.
                        </p>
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
                    description={
                        compatibilitySource === 'operator-what-if'
                            ? 'What-if preview of the facts below. The install gate is server-sourced and never uses typed facts.'
                            : 'Evaluated only against facts the platform reports. Requirements it cannot verify are unknown.'
                    }
                    actions={
                        <StatusMark tone={summary.tone} word={summary.word} />
                    }
                    padded
                >
                    {compatibility === undefined ? (
                        <p className="text-muted-foreground">
                            The compatibility result was not read.
                        </p>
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

            <VerificationPanel
                verification={detail.verification}
                selectedVersion={row.version}
                templateId={row.id}
                serviceId={
                    installs.find(
                        (installation) => installation.serviceId !== null
                    )?.serviceId ?? null
                }
            />

            <TargetFactsPanel facts={facts} onChange={setFacts} />

            <TemplateManagementPanel
                key={`${row.id}-${row.updatedAt.toISOString()}`}
                template={row}
                onDeleted={() => {
                    router.push(Templates())
                }}
            />

            <div className="grid gap-4 lg:grid-cols-2">
                <VersionPanel
                    row={row}
                    version={selectedVersion}
                    requirements={requirementsOf(entry)}
                    notChecked={detail.notChecked.includes('versions')}
                />
                <TemplateConfigPanel config={detail.config} />
            </div>

            <VersionChangesPanel
                manifests={detail.versionManifests}
                fromVersion={row.version}
                latestVersion={latest}
            />

            <Panel
                title="Installations"
                meta={installs.length > 0 ? installs.length : undefined}
                description="The real project/environment/service rows this template produced, the version each records, and whether a registered transform path can upgrade it."
                padded
            >
                {detail.notChecked.includes('installations') ? (
                    <p className="text-muted-foreground">
                        The installation history was not read.
                    </p>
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
                                        openInstall()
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
                            const source = sourceVersionForInstallation(
                                versions,
                                installation
                            )
                            const installState: ReturnType<
                                typeof installationStanding
                            > =
                                latest === null
                                    ? 'unknown'
                                    : source === null
                                      ? 'mismatch'
                                      : installationStanding(
                                            installation,
                                            source.version,
                                            latest
                                        )
                            const pair = upgradeTargetFor(
                                versions,
                                transforms,
                                row.kind,
                                installation
                            )
                            const overrideCount =
                                installationOverrideCount(installation)
                            // Old provenance rows carry metadata without the
                            // override keys; saying "defaults only" would be a
                            // claim the row does not support.
                            const recordsOverrides = Array.isArray(
                                installation.metadata?.envOverrideKeys
                            )
                            const migration = templateMigrationOf(
                                installation.metadata
                            )
                            const serviceId = installation.serviceId
                            const word =
                                installState === 'current'
                                    ? 'Current'
                                    : installState === 'config-pending'
                                      ? 'Installation updated — service unchanged'
                                      : installState === 'outdated'
                                        ? pair === null
                                            ? 'No update path'
                                            : `Update installation to ${pair.target.version}`
                                        : installState === 'mismatch'
                                          ? 'Source version not in catalogue'
                                          : 'Version not checked'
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
                                                {installation.templateVersion}
                                            </Badge>
                                            <StatusMark
                                                tone={
                                                    installState === 'current'
                                                        ? 'live'
                                                        : 'idle'
                                                }
                                                word={word}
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
                                                value={installation.createdAt}
                                            />
                                        </p>
                                        {recordsOverrides ? (
                                            <p className="text-muted-foreground text-sm">
                                                {overrideCount > 0
                                                    ? `${String(overrideCount)} operator override${overrideCount === 1 ? '' : 's'}`
                                                    : 'Template defaults only'}
                                            </p>
                                        ) : null}
                                        {installState === 'config-pending' ? (
                                            <p className="text-muted-foreground text-sm">
                                                The template and installation
                                                records are at version{' '}
                                                <span className="font-mono text-xs">
                                                    {
                                                        installation.templateVersion
                                                    }
                                                </span>
                                                {migration === null
                                                    ? null
                                                    : ` (from ${migration.fromVersion} to ${migration.toVersion})`}
                                                , but the running service still
                                                has the pre-upgrade environment
                                                variables, mounts and config.
                                                Applying that configuration is a
                                                separate step.
                                                {serviceId === null
                                                    ? ' No service is linked to this installation.'
                                                    : ''}
                                            </p>
                                        ) : null}
                                        {installState === 'mismatch' ? (
                                            <p className="text-muted-foreground text-sm">
                                                The recorded source row is not
                                                in the catalogue; its config
                                                cannot be reconstructed, so no
                                                migration is offered.
                                            </p>
                                        ) : null}
                                        {installState === 'outdated' &&
                                        pair === null ? (
                                            <p className="text-muted-foreground text-sm">
                                                No registered transform path
                                                connects the recorded version to
                                                a newer stored row.
                                            </p>
                                        ) : null}
                                        <InstallationRolloutStatus
                                            installationId={installation.id}
                                        />
                                    </div>
                                    {installState === 'config-pending' &&
                                    serviceId !== null ? (
                                        <div className="flex flex-wrap items-center gap-2">
                                            <Button asChild variant="secondary">
                                                <AppLink
                                                    href={ServicesServiceIdVariables(
                                                        { serviceId }
                                                    )}
                                                >
                                                    Review service variables
                                                </AppLink>
                                            </Button>
                                            <Button
                                                asChild
                                                variant="quiet"
                                                size="sm"
                                            >
                                                <AppLink
                                                    href={ServicesServiceId({
                                                        serviceId,
                                                    })}
                                                >
                                                    Open service
                                                </AppLink>
                                            </Button>
                                        </div>
                                    ) : null}
                                    {pair !== null ? (
                                        <Button
                                            variant="secondary"
                                            onClick={() => {
                                                startUpgrade(installation)
                                            }}
                                        >
                                            Preview update
                                        </Button>
                                    ) : null}
                                </div>
                            )
                        })}
                    </Stack>
                )}
            </Panel>

            {installable ? (
                <InstallTemplateSheet
                    key={`${row.id}-${String(installEpoch)}`}
                    template={row}
                    config={detail.config}
                    parameters={detail.parameters}
                    selectedVersion={row.version}
                    validation={validationView}
                    compatibility={installSummary}
                    open={installOpen}
                    onOpenChange={(next) => {
                        if (next) openInstall()
                        else setInstallFor(null)
                    }}
                />
            ) : null}

            {upgrade !== null ? (
                <UpgradeDialog
                    open
                    onOpenChange={(open) => {
                        if (open) return
                        setUpgrade(null)
                        setLastRollout(null)
                        preview.reset()
                        apply.reset()
                    }}
                    template={{
                        ...row,
                        version: upgrade.source.version,
                        config: upgrade.source.config,
                    }}
                    installation={upgrade.installation}
                    manifests={detail.versionManifests}
                    targetVersion={upgrade.target.version}
                    preview={preview.data}
                    previewing={preview.isPending}
                    previewError={preview.error}
                    applyPending={apply.pending}
                    applyError={apply.error}
                    rollout={lastRollout}
                    onConfirm={confirmUpgrade}
                />
            ) : null}
        </PageFrame>
    )
}
