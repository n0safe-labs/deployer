'use client'

import { useState } from 'react'

import type { SettingManagedWeb } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    Field,
    FormSheet,
    KeyValueList,
    Panel,
    StatusMark,
    TextInput,
    errorMessage,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { HostnamePicker } from '@/domains/network/components/hostname-picker'
import {
    useDisableManagedWebTunnel,
    useEnableManagedWebTunnel,
    useRestartManagedWeb,
    useSetManagedWebOrigin,
    useToggleManagedWeb,
} from '@/domains/settings/hooks'

import { reachPoints, webStatus } from './web-model'

function OriginSheet({
    open,
    onOpenChange,
    current,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    current: string | null
}) {
    const save = useSetManagedWebOrigin()
    const form = useFormState({
        initial: { origin: current ?? '' },
        rules: {
            origin: [
                rules.required('Enter a domain or address'),
                (value: string) =>
                    /\s|\/\//.test(value.trim())
                        ? 'Enter the name only, such as web.example.com, with no https:// or spaces'
                        : undefined,
            ],
        },
    })
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Set custom origin"
            description="The domain or address people use to reach the web app. It restarts with the new origin."
            submitLabel="Save custom origin"
            pending={save.pending}
            onSubmit={form.submit((values) => {
                save.mutate(
                    { origin: values.origin.trim() },
                    {
                        onSuccess: () => {
                            onOpenChange(false)
                        },
                    }
                )
            })}
            error={save.error ? errorMessage(save.error) : undefined}
        >
            <Field
                label="Custom origin"
                hint="The name or address alone, such as web.example.com."
                error={form.error('origin')}
                required
            >
                <TextInput
                    {...form.bind('origin')}
                    mono
                    placeholder="web.example.com"
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}

function TunnelSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const create = useEnableManagedWebTunnel()
    const form = useFormState({
        initial: { hostname: '' },
        rules: {
            hostname: [
                rules.required('Enter the hostname for the tunnel'),
                (value: string) =>
                    /\s|\/\//.test(value.trim())
                        ? 'Enter the name only, such as web.example.com, with no https:// or spaces'
                        : undefined,
            ],
        },
    })
    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Create a tunnel"
            description="Gives the web app its own public address. The hostname must be in a zone you manage here; the app restarts with it."
            submitLabel="Create tunnel"
            pending={create.pending}
            onSubmit={form.submit((values) => {
                create.mutate(
                    { hostname: values.hostname.trim() },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
            error={create.error ? errorMessage(create.error) : undefined}
        >
            <HostnamePicker
                label="Tunnel hostname"
                hint="Pick a domain one of your DNS accounts manages; the app is reached on it."
                error={form.error('hostname')}
                required
                placeholder="web.example.com"
                value={form.values.hostname}
                onChange={(next) => {
                    form.set('hostname', next)
                }}
            />
        </FormSheet>
    )
}

/** The managed web app: its state, where it is reached, and the controls that change it. */
export function WebPanel({ state }: { state: SettingManagedWeb }) {
    const toggle = useToggleManagedWeb()
    const restart = useRestartManagedWeb()
    const clearOrigin = useSetManagedWebOrigin()
    const removeTunnel = useDisableManagedWebTunnel()

    const [originOpen, setOriginOpen] = useState(false)
    const [tunnelOpen, setTunnelOpen] = useState(false)
    const [offOpen, setOffOpen] = useState(false)
    const [restartOpen, setRestartOpen] = useState(false)
    const [clearOpen, setClearOpen] = useState(false)
    const [removeOpen, setRemoveOpen] = useState(false)

    const status = webStatus(state)
    const busy =
        toggle.pending ||
        restart.pending ||
        clearOrigin.pending ||
        removeTunnel.pending
    const locked = state.external

    return (
        <Panel
            title="Managed web app"
            meta={<StatusMark tone={status.tone} word={status.word} />}
            description="This console's own container: whether it runs, and the addresses it answers on."
            padded
        >
            <div className="space-y-6">
                <KeyValueList
                    items={[
                        {
                            label: 'Reconciler',
                            value:
                                state.supervisorState ??
                                'No supervisor registered',
                        },
                        {
                            label: 'Health',
                            value:
                                state.healthy === null
                                    ? 'Not reported'
                                    : state.healthy
                                      ? 'Healthy'
                                      : (state.detail ?? 'Unhealthy'),
                        },
                        ...reachPoints(state).map((point) => ({
                            label: point.kind,
                            value: point.address,
                            mono: true,
                        })),
                    ]}
                />

                {locked ? (
                    <p className="text-muted-foreground">
                        Its lifecycle belongs to the compose stack, so these
                        controls are turned off here.
                    </p>
                ) : null}

                <div className="flex flex-wrap gap-2">
                    {state.enabled ? (
                        <Button
                            variant="danger"
                            disabled={locked || busy}
                            onClick={() => {
                                setOffOpen(true)
                            }}
                        >
                            Turn off managed web app
                        </Button>
                    ) : (
                        <Button
                            variant="primary"
                            disabled={locked || busy}
                            loading={toggle.pending}
                            onClick={() => {
                                toggle.mutate({})
                            }}
                        >
                            Turn on managed web app
                        </Button>
                    )}
                    <Button
                        disabled={locked || busy}
                        onClick={() => {
                            setRestartOpen(true)
                        }}
                    >
                        Restart managed web app
                    </Button>
                    <Button
                        disabled={locked || busy}
                        onClick={() => {
                            setOriginOpen(true)
                        }}
                    >
                        {state.customOrigin === null
                            ? 'Set custom origin'
                            : 'Change custom origin'}
                    </Button>
                    {state.customOrigin === null ? null : (
                        <Button
                            disabled={locked || busy}
                            onClick={() => {
                                setClearOpen(true)
                            }}
                        >
                            Clear custom origin
                        </Button>
                    )}
                    {state.tunnel === null ? (
                        <Button
                            disabled={locked || busy}
                            onClick={() => {
                                setTunnelOpen(true)
                            }}
                        >
                            Create tunnel
                        </Button>
                    ) : (
                        <Button
                            disabled={locked || busy}
                            onClick={() => {
                                setRemoveOpen(true)
                            }}
                        >
                            Remove tunnel
                        </Button>
                    )}
                </div>
            </div>

            <OriginSheet
                key={state.customOrigin ?? 'none'}
                open={originOpen}
                onOpenChange={setOriginOpen}
                current={state.customOrigin}
            />
            <TunnelSheet open={tunnelOpen} onOpenChange={setTunnelOpen} />

            <ConfirmDialog
                open={offOpen}
                onOpenChange={setOffOpen}
                title="Turn off the managed web app?"
                consequence="The dashboard container stops and its addresses stop answering. This API keeps running, and you can turn it on again."
                confirmLabel="Turn off managed web app"
                pending={toggle.pending}
                onConfirm={() => toggle.mutateAsync({})}
            />
            <ConfirmDialog
                open={restartOpen}
                onOpenChange={setRestartOpen}
                title="Restart the managed web app?"
                consequence="The container restarts, so the dashboard is unavailable for a moment. This also turns it on if it was off."
                confirmLabel="Restart managed web app"
                destructive={false}
                pending={restart.pending}
                onConfirm={() => restart.mutateAsync({})}
            />
            <ConfirmDialog
                open={clearOpen}
                onOpenChange={setClearOpen}
                title={`Clear custom origin ${state.customOrigin ?? ''}?`}
                consequence="The web app stops answering on that address and restarts. The platform address keeps working."
                confirmLabel="Clear custom origin"
                pending={clearOrigin.pending}
                onConfirm={() => clearOrigin.mutateAsync({ origin: null })}
            />
            <ConfirmDialog
                open={removeOpen}
                onOpenChange={setRemoveOpen}
                title={`Remove tunnel ${state.tunnel?.hostname ?? ''}?`}
                consequence="The public address stops serving and the tunnel connector is removed. The app keeps running locally; create a tunnel again to restore the address."
                confirmLabel="Remove tunnel"
                pending={removeTunnel.pending}
                onConfirm={() => removeTunnel.mutateAsync({})}
            />
        </Panel>
    )
}
