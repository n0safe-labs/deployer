'use client'

import { Cloud, Network, Plus, ShieldCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import { Switch } from '@n0safe-labs/ui/components/shadcn/switch'

import { routeVisibilitySchema } from '@deployer/contracts-entities/entities/ingress/index'
import type { RouteVisibility } from '@deployer/contracts-entities/entities/ingress/index'

import { DnsRecordsCard } from '@/app/dashboard/projects/_components/service-network/DnsRecordsCard'
import {
    RECORD_TYPES,
    isRecordType,
    type RecordType,
} from '@/app/dashboard/projects/_components/service-network/ProvisionRecordDialog'
import { ServiceDomainConfig } from '@/app/dashboard/projects/_components/ServiceDomainConfig'
import { PageError } from '@/components/dashboard/PageStates'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import { FormField, FormSaveBar, useDirtyGuard } from '@/components/forms'
import { useReportServiceConfigDirty } from '@/domains/deployment/config-dirty'
import {
    useDNSProviders,
    useCloudflareZones,
} from '@/domains/dns-providers/hooks'
import {
    useService,
    useServiceNetwork,
    useUpdateService,
    useUpdateServiceNetwork,
} from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardNetwork,
    AuthDashboardNetworkDns,
    AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import { ConfigurationReadOnlyNote } from '../_components/configuration-read-only-note'
import { EffectLabel, EffectTag } from '../general/_utils/effect'

import type { ReactNode } from 'react'

type NetworkView = NonNullable<ReturnType<typeof useServiceNetwork>['data']>
type ServiceData = NonNullable<ReturnType<typeof useService>['data']>

/** "Inherit (project default)" marker — selecting it clears the override. */
const INHERIT = '__inherit__'

const RECORD_CONTENT_PRESETS = ['lb.internal', 'traefik.internal', 'localhost']

interface NetworkValues {
    port: string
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

function seed(view: NetworkView, port: number | null): NetworkValues {
    const network = view.network
    // Seed with the service's OWN overrides only. With no override the selects
    // show the "Inherit (project default)" marker, so state must be '' —
    // otherwise saving would pin the resolved value as an accidental override.
    return {
        port: port === null ? '' : String(port),
        providerId: network?.dnsProviderId ?? '',
        zoneId: network?.zoneId ?? '',
        zoneName: network?.zoneName ?? '',
        recordType: network?.recordType ?? 'CNAME',
        recordContent: network?.recordContent ?? '',
        // The switch shows the contract default when nothing is stored, so
        // "orange cloud" does not read as off for every fresh service.
        proxied: network?.proxied ?? true,
        autoProvision: network?.autoProvision ?? false,
        visibility: network?.visibility ?? 'public',
        tlsEnabled: network?.tls.enabled === true,
        httpRedirect: network?.tls.httpRedirect ?? true,
    }
}

/** Section heading with its effect tag; rows are hairlines, not cards. */
function Section({
    title,
    description,
    icon,
    effect,
    children,
}: {
    title: string
    description: string
    icon?: ReactNode
    effect?: 'now' | 'next-deploy' | 'inert'
    children: ReactNode
}) {
    return (
        <section className="border-border/60 space-y-3 border-t pt-5">
            <div className="space-y-1">
                <h2 className="flex items-center gap-2 text-sm font-medium">
                    {icon}
                    {title}
                    {effect ? <EffectTag effect={effect} /> : null}
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    {description}
                </p>
            </div>
            <div className="space-y-4">{children}</div>
        </section>
    )
}

export function DashboardServiceConfigurationNetworkView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationNetwork
    )
    const network = useServiceNetwork(serviceId)
    const service = useService(serviceId)

    if (network.isLoading || service.isLoading)
        return (
            <ContentReserve
                shape="form"
                label="Loading network configuration"
            />
        )
    const failed = network.error ?? service.error
    if (failed)
        return (
            <PageError
                register="blocked"
                title="Could not load the network configuration"
                message={getErrorMessage(failed, UNKNOWN_ORPC_ERROR_MESSAGE)}
                onRetry={() => {
                    void network.refetch()
                    void service.refetch()
                }}
            />
        )
    if (!network.data || !service.data)
        return (
            <PageError
                register="blocked"
                title="Service not found"
                message="This service does not exist or was deleted."
            />
        )
    // Keyed so the form seeds once per service; a refetch never overwrites what is being edited.
    return (
        <NetworkForm
            key={serviceId}
            projectId={projectId}
            serviceId={serviceId}
            view={network.data}
            service={service.data}
        />
    )
}

function NetworkForm({
    projectId,
    serviceId,
    view,
    service,
}: {
    projectId: string
    serviceId: string
    view: NetworkView
    service: ServiceData
}) {
    const updateNetwork = useUpdateServiceNetwork()
    const updateService = useUpdateService()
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
    const baseline = useMemo(() => seed(view, service.port), [view, service])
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

    const port = values.port.trim() ? Number(values.port) : null
    const portError =
        port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)
            ? 'Port must be a whole number between 1 and 65535.'
            : undefined

    function setField<K extends keyof NetworkValues>(
        key: K,
        value: NetworkValues[K]
    ) {
        setValues((prev) => ({ ...prev, [key]: value }))
    }

    const handleSave = async () => {
        setSubmitError(null)
        if (portError) return

        const networkKeys = (
            Object.keys(baseline) as (keyof NetworkValues)[]
        ).filter((key) => key !== 'port')
        const portChanged = port !== (service.port ?? null)
        const networkChanged = networkKeys.some(
            (key) => values[key] !== baseline[key]
        )

        let portSaved = false
        try {
            if (portChanged)
                await updateService.mutateAsync({ id: serviceId, port })
            portSaved = true
            if (networkChanged) {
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
            }
            toast.success('Network configuration saved')
        } catch (err) {
            const message = isDefinedORPCError(err)
                ? getErrorMessage(err, 'Unknown error')
                : UNKNOWN_ORPC_ERROR_MESSAGE
            setSubmitError(
                portSaved && portChanged && networkChanged
                    ? `The container port was saved, the rest of the network configuration was not: ${message}`
                    : `Nothing was saved: ${message}`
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

            <p className="text-muted-foreground max-w-prose text-sm">
                One Save applies the container port, visibility, TLS, DNS
                overrides and record defaults. Domain bindings are saved on
                their own, as are DNS records created from this page.
            </p>

            {/* A disabled fieldset is the native way to make every input read-only. */}
            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                <Section
                    title="Reach"
                    description="The port the routes target and who can reach it. Neither option publishes a host port; stack-wide lanes are managed under Network."
                    icon={<Network aria-hidden className="text-muted-foreground size-4" />}
                    effect="now"
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField
                            label={
                                <EffectLabel effect="now">
                                    Container port
                                </EffectLabel>
                            }
                            hint="Empty clears it. Ingress reads this the moment it is saved."
                            error={portError}
                        >
                            <Input
                                type="number"
                                min={1}
                                max={65535}
                                value={values.port}
                                onChange={(e) => {
                                    setField('port', e.target.value)
                                }}
                                placeholder="3000"
                            />
                        </FormField>
                        <FormField
                            label={
                                <EffectLabel effect="now">
                                    Visibility
                                </EffectLabel>
                            }
                            hint="Private: this node and the mesh. Public: also served on the public lane when one is enabled."
                        >
                            <Select
                                value={values.visibility}
                                onValueChange={(value) => {
                                    const parsed =
                                        routeVisibilitySchema.safeParse(value)
                                    if (parsed.success)
                                        setField('visibility', parsed.data)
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
                                        Private — this node and the mesh
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </FormField>
                    </div>
                    <p className="text-muted-foreground text-xs">
                        www↔apex redirects, basic auth, gzip compression, path
                        stripping and IP allowlists have no contract field yet,
                        so this page cannot change them.
                    </p>
                </Section>

                <Section
                    title="TLS"
                    description="Stored edge policy. Nothing outside the update path reads these two flags yet, so they are tagged inert."
                    icon={
                        <ShieldCheck aria-hidden className="text-muted-foreground size-4" />
                    }
                    effect="inert"
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField
                            label={
                                <EffectLabel effect="inert">
                                    TLS termination
                                </EffectLabel>
                            }
                            hint="Public services only. Turns visibility public when switched on."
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
                            label={
                                <EffectLabel effect="inert">
                                    Redirect HTTP → HTTPS
                                </EffectLabel>
                            }
                            hint="Needs TLS termination above."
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
                </Section>

                <Section
                    title="Domains"
                    description="The addresses people type to open this service. Pick one of the project's registered domains, then choose a subdomain and an optional path."
                    icon={
                        <ShieldCheck aria-hidden className="text-muted-foreground size-4" />
                    }
                    effect="now"
                >
                    {projectDomains.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No project domains registered yet. Register one in
                            the project&apos;s settings, then bind it here.
                        </p>
                    ) : (
                        <div className="divide-border/60 border-border/60 divide-y rounded-xl border">
                            {projectDomains.map((pd) => (
                                <div
                                    key={pd.id}
                                    className="space-y-2 px-3 py-2"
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
                                            {pd.allowedSubdomains.map((s) => (
                                                <Badge
                                                    key={s}
                                                    variant="outline"
                                                    className="font-mono text-xs"
                                                >
                                                    {s}
                                                </Badge>
                                            ))}
                                        </div>
                                    </div>
                                    {pd.existingMappings.length > 0 ? (
                                        <ul className="space-y-1">
                                            {pd.existingMappings.map((m) => (
                                                <li
                                                    key={`${m.serviceId}-${m.fullUrl}`}
                                                    className="flex flex-wrap items-center gap-2 text-xs"
                                                >
                                                    <Badge
                                                        variant="outline"
                                                        className="text-xs"
                                                    >
                                                        {m.serviceName}
                                                    </Badge>
                                                    <span className="text-muted-foreground font-mono">
                                                        {m.fullUrl}
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    )}
                    <div className="border-border/60 border-t pt-4">
                        <ServiceDomainConfig
                            projectId={projectId}
                            serviceId={serviceId}
                        />
                    </div>
                </Section>

                <Section
                    title="DNS provider & zone"
                    description="Where DNS records for this service's domains are created. Inherits the project's provider and zone unless you override them; the zone name is the base domain."
                    icon={<Cloud aria-hidden className="text-muted-foreground size-4" />}
                    effect="now"
                >
                    {resolvedProviderId && !overridesProvider ? (
                        <div className="bg-muted/30 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs">
                            <ShieldCheck aria-hidden className="text-status-live size-4" />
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
                        <FormField
                            label="Provider account"
                            hint="Override the project's account to pin this service to it; otherwise it inherits."
                        >
                            <Select
                                value={
                                    overridesProvider
                                        ? values.providerId
                                        : INHERIT
                                }
                                onValueChange={(value) => {
                                    setValues((prev) => ({
                                        ...prev,
                                        providerId:
                                            value === INHERIT ? '' : value,
                                        zoneId: '',
                                        zoneName: '',
                                    }))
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
                                        <SelectItem value="__none__" disabled>
                                            No active providers
                                        </SelectItem>
                                    ) : (
                                        providers.map((p) => (
                                            <SelectItem key={p.id} value={p.id}>
                                                {p.name} ({p.providerType})
                                            </SelectItem>
                                        ))
                                    )}
                                </SelectContent>
                            </Select>
                        </FormField>
                        <FormField
                            label="Zone"
                            hint="One zone per override; the zone name is the base domain."
                        >
                            <Select
                                value={overridesZone ? values.zoneId : INHERIT}
                                onValueChange={(value) => {
                                    if (value === INHERIT) {
                                        setValues((prev) => ({
                                            ...prev,
                                            zoneId: '',
                                            zoneName: '',
                                        }))
                                        return
                                    }
                                    const zone = zones.find(
                                        (z) => z.id === value
                                    )
                                    setValues((prev) => ({
                                        ...prev,
                                        zoneId: value,
                                        zoneName: zone?.name ?? '',
                                    }))
                                }}
                            >
                                <SelectTrigger>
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
                                        <SelectItem value="__none__" disabled>
                                            {zonesLoading
                                                ? 'Loading…'
                                                : 'No zones on this account'}
                                        </SelectItem>
                                    ) : (
                                        zones.map((z) => (
                                            <SelectItem key={z.id} value={z.id}>
                                                {z.name}
                                            </SelectItem>
                                        ))
                                    )}
                                </SelectContent>
                            </Select>
                        </FormField>
                    </div>
                </Section>

                <Section
                    title="Record defaults"
                    description="What gets created in the zone when a domain is bound to this service."
                    icon={<Plus aria-hidden className="text-muted-foreground size-4" />}
                    effect="next-deploy"
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <FormField label="Record type">
                            <Select
                                value={values.recordType}
                                onValueChange={(value) => {
                                    if (isRecordType(value))
                                        setField('recordType', value)
                                }}
                            >
                                <SelectTrigger>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {RECORD_TYPES.map((type) => (
                                        <SelectItem key={type} value={type}>
                                            {type}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </FormField>
                        <div className="sm:col-span-2">
                            <FormField
                                label="Record content"
                                hint="Target hostname for the record this page creates."
                            >
                                <Input
                                    list="network-record-content-presets"
                                    value={values.recordContent}
                                    onChange={(e) => {
                                        setField(
                                            'recordContent',
                                            e.target.value
                                        )
                                    }}
                                    placeholder="e.g. load balancer hostname"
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
                            hint="Cloudflare orange-cloud on records this page creates."
                        >
                            <Switch
                                checked={values.proxied}
                                onCheckedChange={(checked) => {
                                    setField('proxied', checked)
                                }}
                            />
                        </FormField>
                        <FormField
                            label="Create DNS records automatically"
                            hint="Create the record automatically when a binding is saved."
                        >
                            <Switch
                                checked={values.autoProvision}
                                onCheckedChange={(checked) => {
                                    setField('autoProvision', checked)
                                }}
                            />
                        </FormField>
                    </div>
                </Section>

                <DnsRecordsCard
                    serviceId={serviceId}
                    zoneId={values.zoneId}
                    zoneName={values.zoneName}
                    records={records}
                />
            </fieldset>

            <section className="border-border/60 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="text-muted-foreground max-w-prose text-sm">
                    Public lanes, tunnels and entry ports apply to the whole
                    stack, not to this service. DNS provider accounts live under
                    Network → DNS.
                </p>
                <div className="flex shrink-0 gap-2">
                    <Button asChild variant="outline" size="sm">
                        <AuthDashboardNetwork.Link>
                            Network
                        </AuthDashboardNetwork.Link>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                        <AuthDashboardNetworkDns.Link>
                            DNS
                        </AuthDashboardNetworkDns.Link>
                    </Button>
                </div>
            </section>

            {submitError ? (
                <PageError
                    register="blocked"
                    title="Could not finish the save"
                    message={submitError}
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
                    pending={updateNetwork.isPending || updateService.isPending}
                    disabledReason={
                        portError
                            ? 'Fix the container port before saving.'
                            : undefined
                    }
                    saveLabel="Save network"
                />
            ) : null}
        </div>
    )
}
