'use client'

import { ArrowUpLeft, ChevronRight, CircleDot, Lock, Tag } from 'lucide-react'

import { CopyButton, Panel, cn } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { GroupsPath } from '@/routes'

import { keyDef } from '../core/catalog'
import {
    instancesOf,
    showsEnvironmentUi,
    visibleEnvironments,
} from '../environments/environments'
import {
    internalName,
    pathOfGroup,
    pathOfNode,
    serviceById,
} from '../core/path'
import {
    previewInstanceId,
    resolveBaseline,
    resolvePreviewDefaults,
} from '../settings-previews/previews'
import { resolveSetting } from '../settings-previews/settings'
import { setServiceEnvironments } from '../core/state'
import { useTree } from '../core/store'

import { TIER_GLYPH, TIER_LABEL } from './environments/kind'

import type { SettingValue, TreeState } from '../core/types'

const SHOWN = [
    'ownership.owner',
    'ownership.tier',
    'releases.rollout',
    'releases.approvals',
    'network.stance',
    'operations.backups',
    'domains.domain',
] as const

function show(value: SettingValue): string {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (Array.isArray(value)) return value.join(', ')
    if (typeof value === 'object')
        return Object.entries(value)
            .map(([key, entry]) => `${key}: ${entry}`)
            .join(', ')
    return String(value)
}

function groupName(state: TreeState, nodeId: string): string {
    const parts = pathOfNode(state, nodeId).split('/')
    return parts[parts.length - 1] ?? nodeId
}

/**
 * Where a service sits in the tree of groups: its path, which environments it runs in, and what it
 * inherits from the groups above. Shows nothing until the tree knows this service.
 */
export function ServicePlacementPanel({
    serviceId,
    onMove,
}: {
    serviceId: string
    onMove?: () => void
}) {
    const { state, apply } = useTree()
    const service = serviceById(state, serviceId)
    if (service === undefined) return null

    const path = pathOfNode(state, serviceId)
    const groupPath = pathOfGroup(state, service.groupId)
    const internal = internalName(path)
    const crumbs = path.split('/').filter((part) => part !== '')
    const settings = SHOWN.flatMap((key) => {
        const resolved = resolveSetting(state, serviceId, key)
        return resolved === null
            ? []
            : [{ key, label: keyDef(key)?.label ?? key, resolved }]
    })
    const environments = visibleEnvironments(state, serviceId)
    const chosen = state.serviceEnvironments[serviceId] ?? []
    const instances = instancesOf(state, serviceId)
    const shared = instances.length === 1 && instances[0]?.environment === null
    // With one environment there is nothing to choose, so no `@environment`, switcher or chips.
    const showEnvironments = showsEnvironmentUi(state, serviceId)
    const previewsOn = resolvePreviewDefaults(state, serviceId).enabled.value
    const baseline = previewsOn ? resolveBaseline(state, serviceId) : null
    const borrowed = baseline?.environment ?? null
    const previewName = previewInstanceId(state, serviceId, 142).replace(
        '@pr-142',
        '@pr-<number>'
    )

    function toggle(ids: string[], on: boolean) {
        apply((current) => {
            const now = current.serviceEnvironments[serviceId] ?? []
            const next = on
                ? [...new Set([...now, ...ids])]
                : now.filter((id) => !ids.includes(id))
            return setServiceEnvironments(current, serviceId, next)
        }, 'Changed the environments this service runs in')
    }

    return (
        <Panel title="Where it lives" padded>
            <div className="space-y-6">
                <div className="space-y-2">
                    <nav
                        aria-label="Path"
                        className="flex flex-wrap items-center gap-y-1"
                    >
                        {crumbs.map((part, index) => (
                            <span
                                key={`${String(index)}-${part}`}
                                className="flex items-center"
                            >
                                {index > 0 ? (
                                    <ChevronRight
                                        aria-hidden
                                        className="text-muted-foreground mx-0.5 size-4"
                                    />
                                ) : null}
                                <span
                                    className={cn(
                                        'rounded-lg border px-2 py-0.5 font-mono text-sm',
                                        index === crumbs.length - 1
                                            ? 'border-primary font-medium'
                                            : 'border-border bg-muted'
                                    )}
                                >
                                    {part}
                                </span>
                            </span>
                        ))}
                        <CopyButton value={path} label="path" />
                    </nav>
                    <p className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-sm">
                        Internal name{' '}
                        <span className="text-foreground font-mono break-all">
                            {internal}
                        </span>
                        <CopyButton value={internal} label="internal name" />
                    </p>
                    <p className="text-sm">
                        In <span className="font-mono">{groupPath}</span>{' '}
                        {onMove === undefined ? (
                            <AppLink
                                href={GroupsPath({
                                    path: groupPath
                                        .split('/')
                                        .filter((part) => part !== ''),
                                })}
                                className="text-primary font-medium hover:underline"
                            >
                                Move
                            </AppLink>
                        ) : (
                            <button
                                type="button"
                                onClick={onMove}
                                className="text-primary font-medium hover:underline"
                            >
                                Move
                            </button>
                        )}
                    </p>
                </div>

                <section
                    aria-labelledby="instances-title"
                    className="space-y-3"
                >
                    <h3 id="instances-title" className="font-medium">
                        Instances
                    </h3>
                    {!showEnvironments ? (
                        <p className="text-sm">
                            {environments.length === 1
                                ? `This service runs in ${environments[0]?.name ?? 'production'}. Its group has one environment, so there is nothing to choose. Add another environment on a group above to run it in more than one place.`
                                : 'The groups above declare no environment yet. Add one on a group above and this service will run there.'}
                        </p>
                    ) : (
                        <fieldset className="space-y-2">
                            <legend className="text-muted-foreground mb-2 text-sm">
                                Run it in
                            </legend>
                            <div className="flex flex-wrap gap-2">
                                {environments.map((env) => {
                                    const on = env.declarationIds.some((id) =>
                                        chosen.includes(id)
                                    )
                                    const Glyph = TIER_GLYPH[env.tier]
                                    return (
                                        <label
                                            key={env.name}
                                            className={cn(
                                                'bg-card flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm',
                                                'has-[:checked]:border-primary has-[:checked]:bg-live-soft has-[:focus-visible]:ring-primary has-[:focus-visible]:ring-2',
                                                on
                                                    ? 'border-primary'
                                                    : 'border-border'
                                            )}
                                        >
                                            <input
                                                type="checkbox"
                                                className="sr-only"
                                                checked={on}
                                                onChange={(event) => {
                                                    toggle(
                                                        env.declarationIds,
                                                        event.target.checked
                                                    )
                                                }}
                                            />
                                            <Glyph
                                                aria-hidden
                                                className="text-muted-foreground size-4"
                                            />
                                            <span className="font-medium">
                                                {env.name}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {on ? 'on' : 'off'}
                                            </span>
                                        </label>
                                    )
                                })}
                            </div>
                        </fieldset>
                    )}
                    {!showEnvironments ? null : shared ? (
                        <p className="text-sm">
                            One shared instance. Choose environments above to
                            get one instance for each.
                        </p>
                    ) : (
                        <ul
                            className="flex flex-wrap gap-2"
                            aria-label="Instances"
                        >
                            {instances.map((instance) => {
                                const Glyph =
                                    instance.tier === null
                                        ? Tag
                                        : TIER_GLYPH[instance.tier]
                                return (
                                    <li
                                        key={instance.id}
                                        className="border-border bg-card flex items-center gap-2 rounded-lg border px-2 py-1"
                                    >
                                        <Glyph
                                            aria-hidden
                                            className="text-muted-foreground size-3.5"
                                        />
                                        <span className="font-mono text-sm break-all">
                                            {instance.id}
                                        </span>
                                        {instance.tier !== null ? (
                                            <span className="text-muted-foreground text-xs">
                                                {TIER_LABEL[instance.tier]}
                                            </span>
                                        ) : null}
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                    {previewsOn ? (
                        <p className="text-muted-foreground text-sm">
                            Previews borrow{' '}
                            {borrowed?.name ??
                                'an environment (none declared yet)'}
                            {baseline?.safeMode === true
                                ? ' in safe mode, read-only'
                                : ''}{' '}
                            and are named{' '}
                            <span className="text-foreground font-mono break-all">
                                {previewName}
                            </span>
                            . They are not environments.
                        </p>
                    ) : null}
                </section>

                <section
                    aria-labelledby="inherited-title"
                    className="space-y-2"
                >
                    <h3 id="inherited-title" className="font-medium">
                        Inherited settings
                    </h3>
                    {settings.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            Nothing is set above this service yet. Set owner,
                            tier or rollout on a group and it shows up here.
                        </p>
                    ) : (
                        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
                            {settings.map((entry) => {
                                const here =
                                    entry.resolved.fromNodeId === serviceId
                                return (
                                    <div key={entry.key} className="contents">
                                        <dt className="text-muted-foreground pt-1 text-sm sm:py-1">
                                            {entry.label}
                                        </dt>
                                        <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 pb-2 text-sm sm:py-1">
                                            <span className="font-medium">
                                                {show(entry.resolved.value)}
                                            </span>
                                            <span className="border-border text-muted-foreground inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-xs">
                                                {here ? (
                                                    <>
                                                        <CircleDot
                                                            aria-hidden
                                                            className="size-3"
                                                        />
                                                        Set on this service
                                                    </>
                                                ) : (
                                                    <>
                                                        <ArrowUpLeft
                                                            aria-hidden
                                                            className="size-3"
                                                        />
                                                        From{' '}
                                                        {groupName(
                                                            state,
                                                            entry.resolved
                                                                .fromNodeId
                                                        )}
                                                    </>
                                                )}
                                            </span>
                                            {entry.resolved.locked ? (
                                                <span className="border-foreground/40 bg-muted inline-flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-xs font-medium">
                                                    <Lock
                                                        aria-hidden
                                                        className="size-3"
                                                    />
                                                    Locked
                                                </span>
                                            ) : null}
                                        </dd>
                                    </div>
                                )
                            })}
                        </dl>
                    )}
                </section>
            </div>
        </Panel>
    )
}
