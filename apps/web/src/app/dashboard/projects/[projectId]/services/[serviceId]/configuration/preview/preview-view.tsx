'use client'

import { Save, Rocket, Link2, FileCheck, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import {
    mockEngineSchema,
    type MockEngine,
    type PreviewBackendResolution,
    type PreviewDatabaseStrategy,
    type PreviewLinkedService,
} from '@deployer/contracts-entities'
import { ENV_NAMES } from '@deployer/contracts-common'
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
import { Separator } from '@n0safe-labs/ui/components/shadcn/separator'

import { InlineError } from '@/app/dashboard/projects/_components/workload/WorkloadStates'
import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { PageSkeleton } from '@/components/dashboard'
import { useService, useUpdateService } from '@/domains/service/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import { AuthDashboardProjectsProjectIdServicesServiceIdConfigurationPreview } from '@/routes'
import { useParams } from '@/routes/hooks'

import { ServiceConfigSubNav } from '../../_components/service-config-subnav'
import {
    DatabaseStrategyFields,
    type DatabaseMode,
    type SeedKind,
} from './_components/database-strategy-fields'

/**
 * Service Configuration → Preview
 *
 * POC config surface for the self-deploy / preview-linked-services system:
 *  1. CONTRACT — the contract this service implements (DI semantics). A mock
 *     must match the replaced service's contractRef.
 *  2. BACKEND RESOLUTION — how a preview of THIS service resolves its backend
 *     dependency: shared | staging | isolated | ephemeral | external | mock |
 *     derive | linked-preview | fixed (the last three are legacy forms the
 *     resolver still accepts).
 *  3. LINKED SERVICES — services to spin up alongside this preview, each with
 *     its own resolution override and database strategy.
 *  4. SUBDOMAIN TEMPLATE — preview URL pattern.
 *
 * This is CONFIGURATION ONLY — the deployment lifecycle that consumes it comes
 * in a later phase.
 *
 * GAP(preview-run): there is no contract procedure to run a preview from this
 * configuration (a sibling agent is adding the preview RUN contract), and no
 * dry-run call is made here. The save path is the only write.
 */
type ServiceData = NonNullable<ReturnType<typeof useService>['data']>
type ResolutionMode = PreviewBackendResolution['mode']
type Compatibility = 'http' | 'grpc' | 'events'

const MOCK_ENGINES = mockEngineSchema.options
const CREATES_DATABASE: readonly ResolutionMode[] = [
    'staging',
    'isolated',
    'ephemeral',
]

const RESOLUTION_MODES: { value: ResolutionMode; label: string }[] = [
    { value: 'shared', label: 'Shared — reuse a long-lived instance' },
    {
        value: 'staging',
        label: "Staging — reuse the dependency's staging instance",
    },
    {
        value: 'isolated',
        label: 'Isolated — one per preview, torn down with it',
    },
    {
        value: 'ephemeral',
        label: 'Ephemeral — one per run, destroyed with the run',
    },
    { value: 'external', label: 'External — link a URL outside the platform' },
    { value: 'mock', label: 'Mock — replace with a mock of the same contract' },
    {
        value: 'derive',
        label: 'Derive (legacy) — environment from an input key',
    },
    {
        value: 'fixed',
        label: 'Fixed (legacy) — reuse a named environment',
    },
    {
        value: 'linked-preview',
        label: "Linked preview (legacy) — recurse into the dependency's policy",
    },
]

const LINKED_MODES: {
    value: PreviewLinkedService['mode']
    label: string
}[] = [
    { value: 'inherit', label: 'inherit' },
    { value: 'shared', label: 'shared' },
    { value: 'staging', label: 'staging' },
    { value: 'isolated', label: 'isolated' },
    { value: 'ephemeral', label: 'ephemeral' },
    { value: 'external', label: 'external' },
    { value: 'mock', label: 'mock' },
    { value: 'fixed', label: 'fixed (legacy)' },
]

const isUrl = (value: string | undefined): boolean => {
    if (!value?.trim()) return false
    try {
        new URL(value.trim())
        return true
    } catch {
        return false
    }
}

const databaseOf = (
    mode: DatabaseMode,
    seedKind: SeedKind
): PreviewDatabaseStrategy =>
    mode === 'seeded' ? { mode: 'seeded', seed: { kind: seedKind } } : { mode }

const storedDatabaseOf = (
    resolution: PreviewBackendResolution | undefined
): PreviewDatabaseStrategy | undefined =>
    resolution !== undefined && 'database' in resolution
        ? resolution.database
        : undefined

const databaseModeOf = (
    database: PreviewDatabaseStrategy | undefined
): DatabaseMode => database?.mode ?? 'empty'

const seedKindOf = (database: PreviewDatabaseStrategy | undefined): SeedKind =>
    database?.mode === 'seeded' ? database.seed.kind : 'schema'

export function DashboardServiceConfigurationPreviewView() {
    const { projectId, serviceId } = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdConfigurationPreview
    )
    const query = useService(serviceId)

    if (query.isLoading)
        return (
            <PageSkeleton
                blocks={3}
                withStrip={false}
                header={false}
                label="Loading preview configuration"
            />
        )
    if (query.error)
        return (
            <InlineError
                title="Could not load the service"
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
    // Keyed so the form seeds once per service; a refetch never overwrites what is being typed.
    return (
        <PreviewForm
            key={query.data.id}
            projectId={projectId}
            serviceId={serviceId}
            service={query.data}
        />
    )
}

function PreviewForm({
    projectId,
    serviceId,
    service,
}: {
    projectId: string
    serviceId: string
    service: ServiceData
}) {
    const updateService = useUpdateService()
    const canUpdate = useProjectCan(projectId, 'service:update')
    const resolution = service.preview?.backendResolution
    const storedDatabase = storedDatabaseOf(resolution)

    const [contractRef, setContractRef] = useState(
        service.implementsContract?.contractRef ?? ''
    )
    const [compatibility, setCompatibility] = useState<Compatibility>(
        service.implementsContract?.compatibility ?? 'http'
    )
    const [resolutionMode, setResolutionMode] = useState<ResolutionMode>(
        resolution?.mode ?? 'linked-preview'
    )
    // Environments are free-form; the legacy EnvName union no longer applies.
    const [fixedTarget, setFixedTarget] = useState<string>(
        resolution?.mode === 'fixed' ? resolution.targetEnvironment : 'staging'
    )
    const [sharedTargetServiceId, setSharedTargetServiceId] = useState(
        resolution?.mode === 'shared' ? (resolution.targetServiceId ?? '') : ''
    )
    // Free-form environment name (the contract no longer limits it to the four legacy names).
    const [sharedTargetEnvironment, setSharedTargetEnvironment] =
        useState<string>(
            resolution?.mode === 'shared'
                ? (resolution.targetEnvironment ?? '')
                : ''
        )
    const [databaseMode, setDatabaseMode] = useState<DatabaseMode>(
        databaseModeOf(storedDatabase)
    )
    const [seedKind, setSeedKind] = useState<SeedKind>(
        seedKindOf(storedDatabase)
    )
    const [externalUrl, setExternalUrl] = useState(
        resolution?.mode === 'external' ? resolution.url : ''
    )
    const [credentialRef, setCredentialRef] = useState(
        resolution?.mode === 'external' ? (resolution.credentialRef ?? '') : ''
    )
    const [mockRef, setMockRef] = useState(
        resolution?.mode === 'mock' ? resolution.mockRef : ''
    )
    const [mockEngine, setMockEngine] = useState<MockEngine | ''>(
        resolution?.mode === 'mock' ? (resolution.engine ?? '') : ''
    )
    const [deriveKey, setDeriveKey] = useState(
        resolution?.mode === 'derive'
            ? resolution.fromInputKey
            : 'pullRequestNumber'
    )
    const [deriveFallback, setDeriveFallback] = useState<string>(
        resolution?.mode === 'derive'
            ? resolution.fallbackEnvironment
            : 'staging'
    )
    const [subdomainTemplate, setSubdomainTemplate] = useState(
        service.preview?.subdomainTemplate ?? '{branch}-{service}'
    )
    const [linkedServices, setLinkedServices] = useState<
        PreviewLinkedService[]
    >(() => (service.preview?.linkedServices ?? []).map((l) => ({ ...l })))
    const [saving, setSaving] = useState(false)

    const buildResolution = (): PreviewBackendResolution => {
        switch (resolutionMode) {
            case 'shared':
                return {
                    mode: 'shared',
                    ...(sharedTargetServiceId.trim()
                        ? { targetServiceId: sharedTargetServiceId.trim() }
                        : {}),
                    ...(sharedTargetEnvironment
                        ? { targetEnvironment: sharedTargetEnvironment }
                        : {}),
                }
            case 'staging':
            case 'isolated':
            case 'ephemeral':
                return {
                    mode: resolutionMode,
                    database: databaseOf(databaseMode, seedKind),
                }
            case 'external':
                return {
                    mode: 'external',
                    url: externalUrl.trim(),
                    ...(credentialRef.trim()
                        ? { credentialRef: credentialRef.trim() }
                        : {}),
                }
            case 'mock':
                return {
                    mode: 'mock',
                    mockRef: mockRef.trim(),
                    ...(mockEngine ? { engine: mockEngine } : {}),
                }
            case 'derive':
                return {
                    mode: 'derive',
                    fromInputKey: deriveKey.trim(),
                    fallbackEnvironment: deriveFallback,
                }
            case 'fixed':
                return { mode: 'fixed', targetEnvironment: fixedTarget }
            case 'linked-preview':
                return { mode: 'linked-preview' }
        }
    }

    const validate = (): boolean => {
        if (resolutionMode === 'external' && !isUrl(externalUrl)) {
            toast.error('An external URL is required for mode=external')
            return false
        }
        if (resolutionMode === 'mock' && !mockRef.trim()) {
            toast.error('A mock service ref is required for mode=mock')
            return false
        }
        if (resolutionMode === 'derive' && !deriveKey.trim()) {
            toast.error('An input key is required for mode=derive')
            return false
        }
        for (const [index, linked] of linkedServices.entries()) {
            const label = linked.serviceId.trim() || `#${String(index + 1)}`
            if (!linked.serviceId.trim()) {
                toast.error(`Linked service ${label} has no service id`)
                return false
            }
            if (linked.mode === 'mock' && !linked.mockRef?.trim()) {
                toast.error(`Linked service ${label} needs a mock ref`)
                return false
            }
            if (linked.mode === 'external' && !isUrl(linked.externalUrl)) {
                toast.error(
                    `Linked service ${label} needs a valid external URL`
                )
                return false
            }
        }
        return true
    }

    const handleSave = async () => {
        if (!validate()) return
        setSaving(true)
        try {
            await updateService.mutateAsync({
                id: serviceId,
                // Only set the contract when a ref is given (else clear it).
                implementsContract: contractRef.trim()
                    ? { contractRef: contractRef.trim(), compatibility }
                    : null,
                preview: {
                    backendResolution: buildResolution(),
                    linkedServices: linkedServices.map((l) => ({
                        serviceId: l.serviceId.trim(),
                        mode: l.mode,
                        ...(l.mode === 'mock' && l.mockRef
                            ? { mockRef: l.mockRef }
                            : {}),
                        ...(l.mode === 'fixed' && l.fixedEnvironment
                            ? { fixedEnvironment: l.fixedEnvironment }
                            : {}),
                        ...(l.envVar ? { envVar: l.envVar } : {}),
                        ...(l.database &&
                        CREATES_DATABASE.includes(l.mode as ResolutionMode)
                            ? { database: l.database }
                            : {}),
                        ...(l.mode === 'external' && l.externalUrl
                            ? { externalUrl: l.externalUrl }
                            : {}),
                        ...(l.mode === 'external' && l.credentialRef
                            ? { credentialRef: l.credentialRef }
                            : {}),
                    })),
                    subdomainTemplate,
                },
            })
            toast.success('Preview configuration saved')
        } catch (err) {
            toast.error('Failed to save', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        } finally {
            setSaving(false)
        }
    }

    const patchLinked = (
        index: number,
        patch: Partial<PreviewLinkedService>
    ) => {
        setLinkedServices((prev) =>
            prev.map((item, i) => (i === index ? { ...item, ...patch } : item))
        )
    }

    const replaceLinked = (index: number, next: PreviewLinkedService) => {
        setLinkedServices((prev) =>
            prev.map((item, i) => (i === index ? next : item))
        )
    }

    const changeLinkedMode = (
        index: number,
        mode: PreviewLinkedService['mode']
    ) => {
        const current = linkedServices[index]
        if (!current) return
        // Keep only the fields the new mode consumes, so a hidden value cannot
        // ride along into the saved template.
        const next: PreviewLinkedService = {
            serviceId: current.serviceId,
            mode,
            ...(current.envVar ? { envVar: current.envVar } : {}),
        }
        if (mode === 'mock' && current.mockRef) next.mockRef = current.mockRef
        if (mode === 'fixed' && current.fixedEnvironment)
            next.fixedEnvironment = current.fixedEnvironment
        if (mode === 'external' && current.externalUrl)
            next.externalUrl = current.externalUrl
        if (mode === 'external' && current.credentialRef)
            next.credentialRef = current.credentialRef
        if (
            CREATES_DATABASE.includes(mode as ResolutionMode) &&
            current.database
        )
            next.database = current.database
        replaceLinked(index, next)
    }

    return (
        <div className="space-y-6">
            <ServiceConfigSubNav
                projectId={projectId}
                serviceId={serviceId}
                active="preview"
            />

            {canUpdate ? null : <ProjectViewerNote />}

            <fieldset disabled={!canUpdate} className="min-w-0 space-y-6">
                {/* ── 1. Contract ── */}
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <FileCheck className="text-muted-foreground size-4" />{' '}
                                Contract
                            </CardTitle>
                            <CardDescription className="text-xs">
                                The contract this service implements (DI
                                semantics). A mock replacing this service must
                                declare the same contractRef — the platform
                                validates the swap.
                            </CardDescription>
                        </div>
                        {contractRef.trim() ? (
                            <Badge variant="outline" className="font-mono">
                                {contractRef}
                            </Badge>
                        ) : null}
                    </CardHeader>
                    <CardContent className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="contractRef">Contract ref</Label>
                            <Input
                                id="contractRef"
                                value={contractRef}
                                onChange={(e) => {
                                    setContractRef(e.target.value)
                                }}
                                placeholder="api.oas3"
                                className="font-mono"
                            />
                            <p className="text-muted-foreground text-xs">
                                e.g. api.oas3, checkout.payment, user.events
                            </p>
                        </div>
                        <div className="space-y-1.5">
                            <Label>Compatibility</Label>
                            <Select
                                value={compatibility}
                                onValueChange={(v) => {
                                    setCompatibility(v as Compatibility)
                                }}
                            >
                                <SelectTrigger className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="http">HTTP</SelectItem>
                                    <SelectItem value="grpc">gRPC</SelectItem>
                                    <SelectItem value="events">
                                        Events
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                    </CardContent>
                </Card>

                {/* ── 2. Backend resolution ── */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Rocket className="text-muted-foreground size-4" />{' '}
                            Preview backend resolution
                        </CardTitle>
                        <CardDescription className="text-xs">
                            How a preview of THIS service resolves its backend
                            dependency.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-1.5">
                            <Label>Resolution mode</Label>
                            <Select
                                value={resolutionMode}
                                onValueChange={(v) => {
                                    setResolutionMode(v as ResolutionMode)
                                }}
                            >
                                <SelectTrigger className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {RESOLUTION_MODES.map((mode) => (
                                        <SelectItem
                                            key={mode.value}
                                            value={mode.value}
                                        >
                                            {mode.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>

                        {resolutionMode === 'shared' && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                    <Label htmlFor="sharedTarget">
                                        Reused service (optional)
                                    </Label>
                                    <Input
                                        id="sharedTarget"
                                        value={sharedTargetServiceId}
                                        onChange={(e) => {
                                            setSharedTargetServiceId(
                                                e.target.value
                                            )
                                        }}
                                        placeholder="defaults to the dependency"
                                        className="font-mono"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label>Reused environment (optional)</Label>
                                    <Select
                                        value={
                                            sharedTargetEnvironment || 'default'
                                        }
                                        onValueChange={(v) => {
                                            setSharedTargetEnvironment(
                                                v === 'default' ? '' : v
                                            )
                                        }}
                                    >
                                        <SelectTrigger className="w-full">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="default">
                                                this preview&apos;s environment
                                            </SelectItem>
                                            {ENV_NAMES.map((env) => (
                                                <SelectItem
                                                    key={env}
                                                    value={env}
                                                >
                                                    {env}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        )}

                        {CREATES_DATABASE.includes(resolutionMode) && (
                            <div className="space-y-1.5">
                                <Label>Database strategy</Label>
                                <DatabaseStrategyFields
                                    idPrefix="backend"
                                    mode={databaseMode}
                                    seedKind={seedKind}
                                    onModeChange={setDatabaseMode}
                                    onSeedKindChange={setSeedKind}
                                />
                            </div>
                        )}

                        {resolutionMode === 'external' && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                    <Label htmlFor="externalUrl">
                                        External URL
                                    </Label>
                                    <Input
                                        id="externalUrl"
                                        value={externalUrl}
                                        onChange={(e) => {
                                            setExternalUrl(e.target.value)
                                        }}
                                        placeholder="https://api.example.com"
                                        className="font-mono"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="credentialRef">
                                        Credential ref (optional)
                                    </Label>
                                    <Input
                                        id="credentialRef"
                                        value={credentialRef}
                                        onChange={(e) => {
                                            setCredentialRef(e.target.value)
                                        }}
                                        placeholder="never a plaintext secret"
                                        className="font-mono"
                                    />
                                </div>
                            </div>
                        )}

                        {resolutionMode === 'fixed' && (
                            <div className="space-y-1.5">
                                <Label>Target environment</Label>
                                <Select
                                    value={fixedTarget}
                                    onValueChange={(v) => {
                                        setFixedTarget(v)
                                    }}
                                >
                                    <SelectTrigger className="w-full">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {ENV_NAMES.map((env) => (
                                            <SelectItem
                                                key={env}
                                                value={env}
                                                className="capitalize"
                                            >
                                                {env}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        )}

                        {resolutionMode === 'mock' && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                    <Label htmlFor="mockRef">
                                        Mock service ref
                                    </Label>
                                    <Input
                                        id="mockRef"
                                        value={mockRef}
                                        onChange={(e) => {
                                            setMockRef(e.target.value)
                                        }}
                                        placeholder="api-stub"
                                        className="font-mono"
                                    />
                                    <p className="text-muted-foreground text-xs">
                                        Service id or name of the mock
                                        (spec-driven or DI-style code mock)
                                        implementing the same contract.
                                    </p>
                                </div>
                                <div className="space-y-1.5">
                                    <Label>Mock engine (optional)</Label>
                                    <Select
                                        value={mockEngine || 'none'}
                                        onValueChange={(v) => {
                                            setMockEngine(
                                                v === 'none'
                                                    ? ''
                                                    : (v as MockEngine)
                                            )
                                        }}
                                    >
                                        <SelectTrigger className="w-full">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="none">
                                                not specified
                                            </SelectItem>
                                            {MOCK_ENGINES.map((engine) => (
                                                <SelectItem
                                                    key={engine}
                                                    value={engine}
                                                >
                                                    {engine}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        )}

                        {resolutionMode === 'derive' && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                    <Label htmlFor="deriveKey">Input key</Label>
                                    <Input
                                        id="deriveKey"
                                        value={deriveKey}
                                        onChange={(e) => {
                                            setDeriveKey(e.target.value)
                                        }}
                                        placeholder="pullRequestNumber"
                                        className="font-mono"
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label>Fallback environment</Label>
                                    <Select
                                        value={deriveFallback}
                                        onValueChange={(v) => {
                                            setDeriveFallback(v)
                                        }}
                                    >
                                        <SelectTrigger className="w-full">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {ENV_NAMES.map((env) => (
                                                <SelectItem
                                                    key={env}
                                                    value={env}
                                                    className="capitalize"
                                                >
                                                    {env}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        )}
                    </CardContent>
                </Card>

                {/* ── 3. Linked services ── */}
                <Card>
                    <CardHeader className="flex flex-row items-center justify-between">
                        <div>
                            <CardTitle className="flex items-center gap-2 text-sm">
                                <Link2 className="text-muted-foreground size-4" />{' '}
                                Linked services
                            </CardTitle>
                            <CardDescription className="text-xs">
                                Services to spin up alongside this preview
                                (Railway Focused-PR style). Each resolves
                                independently.
                            </CardDescription>
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1 text-xs"
                            onClick={() => {
                                setLinkedServices((prev) => [
                                    ...prev,
                                    { serviceId: '', mode: 'inherit' },
                                ])
                            }}
                        >
                            <Plus className="size-3" /> Add linked service
                        </Button>
                    </CardHeader>
                    <CardContent className="space-y-2">
                        {linkedServices.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                No linked services. Add one to include a sibling
                                service in this preview.
                            </p>
                        ) : (
                            linkedServices.map((ls, idx) => (
                                <div
                                    key={idx}
                                    className="bg-background/40 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2"
                                >
                                    <Input
                                        value={ls.serviceId}
                                        onChange={(e) => {
                                            patchLinked(idx, {
                                                serviceId: e.target.value,
                                            })
                                        }}
                                        placeholder="service id or name"
                                        className="h-8 w-52 font-mono"
                                    />
                                    <Select
                                        value={ls.mode}
                                        onValueChange={(v) => {
                                            changeLinkedMode(
                                                idx,
                                                v as PreviewLinkedService['mode']
                                            )
                                        }}
                                    >
                                        <SelectTrigger className="h-8 w-32">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {LINKED_MODES.map((mode) => (
                                                <SelectItem
                                                    key={mode.value}
                                                    value={mode.value}
                                                >
                                                    {mode.label}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {ls.mode === 'mock' && (
                                        <Input
                                            value={ls.mockRef ?? ''}
                                            onChange={(e) => {
                                                patchLinked(idx, {
                                                    mockRef: e.target.value,
                                                })
                                            }}
                                            placeholder="mock ref"
                                            className="h-8 w-44 font-mono"
                                        />
                                    )}
                                    {ls.mode === 'fixed' && (
                                        <Select
                                            value={
                                                ls.fixedEnvironment ?? 'staging'
                                            }
                                            onValueChange={(v) => {
                                                patchLinked(idx, {
                                                    fixedEnvironment: v,
                                                })
                                            }}
                                        >
                                            <SelectTrigger className="h-8 w-32">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {ENV_NAMES.map((env) => (
                                                    <SelectItem
                                                        key={env}
                                                        value={env}
                                                        className="capitalize"
                                                    >
                                                        {env}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    )}
                                    {ls.mode === 'external' && (
                                        <>
                                            <Input
                                                value={ls.externalUrl ?? ''}
                                                onChange={(e) => {
                                                    patchLinked(idx, {
                                                        externalUrl:
                                                            e.target.value,
                                                    })
                                                }}
                                                placeholder="https://api.example.com"
                                                className="h-8 w-56 font-mono"
                                            />
                                            <Input
                                                value={ls.credentialRef ?? ''}
                                                onChange={(e) => {
                                                    patchLinked(idx, {
                                                        credentialRef:
                                                            e.target.value,
                                                    })
                                                }}
                                                placeholder="credential ref"
                                                className="h-8 w-40 font-mono"
                                            />
                                        </>
                                    )}
                                    {CREATES_DATABASE.includes(
                                        ls.mode as ResolutionMode
                                    ) && (
                                        <DatabaseStrategyFields
                                            idPrefix={`linked-${String(idx)}`}
                                            mode={databaseModeOf(ls.database)}
                                            seedKind={seedKindOf(ls.database)}
                                            onModeChange={(mode) => {
                                                patchLinked(idx, {
                                                    database: databaseOf(
                                                        mode,
                                                        seedKindOf(ls.database)
                                                    ),
                                                })
                                            }}
                                            onSeedKindChange={(kind) => {
                                                patchLinked(idx, {
                                                    database: databaseOf(
                                                        databaseModeOf(
                                                            ls.database
                                                        ),
                                                        kind
                                                    ),
                                                })
                                            }}
                                        />
                                    )}
                                    <Input
                                        value={ls.envVar ?? ''}
                                        onChange={(e) => {
                                            patchLinked(idx, {
                                                envVar:
                                                    e.target.value || undefined,
                                            })
                                        }}
                                        placeholder="ENV_VAR (optional)"
                                        className="h-8 w-44 font-mono"
                                    />
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        className="text-destructive hover:text-destructive ml-auto size-7 p-0"
                                        aria-label={`Remove linked service ${ls.serviceId || String(idx + 1)}`}
                                        onClick={() => {
                                            setLinkedServices((prev) =>
                                                prev.filter((_, i) => i !== idx)
                                            )
                                        }}
                                    >
                                        <X className="size-3.5" />
                                    </Button>
                                </div>
                            ))
                        )}
                    </CardContent>
                </Card>

                {/* ── 4. Subdomain template ── */}
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <Link2 className="text-muted-foreground size-4" />{' '}
                            Preview URL
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Subdomain template for this preview (GitLab
                            review-app style).
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Input
                            value={subdomainTemplate}
                            onChange={(e) => {
                                setSubdomainTemplate(e.target.value)
                            }}
                            placeholder="{branch}-{service}"
                            className="font-mono"
                        />
                    </CardContent>
                </Card>
            </fieldset>

            <Separator />

            <div className="flex justify-end">
                <Button
                    onClick={() => {
                        void handleSave()
                    }}
                    disabled={saving || !canUpdate}
                    title={
                        canUpdate
                            ? undefined
                            : 'Requires the service:update permission'
                    }
                >
                    <Save className="mr-1.5 size-4" />
                    {saving ? 'Saving…' : 'Save preview configuration'}
                </Button>
            </div>
        </div>
    )
}
