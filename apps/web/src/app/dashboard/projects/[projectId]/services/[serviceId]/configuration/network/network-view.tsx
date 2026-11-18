'use client'

import {
    Save,
    Network,
    Lock,
    Plus,
    Cloud,
    ShieldCheck,
    ArrowRight,
    SlidersHorizontal,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import type { RouteVisibility } from '@deployer/contracts-entities/entities/ingress/index'
import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { DnsRecordsCard } from '@/app/dashboard/projects/_components/service-network/DnsRecordsCard'
import {
    RECORD_TYPES,
    isRecordType,
    type RecordType,
} from '@/app/dashboard/projects/_components/service-network/ProvisionRecordDialog'
import { ServiceDomainConfig } from '@/app/dashboard/projects/_components/ServiceDomainConfig'
import { AutocompleteField } from '@/app/dashboard/projects/_components/steps/autocomplete-field'
import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { PageSkeleton } from '@/components/dashboard'
import {
    useDNSProviders,
    useCloudflareZones,
} from '@/domains/dns-providers/hooks'
import {
    useServiceNetwork,
    useUpdateServiceNetwork,
} from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardNetworkDns,
    AuthDashboardNetworkIngress,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'

type NetworkView = NonNullable<ReturnType<typeof useServiceNetwork>['data']>

/**
 * Service Network — "How this service is reached": 1. visibility, 2. domains, 3. DNS.
 *
 * The service INHERITS its project's DNS provider + zone unless overridden
 * here. This page is driven by the DNS provider:
 *  - Pick the provider account + one of its zones (zone name = base domain).
 *  - Live zone DNS records are listed from the provider, and new records can
 *    be auto-provisioned (A/AAAA/CNAME/TXT) directly in the zone.
 *  - Already-registered project domains + their allowed subdomains are shown
 *    with autocomplete for this service's bindings.
 */
export function DashboardServiceConfigurationNetworkView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork
    )
    const query = useServiceNetwork(serviceId)

    if (query.isLoading)
        return (
            <PageSkeleton
                blocks={3}
                withStrip={false}
                header={false}
                label="Loading network configuration"
            />
        )
    if (query.error)
        return (
            <InlineError
                title="Could not load the network configuration"
                error={query.error}
                onRetry={() => {
                    void query.refetch()
                }}
            />
        )
    if (!query.data)
        return (
            <InlineError
                title="Service not found"
                error={new Error('This service does not exist or was deleted.')}
            />
        )
    // Keyed so the form seeds once per service; a refetch never overwrites what is being edited.
    return (
        <NetworkForm
            key={serviceId}
            projectId={projectId}
            serviceId={serviceId}
            view={query.data}
        />
    )
}

function NetworkForm({
    projectId,
    serviceId,
    view,
}: {
    projectId: string
    serviceId: string
    view: NetworkView
}) {
    const updateNetwork = useUpdateServiceNetwork()
    const canUpdate = useProjectCan(projectId, 'service:update')
    const { data: providersData } = useDNSProviders()

    const providers = useMemo(
        () => (providersData?.providers ?? []).filter((p) => p.isActive),
        [providersData]
    )

    const network = view.network
    const resolvedProviderId = view.dnsProviderId
    const resolvedZoneName = view.zoneName

    // Seed with the service's OWN overrides only. With no override the selects
    // show the "Inherit (project default)" marker, so state must be '' —
    // otherwise saving would pin the resolved value as an accidental override.
    // `proxied` defaults to false: `?? true` asserted a setting never made.
    const [providerId, setProviderId] = useState(network?.dnsProviderId ?? '')
    const [zoneId, setZoneId] = useState(network?.zoneId ?? '')
    const [zoneName, setZoneName] = useState(network?.zoneName ?? '')
    const [recordType, setRecordType] = useState<RecordType>(
        network?.recordType ?? 'CNAME'
    )
    const [recordContent, setRecordContent] = useState(
        network?.recordContent ?? ''
    )
    const [proxied, setProxied] = useState(network?.proxied ?? false)
    const [autoProvision, setAutoProvision] = useState(
        network?.autoProvision ?? false
    )
    const [visibility, setVisibility] = useState<RouteVisibility>(
        network?.visibility ?? 'public'
    )
    const [tlsEnabled, setTlsEnabled] = useState(network?.tls.enabled === true)
    const [httpRedirect, setHttpRedirect] = useState(
        network?.tls.httpRedirect ?? true
    )

    // Overrides are active when the service's OWN network config pins a provider/zone.
    const overridesProvider = Boolean(network?.dnsProviderId)
    const overridesZone = Boolean(network?.zoneId)

    // Zones for the currently-selected provider (override selection). The only
    // zone-listing contract is Cloudflare's, so a provider of another type has
    // no zone list to show — do not call the Cloudflare endpoint with its id.
    const selectedProvider = providers.find((p) => p.id === providerId)
    const zonesProviderId =
        selectedProvider?.providerType === 'cloudflare' ? providerId : undefined
    const zoneListUnavailable =
        Boolean(providerId) && selectedProvider?.providerType !== 'cloudflare'
    const { data: zonesData, isLoading: zonesLoading } =
        useCloudflareZones(zonesProviderId)
    const zones = useMemo(() => zonesData?.zones ?? [], [zonesData])

    const records = view.records
    const projectDomains = view.projectDomains

    const providerName = (id: string) =>
        providers.find((p) => p.id === id)?.name ?? id

    // "Inherit (project default)" marker — selecting it clears the override so
    // the service inherits the project-level provider/zone on save.
    const INHERIT = '__inherit__'

    const handleSave = async () => {
        try {
            await updateNetwork.mutateAsync({
                params: { id: serviceId },
                body: {
                    dnsProviderId: providerId || null,
                    zoneId: zoneId || null,
                    zoneName: zoneName || null,
                    recordType,
                    recordContent: recordContent.trim() || null,
                    proxied,
                    autoProvision,
                    visibility,
                    tls: { enabled: tlsEnabled, httpRedirect },
                },
            })
            toast.success('Network configuration saved')
        } catch (err) {
            toast.error('Failed to save network config', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="network"
            />

            {canUpdate ? null : <ProjectViewerNote />}

            <div className="space-y-1">
                <h2 className="text-lg font-semibold tracking-tight">
                    How this service is reached
                </h2>
                <p className="text-muted-foreground max-w-3xl text-sm">
                    Work top to bottom: choose its visibility, bind domains,
                    then check the DNS records behind them. One Save applies
                    visibility, TLS and DNS settings together; domain bindings
                    are saved on their own.
                </p>
            </div>

            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                {/* ── 1. Visibility ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Network className="text-muted-foreground size-4" />{' '}
                            1. Visibility
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Who can reach this service. This decides whether it
                            gets a public route at all.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label>Visibility</Label>
                                <Select
                                    value={visibility}
                                    onValueChange={(v) => {
                                        setVisibility(v as RouteVisibility)
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="public">
                                            Public — also reachable from the
                                            internet
                                        </SelectItem>
                                        <SelectItem value="private">
                                            Private — this machine and the mesh
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                                <p className="text-muted-foreground text-sm">
                                    Private: reachable from this machine and
                                    mesh members only. Public: also served on
                                    the public lane. Neither option publishes a
                                    host port. Stack-wide lanes are managed
                                    under Network → Ingress &amp; edge.
                                </p>
                            </div>
                            <div
                                className={`flex items-center justify-between rounded-lg border p-3 ${visibility === 'public' ? '' : 'opacity-50'}`}
                            >
                                <div>
                                    <p className="flex items-center gap-1.5 text-sm font-medium">
                                        <Lock className="size-3.5" /> TLS
                                        termination
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        Terminate HTTPS at the edge. Public
                                        services only.
                                    </p>
                                </div>
                                <Switch
                                    checked={
                                        visibility === 'public' && tlsEnabled
                                    }
                                    onCheckedChange={(v) => {
                                        setTlsEnabled(v)
                                        if (v) setVisibility('public')
                                    }}
                                    disabled={visibility !== 'public'}
                                />
                            </div>
                            <div
                                className={`flex items-center justify-between rounded-lg border p-3 ${visibility === 'public' && tlsEnabled ? '' : 'opacity-50'}`}
                            >
                                <div>
                                    <p className="text-sm font-medium">
                                        Redirect HTTP → HTTPS
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        Answered by the edge for this service.
                                        Needs TLS termination above.
                                    </p>
                                </div>
                                <Switch
                                    checked={
                                        visibility === 'public' &&
                                        tlsEnabled &&
                                        httpRedirect
                                    }
                                    onCheckedChange={setHttpRedirect}
                                    disabled={
                                        visibility !== 'public' || !tlsEnabled
                                    }
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>

                {/* ── Edge toggles ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <SlidersHorizontal className="text-muted-foreground size-4" />{' '}
                            Edge toggles
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Route-level behaviour. Only the settings the network
                            contract can store are editable; the rest are named
                            as unavailable instead of pretending to work.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <p className="text-muted-foreground text-sm">
                            www↔apex redirects, basic auth, gzip compression,
                            path stripping and IP allowlists have no contract
                            field yet, so this page cannot change them. Public /
                            mesh-only is set by Visibility above.
                        </p>
                    </CardContent>
                </Card>

                {/* ── Registered Domains ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <ShieldCheck className="text-muted-foreground size-4" />{' '}
                            2. Domains
                        </CardTitle>
                        <CardDescription className="text-xs">
                            The addresses people type to open this service. Pick
                            one of the project&apos;s registered domains, then
                            choose a subdomain and an optional path. Domains
                            themselves are registered at project level.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {projectDomains.length === 0 ? (
                            <p className="text-muted-foreground py-3 text-sm">
                                No project domains registered yet. Register one
                                on the project&apos;s Domains tab, then bind it
                                here.
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {projectDomains.map((pd) => (
                                    <div
                                        key={pd.id}
                                        className="bg-background/40 rounded-lg border p-3"
                                    >
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-mono text-sm font-medium">
                                                {pd.domain}
                                            </span>
                                            {pd.isPrimary ? (
                                                <Badge
                                                    variant="secondary"
                                                    className="text-xs"
                                                >
                                                    primary
                                                </Badge>
                                            ) : null}
                                            <div className="ml-auto flex flex-wrap gap-1">
                                                {pd.allowedSubdomains.map(
                                                    (s) => (
                                                        <Badge
                                                            key={s}
                                                            variant="outline"
                                                            className="font-mono text-xs"
                                                        >
                                                            {s}
                                                        </Badge>
                                                    )
                                                )}
                                            </div>
                                        </div>
                                        {pd.existingMappings.length > 0 ? (
                                            <div className="mt-2 space-y-1 border-t pt-2">
                                                <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                                                    Existing bindings
                                                </p>
                                                {pd.existingMappings.map(
                                                    (m) => (
                                                        <div
                                                            key={`${m.serviceId}-${m.fullUrl}`}
                                                            className="flex items-center gap-2 text-xs"
                                                        >
                                                            <Badge
                                                                variant="outline"
                                                                className="text-xs"
                                                            >
                                                                {m.serviceName}
                                                            </Badge>
                                                            <ArrowRight className="text-muted-foreground size-3" />
                                                            <span className="text-muted-foreground font-mono">
                                                                {m.fullUrl}
                                                            </span>
                                                        </div>
                                                    )
                                                )}
                                            </div>
                                        ) : null}
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Bindings management (subdomain + basePath, conflict-aware) */}
                        <div className="border-t pt-4">
                            <ServiceDomainConfig
                                projectId={projectId}
                                serviceId={serviceId}
                            />
                        </div>
                    </CardContent>
                </Card>

                {/* ── DNS Provider & Zone ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Cloud className="text-muted-foreground size-4" />{' '}
                            3. DNS provider &amp; zone
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Where DNS records for this service&apos;s domains
                            are created. Inherits the project&apos;s provider
                            and zone unless you override them; the zone name is
                            the base domain.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        {/* Resolved context (inherited) */}
                        {resolvedProviderId && !overridesProvider ? (
                            <div className="bg-background/40 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs">
                                <ShieldCheck className="size-3.5 text-emerald-500" />
                                <span className="text-muted-foreground">
                                    Resolved (inherited from project):
                                </span>
                                <Badge variant="outline">
                                    {providerName(resolvedProviderId)}
                                </Badge>
                                {resolvedZoneName ? (
                                    <Badge variant="outline">
                                        {resolvedZoneName}
                                    </Badge>
                                ) : null}
                            </div>
                        ) : null}

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label>Provider account</Label>
                                <Select
                                    value={
                                        overridesProvider ? providerId : INHERIT
                                    }
                                    onValueChange={(v) => {
                                        if (v === INHERIT) {
                                            setProviderId('')
                                            setZoneId('')
                                            setZoneName('')
                                        } else {
                                            setProviderId(v)
                                            setZoneId('')
                                            setZoneName('')
                                        }
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue placeholder="Select a DNS provider…" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={INHERIT}>
                                            Inherit (project default)
                                        </SelectItem>
                                        {providers.length === 0 ? (
                                            <SelectItem
                                                value="__none__"
                                                disabled
                                            >
                                                No active providers
                                            </SelectItem>
                                        ) : (
                                            providers.map((p) => (
                                                <SelectItem
                                                    key={p.id}
                                                    value={p.id}
                                                >
                                                    {p.name} ({p.providerType})
                                                </SelectItem>
                                            ))
                                        )}
                                    </SelectContent>
                                </Select>
                                {overridesProvider ? (
                                    <Badge
                                        variant="secondary"
                                        className="text-xs"
                                    >
                                        overriding project
                                    </Badge>
                                ) : null}
                            </div>
                            <div className="space-y-1.5">
                                <Label>Zone</Label>
                                <Select
                                    value={overridesZone ? zoneId : INHERIT}
                                    onValueChange={(v) => {
                                        if (v === INHERIT) {
                                            setZoneId('')
                                            setZoneName('')
                                        } else {
                                            const z = zones.find(
                                                (zone) => zone.id === v
                                            )
                                            setZoneId(v)
                                            setZoneName(z?.name ?? '')
                                        }
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue
                                            placeholder={
                                                zonesLoading
                                                    ? 'Loading zones…'
                                                    : !providerId
                                                      ? 'Pick a provider first'
                                                      : zoneListUnavailable
                                                        ? 'Zone listing is Cloudflare-only'
                                                        : 'Select a zone…'
                                            }
                                        />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={INHERIT}>
                                            Inherit (project default)
                                        </SelectItem>
                                        {zones.length === 0 ? (
                                            <SelectItem
                                                value="__none__"
                                                disabled
                                            >
                                                {zonesLoading
                                                    ? 'Loading…'
                                                    : 'No zones on this account'}
                                            </SelectItem>
                                        ) : (
                                            zones.map((z) => (
                                                <SelectItem
                                                    key={z.id}
                                                    value={z.id}
                                                >
                                                    {z.name}
                                                </SelectItem>
                                            ))
                                        )}
                                    </SelectContent>
                                </Select>
                                {overridesZone ? (
                                    <Badge
                                        variant="secondary"
                                        className="text-xs"
                                    >
                                        overriding project
                                    </Badge>
                                ) : null}
                            </div>
                        </div>
                    </CardContent>
                </Card>

                <DnsRecordsCard
                    serviceId={serviceId}
                    zoneId={zoneId}
                    zoneName={zoneName}
                    records={records}
                />

                {/* ── DNS record defaults ── */}
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Plus className="text-muted-foreground size-4" />{' '}
                            DNS record defaults
                        </CardTitle>
                        <CardDescription className="text-xs">
                            What gets created in the zone when a domain is bound
                            to this service.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                            <div className="space-y-1.5">
                                <Label>Record type</Label>
                                <Select
                                    value={recordType}
                                    onValueChange={(v) => {
                                        if (isRecordType(v)) setRecordType(v)
                                    }}
                                >
                                    <SelectTrigger>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {RECORD_TYPES.map((t) => (
                                            <SelectItem key={t} value={t}>
                                                {t}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-1.5 sm:col-span-2">
                                <Label>Record content</Label>
                                <AutocompleteField
                                    value={recordContent}
                                    onChange={setRecordContent}
                                    options={[
                                        'lb.internal',
                                        'traefik.internal',
                                        'localhost',
                                    ]}
                                    placeholder="Target for the provisioned record (e.g. load balancer hostname)"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="flex items-center justify-between rounded-lg border p-3">
                                <div>
                                    <p className="text-sm font-medium">
                                        Proxy through provider
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        Cloudflare orange-cloud on provisioned
                                        records.
                                    </p>
                                </div>
                                <Switch
                                    checked={proxied}
                                    onCheckedChange={setProxied}
                                />
                            </div>
                            <div className="flex items-center justify-between rounded-lg border p-3">
                                <div>
                                    <p className="text-sm font-medium">
                                        Auto-provision DNS
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        Create the record automatically when a
                                        binding is saved.
                                    </p>
                                </div>
                                <Switch
                                    checked={autoProvision}
                                    onCheckedChange={setAutoProvision}
                                />
                            </div>
                        </div>
                    </CardContent>
                </Card>
            </fieldset>

            <Card className="border-border/60 bg-card/20 border-dashed">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <p className="text-muted-foreground max-w-2xl text-sm">
                        Public lanes, tunnels and entry ports apply to the whole
                        stack, not to this service. Manage them under Network →
                        Ingress &amp; edge; DNS provider accounts live under
                        Network → DNS.
                    </p>
                    <div className="flex shrink-0 gap-2">
                        <AuthDashboardNetworkIngress.Link>
                            <Button variant="outline" size="sm">
                                Ingress &amp; edge{' '}
                                <ArrowRight className="ml-1.5 size-3.5" />
                            </Button>
                        </AuthDashboardNetworkIngress.Link>
                        <AuthDashboardNetworkDns.Link>
                            <Button variant="outline" size="sm">
                                DNS <ArrowRight className="ml-1.5 size-3.5" />
                            </Button>
                        </AuthDashboardNetworkDns.Link>
                    </div>
                </CardContent>
            </Card>

            <div className="bg-background/80 supports-[backdrop-filter]:bg-background/60 sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 backdrop-blur">
                <p className="text-muted-foreground text-xs">
                    {canUpdate
                        ? 'Visibility, TLS and DNS settings apply together.'
                        : 'Saving requires the service:update permission.'}
                </p>
                <Button
                    size="sm"
                    onClick={() => {
                        void handleSave()
                    }}
                    disabled={updateNetwork.isPending || !canUpdate}
                    title={
                        canUpdate
                            ? undefined
                            : 'Requires the service:update permission'
                    }
                >
                    <Save className="mr-1.5 size-3.5" />{' '}
                    {updateNetwork.isPending
                        ? 'Saving…'
                        : 'Save visibility & DNS settings'}
                </Button>
            </div>
        </div>
    )
}
