'use client'

import { useForm, useSelector } from '@tanstack/react-form'
import {
    Database,
    Sparkles,
    Server,
    Check,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
    ConnectionStatus,
    type ConnectionState,
} from '@deployer/ui/components/setup/connection-status'
import {
    FormField,
    fieldIds,
} from '@deployer/ui/components/setup/form-field'
import { InfoTip, Tip } from '@deployer/ui/components/setup/info-tip'
import { StepHeader } from '@deployer/ui/components/setup/step-layout'
import { StepFooter } from '@deployer/ui/components/setup/wizard-footer'
import type { SetupWizardApi } from '@deployer/ui/components/setup/types'
import { Checkbox } from '@n0safe-labs/ui/components/shadcn/checkbox'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { cn } from '@n0safe-labs/ui/lib/utils'

interface Props {
    api: SetupWizardApi
    initial: { dbMode: 'managed' | 'existing'; dbUrl: string }
    /** The operator's dashboard choice, carried through this step. */
    initialManagedWeb: 'managed' | 'api-only' | null
    onBack: () => void
    onContinue: (data: {
        dbMode: 'managed' | 'existing'
        dbUrl: string
        managedWeb: 'managed' | 'api-only'
    }) => void
}

export function LocalDatabaseStep({
    api,
    initial,
    initialManagedWeb,
    onBack,
    onContinue,
}: Props) {
    const { useProbeDatabase, getErrorMessage } = api
    const [useExisting, setUseExisting] = useState(
        initial.dbMode === 'existing'
    )
    const [state, setState] = useState<ConnectionState>('idle')
    const [detail, setDetail] = useState<string | undefined>()
    // Defaults to the platform's own dashboard: it ships with the platform and
    // most operators want it. Pre-selecting it (rather than defaulting the VALUE
    // server-side) keeps the decision visible and explicit.
    const [managedWeb, setManagedWeb] = useState<'managed' | 'api-only'>(
        initialManagedWeb ?? 'managed'
    )
    const probeDb = useProbeDatabase()
    const probeDbRef = useRef(probeDb)
    useEffect(() => {
        probeDbRef.current = probeDb
    }, [probeDb])

    const dbForm = useForm({
        defaultValues: { dbUrl: initial.dbUrl },
    })

    // useFormStore subscribes to the TanStack store reactively — store.state
    // alone is NOT a React state and never triggers re-renders, so the
    // debounced probe effect never fires.
    const dbUrl = useSelector(dbForm.store, (s) => s.values.dbUrl)

    useEffect(() => {
        if (!useExisting) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the probe UI must reset when the user switches away from an existing DB
            setState('idle')
            setDetail(undefined)
            return
        }
        if (!dbUrl.trim()) {
            setState('idle')
            setDetail(undefined)
            return
        }
        if (!/^postgres(?:ql)?:\/\//i.test(dbUrl.trim())) {
            setState('unreachable')
            setDetail(
                'Connection string must start with postgresql:// or postgres://'
            )
            return
        }
        setState('checking')
        setDetail(undefined)
        let cancelled = false
        const handle = setTimeout(() => {
            probeDbRef.current.mutate(dbUrl.trim(), {
                onSuccess: (result) => {
                    if (cancelled) return
                    if (result.reachable) {
                        setState('reachable')
                        setDetail(
                            result.latencyMs
                                ? `${String(result.latencyMs)}ms latency`
                                : 'Connected'
                        )
                    } else {
                        setState('unreachable')
                        // Normalize empty error detail so the UI never shows a blank reason.
                        setDetail(
                            result.error?.trim()
                                ? result.error
                                : 'Not reachable'
                        )
                    }
                },
                onError: (err) => {
                    if (cancelled) return
                    setState('unreachable')
                    setDetail(getErrorMessage(err))
                },
            })
        }, 500)
        return () => {
            cancelled = true
            clearTimeout(handle)
        }
    }, [useExisting, dbUrl, getErrorMessage])

    const dbMode: 'managed' | 'existing' = useExisting ? 'existing' : 'managed'
    // The probe is ADVISORY: the check runs from the API's network context, and
    // a database that is perfectly healthy on the user's machine may be
    // unreachable from there (the classic `localhost` trap: the API runs in a
    // container, so the host's DB is at a different address). Blocking forever
    // on "unreachable" makes it impossible to proceed with such a DB, even
    // though the URL is correct. So when the user opted in to existing-DB, we
    // allow continuing once the probe settles — the warning makes the risk
    // explicit, and a genuinely bad URL still surfaces the real error.
    const canContinue =
        !useExisting || state === 'reachable' || state === 'unreachable'

    return (
        <div className="flex flex-col gap-7">
            <StepHeader
                eyebrow="Database"
                title="Provision the database"
                description="Where the mesh keeps its state."
                info="PostgreSQL stores the mesh state. By default we create and manage one for you on this machine, or you can connect one you already run."
            />

            {/* Managed default panel */}
            <div
                className={
                    'from-primary/4 rounded-xl border bg-linear-to-br to-transparent p-5 transition-all ' +
                    (useExisting
                        ? 'border-border/60 opacity-60'
                        : 'border-primary/40 ring-primary/30 ring-1')
                }
            >
                <div className="flex items-start gap-4">
                    <div className="bg-primary text-primary-foreground flex h-11 w-11 shrink-0 items-center justify-center rounded-lg">
                        <Sparkles className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-foreground text-base leading-tight font-semibold">
                                Managed PostgreSQL
                            </h3>
                            <InfoTip label="About the managed database">
                                <span>Password generated for you</span>
                                <span>PostgreSQL 16</span>
                            </InfoTip>
                            {!useExisting ? (
                                <span className="bg-primary/10 text-primary rounded-md px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.18em]">
                                    DEFAULT
                                </span>
                            ) : null}
                        </div>
                        <p className="text-muted-foreground text-sm leading-relaxed text-pretty">
                            A dedicated PostgreSQL on this machine. Nothing to
                            configure.
                        </p>
                        <ul className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                            <li>Stored at /var/lib/mesh/pgdata</li>
                            <li>Listens on 127.0.0.1:5432</li>
                        </ul>
                    </div>
                </div>
            </div>

            {/* Toggle row */}
            <label
                htmlFor="setup-use-existing"
                className="border-border bg-muted/20 hover:bg-muted/30 flex cursor-pointer items-start gap-3 rounded-lg border p-4 transition-colors"
            >
                <Checkbox
                    id="setup-use-existing"
                    checked={useExisting}
                    onCheckedChange={(v) => {
                        setUseExisting(v === true)
                    }}
                    className="mt-0.5"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm leading-tight font-medium">
                        Use an existing PostgreSQL database
                    </span>
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        Connect a database you already run.
                    </span>
                </div>
            </label>

            {/* Existing-DB connection panel (revealed on toggle) */}
            <div
                className={
                    'grid transition-all duration-300 ease-out ' +
                    (useExisting
                        ? 'grid-rows-[1fr] opacity-100'
                        : 'grid-rows-[0fr] opacity-0')
                }
            >
                <div className="overflow-hidden">
                    <div className="border-border bg-card flex flex-col gap-4 rounded-xl border p-5">
                        <div className="flex items-center gap-3">
                            <div className="bg-muted text-foreground flex h-9 w-9 items-center justify-center rounded-lg">
                                <Database
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                />
                            </div>
                            <div className="flex min-w-0 flex-col gap-0.5">
                                <span className="text-sm leading-tight font-semibold">
                                    External PostgreSQL
                                </span>
                                <span className="text-muted-foreground text-xs leading-tight">
                                    We check the connection before you continue.
                                </span>
                            </div>
                        </div>

                        <dbForm.Field name="dbUrl">
                            {(field) => (
                                <FormField
                                    id="setup-db-url"
                                    label="Connection string"
                                    hint="Format: postgresql://user:password@host:5432/database"
                                    error={
                                        state === 'unreachable' &&
                                        detail?.startsWith(
                                            'Connection string must'
                                        )
                                            ? detail
                                            : undefined
                                    }
                                >
                                    <Input
                                        id="setup-db-url"
                                        value={field.state.value}
                                        onChange={(e) => {
                                            field.handleChange(e.target.value)
                                        }}
                                        placeholder="postgresql://user:pass@host:5432/db"
                                        className="font-mono text-xs"
                                        autoComplete="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        aria-describedby={
                                            fieldIds('setup-db-url').hint
                                        }
                                    />
                                </FormField>
                            )}
                        </dbForm.Field>

                        {dbUrl.trim() ? (
                            <ConnectionStatus state={state} detail={detail} />
                        ) : null}
                        {state === 'unreachable' ? (
                            <p className="text-muted-foreground text-xs leading-relaxed">
                                Could not verify this from the node. If the
                                database is on another machine, use its
                                reachable address, or continue anyway.
                            </p>
                        ) : null}
                    </div>
                </div>
            </div>

            {/*
        Deployment shape. This decision used to be invisible during onboarding:
        it lived in `MANAGED_WEB_APP_ENABLED` and was therefore made BEFORE the
        operator ever saw the wizard, with no way to express it from the UI. It
        is a real choice — a headless/API-first install is a legitimate target,
        not a degraded mode — so it is asked here, alongside the database, and
        forwarded to the API as its seed value.
      */}
            <div className="border-border bg-card flex flex-col gap-3 rounded-xl border p-5">
                <div className="flex items-center gap-1.5">
                    <span className="text-sm leading-tight font-semibold">
                        Dashboard
                    </span>
                    <InfoTip label="About the dashboard">
                        Whether this instance runs its own web dashboard,
                        supervised by the platform, or serves the API alone.
                        You can change this later from the platform console.
                    </InfoTip>
                </div>
                <div
                    role="radiogroup"
                    aria-label="Dashboard"
                    className="grid gap-3 md:grid-cols-2"
                >
                    <DashboardOption
                        icon={Sparkles}
                        title="Include the dashboard"
                        description="The platform spawns and supervises its own web app on this node."
                        selected={managedWeb === 'managed'}
                        onClick={() => {
                            setManagedWeb('managed')
                        }}
                    />
                    <DashboardOption
                        icon={Server}
                        title="API only"
                        description="No dashboard on this node. Point your own frontend at the API."
                        selected={managedWeb === 'api-only'}
                        onClick={() => {
                            setManagedWeb('api-only')
                        }}
                    />
                </div>
            </div>

            <StepFooter
                back={{ onClick: onBack }}
                next={{
                    label: 'Continue',
                    disabled: !canContinue,
                    disabledReason:
                        useExisting && dbUrl.trim() === ''
                            ? 'Enter the connection string, or switch back to the managed database.'
                            : state === 'checking'
                              ? 'Checking the connection…'
                              : 'Waiting for the connection check',
                    loading: probeDb.isPending,
                    onClick: () => {
                        onContinue({ dbMode, dbUrl, managedWeb })
                    },
                }}
            />
        </div>
    )
}

/**
 * One deployment-shape option.
 *
 * A card that behaves as a radio (`role="radio"` inside a `radiogroup`): the two
 * options are a single-choice pair, and the roles let assistive tech announce
 * "1 of 2, selected" instead of two unrelated toggles.
 */
function DashboardOption({
    icon: Icon,
    title,
    description,
    selected,
    onClick,
}: {
    icon: typeof Database
    title: string
    description: string
    selected: boolean
    onClick: () => void
}) {
    return (
        <Tip content={description}>
            <button
                type="button"
                onClick={onClick}
                role="radio"
                aria-checked={selected}
                className={cn(
                    'flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors',
                    'hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
                    selected
                        ? 'border-primary bg-primary/4'
                        : 'border-border bg-background/40'
                )}
            >
                <div
                    className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors',
                        selected
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-foreground'
                    )}
                >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5 text-sm leading-tight font-medium">
                        {title}
                        {selected ? (
                            <Check
                                className="text-primary h-3.5 w-3.5"
                                aria-hidden="true"
                            />
                        ) : null}
                    </span>
                    <span className="text-muted-foreground line-clamp-2 text-xs leading-relaxed">
                        {description}
                    </span>
                </div>
            </button>
        </Tip>
    )
}
