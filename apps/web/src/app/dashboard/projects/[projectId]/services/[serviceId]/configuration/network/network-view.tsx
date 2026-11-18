'use client'

import {
    Network,
    Plus,
    Cloud,
    ShieldCheck,
    ArrowRight,
    SlidersHorizontal,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import type { RouteVisibility } from '@deployer/contracts-entities/entities/ingress/index'

import { DnsRecordsCard } from '@/app/dashboard/projects/_components/service-network/DnsRecordsCard'
import {
    RECORD_TYPES,
    isRecordType,
    type RecordType,
} from '@/app/dashboard/projects/_components/service-network/ProvisionRecordDialog'
import { ServiceDomainConfig } from '@/app/dashboard/projects/_components/ServiceDomainConfig'
import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { FormField, FormSaveBar, useDirtyGuard } from '@/components/forms'
import { useReportServiceConfigDirty } from '@/domains/deployment/config-dirty'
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
    AuthDashboardNetwork,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'

type NetworkView = NonNullable<ReturnType<typeof useServiceNetwork>['data']>

/** "Inherit (project default)" marker — selecting it clears the override. */
const INHERIT = '__inherit__'

const RECORD_CONTENT_PRESETS = ['lb.internal', 'traefik.internal', 'localhost']

interface NetworkValues {
    providerId: string
    zoneId: string
    zoneName: string
    recordType: RecordType
    recordContent: string
    proxied: boolean
    autoProvision: boolean
    visibility: RouteVisibility
    tlsEnabled: boolean
    httpRedirect: boolean
}

function seed(view: NetworkView): NetworkValues {
    const network = view.network
    // Seed with the service's OWN overrides only. With no override the selects
    // show the "Inherit (project default)" marker, so state must be '' —
    // otherwise saving would pin the resolved value as an accidental override.
    return {
        providerId: network?.dnsProviderId ?? '',
        zoneId: network?.zoneId ?? '',
        zoneName: network?.zoneName ?? '',
        recordType: network?.recordType ?? 'CNAME',
        recordContent: network?.recordContent ?? '',
        // `proxied` defaults to false: `?? true` asserted a setting never made.
        proxied: network?.proxied ?? false,
        autoProvision: network?.autoProvision ?? false,
        visibility: network?.visibility ?? 'public',
        tlsEnabled: network?.tls.enabled === true,
        httpRedirect: network?.tls.httpRedirect ?? true,
    }
}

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
            <ContentReserve
                shape="form"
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

    const resolvedProviderId = view.dnsProviderId
    const resolvedZoneName = view.zoneName

    // The committed snapshot: recomputed on refetch, so a successful save becomes
    // the new baseline without a remount.
    const baseline = useMemo(() => seed(view), [view])
    const [values, setValues] = useState(baseline)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const { dirtyCount } = useDirtyGuard(baseline, values)
    // The deploy confirm reads this: a dirty buffer ships the SAVED config.
    useReportServiceConfigDirty(serviceId, dirtyCount)

    // Zones for the currently-selected provider (override selection).
    const { data: zonesData, isLoading: zonesLoading } = useCloudflareZones(
        values.providerId || undefined
    )
    const zones = useMemo(() => zonesData?.zones ?? [], [zonesData])

    const records = view.records
    const projectDomains = view.projectDomains

    const providerName = (id: string) =>
        providers.find((p) => p.id === id)?.name ?? id

    // Overrides are active when the form pins a provider/zone.
    const overridesProvider = Boolean(values.providerId)
    const overridesZone = Boolean(values.zoneId)

    function setField<K extends keyof NetworkValues>(
        key: K,
        value: NetworkValues[K]
    ) {
        setValues((prev) => ({ ...prev, [key]: value }))
    }

    const handleSave = async () => {
        setSubmitError(null)
        try {
            await updateNetwork.mutateAsync({
                params: { id: serviceId },
                body: {
                    dnsProviderId: values.providerId || null,
                    zoneId: values.zoneId || null,
                    zoneName: values.zoneName || null,
                    recordType: values.recordType,
                    recordContent: values.recordContent.trim() || null,
                    proxied: values.proxied,
                    autoProvision: values.autoProvision,
                    visibility: values.visibility,
                    tls: {
                        enabled: values.tlsEnabled,
                        httpRedirect: values.httpRedirect,
                    },
                },
            })
            toast.success('Network configuration saved')
        } catch (err) {
            setSubmitError(
                isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE
            )
        }
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="network"
            />

            {canUpdate ? null : <ConfigurationReadOnlyNote />}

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

            {/* A disabled fieldset is the native way to make every input read-only. */}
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
                    <CardContent>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5">
                                <Label htmlFor="network-visibility">
                                    Visibility
                                </Label>
                                <Select
                                    value={values.visibility}
                                    onValueChange={(v) => {
                                        setField(
                                            'visibility',
                                            v as RouteVisibility
                                        )
                                    }}
                                >
                                    <SelectTrigger id="network-visibility">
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
                            <FormField
                                label="TLS termination"
                                help="Terminate HTTPS at the edge. Public services only."
                            >
                                <Switch
                                    checked={
                                        values.visibility === 'public' &&
                                        values.tlsEnabled
                                    }
                                    onCheckedChange={(checked) => {
                                        setValues((prev) => ({
                                            ...prev,
                                            tlsEnabled: checked,
                                            visibility: checked
                                                ? 'public'
                                                : prev.visibility,
                                        }))
                                    }}
                                    disabled={values.visibility !== 'public'}
                                />
                            </FormField>
                            <FormField
                                label="Redirect HTTP → HTTPS"
                                help="Answered by the edge for this service. Needs TLS termination above."
                            >
                                <Switch
                                    checked={
                                        values.visibility === 'public' &&
                                        values.tlsEnabled &&
                                        values.httpRedirect
                                    }
                                    onCheckedChange={(checked) => {
                                        setField('httpRedirect', checked)
                                    }}
                                    disabled={
                                        values.visibility !== 'public' ||
                                        !values.tlsEnabled
                                    }
                                />
                            </FormField>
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
                                <Label htmlFor="network-dns-provider">
                                    Provider account
                                </Label>
                                <Select
                                    value={
                                        overridesProvider
                                            ? values.providerId
                                            : INHERIT
                                    }
                                    onValueChange={(v) => {
                                        setValues((prev) => ({
                                            ...prev,
                                            providerId: v === INHERIT ? '' : v,
                                            zoneId: '',
                                            zoneName: '',
                                        }))
                                    }}
                                >
                                    <SelectTrigger id="network-dns-provider">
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
                                <Label htmlFor="network-dns-zone">Zone</Label>
                                <Select
                                    value={
                                        overridesZone ? values.zoneId : INHERIT
                                    }
                                    onValueChange={(v) => {
                                        if (v === INHERIT) {
                                            setValues((prev) => ({
                                                ...prev,
                                                zoneId: '',
                                                zoneName: '',
                                            }))
                                            return
                                        }
                                        const zone = zones.find(
                                            (z) => z.id === v
                                        )
                                        setValues((prev) => ({
                                            ...prev,
                                            zoneId: v,
                                            zoneName: zone?.name ?? '',
                                        }))
                                    }}
                                >
                                    <SelectTrigger id="network-dns-zone">
                                        <SelectValue
                                            placeholder={
                                                zonesLoading
                                                    ? 'Loading zones…'
                                                    : values.providerId
                                                      ? 'Select a zone…'
                                                      : 'Pick a provider first'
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
                    zoneId={values.zoneId}
                    zoneName={values.zoneName}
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
                                <Label htmlFor="network-record-type">
                                    Record type
                                </Label>
                                <Select
                                    value={values.recordType}
                                    onValueChange={(v) => {
                                        if (isRecordType(v))
                                            setField('recordType', v)
                                    }}
                                >
                                    <SelectTrigger id="network-record-type">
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
                            <div className="sm:col-span-2">
                                <FormField label="Record content">
                                    <Input
                                        list="network-record-content-presets"
                                        value={values.recordContent}
                                        onChange={(e) => {
                                            setField(
                                                'recordContent',
                                                e.target.value
                                            )
                                        }}
                                        placeholder="Target for the provisioned record (e.g. load balancer hostname)"
                                    />
                                </FormField>
                            </div>
                        </div>
                        <datalist id="network-record-content-presets">
                            {RECORD_CONTENT_PRESETS.map((preset) => (
                                <option key={preset} value={preset} />
                            ))}
                        </datalist>

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <FormField
                                label="Proxy through provider"
                                help="Cloudflare orange-cloud on provisioned records."
                            >
                                <Switch
                                    checked={values.proxied}
                                    onCheckedChange={(checked) => {
                                        setField('proxied', checked)
                                    }}
                                />
                            </FormField>
                            <FormField
                                label="Auto-provision DNS"
                                help="Create the record automatically when a binding is saved."
                            >
                                <Switch
                                    checked={values.autoProvision}
                                    onCheckedChange={(checked) => {
                                        setField('autoProvision', checked)
                                    }}
                                />
                            </FormField>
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
                        <AuthDashboardNetwork.Link>
                            <Button variant="outline" size="sm">
                                Ingress &amp; edge{' '}
                                <ArrowRight className="ml-1.5 size-3.5" />
                            </Button>
                        </AuthDashboardNetwork.Link>
                        <AuthDashboardNetworkDns.Link>
                            <Button variant="outline" size="sm">
                                DNS <ArrowRight className="ml-1.5 size-3.5" />
                            </Button>
                        </AuthDashboardNetworkDns.Link>
                    </div>
                </CardContent>
            </Card>

            {submitError ? (
                <InlineError
                    title="Could not save"
                    error={new Error(submitError)}
                />
            ) : null}

            {canUpdate ? (
                <FormSaveBar
                    dirtyCount={dirtyCount}
                    onSave={() => {
                        void handleSave()
                    }}
                    onDiscard={() => {
                        setValues(baseline)
                        setSubmitError(null)
                    }}
                    pending={updateNetwork.isPending}
                    saveLabel="Save network settings"
                />
            ) : null}
        </div>
    )
}
