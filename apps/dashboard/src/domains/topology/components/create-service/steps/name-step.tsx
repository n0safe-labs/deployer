'use client'

import { Folder } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef } from 'react'

import { Button, Field, TextInput } from '@deployer/ui/dashboard'

import { BUILDER_KINDS, needsBuild, TRIGGERS } from '@/domains/source/model'
import { GroupPicker } from '@/domains/tree/components/groups-projects/group-picker'
import { ProvenanceChip } from '@/domains/tree/components/provenance-chip'
import {
    showsEnvironmentUi,
    visibleEnvironments,
} from '@/domains/tree/environments/environments'
import { pathOfGroup, slugOf } from '@/domains/tree/core/path'
import { resolveSetting } from '@/domains/tree/settings-previews/settings'
import type { TreeState } from '@/domains/tree/core/types'
import { GroupsPath } from '@/routes'

import { TIERS } from '../../../create/manifest'

import type { ComponentDraft } from '../../../create/create-draft'
import type { ReactNode } from 'react'

/** What the group gives a new service, as sentences. Kept for callers that want plain text. */
export function groupGives(state: TreeState, groupId: string): string[] {
    const lines: string[] = []
    const environments = visibleEnvironments(state, groupId)
    lines.push(
        environments.length === 0
            ? 'No environments are declared here, so it gets one shared instance.'
            : `It can run in ${environments.map((entry) => entry.name).join(', ')}.`
    )
    const owner = resolveSetting(state, groupId, 'ownership.owner')?.value
    const tier = resolveSetting(state, groupId, 'ownership.tier')?.value
    if (typeof owner === 'string' || typeof tier === 'string') {
        lines.push(
            `${typeof owner === 'string' ? `Owner ${owner}` : 'No owner set'}${typeof tier === 'string' ? `, tier ${tier}` : ''}.`
        )
    }
    return lines
}

interface StartRow {
    key: string
    label: string
    value: string
    /** The setting whose provenance the chip shows; null for rows that are not a single setting. */
    setting: string | null
}

/**
 * The defaults the new service starts with, each with where it comes from. Only what is really
 * applied is listed: a builder only when something is built from code.
 */
function startRows(
    state: TreeState,
    groupId: string,
    drafts: readonly ComponentDraft[]
): StartRow[] {
    const rows: StartRow[] = []
    const owner = resolveSetting(state, groupId, 'ownership.owner')?.value
    rows.push({
        key: 'owner',
        label: 'Owner',
        value: typeof owner === 'string' && owner !== '' ? owner : 'Nobody yet',
        setting: 'ownership.owner',
    })
    const tier = resolveSetting(state, groupId, 'ownership.tier')?.value
    const tierLabel = TIERS.find((entry) => entry.value === tier)?.label
    rows.push({
        key: 'tier',
        label: 'Tier',
        value: tierLabel ?? 'Standard',
        setting: 'ownership.tier',
    })
    if (
        drafts.some(
            (draft) =>
                needsBuild(draft.source) && draft.primitive !== 'static-site'
        )
    ) {
        const builder = resolveSetting(state, groupId, 'source.builder')?.value
        rows.push({
            key: 'builder',
            label: 'Builder',
            value:
                BUILDER_KINDS.find((entry) => entry.value === builder)?.label ??
                'Detect',
            setting: 'source.builder',
        })
    }
    if (drafts.length > 0) {
        const trigger = resolveSetting(state, groupId, 'source.trigger')?.value
        const known = Object.keys(TRIGGERS).find((entry) => entry === trigger)
        rows.push({
            key: 'trigger',
            label: 'Release starts',
            value:
                known === undefined
                    ? 'As the source suggests'
                    : TRIGGERS[known as keyof typeof TRIGGERS].label,
            setting: 'source.trigger',
        })
    }
    // One environment is not a choice and gets no words of its own; the row appears with two or more.
    if (showsEnvironmentUi(state, groupId)) {
        const environments = visibleEnvironments(state, groupId)
        rows.push({
            key: 'environments',
            label: 'Environments',
            value: `${String(environments.length)}: ${environments.map((entry) => entry.name).join(', ')}`,
            setting: null,
        })
    }
    return rows
}

/** The name, and where the service will live. Everything else can wait for the service page. */
export function NameStep({
    state,
    name,
    onName,
    nameProblem,
    groupId,
    onGroup,
    quick,
    drafts,
    setup,
    blocked,
    groupPickerOpen,
    onGroupPickerOpen,
}: {
    state: TreeState
    name: string
    onName: (next: string) => void
    nameProblem: string | null
    groupId: string
    onGroup: (next: string) => void
    /** The quick path leaves the source empty, so say so. */
    quick: boolean
    /** What the service is made of so far, to list only the defaults that apply to it. */
    drafts: readonly ComponentDraft[]
    /** The "Before this can run" box for this launch and group. */
    setup: ReactNode
    /** Something still blocks the service: the primary action becomes "Create as draft". */
    blocked: boolean
    /** The group picker is open (the setup box can open it from another step). */
    groupPickerOpen: boolean
    onGroupPickerOpen: (open: boolean) => void
}) {
    const changing = groupPickerOpen
    const path = pathOfGroup(state, groupId)
    const slug = slugOf(name)
    const rows = startRows(state, groupId, drafts)
    const nameRef = useRef<HTMLInputElement>(null)

    useEffect(() => {
        nameRef.current?.focus({ preventScroll: true })
    }, [])

    return (
        <div className="space-y-5">
            <Field
                label="Service name"
                hint={
                    slug === ''
                        ? 'Lowercase letters, digits and dashes are kept in its address.'
                        : `Its address will be ${path}/${slug}`
                }
                {...(nameProblem === null || name.trim() === ''
                    ? {}
                    : { error: nameProblem })}
                required
            >
                <TextInput
                    ref={nameRef}
                    value={name}
                    autoComplete="off"
                    placeholder="shop"
                    onChange={(event) => {
                        onName(event.target.value)
                    }}
                />
            </Field>

            <div className="border-border space-y-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex min-w-0 items-center gap-2 text-sm">
                        <Folder
                            aria-hidden
                            className="text-muted-foreground size-4 shrink-0"
                        />
                        <span>Placed in</span>
                        <span className="font-mono break-all">
                            {path === '' ? 'no group' : path}
                        </span>
                    </p>
                    <Button
                        size="sm"
                        aria-expanded={changing}
                        onClick={() => {
                            onGroupPickerOpen(!changing)
                        }}
                    >
                        {changing ? 'Done' : 'Change'}
                    </Button>
                </div>
                {changing ? (
                    <GroupPicker
                        value={groupId}
                        aria-label="Group for the new service"
                        onChange={(next) => {
                            onGroup(next)
                            onGroupPickerOpen(false)
                        }}
                    />
                ) : null}
            </div>

            {setup}

            <section
                aria-labelledby="starts-with"
                className="border-border space-y-3 rounded-lg border p-3"
            >
                <div>
                    <h3
                        id="starts-with"
                        className="font-display text-lg font-semibold"
                    >
                        Starts with
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        The settings of this group, picked up once. After you
                        create the service you edit its own settings, not a
                        template.
                    </p>
                </div>
                <dl className="divide-border divide-y text-sm">
                    {rows.map((row) => (
                        <div
                            key={row.key}
                            className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                        >
                            <dt className="text-muted-foreground shrink-0 sm:w-32">
                                {row.label}
                            </dt>
                            <dd className="min-w-0 flex-1 break-words font-medium">
                                {row.value}
                            </dd>
                            {row.setting === null ? null : (
                                <dd className="min-w-0 sm:max-w-[45%]">
                                    <ProvenanceChip
                                        state={state}
                                        nodeId={groupId}
                                        resolved={resolveSetting(
                                            state,
                                            groupId,
                                            row.setting
                                        )}
                                    />
                                </dd>
                            )}
                        </div>
                    ))}
                </dl>
                {path === '' ? null : (
                    <Link
                        href={GroupsPath(
                            { path: path.split('/') },
                            { tab: 'settings', section: 'ownership' }
                        )}
                        className="text-primary inline-block text-sm font-medium hover:underline"
                    >
                        Change these defaults on the group
                    </Link>
                )}
            </section>

            <p className="text-muted-foreground text-sm">
                {blocked
                    ? 'Create as draft saves the service now. It will not run until the setup above is finished, and the service page shows what is left. Drafts are kept in this browser for now (Preview).'
                    : quick
                      ? 'Create now makes the service with its first component still to set up. The service page then shows what is left to finish.'
                      : 'Create now makes the service as chosen; customise components lets you set where each part comes from, how it runs and what it connects to.'}
            </p>
        </div>
    )
}
