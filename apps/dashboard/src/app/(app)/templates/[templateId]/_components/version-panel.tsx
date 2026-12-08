'use client'

import type { TemplateVersionDescriptor } from '@deployer/bff-contracts'
import type { DeploymentTemplate } from '@deployer/contracts-entities'
import {
    Badge,
    KeyValueList,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

/**
 * The facts of the selected version row. "Latest" elsewhere on the page is
 * `versions[0]`; this panel never reads a per-kind transform ceiling.
 */
export function VersionPanel({
    row,
    version,
    requirements,
    notChecked,
}: {
    row: DeploymentTemplate
    version: TemplateVersionDescriptor | null
    /** A readymade summary of the node facts the template declares. */
    requirements: string | null
    /** The version timeline read failed or was not returned. */
    notChecked: boolean
}) {
    const registry = version?.registry ?? null
    const standalone = row.kind === 'app' || row.kind === 'database'
    const source =
        registry !== null
            ? `Registry · ${registry.name}`
            : version?.source === 'builtin'
              ? 'Built-in catalogue'
              : row.isSystem
                ? 'Built-in catalogue'
                : `Created by ${row.createdBy ?? 'an operator'}`

    return (
        <Panel
            title="Version"
            description="The stored row this page renders and the key it belongs to."
            padded
        >
            {notChecked || version === null ? (
                <p className="text-muted-foreground mb-3">
                    The version timeline was not read. The row still renders,
                    but its release facts and upgrade path are unavailable.
                </p>
            ) : null}
            <KeyValueList
                items={[
                    {
                        label: 'Version',
                        value: <span className="font-mono">{row.version}</span>,
                    },
                    {
                        label: 'Released',
                        value: <Time value={version?.releasedAt ?? null} />,
                    },
                    { label: 'Source', value: source },
                    {
                        label: 'Trust',
                        value: (
                            <StatusMark
                                tone={
                                    registry?.trust === 'untrusted'
                                        ? 'fault'
                                        : 'live'
                                }
                                word={
                                    registry?.trust === 'untrusted'
                                        ? 'Untrusted registry'
                                        : 'Trusted'
                                }
                            />
                        ),
                        hidden: registry === null,
                    },
                    {
                        label: 'Breaking',
                        value: <Badge>Breaking change</Badge>,
                        hidden: version?.breaking !== true,
                    },
                    {
                        label: 'Deprecated',
                        value: <Badge>Deprecated</Badge>,
                        hidden: version?.deprecated !== true,
                    },
                    {
                        label: 'Installable',
                        value:
                            version === null
                                ? 'Not read'
                                : !standalone
                                  ? 'No, configures an existing service'
                                  : version.installable
                                    ? 'Yes'
                                    : 'No, legacy version',
                    },
                    {
                        label: 'Changelog',
                        value: version?.changelog ?? undefined,
                    },
                    {
                        label: 'Key',
                        value: row.key,
                        mono: true,
                    },
                    { label: 'Kind', value: row.kind },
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
                        value: requirements ?? 'None declared',
                    },
                ]}
            />
        </Panel>
    )
}
