'use client'

import type { TemplateVersionConfigManifest } from '@deployer/bff-contracts'
import type { TemplateRollout } from '@deployer/bff-contracts'
import type {
    DeploymentTemplate,
    TemplateInstallation,
    TemplateVersionMigrationPreviewResult,
} from '@deployer/contracts-entities'
import {
    Badge,
    Button,
    Dialog,
    DialogContent,
    InlineAlert,
    SkeletonRows,
    StatusMark,
} from '@deployer/ui/dashboard'

import {
    diffTemplateConfig,
    rolloutProvenanceView,
    rolloutStateView,
} from '@/domains/templates/model'

import { ConfigChanges } from './config-changes'

/**
 * The confirmation step of an installation update. It shows the server's exact
 * before/after fields, the transform chain and every safety check. Two actions:
 * `record-only` writes provenance and leaves the rollout config-pending;
 * `apply-service` updates the linked service and triggers a deployment, with a
 * persisted rollout row (applied / failed / refused) and safe provenance.
 */
export function UpgradeDialog({
    open,
    onOpenChange,
    template,
    installation,
    manifests,
    targetVersion,
    preview,
    previewing,
    previewError,
    applyPending,
    applyError,
    rollout,
    onConfirm,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    /** The installation's source row, with its own config and version. */
    template: DeploymentTemplate
    installation: TemplateInstallation
    manifests: readonly TemplateVersionConfigManifest[]
    targetVersion: string
    preview: TemplateVersionMigrationPreviewResult | undefined
    previewing: boolean
    previewError: Error | null
    applyPending: boolean
    applyError: Error | null
    /** The last persisted rollout for this flow, if one was just attempted. */
    rollout?: TemplateRollout | null
    onConfirm: (mode: 'record-only' | 'apply-service') => void
}) {
    const changes =
        preview?.changes && preview.changes.length > 0
            ? preview.changes
            : preview?.migratedConfig === undefined
              ? []
              : diffTemplateConfig(template.config, preview.migratedConfig)
    const blocked = preview !== undefined && !preview.canMigrate
    const failedChecks =
        preview?.safetyChecks.filter((check) => check.status === 'fail') ?? []
    const warningIssues =
        preview?.issues.filter((issue) => issue.severity === 'warning') ?? []
    const errorIssues =
        preview?.issues.filter((issue) => issue.severity === 'error') ?? []

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                title={`Update the ${template.name} installation from ${installation.templateVersion} to ${targetVersion}?`}
                description="Choose record-only (template/installation provenance only, rollout stays config-pending) or apply-service (updates the linked service and triggers a deployment, persisting applied/failed/refused rollout provenance)."
                size="lg"
                footer={
                    <>
                        <Button
                            disabled={applyPending}
                            onClick={() => {
                                onOpenChange(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="secondary"
                            loading={applyPending}
                            disabled={preview === undefined || blocked}
                            onClick={() => {
                                onConfirm('record-only')
                            }}
                        >
                            Update records only
                        </Button>
                        <Button
                            variant="primary"
                            loading={applyPending}
                            disabled={preview === undefined || blocked}
                            onClick={() => {
                                onConfirm('apply-service')
                            }}
                        >
                            Update and roll out to service
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
                    <InlineAlert
                        tone="info"
                        title="Record-only does not change the running service"
                    >
                        Update records only writes the template and installation
                        rows and leaves the rollout config-pending. Update and
                        roll out to service applies the migrated configuration
                        to the linked service and triggers its deployment; a
                        missing service or deployment runner is refused with a
                        typed dependency and never marked applied.
                    </InlineAlert>

                    {rollout !== undefined && rollout !== null ? (
                        <InlineAlert
                            tone={
                                rollout.state === 'applied' ? 'info' : 'danger'
                            }
                            title={`Rollout: ${rolloutStateView(rollout.state).word}`}
                        >
                            {rollout.mode} · deployment{' '}
                            {rollout.deploymentId ?? 'not triggered'} ·{' '}
                            {rolloutProvenanceView(rollout).fromConfigSha256 ??
                                'no source digest'}{' '}
                            →{' '}
                            {rolloutProvenanceView(rollout).toConfigSha256 ??
                                'no target digest'}
                            {rollout.error === null
                                ? ''
                                : ` · ${rollout.error}`}
                        </InlineAlert>
                    ) : null}

                    {previewing ? <SkeletonRows rows={4} /> : null}

                    {previewError ? (
                        <InlineAlert tone="danger" title="The preview failed">
                            {previewError.message}
                        </InlineAlert>
                    ) : null}

                    {blocked ? (
                        <InlineAlert
                            tone="danger"
                            title="This migration cannot be applied"
                        >
                            {errorIssues
                                .map((issue) => issue.message)
                                .join('; ')}
                        </InlineAlert>
                    ) : null}

                    {applyError ? (
                        <InlineAlert tone="danger" title="The apply failed">
                            {applyError.message}
                        </InlineAlert>
                    ) : null}

                    {warningIssues.length > 0 ? (
                        <InlineAlert
                            tone="warn"
                            title="What could not be checked"
                        >
                            {warningIssues
                                .map((issue) => issue.message)
                                .join('; ')}
                        </InlineAlert>
                    ) : null}

                    {preview?.transforms.length ? (
                        <section className="space-y-2">
                            <h3 className="text-sm font-medium">
                                Transform chain
                            </h3>
                            <ol className="space-y-1">
                                {preview.transforms.map((transform, index) => (
                                    <li
                                        key={transform.id}
                                        className="flex items-start gap-2"
                                    >
                                        <Badge>{index + 1}</Badge>
                                        <span>
                                            <span className="font-medium">
                                                {transform.title}
                                            </span>{' '}
                                            <span className="text-muted-foreground font-mono text-xs">
                                                {transform.fromVersion} →{' '}
                                                {transform.toVersion}
                                            </span>
                                        </span>
                                    </li>
                                ))}
                            </ol>
                        </section>
                    ) : null}

                    {preview === undefined ? null : (
                        <section className="space-y-2">
                            <h3 className="text-sm font-medium">
                                Fields that change
                            </h3>
                            <ConfigChanges
                                changes={changes}
                                manifests={manifests}
                                fromVersion={template.version}
                                toVersion={targetVersion}
                            />
                        </section>
                    )}

                    {preview?.safetyChecks.length ? (
                        <section className="space-y-2">
                            <h3 className="text-sm font-medium">
                                Safety checks
                            </h3>
                            <ul className="space-y-1">
                                {preview.safetyChecks.map((check) => (
                                    <li
                                        key={check.id}
                                        className="flex flex-wrap items-center gap-2"
                                    >
                                        <StatusMark
                                            tone={
                                                check.status === 'fail'
                                                    ? 'fault'
                                                    : check.status === 'pass'
                                                      ? 'live'
                                                      : 'idle'
                                            }
                                            word={
                                                check.status === 'fail'
                                                    ? 'Failed'
                                                    : check.status === 'pass'
                                                      ? 'Passed'
                                                      : check.status ===
                                                          'unknown'
                                                        ? 'Unknown'
                                                        : 'Skipped'
                                            }
                                        />
                                        <span className="font-medium">
                                            {check.title}
                                        </span>
                                        <span className="text-muted-foreground">
                                            {check.message}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {failedChecks.length > 0 ? (
                        <p className="text-muted-foreground">
                            {failedChecks.length} safety check
                            {failedChecks.length === 1 ? '' : 's'} failed; the
                            apply is blocked until the cause is fixed.
                        </p>
                    ) : null}
                </div>
            </DialogContent>
        </Dialog>
    )
}
