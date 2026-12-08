'use client'

import type { TemplateVersionConfigManifest } from '@deployer/bff-contracts'
import { Badge, Disclosure, Panel } from '@deployer/ui/dashboard'

import {
    changePath,
    humanizeConfigPath,
    versionChangesBetween,
} from '@/domains/templates/model'

const CHANGE_WORD: Record<string, string> = {
    added: 'Added',
    removed: 'Removed',
    renamed: 'Renamed',
    changed: 'Changed',
}

function requiredWord(value: boolean | null): string | null {
    if (value === null) return null
    return value ? 'Required' : 'Optional'
}

function requiredLine(
    before: boolean | null,
    after: boolean | null
): string | null {
    const left = requiredWord(before)
    const right = requiredWord(after)
    if (left === null && right === null) return null
    return `Required: ${left ?? 'not recorded'} → ${right ?? 'not recorded'}`
}

function defaultWord(value: string | null): string {
    return value === null || value === '' ? 'not set' : value
}

function defaultLine(
    before: string | null,
    after: string | null
): string | null {
    if (before === null && after === null) return null
    return `Default: ${defaultWord(before)} → ${defaultWord(after)}`
}

/**
 * The config steps between the selected version and the newest stored version
 * of the key. This is the human comparison a template page offers; there is no
 * raw template config view.
 */
export function VersionChangesPanel({
    manifests,
    fromVersion,
    latestVersion,
}: {
    manifests: readonly TemplateVersionConfigManifest[]
    fromVersion: string
    latestVersion: string | null
}) {
    const steps =
        latestVersion === null
            ? []
            : versionChangesBetween(manifests, fromVersion, latestVersion)

    return (
        <Panel
            title="Version changes"
            meta={
                steps.length > 1 ? `${String(steps.length)} steps` : undefined
            }
            description="What each later version changed in the template config, from the selected version to the newest stored one."
            padded
        >
            {latestVersion === null ? (
                <p className="text-muted-foreground">
                    The newest stored version was not read.
                </p>
            ) : fromVersion === latestVersion ? (
                <p className="text-muted-foreground">
                    This is the newest stored version; there is no later step to
                    compare.
                </p>
            ) : steps.length === 0 ? (
                <p className="text-muted-foreground">
                    No config change recorded between these versions.
                </p>
            ) : (
                <div className="space-y-3">
                    {steps.map((manifest) => (
                        <Disclosure
                            key={manifest.id}
                            title={
                                <span className="flex flex-wrap items-center gap-2">
                                    <span>{manifest.title}</span>
                                    {manifest.breaking ? (
                                        <Badge>Breaking change</Badge>
                                    ) : null}
                                </span>
                            }
                            meta={`${manifest.fromVersion} → ${manifest.toVersion}`}
                        >
                            <div className="space-y-3">
                                {manifest.changelog ? (
                                    <p className="text-muted-foreground">
                                        {manifest.changelog}
                                    </p>
                                ) : null}
                                {manifest.changes.length === 0 ? (
                                    <p className="text-muted-foreground">
                                        No config field changed in this step.
                                    </p>
                                ) : (
                                    <div className="space-y-2">
                                        {manifest.changes.map((change) => {
                                            const migration =
                                                change.migrationId === null
                                                    ? undefined
                                                    : manifest.migrations.find(
                                                          (entry) =>
                                                              entry.id ===
                                                              change.migrationId
                                                      )
                                            const defaults = defaultLine(
                                                change.defaultBefore,
                                                change.defaultAfter
                                            )
                                            const required = requiredLine(
                                                change.requiredBefore,
                                                change.requiredAfter
                                            )
                                            return (
                                                <div
                                                    key={`${change.change}:${changePath(change.path)}`}
                                                    className="border-border space-y-1 rounded-lg border p-3"
                                                >
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="font-medium">
                                                            {humanizeConfigPath(
                                                                change.path
                                                            )}
                                                        </span>
                                                        <Badge>
                                                            {CHANGE_WORD[
                                                                change.change
                                                            ] ?? change.change}
                                                        </Badge>
                                                    </div>
                                                    <p className="text-muted-foreground font-mono text-xs break-all">
                                                        {changePath(
                                                            change.path
                                                        )}
                                                    </p>
                                                    {change.description ? (
                                                        <p className="text-muted-foreground">
                                                            {change.description}
                                                        </p>
                                                    ) : null}
                                                    {defaults ? (
                                                        <p className="text-muted-foreground">
                                                            {defaults}
                                                        </p>
                                                    ) : null}
                                                    {required ? (
                                                        <p className="text-muted-foreground">
                                                            {required}
                                                        </p>
                                                    ) : null}
                                                    {migration ? (
                                                        <p className="text-muted-foreground">
                                                            Migration:{' '}
                                                            {migration.title}
                                                        </p>
                                                    ) : null}
                                                </div>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                        </Disclosure>
                    ))}
                </div>
            )}
        </Panel>
    )
}
