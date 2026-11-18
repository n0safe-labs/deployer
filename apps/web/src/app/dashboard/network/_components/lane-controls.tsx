'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import type { EdgeProviderDescriptor } from '@deployer/contracts-entities'
import type { UpdateIngressInput } from '@deployer/fleet-contracts/modules/reachability/contracts'
import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { ConfirmDestructive } from '@/components/forms'
import {
    pausePublicLane,
    resumePublicLane,
    useTeardownPublicEdge,
    useUpdateIngress,
} from '@/domains/reachability/hooks'

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The change was refused.'
}

/** The one domain rule the lane contract applies, mirrored so a typo never reaches the mutation. */
const DOMAIN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/

/**
 * Private lane on/off. Reversible, so no confirmation — the switch itself is the
 * confirmation and a refusal is printed under it.
 */
export function PrivateLaneSwitch({ ingress }: { ingress: IngressState }) {
    const update = useUpdateIngress()
    const [error, setError] = useState<string | null>(null)
    const enabled = ingress.lanes.private.enabled

    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
                <Switch
                    id="private-lane"
                    checked={enabled}
                    disabled={update.isPending}
                    aria-describedby="private-lane-cost"
                    onCheckedChange={(next) => {
                        setError(null)
                        update.mutate(
                            { private: { enabled: next } },
                            {
                                onError: (error_) => {
                                    setError(messageOf(error_))
                                },
                            }
                        )
                    }}
                />
                <Label htmlFor="private-lane" className="text-sm font-normal">
                    {enabled ? 'On' : 'Off'}
                </Label>
            </div>
            <p
                id="private-lane-cost"
                className="text-muted-foreground text-xs"
            >
                Binds each node’s mesh address. No public address, no inbound
                port.
            </p>
            {error === null ? null : (
                <p role="alert" className="text-destructive text-xs">
                    {error}
                </p>
            )}
        </div>
    )
}

/**
 * Bind the private lane on each node's LAN address too. The only path a node
 * that is not a member yet can use; off by default, so opening the subnet is a
 * stated decision. Needs the private lane on, and says so instead of greying out
 * without a reason.
 */
export function LanBindSwitch({ ingress }: { ingress: IngressState }) {
    const update = useUpdateIngress()
    const [error, setError] = useState<string | null>(null)
    const lane = ingress.lanes.private
    const canToggle = lane.enabled

    return (
        <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
                <Switch
                    id="private-lane-lan"
                    checked={lane.exposeOnLan}
                    disabled={update.isPending || !canToggle}
                    aria-describedby="private-lane-lan-cost"
                    onCheckedChange={(next) => {
                        setError(null)
                        update.mutate(
                            {
                                private: {
                                    enabled: lane.enabled,
                                    exposeOnLan: next,
                                },
                            },
                            {
                                onError: (error_) => {
                                    setError(messageOf(error_))
                                },
                            }
                        )
                    }}
                />
                <Label
                    htmlFor="private-lane-lan"
                    className="text-sm font-normal"
                >
                    Allow same-network join
                </Label>
            </div>
            <p
                id="private-lane-lan-cost"
                className="text-muted-foreground text-xs"
            >
                {canToggle
                    ? `Also binds the private door on each node’s LAN address, so a machine that is not a mesh member yet can reach :${String(ingress.lanes.entryPort)}.`
                    : 'Turn the private lane on first — the LAN bind is the same door.'}
            </p>
            {error === null ? null : (
                <p role="alert" className="text-destructive text-xs">
                    {error}
                </p>
            )}
        </div>
    )
}

/**
 * Public lane: Serve (never configured), Pause/Resume (reversible), Tear down
 * (the only destructive call, behind a typed confirm naming what goes).
 */
export function PublicLaneActions({ ingress }: { ingress: IngressState }) {
    const update = useUpdateIngress()
    const teardown = useTeardownPublicEdge()
    const [serveOpen, setServeOpen] = useState(false)
    const [teardownOpen, setTeardownOpen] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const lane = ingress.lanes.public
    const edge = ingress.edge.active
    const providers = ingress.edge.providers

    if (lane === null) {
        return (
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    size="sm"
                    variant="outline"
                    disabled={providers.length === 0}
                    aria-describedby={
                        providers.length === 0 ? 'no-edge-provider' : undefined
                    }
                    onClick={() => {
                        setServeOpen(true)
                    }}
                >
                    Serve…
                </Button>
                {providers.length === 0 ? (
                    <span
                        id="no-edge-provider"
                        className="text-muted-foreground text-xs"
                    >
                        No edge provider is registered on this API, so there is
                        nothing to serve the public lane on.
                    </span>
                ) : null}
                <ServePublicLaneDialog
                    open={serveOpen}
                    providers={providers}
                    initialDomain=""
                    pending={update.isPending}
                    onOpenChange={setServeOpen}
                    onSubmit={async (input) => {
                        await update.mutateAsync({ public: input })
                    }}
                />
            </div>
        )
    }

    const serving = lane.enabled
    return (
        <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    size="sm"
                    variant="outline"
                    disabled={update.isPending}
                    onClick={() => {
                        setError(null)
                        update.mutate(
                            {
                                public: serving
                                    ? pausePublicLane
                                    : resumePublicLane,
                            },
                            {
                                onError: (error_) => {
                                    setError(messageOf(error_))
                                },
                            }
                        )
                    }}
                >
                    {serving ? 'Pause' : 'Resume'}
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    disabled={edge === null}
                    aria-describedby={
                        edge === null ? 'teardown-unavailable' : undefined
                    }
                    onClick={() => {
                        setTeardownOpen(true)
                    }}
                >
                    Tear down…
                </Button>
                {edge === null ? (
                    <span
                        id="teardown-unavailable"
                        className="text-muted-foreground text-xs"
                    >
                        The API is not reporting this edge, so there is no
                        tunnel or DNS record to name before deleting it.
                    </span>
                ) : null}
            </div>
            {error === null ? null : (
                <p role="alert" className="text-destructive text-xs">
                    {error}
                </p>
            )}
            <ConfirmDestructive
                level="typed"
                typedValue={lane.domain}
                open={teardownOpen}
                onOpenChange={setTeardownOpen}
                title={`Tear down the public lane on ${lane.provider}`}
                objectName={lane.domain}
                confirmLabel="Tear down"
                consequence={
                    <span>
                        the provider’s edge is deleted, its DNS records are
                        removed, and the public lane becomes unconfigured.
                        {edge === null || edge.status.resources.length === 0 ? null : (
                            <>
                                {' '}
                                Removed at the provider:{' '}
                                {edge.status.resources
                                    .map((resource) => resource.id)
                                    .join(', ')}
                                .
                            </>
                        )}
                        {ingress.dns.filter((record) => record.lane === 'public')
                            .length === 0 ? null : (
                            <>
                                {' '}
                                DNS records removed:{' '}
                                {ingress.dns
                                    .filter(
                                        (record) => record.lane === 'public'
                                    )
                                    .map((record) => record.name)
                                    .join(', ')}
                                .
                            </>
                        )}
                    </span>
                }
                pending={teardown.isPending}
                onConfirm={async () => {
                    await teardown.mutateAsync({})
                }}
            />
        </div>
    )
}

type ServeInput = Extract<
    NonNullable<UpdateIngressInput['public']>,
    { action: 'serve' }
>

/** A provider's option values, typed as the lane contract takes them. */
type OptionValues = Record<string, string | number | boolean | null>

/**
 * Configure and serve the public lane. The provider catalog and its option
 * fields come from the descriptors the API reports, so a new provider needs no
 * form change here.
 */
function ServePublicLaneDialog({
    open,
    providers,
    initialDomain,
    pending,
    onOpenChange,
    onSubmit,
}: {
    open: boolean
    providers: readonly EdgeProviderDescriptor[]
    initialDomain: string
    pending: boolean
    onOpenChange: (open: boolean) => void
    onSubmit: (input: ServeInput) => Promise<void>
}) {
    const [providerId, setProviderId] = useState(providers[0]?.id ?? '')
    const [domain, setDomain] = useState(initialDomain)
    const [acknowledged, setAcknowledged] = useState(false)
    const [values, setValues] = useState<OptionValues>({})
    const [error, setError] = useState<string | null>(null)
    const [settling, setSettling] = useState(false)

    const provider = providers.find((entry) => entry.id === providerId)
    const missingOption =
        provider?.options.find((field) => field.type !== 'boolean' && field.required && (values[field.key] ?? '') === '') ??
        null
    const valid =
        provider !== undefined &&
        DOMAIN.test(domain) &&
        missingOption === null &&
        (!provider.opensInboundPorts || acknowledged)
    const isPending = pending || settling

    async function submit() {
        if (provider === undefined) return
        setError(null)
        setSettling(true)
        try {
            await onSubmit({
                action: 'serve',
                provider: provider.id,
                domain,
                acknowledgedInboundPorts: provider.opensInboundPorts
                    ? acknowledged
                    : undefined,
                options: values,
            })
            onOpenChange(false)
        } catch (error_) {
            setError(messageOf(error_))
        } finally {
            setSettling(false)
        }
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (isPending) return
                onOpenChange(next)
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Serve the public lane</DialogTitle>
                    <DialogDescription>
                        One edge provider carries the whole stack. Nothing is
                        opened on a node unless the provider you pick says so.
                    </DialogDescription>
                </DialogHeader>
                <fieldset className="flex flex-col gap-2" disabled={isPending}>
                    <legend className="mb-1 text-sm font-medium">
                        Edge provider
                    </legend>
                    {providers.map((entry) => (
                        <label
                            key={entry.id}
                            className="flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm"
                        >
                            <input
                                type="radio"
                                name="edge-provider"
                                className="accent-primary mt-0.5"
                                checked={entry.id === providerId}
                                onChange={() => {
                                    setProviderId(entry.id)
                                    setValues({})
                                    setAcknowledged(false)
                                }}
                            />
                            <span>
                                <span className="font-medium">
                                    {entry.label}
                                </span>
                                <span className="text-muted-foreground block text-xs">
                                    {entry.summary}
                                </span>
                            </span>
                        </label>
                    ))}
                </fieldset>
                <div className="space-y-1.5">
                    <Label htmlFor="lane-domain">Public domain</Label>
                    <Input
                        id="lane-domain"
                        value={domain}
                        autoComplete="off"
                        placeholder="apps.example.com"
                        disabled={isPending}
                        aria-invalid={domain !== '' && !DOMAIN.test(domain)}
                        aria-describedby="lane-domain-hint"
                        onChange={(event) => {
                            setDomain(event.target.value)
                        }}
                    />
                    <p
                        id="lane-domain-hint"
                        className="text-muted-foreground text-xs"
                    >
                        Apps answer on &lt;label&gt;.&lt;this domain&gt;; the
                        edge routes the wildcard.
                    </p>
                </div>
                {provider === undefined
                    ? null
                    : provider.options.map((field) => (
                          <div key={field.key} className="space-y-1.5">
                              {field.type === 'boolean' ? (
                                  <div className="flex items-center gap-2">
                                      <input
                                          id={`lane-option-${field.key}`}
                                          type="checkbox"
                                          className="accent-primary size-4"
                                          checked={
                                              values[field.key] === true ||
                                              (values[field.key] ===
                                                  undefined &&
                                                  field.defaultValue)
                                          }
                                          disabled={isPending}
                                          onChange={(event) => {
                                              setValues((current) => ({
                                                  ...current,
                                                  [field.key]:
                                                      event.target.checked,
                                              }))
                                          }}
                                      />
                                      <Label
                                          htmlFor={`lane-option-${field.key}`}
                                          className="text-sm font-normal"
                                      >
                                          {field.label}
                                      </Label>
                                  </div>
                              ) : (
                                  <>
                                      <Label htmlFor={`lane-option-${field.key}`}>
                                          {field.label}
                                          {field.required ? ' (required)' : ''}
                                      </Label>
                                      <Input
                                          id={`lane-option-${field.key}`}
                                          value={
                                              typeof values[field.key] ===
                                              'string'
                                                  ? String(values[field.key])
                                                  : ''
                                          }
                                          placeholder={
                                              field.type === 'dns-account'
                                                  ? `DNS account id (${field.providerType})`
                                                  : (field.placeholder ?? '')
                                          }
                                          disabled={isPending}
                                          onChange={(event) => {
                                              setValues((current) => ({
                                                  ...current,
                                                  [field.key]:
                                                      event.target.value,
                                              }))
                                          }}
                                      />
                                  </>
                              )}
                              {field.description === null ? null : (
                                  <p className="text-muted-foreground text-xs">
                                      {field.description}
                                  </p>
                              )}
                          </div>
                      ))}
                {provider?.opensInboundPorts === true ? (
                    <div className="flex items-start gap-2 rounded-md border p-2">
                        <input
                            id="lane-ack-inbound"
                            type="checkbox"
                            className="accent-primary mt-0.5 size-4"
                            checked={acknowledged}
                            disabled={isPending}
                            onChange={(event) => {
                                setAcknowledged(event.target.checked)
                            }}
                        />
                        <Label
                            htmlFor="lane-ack-inbound"
                            className="text-sm font-normal"
                        >
                            Nodes may open inbound ports for this edge. This
                            makes the stack reachable by address, not through a
                            tunnel.
                        </Label>
                    </div>
                ) : null}
                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
                <DialogFooter>
                    <Button
                        variant="outline"
                        autoFocus
                        disabled={isPending}
                        onClick={() => {
                            onOpenChange(false)
                        }}
                    >
                        Cancel
                    </Button>
                    <Button
                        disabled={!valid || isPending}
                        aria-describedby={
                            missingOption === null
                                ? undefined
                                : 'lane-missing-option'
                        }
                        onClick={() => {
                            void submit()
                        }}
                    >
                        {isPending ? 'Serving…' : 'Serve'}
                    </Button>
                </DialogFooter>
                {missingOption === null ? null : (
                    <p id="lane-missing-option" className="text-xs">
                        {missingOption.label} is required by{' '}
                        {provider?.label ?? 'this provider'}.
                    </p>
                )}
            </DialogContent>
        </Dialog>
    )
}
