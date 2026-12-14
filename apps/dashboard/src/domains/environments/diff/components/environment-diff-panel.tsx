'use client'

import { useState } from 'react'

import { Panel } from '@deployer/ui/dashboard'

import { useServiceEnvironments } from '@/domains/services/hooks'

import { useEnvironmentDiff } from '../hooks'
import {
    ENVIRONMENT_DIFF_GROUP_LABELS,
    formatDiffValue,
    totalDifferences,
    unavailableLines,
} from '../models'

/**
 * The divergence between two environments, grouped by kind with the
 * server's counts. Secrets render presence/fingerprint only — the server
 * never sends their values. A section that was not read is shown as not
 * read, never as equal.
 */
export function EnvironmentDiffPanel({
    projectId,
    serviceId,
}: {
    projectId: string
    serviceId: string
}) {
    const environments = useServiceEnvironments(serviceId)
    const rows = environments.data?.environments ?? []

    const [leftId, setLeftId] = useState('')
    const [rightId, setRightId] = useState('')
    const resolvedLeftId = leftId === '' ? (rows[0]?.id ?? '') : leftId
    const resolvedRightId =
        rightId === '' ? (rows[1]?.id ?? rows[0]?.id ?? '') : rightId

    const diff = useEnvironmentDiff(projectId, resolvedLeftId, resolvedRightId)
    const answer = diff.data

    const select = (
        label: string,
        value: string,
        onChange: (next: string) => void
    ) => (
        <label className="space-y-1 text-sm">
            <span className="block font-medium">{label}</span>
            <select
                aria-label={label}
                className="border-input bg-background min-w-44 rounded-md border px-2 py-1.5"
                value={value}
                onChange={(event) => {
                    onChange(event.target.value)
                }}
            >
                {rows.map((environment) => (
                    <option key={environment.id} value={environment.id}>
                        {environment.name} ({environment.kind})
                    </option>
                ))}
            </select>
        </label>
    )

    return (
        <Panel title="Compare environments" padded>
            <div className="space-y-4">
                <p className="text-muted-foreground max-w-prose text-sm">
                    Differences between two environments, grouped by kind.
                    Sections that could not be read are listed as not read —
                    never as equal.
                </p>

                {environments.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading this project&apos;s environments…
                    </p>
                ) : rows.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        This project has no environments to compare yet.
                    </p>
                ) : (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-end gap-3">
                            {select(
                                'Left environment',
                                resolvedLeftId,
                                setLeftId
                            )}
                            {select(
                                'Right environment',
                                resolvedRightId,
                                setRightId
                            )}
                        </div>

                        {diff.isPending ? (
                            <p className="text-muted-foreground text-sm">
                                Reading both environments…
                            </p>
                        ) : diff.isError ? (
                            <div className="space-y-2">
                                <p role="alert" className="text-fault text-sm">
                                    The diff could not be read. Nothing is
                                    claimed equal.
                                </p>
                                <button
                                    type="button"
                                    className="border-input rounded-md border px-3 py-1.5 text-sm font-medium"
                                    onClick={() => void diff.refetch()}
                                >
                                    Retry
                                </button>
                            </div>
                        ) : answer !== undefined ? (
                            <div className="space-y-4">
                                <p className="text-sm">
                                    <span className="font-medium">
                                        {answer.left.name}
                                    </span>{' '}
                                    <span className="text-muted-foreground">
                                        ({answer.left.kind},{' '}
                                        {answer.left.status}
                                        {answer.left.paused ? ', paused' : ''})
                                    </span>{' '}
                                    against{' '}
                                    <span className="font-medium">
                                        {answer.right.name}
                                    </span>{' '}
                                    <span className="text-muted-foreground">
                                        ({answer.right.kind},{' '}
                                        {answer.right.status}
                                        {answer.right.paused ? ', paused' : ''})
                                    </span>
                                    {' — '}
                                    {totalDifferences(answer)} difference
                                    {totalDifferences(answer) === 1
                                        ? ''
                                        : 's'}{' '}
                                    in the sections that were read.
                                </p>

                                {unavailableLines(answer).length > 0 ? (
                                    <ul className="text-muted-foreground space-y-1 text-sm">
                                        {unavailableLines(answer).map(
                                            (line) => (
                                                <li key={line}>{line}</li>
                                            )
                                        )}
                                    </ul>
                                ) : null}

                                {answer.groups.map((group) => (
                                    <div key={group.kind} className="space-y-2">
                                        <h3 className="text-sm font-medium">
                                            {
                                                ENVIRONMENT_DIFF_GROUP_LABELS[
                                                    group.kind
                                                ]
                                            }{' '}
                                            <span className="text-muted-foreground font-normal">
                                                ({group.count})
                                            </span>
                                        </h3>
                                        {group.items.length === 0 ? (
                                            <p className="text-muted-foreground text-sm">
                                                No differences read here.
                                            </p>
                                        ) : (
                                            <ul className="space-y-1 text-sm">
                                                {group.items.map((item) => (
                                                    <li
                                                        key={`${item.name}:${item.note ?? ''}`}
                                                        className="grid grid-cols-[10rem_1fr_1fr] gap-x-3 gap-y-0.5"
                                                    >
                                                        <span className="font-medium">
                                                            {item.name}
                                                        </span>
                                                        <span className="break-all">
                                                            {formatDiffValue(
                                                                item.left
                                                            )}
                                                        </span>
                                                        <span className="break-all">
                                                            {formatDiffValue(
                                                                item.right
                                                            )}
                                                        </span>
                                                        {item.note !== null ? (
                                                            <span className="text-muted-foreground col-span-3">
                                                                {item.note}
                                                            </span>
                                                        ) : null}
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </div>
                                ))}
                            </div>
                        ) : null}
                    </div>
                )}
            </div>
        </Panel>
    )
}
