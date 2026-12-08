'use client'

import type {
    TemplateVersionConfigChange,
    TemplateVersionConfigManifest,
} from '@deployer/bff-contracts'
import type { TemplateConfigFieldChange } from '@deployer/contracts-entities'
import { Badge } from '@deployer/ui/dashboard'

import {
    changePath,
    formatConfigValue,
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

/**
 * The exact config fields a migration changes, before → after.
 *
 * Paths stay in the payload but never stand alone: the label is the humanized
 * config path, and the matching version manifest adds the field description,
 * its required transition and the migration that carries it. Nothing here is a
 * raw JSON block.
 */
export function ConfigChanges({
    changes,
    manifests = [],
    fromVersion,
    toVersion,
    emptyMessage = 'The target version changes no config field.',
}: {
    changes: readonly TemplateConfigFieldChange[]
    manifests?: readonly TemplateVersionConfigManifest[]
    fromVersion: string
    toVersion: string
    emptyMessage?: string
}) {
    const steps = versionChangesBetween(manifests, fromVersion, toVersion)
    const matches = new Map<
        string,
        {
            change: TemplateVersionConfigChange
            manifest: TemplateVersionConfigManifest
        }
    >()
    for (const manifest of steps) {
        for (const change of manifest.changes) {
            matches.set(changePath(change.path), { change, manifest })
        }
    }

    if (changes.length === 0) {
        return <p className="text-muted-foreground">{emptyMessage}</p>
    }

    return (
        <div className="border-border text-sm overflow-hidden rounded-lg border">
            <div className="bg-muted/40 text-muted-foreground grid gap-1 px-3 py-2 sm:grid-cols-[minmax(10rem,1.4fr)_7rem_minmax(6rem,1fr)_minmax(6rem,1fr)] sm:gap-3">
                <span>Field</span>
                <span>Change</span>
                <span>Before</span>
                <span>After</span>
            </div>
            <div className="divide-border divide-y">
                {changes.map((change) => {
                    const path = changePath(change.path)
                    const match = matches.get(path)
                    const manifestChange = match?.change
                    const migrationId = manifestChange?.migrationId ?? null
                    const migration =
                        migrationId === null
                            ? undefined
                            : match?.manifest.migrations.find(
                                  (entry) => entry.id === migrationId
                              )
                    const beforeRequired = requiredWord(
                        manifestChange?.requiredBefore ?? null
                    )
                    const afterRequired = requiredWord(
                        manifestChange?.requiredAfter ?? null
                    )
                    const required =
                        beforeRequired === null
                            ? afterRequired
                            : afterRequired === null
                              ? beforeRequired
                              : `${beforeRequired} → ${afterRequired}`
                    return (
                        <div
                            key={`${change.change}:${path}`}
                            className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(10rem,1.4fr)_7rem_minmax(6rem,1fr)_minmax(6rem,1fr)] sm:gap-3"
                        >
                            <div className="min-w-0 space-y-0.5">
                                <p className="font-medium">
                                    {humanizeConfigPath(change.path)}
                                </p>
                                <p className="text-muted-foreground font-mono text-xs break-all">
                                    {path}
                                </p>
                                {manifestChange?.description ? (
                                    <p className="text-muted-foreground">
                                        {manifestChange.description}
                                    </p>
                                ) : null}
                                {required ? (
                                    <p className="text-muted-foreground">
                                        {required}
                                    </p>
                                ) : null}
                                {migration ? (
                                    <p className="text-muted-foreground">
                                        Migration: {migration.title}
                                    </p>
                                ) : null}
                            </div>
                            <div>
                                <Badge>
                                    {CHANGE_WORD[change.change] ??
                                        change.change}
                                </Badge>
                            </div>
                            <span className="text-muted-foreground break-words">
                                {formatConfigValue(change.before)}
                            </span>
                            <span className="break-words">
                                {formatConfigValue(change.after)}
                            </span>
                        </div>
                    )
                })}
            </div>
        </div>
    )
}
