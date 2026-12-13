'use client'

import { useState } from 'react'

import type {
    NetworkLane,
    NetworkLaneCheck,
    NetworkLaneKey,
    NetworkOverview,
} from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    InlineAlert,
    MonoId,
    Panel,
    StatusMark,
    Switch,
    Time,
    errorMessage,
} from '@deployer/ui/dashboard'

import {
    useCheckLane,
    usePausePublicLane,
    useResumePublicLane,
    useSetConsoleVisibility,
    useSetPrivateLane,
    useTeardownPublicLane,
} from '../hooks'
import { ServeSheet } from '../components/serve-sheet'
import { LANE_BLURB, edgeMark, laneMark, probeLine } from '../core/words'

type Probes = Partial<Record<NetworkLaneKey, NetworkLaneCheck | 'checking'>>

/**
 * The lane register: three rows, least exposed first, each carrying the control that changes its
 * own state and the evidence of its last check. A lane's state comes from the server; a probe that
 * could not run reads "Not checked" with the reason, never "Unreachable".
 */
export function LaneRegister({ overview }: { overview: NetworkOverview }) {
    const check = useCheckLane()
    const [probes, setProbes] = useState<Probes>({})

    function runCheck(lane: NetworkLaneKey) {
        setProbes((current) => ({ ...current, [lane]: 'checking' }))
        check.mutate(
            { lane },
            {
                onSuccess: (result) => {
                    setProbes((current) => ({ ...current, [lane]: result }))
                },
                onError: (error) => {
                    setProbes((current) => ({
                        ...current,
                        [lane]: {
                            lane,
                            url: null,
                            outcome: 'notChecked',
                            statusCode: null,
                            latencyMs: null,
                            resolvedIp: null,
                            detail: errorMessage(error),
                            checkedAt: new Date().toISOString(),
                        },
                    }))
                },
            }
        )
    }

    const checking = Object.values(probes).some((probe) => probe === 'checking')

    return (
        <Panel
            title="Lanes"
            actions={
                <Button
                    size="sm"
                    disabled={checking}
                    onClick={() => {
                        for (const lane of overview.lanes) runCheck(lane.key)
                    }}
                >
                    Check all lanes
                </Button>
            }
        >
            <ul className="divide-border divide-y">
                {overview.lanes.map((lane) => (
                    <LaneRow
                        key={lane.key}
                        lane={lane}
                        overview={overview}
                        probe={probes[lane.key]}
                        onCheck={() => {
                            runCheck(lane.key)
                        }}
                    />
                ))}
            </ul>
        </Panel>
    )
}

function LaneRow({
    lane,
    overview,
    probe,
    onCheck,
}: {
    lane: NetworkLane
    overview: NetworkOverview
    probe: NetworkLaneCheck | 'checking' | undefined
    onCheck: () => void
}) {
    const mark = laneMark(lane)
    const edge = lane.edge
    return (
        <li className="flex flex-col gap-3 px-4 py-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h3 className="font-medium">{lane.label}</h3>
                    <StatusMark tone={mark.tone} word={mark.word} />
                    {lane.hostname === null ? (
                        <span className="text-muted-foreground text-sm">
                            No hostname
                        </span>
                    ) : (
                        <MonoId
                            value={lane.hostname}
                            label={`${lane.label} hostname`}
                        />
                    )}
                </div>
                <p className="text-muted-foreground text-sm">
                    {LANE_BLURB[lane.key]}
                </p>
                <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Console</span>
                    {lane.consoleUrl === null ? (
                        <span>Not served on this lane</span>
                    ) : (
                        <MonoId
                            value={lane.consoleUrl}
                            label={`${lane.label} console address`}
                        />
                    )}
                </p>
                {lane.doorFault === null ? null : (
                    <InlineAlert tone="danger" title="A door is not running">
                        {lane.doorFault}
                    </InlineAlert>
                )}
                {edge === null ? null : (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        <span>Through {edge.providerLabel}</span>
                        <StatusMark
                            tone={edgeMark(edge.health).tone}
                            word={edgeMark(edge.health).word}
                        />
                        <span className="text-muted-foreground">
                            {edge.provisioned
                                ? 'Created at the provider'
                                : 'Not created at the provider'}
                        </span>
                        {edge.detail === null ? null : (
                            <span className="text-muted-foreground">
                                {edge.detail}
                            </span>
                        )}
                        {edge.facts.map((fact) => (
                            <span key={fact.label}>
                                <span className="text-muted-foreground">
                                    {fact.label}{' '}
                                </span>
                                <MonoId
                                    value={fact.value}
                                    label={fact.label.toLowerCase()}
                                />
                            </span>
                        ))}
                    </div>
                )}
                <p className="text-muted-foreground text-sm" aria-live="polite">
                    {probeLine(probe)}
                    {typeof probe === 'object' ? (
                        <>
                            {' '}
                            <Time value={probe.checkedAt} />
                        </>
                    ) : null}
                </p>
            </div>
            <div className="flex flex-wrap items-start gap-3">
                {lane.key === 'private' ? (
                    <PrivateControls overview={overview} />
                ) : null}
                {lane.key === 'public' ? (
                    <PublicControls overview={overview} lane={lane} />
                ) : null}
                <Button
                    size="sm"
                    disabled={probe === 'checking'}
                    onClick={onCheck}
                >
                    {`Check ${lane.label.toLowerCase()} lane`}
                </Button>
            </div>
        </li>
    )
}

function PrivateControls({ overview }: { overview: NetworkOverview }) {
    const update = useSetPrivateLane()
    const settings = overview.settings
    if (settings === null) return null
    return (
        <div className="flex flex-col gap-3">
            <Switch
                checked={settings.privateEnabled}
                disabled={update.pending}
                onCheckedChange={(enabled) => {
                    update.mutate({ enabled })
                }}
                label="Private lane"
                description="Binds each node’s mesh address."
            />
            <Switch
                checked={settings.exposeOnLan}
                disabled={update.pending || !settings.privateEnabled}
                onCheckedChange={(exposeOnLan) => {
                    update.mutate({
                        enabled: settings.privateEnabled,
                        exposeOnLan,
                    })
                }}
                label="Allow same-network join"
                description={
                    settings.privateEnabled
                        ? `Also binds each node’s LAN address, so a node that is not in the mesh yet can reach port ${String(settings.entryPort)}.`
                        : 'Turn the private lane on first: the LAN bind is the same door.'
                }
            />
        </div>
    )
}

function PublicControls({
    overview,
    lane,
}: {
    overview: NetworkOverview
    lane: NetworkLane
}) {
    const pause = usePausePublicLane()
    const resume = useResumePublicLane()
    const teardown = useTeardownPublicLane()
    const consoleVisibility = useSetConsoleVisibility()
    const [serveOpen, setServeOpen] = useState(false)
    const [teardownOpen, setTeardownOpen] = useState(false)
    const preview = overview.teardown
    const providers = overview.edgeProviders
    const settings = overview.settings

    // The toast reports a failure once; the lane keeps it on screen so the reason a
    // serve/teardown did not happen is not lost. A mutation error is immediate; the
    // fleet's stored failure survives the reload and covers a sheet that was closed.
    const mutationFailure = [
        { action: 'Tear down the public lane', error: teardown.error },
        { action: 'Pause the public lane', error: pause.error },
        { action: 'Resume the public lane', error: resume.error },
        {
            action: 'Change console visibility',
            error: consoleVisibility.error,
        },
    ].find((entry) => entry.error !== null)
    const failure =
        mutationFailure !== undefined
            ? {
                  action: mutationFailure.action,
                  message: errorMessage(mutationFailure.error),
              }
            : overview.lastFailure === null
              ? null
              : {
                    action: overview.lastFailure.operation,
                    message: overview.lastFailure.message,
                }

    if (lane.state === 'notConfigured') {
        return (
            <div className="flex max-w-xs flex-col gap-2">
                {failure === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title={`${failure.action} failed`}
                    >
                        {failure.message}
                    </InlineAlert>
                )}
                <Button
                    variant="primary"
                    size="sm"
                    disabled={providers.length === 0}
                    onClick={() => {
                        setServeOpen(true)
                    }}
                >
                    Serve the public lane
                </Button>
                {providers.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No edge provider is registered on this API, so there is
                        nothing to serve the public lane on.
                    </p>
                ) : null}
                <ServeSheet
                    open={serveOpen}
                    onOpenChange={setServeOpen}
                    providers={providers}
                    settings={settings}
                />
            </div>
        )
    }

    const paused = lane.state === 'paused'
    return (
        <div className="flex max-w-xs flex-col gap-2">
            {failure === null ? null : (
                <InlineAlert tone="danger" title={`${failure.action} failed`}>
                    {failure.message}
                </InlineAlert>
            )}
            {settings === null ? null : (
                <Switch
                    checked={settings.consoleVisibility === 'public'}
                    disabled={consoleVisibility.pending}
                    onCheckedChange={(checked) => {
                        consoleVisibility.mutate({
                            visibility: checked ? 'public' : 'private',
                        })
                    }}
                    label="Serve the console here"
                    description={
                        settings.consoleVisibility === 'public'
                            ? `Publishes ${
                                  settings.surfaces.console.host ??
                                  `web.${settings.publicDomain ?? '<domain>'}`
                              }${settings.surfaces.console.path ?? ''} and its API to the internet.`
                            : 'Keeps the console and its API off the public lane.'
                    }
                />
            )}
            <div className="flex flex-wrap gap-2">
                {paused ? (
                    <Button
                        size="sm"
                        loading={resume.pending}
                        onClick={() => {
                            resume.mutate({})
                        }}
                    >
                        Resume the public lane
                    </Button>
                ) : (
                    <Button
                        size="sm"
                        loading={pause.pending}
                        onClick={() => {
                            pause.mutate({})
                        }}
                    >
                        Pause the public lane
                    </Button>
                )}
                <Button
                    size="sm"
                    variant="danger"
                    disabled={preview === null}
                    onClick={() => {
                        setTeardownOpen(true)
                    }}
                >
                    Tear down the public lane
                </Button>
            </div>
            {preview === null ? (
                <p className="text-muted-foreground text-sm">
                    The API reports no edge for this lane, so there is no tunnel
                    or DNS record to name before deleting it.
                </p>
            ) : (
                <p className="text-muted-foreground text-sm">
                    Pausing keeps the provider’s tunnel and stops publishing.
                    Tearing down deletes it.
                </p>
            )}
            {preview === null ? null : (
                <ConfirmDialog
                    open={teardownOpen}
                    onOpenChange={setTeardownOpen}
                    title={`Tear down the public lane on ${preview.providerLabel}?`}
                    consequence={`The provider’s edge is deleted, its DNS records are removed, and the public lane becomes not configured.${
                        preview.resources.length === 0
                            ? ''
                            : ` Deleted at the provider: ${preview.resources.join(', ')}.`
                    }${
                        preview.dnsNames.length === 0
                            ? ''
                            : ` DNS records removed: ${preview.dnsNames.join(', ')}.`
                    } This cannot be undone.`}
                    confirmLabel="Tear down the public lane"
                    confirmPhrase={preview.domain}
                    pending={teardown.pending}
                    onConfirm={() => teardown.mutateAsync({})}
                />
            )}
        </div>
    )
}
