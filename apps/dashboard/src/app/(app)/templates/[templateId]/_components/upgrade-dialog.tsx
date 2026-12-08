'use client'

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
    changePath,
    diffTemplateConfig,
    formatConfigValue,
} from '@/domains/templates/model'

/**
 * The confirmation step of an upgrade. It shows the server's exact before/after
 * fields, the transform chain and every safety check; the apply button sends
 * `confirm: true` and writes the template and installation in one transaction.
 */
export function UpgradeDialog({
    open,
    onOpenChange,
    template,
    installation,
    targetVersion,
    preview,
    previewing,
    previewError,
    applyPending,
    applyError,
    onConfirm,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    template: DeploymentTemplate
    installation: TemplateInstallation
    targetVersion: string
    preview: TemplateVersionMigrationPreviewResult | undefined
    previewing: boolean
    previewError: Error | null
    applyPending: boolean
    applyError: Error | null
    onConfirm: () => void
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
                title={`Upgrade ${template.name} from ${installation.templateVersion} to ${targetVersion}?`}
                description="The stored template and its installation provenance are written in one transaction. No service is redeployed by this step."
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
                            variant="primary"
                            loading={applyPending}
                            disabled={preview === undefined || blocked}
                            onClick={onConfirm}
                        >
                            Apply migration
                        </Button>
                    </>
                }
            >
                <div className="space-y-4">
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

                    <section className="space-y-2">
                        <h3 className="text-sm font-medium">
                            Fields that change
                        </h3>
                        {changes.length === 0 && !previewing ? (
                            <p className="text-muted-foreground">
                                The target version changes no config field.
                            </p>
                        ) : (
                            <div className="border-border divide-border divide-y rounded-lg border text-sm">
                                {changes.map((change) => (
                                    <div
                                        key={`${change.change}:${changePath(change.path)}`}
                                        className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(8rem,12rem)_1fr_1fr] sm:gap-3"
                                    >
                                        <span className="font-mono text-xs break-all">
                                            {changePath(change.path)}
                                        </span>
                                        <span className="text-muted-foreground break-words">
                                            {formatConfigValue(change.before)}
                                        </span>
                                        <span className="break-words">
                                            {formatConfigValue(change.after)}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>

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
