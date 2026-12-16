'use client'

import { useState } from 'react'

import type {
    IngressChain,
    IngressEnvKind,
    IngressRoute,
    IngressRouteMatcher,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    Checkbox,
    ConfirmDialog,
    EmptyState,
    Field,
    PageFrame,
    ReadError,
    PageHeader,
    Panel,
    Select,
    Stack,
    Switch,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import {
    useCreateIngressRoute,
    useDeleteIngressRoute,
    useIngressChains,
    useIngressCompiled,
    useIngressRoutes,
    useIngressSnapshots,
    usePublishIngress,
    useUpdateIngressRoute,
} from '@/domains/ingress/hooks'
import {
    headersText,
    hostsText,
    INGRESS_ENV_KIND_OPTIONS,
    parseHeaders,
    parseHosts,
    parseIngressEnvKind,
    publishedRouterNames,
    ROUTE_METHODS,
    routeNameIsValid,
    routeProtocolOptions,
    routePublicationState,
    routeUpdatePayload,
    splitIsValid,
    splitTotal,
    type RouteMethod,
    type SplitBackend,
} from '@/domains/ingress/routes-model'
import { useTree } from '@/domains/tree/core/store'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

const TLS_MODES = [
    { value: 'inherit', label: 'Inherit' },
    { value: 'acme', label: 'ACME' },
    { value: 'edge', label: 'Edge' },
    { value: 'none', label: 'None' },
]

const VISIBILITY = [
    { value: 'public', label: 'Public' },
    { value: 'private', label: 'Private' },
]

const LIST = { sel: param.string() }

const EMPTY_SPLIT: SplitBackend[] = [
    { serviceId: '', port: 80, weight: 50 },
    { serviceId: '', port: 80, weight: 50 },
]

/**
 * Routes: how a host (and optional path/method/header match) reaches one service or a weighted
 * split of several. A chain is the middleware a route attaches. The editor offers only HTTP and
 * HTTPS: the lane dataplane has no UDP entrypoint, so publish refuses a UDP route. An existing
 * UDP route keeps its value visible (disabled) and can be switched to HTTP or HTTPS.
 */
export default function RoutesPage() {
    const routes = useIngressRoutes()
    const chains = useIngressChains()
    const { state: view, set: setView } = useUrlState(LIST)

    const [publishOpen, setPublishOpen] = useState(false)
    const [envKind, setEnvKind] = useState<IngressEnvKind>('production')
    const [reason, setReason] = useState('Publish from the routes page')
    const compiled = useIngressCompiled(envKind)
    const snapshots = useIngressSnapshots(envKind)
    const publish = usePublishIngress()

    // `undefined` means "still loading"; `null` means nothing has been published yet.
    const published =
        compiled.data === null || compiled.data === undefined
            ? compiled.isLoading
                ? undefined
                : null
            : publishedRouterNames(compiled.data.content)
    const activeSnapshot = snapshots.data?.items.find((item) => item.active)
    const liveSummary =
        compiled.data === null
            ? 'not published'
            : compiled.data === undefined
              ? null
              : `live ${compiled.data.hash.slice(0, 10)}${activeSnapshot === undefined ? '' : ` · ${new Date(activeSnapshot.createdAt).toLocaleString()}`}`

    // Selection lives in the URL so a reload, a Back, or a pasted link keeps the open editor.
    const creating = view.sel === 'new'
    const selectedId = view.sel === '' || creating ? null : view.sel
    const selected = routes.data?.items.find((item) => item.id === selectedId)
    const editorKey = creating ? 'new' : (selected?.id ?? 'none')
    const failed = routes.isError && routes.data === undefined

    return (
        <PageFrame>
            <PageHeader
                title="Routes"
                description="Hosts and paths into a service, a weighted split of services, or both behind a chain. Editing is a draft until you publish."
                actions={
                    <Button
                        variant="primary"
                        onClick={() => {
                            setView({ sel: 'new' })
                        }}
                    >
                        New route
                    </Button>
                }
            />

            {failed ? (
                <ReadError
                    what="the routes"
                    onRetry={() => void routes.refetch()}
                />
            ) : (
                <Panel
                    title="Routes"
                    meta={
                        <>
                            {routes.data?.items.length ?? undefined}
                            {liveSummary === null ? null : (
                                <>
                                    {' · '}
                                    <span
                                        className={
                                            compiled.data === null
                                                ? 'text-muted-foreground'
                                                : undefined
                                        }
                                    >
                                        {liveSummary}
                                    </span>
                                </>
                            )}
                        </>
                    }
                    actions={
                        <Button
                            variant="quiet"
                            onClick={() => {
                                setPublishOpen(true)
                            }}
                        >
                            Publish
                        </Button>
                    }
                    padded
                >
                    {routes.isLoading ? (
                        <p className="text-muted-foreground text-sm">
                            Loading…
                        </p>
                    ) : (routes.data?.items.length ?? 0) === 0 && !creating ? (
                        <EmptyState
                            title="No routes yet"
                            hint="A route names the host to serve and the service, split or chain behind it."
                            action={
                                <Button
                                    onClick={() => {
                                        setView({ sel: 'new' })
                                    }}
                                >
                                    New route
                                </Button>
                            }
                        />
                    ) : (
                        <Stack gap={2}>
                            {(routes.data?.items ?? []).map((route) => (
                                <button
                                    key={route.id}
                                    type="button"
                                    onClick={() => {
                                        setView({ sel: route.id })
                                    }}
                                    className={`border-border flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left ${
                                        route.id === selectedId
                                            ? 'bg-muted'
                                            : 'hover:bg-muted/50'
                                    }`}
                                >
                                    <span className="min-w-0">
                                        <span className="font-medium">
                                            {route.name}
                                        </span>
                                        <span className="text-muted-foreground ml-2 text-sm">
                                            {route.serviceName}
                                        </span>
                                        <span className="text-muted-foreground block text-xs">
                                            {route.matcher.hosts.join(', ')}
                                        </span>
                                    </span>
                                    <span className="flex shrink-0 items-center gap-2">
                                        <Badge>{route.protocol}</Badge>
                                        {route.split === null ? null : (
                                            <Badge>
                                                {route.split.backends.length}{' '}
                                                split
                                            </Badge>
                                        )}
                                        <Badge>
                                            {route.chains.length} chain
                                            {route.chains.length === 1
                                                ? ''
                                                : 's'}
                                        </Badge>
                                        {published === undefined ? null : (
                                            <Badge>
                                                {routePublicationState(
                                                    route.name,
                                                    published
                                                ) === 'live'
                                                    ? 'Live'
                                                    : routePublicationState(
                                                            route.name,
                                                            published
                                                        ) === 'draft'
                                                      ? 'Draft'
                                                      : 'Not published'}
                                            </Badge>
                                        )}
                                        {route.enabled ? null : (
                                            <Badge>Excluded</Badge>
                                        )}
                                    </span>
                                </button>
                            ))}
                        </Stack>
                    )}
                </Panel>
            )}

            {creating || selected !== undefined ? (
                <RouteEditor
                    key={editorKey}
                    route={selected}
                    chains={chains.data?.items ?? []}
                    onDone={(id) => {
                        setView({ sel: id ?? '' })
                    }}
                    onCancel={() => {
                        setView({ sel: '' })
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={publishOpen}
                onOpenChange={setPublishOpen}
                title={`Publish routes to ${envKind}?`}
                consequence="Every enabled route is compiled into the local, private and public lane documents the edge serves. The enabled switch alone changes nothing until this publish."
                confirmLabel="Publish routes"
                destructive={false}
                pending={publish.pending}
                onConfirm={() =>
                    publish.mutateAsync({ envKind, reason: reason.trim() })
                }
            >
                <div className="grid gap-3">
                    <Field
                        label="Environment"
                        hint="The active document for this environment is what the edge serves."
                    >
                        <Select
                            value={envKind}
                            onValueChange={(next) => {
                                const parsed = parseIngressEnvKind(next)
                                if (parsed !== null) setEnvKind(parsed)
                            }}
                            options={INGRESS_ENV_KIND_OPTIONS}
                        />
                    </Field>
                    <Field
                        label="Reason"
                        hint="Written to the publish history."
                        required
                    >
                        <TextInput
                            value={reason}
                            onChange={(event) => {
                                setReason(event.target.value)
                            }}
                            placeholder="Why this publish?"
                        />
                    </Field>
                </div>
            </ConfirmDialog>
        </PageFrame>
    )
}

function RouteEditor({
    route,
    chains,
    onDone,
    onCancel,
}: {
    route: IngressRoute | undefined
    chains: readonly IngressChain[]
    onDone: (id: string | null) => void
    onCancel: () => void
}) {
    const tree = useTree()
    const create = useCreateIngressRoute({
        onDone: () => {
            onDone(null)
        },
    })
    const update = useUpdateIngressRoute({
        onDone: () => {
            onDone(route?.id ?? null)
        },
    })
    const remove = useDeleteIngressRoute({
        onDone: () => {
            onDone(null)
        },
    })
    const [doomed, setDoomed] = useState(false)

    const [name, setName] = useState(route?.name ?? '')
    const [serviceId, setServiceId] = useState(route?.serviceId ?? '')
    const [external, setExternal] = useState(
        route?.externalUrl !== null && route?.externalUrl !== undefined
    )
    const [externalUrl, setExternalUrl] = useState(route?.externalUrl ?? '')
    const [port, setPort] = useState(
        route === undefined ? '80' : String(route.port)
    )
    const [protocol, setProtocol] = useState(route?.protocol ?? 'http')
    const [hosts, setHosts] = useState(hostsText(route?.matcher.hosts ?? []))
    const [pathPrefix, setPathPrefix] = useState(
        route?.matcher.pathPrefix ?? ''
    )
    const [methods, setMethods] = useState<RouteMethod[]>(
        route?.matcher.methods ?? []
    )
    const [headers, setHeaders] = useState(
        headersText(route?.matcher.headers ?? {})
    )
    const [priority, setPriority] = useState(
        route?.priority === null || route?.priority === undefined
            ? ''
            : String(route.priority)
    )
    const [chainIds, setChainIds] = useState<string[]>(route?.chains ?? [])
    const [tls, setTls] = useState(route?.tls ?? 'inherit')
    const [visibility, setVisibility] = useState(route?.visibility ?? 'public')
    const [enabled, setEnabled] = useState(route?.enabled ?? true)
    const [useSplit, setUseSplit] = useState(
        route?.split !== null && route?.split !== undefined
    )
    const [backends, setBackends] = useState<SplitBackend[]>(
        route?.split?.backends ?? EMPTY_SPLIT
    )

    const udp = protocol === 'udp'
    const serviceOptions = tree.state.services.map((service) => ({
        value: service.id,
        label: service.name,
        description: service.slug,
    }))

    const parsedPort = external ? null : Number.parseInt(port, 10)
    const portValid = external
        ? /^https?:\/\/[^\s]+$/.test(externalUrl.trim())
        : Number.isInteger(parsedPort) &&
          (parsedPort ?? 0) >= 1 &&
          (parsedPort ?? 0) <= 65535
    const total = splitTotal(backends)
    const splitReady =
        !useSplit ||
        (splitIsValid(backends) &&
            backends.every(
                (backend) =>
                    backend.serviceId !== '' &&
                    Number.isInteger(backend.port) &&
                    backend.port >= 1 &&
                    backend.port <= 65535 &&
                    Number.isInteger(backend.weight) &&
                    backend.weight >= 1 &&
                    backend.weight <= 99
            ))
    const valid =
        routeNameIsValid(name) &&
        parseHosts(hosts).length > 0 &&
        portValid &&
        (route !== undefined || serviceId !== '') &&
        splitReady

    const matcher: IngressRouteMatcher = udp
        ? {
              hosts: parseHosts(hosts),
              pathPrefix: null,
              methods: [],
              headers: {},
          }
        : {
              hosts: parseHosts(hosts),
              pathPrefix: pathPrefix.trim() === '' ? null : pathPrefix.trim(),
              methods,
              headers: parseHeaders(headers),
          }

    const save = () => {
        const split = useSplit ? { backends } : null
        const priorityValue =
            priority.trim() === '' ? null : Number.parseInt(priority, 10)

        if (route === undefined) {
            create.mutate({
                name,
                serviceId,
                port: parsedPort,
                externalUrl: external ? externalUrl.trim() : null,
                protocol: protocol,
                matcher,
                priority: priorityValue,
                chains: udp ? [] : chainIds,
                tls: udp ? 'none' : tls,
                split: external ? null : split,
                visibility,
                enabled,
            })
            return
        }

        update.mutate({
            id: route.id,
            body: routeUpdatePayload({
                rowVersion: route.rowVersion,
                name,
                port: parsedPort,
                matcher,
                priority: priorityValue,
                split: external ? null : split,
                visibility,
                enabled,
                protocol,
                chains: chainIds,
                tls,
            }),
        })
    }

    return (
        <Panel
            title={route === undefined ? 'New route' : route.name}
            meta={
                route === undefined ? undefined : `v${String(route.rowVersion)}`
            }
            actions={
                <div className="flex items-center gap-2">
                    <Button variant="quiet" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button
                        loading={create.pending || update.pending}
                        disabled={!valid}
                        onClick={save}
                    >
                        {route === undefined ? 'Create' : 'Save'}
                    </Button>
                </div>
            }
            padded
        >
            <Stack gap={4}>
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Name" required>
                        <TextInput
                            value={name}
                            onChange={(event) => {
                                setName(event.target.value)
                            }}
                            placeholder="api-web"
                        />
                    </Field>
                    <Field
                        label="External origin"
                        hint="Send this host to an origin outside the platform (a CDN or ExternalName service). The service above stays the owner."
                        group
                    >
                        <Switch
                            checked={external}
                            onCheckedChange={(next) => {
                                setExternal(next)
                                if (next) setUseSplit(false)
                            }}
                            label="External origin"
                        />
                    </Field>
                    {external ? (
                        <Field label="Origin URL" required>
                            <TextInput
                                value={externalUrl}
                                onChange={(event) => {
                                    setExternalUrl(event.target.value)
                                }}
                                placeholder="https://static.example.com"
                                mono
                            />
                        </Field>
                    ) : null}
                    {route === undefined ? (
                        <Field
                            label="Service"
                            hint={
                                tree.state.services.length === 0
                                    ? 'No services in the tree yet.'
                                    : undefined
                            }
                            required
                        >
                            <Select
                                value={serviceId}
                                onValueChange={setServiceId}
                                options={serviceOptions}
                                placeholder="Choose a service…"
                            />
                        </Field>
                    ) : (
                        <Field label="Service">
                            <p className="text-sm">{route.serviceName}</p>
                        </Field>
                    )}
                    {external ? null : (
                        <Field label="Port" required>
                            <TextInput
                                type="number"
                                inputMode="numeric"
                                value={port}
                                onChange={(event) => {
                                    setPort(event.target.value)
                                }}
                            />
                        </Field>
                    )}
                    <Field
                        label="Protocol"
                        hint={
                            route?.protocol === 'udp'
                                ? 'This route was created as UDP and cannot publish. Choose HTTP or HTTPS to make it publishable.'
                                : undefined
                        }
                    >
                        <Select
                            value={protocol}
                            onValueChange={(next) => {
                                setProtocol(next as typeof protocol)
                            }}
                            options={routeProtocolOptions(route?.protocol)}
                        />
                    </Field>
                    <Field label="Visibility">
                        <Select
                            value={visibility}
                            onValueChange={(next) => {
                                setVisibility(next as typeof visibility)
                            }}
                            options={VISIBILITY}
                        />
                    </Field>
                    <Field
                        label="Priority"
                        hint="Higher wins when two routes match."
                        optional
                    >
                        <TextInput
                            type="number"
                            inputMode="numeric"
                            value={priority}
                            onChange={(event) => {
                                setPriority(event.target.value)
                            }}
                        />
                    </Field>
                </div>

                <Field label="Hosts" hint="One host per line." required>
                    <Textarea
                        value={hosts}
                        onChange={(event) => {
                            setHosts(event.target.value)
                        }}
                        rows={Math.max(2, parseHosts(hosts).length)}
                        placeholder="api.example.com"
                    />
                </Field>

                {udp ? (
                    <p className="text-muted-foreground text-sm">
                        A UDP route cannot publish: the lane dataplane has no
                        UDP entrypoint, so the next publish refuses until this
                        route is disabled or switched to HTTP or HTTPS.
                    </p>
                ) : (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="Path prefix"
                                hint="Empty matches every path."
                                optional
                            >
                                <TextInput
                                    value={pathPrefix}
                                    onChange={(event) => {
                                        setPathPrefix(event.target.value)
                                    }}
                                    placeholder="/api"
                                />
                            </Field>
                            <Field label="TLS">
                                <Select
                                    value={tls}
                                    onValueChange={(next) => {
                                        setTls(next as typeof tls)
                                    }}
                                    options={TLS_MODES}
                                />
                            </Field>
                        </div>

                        <Field
                            label="Methods"
                            hint="Empty matches every method."
                        >
                            <div className="flex flex-wrap gap-4">
                                {ROUTE_METHODS.map((method) => (
                                    <Checkbox
                                        key={method}
                                        label={method}
                                        checked={methods.includes(method)}
                                        onCheckedChange={(checked) => {
                                            setMethods((current) =>
                                                checked
                                                    ? [...current, method]
                                                    : current.filter(
                                                          (entry) =>
                                                              entry !== method
                                                      )
                                            )
                                        }}
                                    />
                                ))}
                            </div>
                        </Field>

                        <Field
                            label="Headers"
                            hint="One `name: value` per line."
                            optional
                        >
                            <Textarea
                                value={headers}
                                onChange={(event) => {
                                    setHeaders(event.target.value)
                                }}
                                rows={Math.max(
                                    2,
                                    Object.keys(parseHeaders(headers)).length
                                )}
                                placeholder="X-Tenant: acme"
                            />
                        </Field>

                        <Field
                            label="Chains"
                            hint={
                                chains.length === 0
                                    ? 'No chains yet: create one on Middleware.'
                                    : 'Middlewares this route attaches, in chain order.'
                            }
                        >
                            <div className="grid gap-2 sm:grid-cols-2">
                                {chains.map((chain) => (
                                    <Checkbox
                                        key={chain.id}
                                        label={chain.name}
                                        description={`${String(chain.entries.length)} entr${chain.entries.length === 1 ? 'y' : 'ies'}`}
                                        checked={chainIds.includes(chain.id)}
                                        onCheckedChange={(checked) => {
                                            setChainIds((current) =>
                                                checked
                                                    ? [...current, chain.id]
                                                    : current.filter(
                                                          (id) =>
                                                              id !== chain.id
                                                      )
                                            )
                                        }}
                                    />
                                ))}
                            </div>
                        </Field>
                    </>
                )}

                <Field
                    label="Enabled"
                    hint="This switch only changes what the next Publish compiles. Live traffic changes when you publish, not when you save."
                    group
                >
                    <Switch
                        checked={enabled}
                        onCheckedChange={setEnabled}
                        label="Enabled"
                    />
                </Field>

                <div className="border-border grid gap-3 border-t pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <Checkbox
                            label="Weighted split"
                            description={
                                external
                                    ? 'An external origin has one backend.'
                                    : 'Send one host to several backends by weight.'
                            }
                            checked={useSplit}
                            onCheckedChange={setUseSplit}
                            disabled={external}
                        />
                        {useSplit ? (
                            <span
                                className={`text-sm ${
                                    total === 100
                                        ? 'text-muted-foreground'
                                        : 'text-destructive'
                                }`}
                            >
                                {total} / 100
                            </span>
                        ) : null}
                    </div>

                    {useSplit ? (
                        <div className="grid gap-2">
                            {backends.map((backend, index) => (
                                <div
                                    key={`${String(index)}-${backend.serviceId}`}
                                    className="border-border grid gap-2 rounded-md border px-3 py-2 sm:grid-cols-[1fr_6rem_6rem_auto]"
                                >
                                    <Field label="Service">
                                        <Select
                                            value={backend.serviceId}
                                            onValueChange={(next) => {
                                                setBackends((current) =>
                                                    current.map((item, at) =>
                                                        at === index
                                                            ? {
                                                                  ...item,
                                                                  serviceId:
                                                                      next,
                                                              }
                                                            : item
                                                    )
                                                )
                                            }}
                                            options={serviceOptions}
                                            placeholder="Choose a service…"
                                        />
                                    </Field>
                                    <Field label="Port">
                                        <TextInput
                                            type="number"
                                            inputMode="numeric"
                                            value={String(backend.port)}
                                            onChange={(event) => {
                                                setBackends((current) =>
                                                    current.map((item, at) =>
                                                        at === index
                                                            ? {
                                                                  ...item,
                                                                  port: Number.parseInt(
                                                                      event
                                                                          .target
                                                                          .value,
                                                                      10
                                                                  ),
                                                              }
                                                            : item
                                                    )
                                                )
                                            }}
                                        />
                                    </Field>
                                    <Field label="Weight">
                                        <TextInput
                                            type="number"
                                            inputMode="numeric"
                                            value={String(backend.weight)}
                                            onChange={(event) => {
                                                setBackends((current) =>
                                                    current.map((item, at) =>
                                                        at === index
                                                            ? {
                                                                  ...item,
                                                                  weight: Number.parseInt(
                                                                      event
                                                                          .target
                                                                          .value,
                                                                      10
                                                                  ),
                                                              }
                                                            : item
                                                    )
                                                )
                                            }}
                                        />
                                    </Field>
                                    <div className="flex items-end">
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            disabled={backends.length <= 2}
                                            onClick={() => {
                                                setBackends((current) =>
                                                    current.filter(
                                                        (_, at) => at !== index
                                                    )
                                                )
                                            }}
                                        >
                                            Remove
                                        </Button>
                                    </div>
                                </div>
                            ))}
                            <div>
                                <Button
                                    size="sm"
                                    variant="quiet"
                                    disabled={backends.length >= 8}
                                    onClick={() => {
                                        setBackends((current) => [
                                            ...current,
                                            {
                                                serviceId: '',
                                                port: 80,
                                                weight: 1,
                                            },
                                        ])
                                    }}
                                >
                                    Add backend
                                </Button>
                            </div>
                            {total === 100 ? null : (
                                <p className="text-sm text-destructive">
                                    Weights must sum to 100.
                                </p>
                            )}
                        </div>
                    ) : null}
                </div>

                {route === undefined ? null : (
                    <div className="border-border flex justify-end border-t pt-4">
                        <Button
                            variant="danger"
                            loading={remove.pending}
                            onClick={() => {
                                setDoomed(true)
                            }}
                        >
                            Delete route
                        </Button>
                        <ConfirmDialog
                            open={doomed}
                            onOpenChange={setDoomed}
                            title={`Delete route ${route.name}?`}
                            consequence="Removing a route changes only the draft. Live traffic keeps using the last published document until you publish; after that publish the host falls through to another matching route or returns 404."
                            confirmLabel="Delete route"
                            pending={remove.pending}
                            onConfirm={() => remove.mutateAsync(route.id)}
                        />
                    </div>
                )}
            </Stack>
        </Panel>
    )
}
