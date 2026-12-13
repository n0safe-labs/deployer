'use client'

import { useState, type SyntheticEvent } from 'react'

import type {
    NetworkEdgeProvider,
    NetworkDomainState,
    NetworkOverview,
} from '@deployer/bff-contracts'
import {
    Button,
    Checkbox,
    Field,
    FormSheet,
    InlineAlert,
    RadioGroup,
    Select,
    Switch,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { NetworkProviders } from '@/routes'

import {
    useInspectDomain,
    useNetworkDnsProviders,
    useNetworkDnsZones,
    usePrepareDomain,
    useServePublicLane,
} from '../hooks'
import { domainValidationError } from '../core/records'

type OptionValues = Record<string, string | boolean>

/** A hostname: dotted labels, no scheme, no path. */
const SURFACE_HOST =
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i
const SURFACE_PATH = /^\/[A-Za-z0-9/_-]*$/

/**
 * Configure and serve the public lane.
 *
 * The provider choices and their option fields come from the catalog the API reports, so a new
 * edge provider needs no change here. A `dns-account` option is a pick from the DNS accounts the
 * operator already added, never a pasted id.
 *
 * The lane's domain and the platform surfaces it publishes are ONE form: serving is the only
 * moment the platform's own hosts are chosen, so splitting them into a second panel made the
 * operator configure a lane in two places.
 */
export function ServeSheet({
    open,
    onOpenChange,
    providers,
    settings,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    providers: readonly NetworkEdgeProvider[]
    settings: NetworkOverview['settings']
}) {
    const accounts = useNetworkDnsProviders()
    const serve = useServePublicLane()
    const [providerId, setProviderId] = useState(providers[0]?.id ?? '')
    const [domain, setDomain] = useState('')
    // With a DNS account chosen the domain is PICKED from the zones it manages, plus an optional subdomain.
    const [zoneName, setZoneName] = useState('')
    const [subdomain, setSubdomain] = useState('')
    const [acknowledged, setAcknowledged] = useState(false)
    const [values, setValues] = useState<OptionValues>({})
    // Where the console and the API answer once this lane serves.
    const [consoleEnabled, setConsoleEnabled] = useState(
        settings?.surfaces.console.enabled ?? true
    )
    const [consoleHost, setConsoleHost] = useState(
        settings?.surfaces.console.host ?? ''
    )
    // A persisted override is the operator's; without one, the host follows the domain.
    const [consoleHostEdited, setConsoleHostEdited] = useState(
        (settings?.surfaces.console.host ?? '') !== ''
    )
    const [consolePath, setConsolePath] = useState(
        settings?.surfaces.console.path ?? ''
    )
    const [apiHost, setApiHost] = useState(settings?.surfaces.api.host ?? '')
    const [apiHostEdited, setApiHostEdited] = useState(
        (settings?.surfaces.api.host ?? '') !== ''
    )
    const [apiPath, setApiPath] = useState(settings?.surfaces.api.path ?? '')
    const [tried, setTried] = useState(false)

    const provider = providers.find((entry) => entry.id === providerId)

    const missing =
        provider?.options.find(
            (field) =>
                field.type !== 'boolean' &&
                field.required &&
                (typeof values[field.key] !== 'string' ||
                    String(values[field.key]).trim() === '')
        ) ?? null
    const accountField = provider?.options.find(
        (field) => field.type === 'dns-account'
    )
    const accountId =
        accountField === undefined ? '' : String(values[accountField.key] ?? '')
    const zones = useNetworkDnsZones(accountId)
    const zoneChoices = zones.data?.zones ?? []
    const pickZone =
        accountField !== undefined &&
        accountId !== '' &&
        zones.data?.notChecked.length === 0 &&
        zoneChoices.length > 0
    const composedDomain = pickZone
        ? [subdomain.trim().replace(/^\.+|\.+$/g, ''), zoneName]
              .filter((part) => part !== '')
              .join('.')
        : domain
    const domainProblem = domainValidationError(composedDomain)
    const needsAck = provider?.opensInboundPorts === true && !acknowledged
    const inspect = useInspectDomain(
        { providerId: accountId, domain: composedDomain.trim() },
        accountId !== '' &&
            composedDomain.trim() !== '' &&
            domainProblem === undefined
    )
    const prepare = usePrepareDomain()
    // The edge refuses a domain this account cannot host at all, so the form refuses the
    // same thing. A parent zone is allowed: the lane serves there and states the TLS
    // limitation instead of hiding a working mode.
    const inspected = inspect.data ?? null
    const domainChecked =
        accountField === undefined ||
        (inspected !== null && inspected.status !== 'missing')
    const derivedConsoleHost = composedDomain ? `web.${composedDomain}` : ''
    const derivedApiHost = composedDomain ? `api.${composedDomain}` : ''
    // The host follows the selected domain until the operator edits it.
    const consoleHostValue = consoleHostEdited
        ? consoleHost
        : derivedConsoleHost
    const apiHostValue = apiHostEdited ? apiHost : derivedApiHost
    const consoleHostProblem =
        consoleHostValue.trim() !== '' &&
        !SURFACE_HOST.test(consoleHostValue.trim())
            ? 'Enter a hostname, such as console.example.com'
            : undefined
    const apiHostProblem =
        apiHostValue.trim() !== '' && !SURFACE_HOST.test(apiHostValue.trim())
            ? 'Enter a hostname, such as api.example.com'
            : undefined

    const consolePathProblem =
        consolePath.trim() !== '' && !SURFACE_PATH.test(consolePath.trim())
            ? 'A path starts with / and holds letters, digits, - _ and /'
            : undefined
    const apiPathProblem =
        apiPath.trim() !== '' && !SURFACE_PATH.test(apiPath.trim())
            ? 'A path starts with / and holds letters, digits, - _ and /'
            : undefined
    const surfacesProblem =
        consoleHostProblem ??
        apiHostProblem ??
        consolePathProblem ??
        apiPathProblem

    /** An unchanged prefilled host is the lane default, not an override. */
    const storedHost = (value: string, derived: string): string | null => {
        const clean = value.trim()
        if (clean === '' || clean === derived) return null
        return clean
    }

    function close() {
        setTried(false)
        setDomain('')
        setZoneName('')
        setSubdomain('')
        setValues({})
        setAcknowledged(false)
        setConsoleEnabled(settings?.surfaces.console.enabled ?? true)
        setConsoleHost(settings?.surfaces.console.host ?? '')
        setConsoleHostEdited((settings?.surfaces.console.host ?? '') !== '')
        setConsolePath(settings?.surfaces.console.path ?? '')
        setApiHost(settings?.surfaces.api.host ?? '')
        setApiHostEdited((settings?.surfaces.api.host ?? '') !== '')
        setApiPath(settings?.surfaces.api.path ?? '')
        onOpenChange(false)
    }

    function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        setTried(true)
        if (
            provider === undefined ||
            domainProblem !== undefined ||
            missing !== null ||
            needsAck ||
            !domainChecked ||
            surfacesProblem !== undefined
        ) {
            return
        }
        const options: Record<string, string | boolean> = {}
        for (const field of provider.options) {
            const value = values[field.key]
            if (field.type === 'boolean') {
                options[field.key] =
                    typeof value === 'boolean' ? value : field.defaultValue
            } else if (typeof value === 'string' && value.trim() !== '') {
                options[field.key] = value.trim()
            }
        }
        serve.mutate(
            {
                provider: provider.id,
                domain: composedDomain.trim(),
                acknowledgedInboundPorts: provider.opensInboundPorts
                    ? acknowledged
                    : false,
                options,
                surfaces: {
                    console: {
                        enabled: consoleEnabled,
                        host: storedHost(consoleHostValue, derivedConsoleHost),
                        path: consolePath.trim() || null,
                    },
                    api: {
                        host: storedHost(apiHostValue, derivedApiHost),
                        path: apiPath.trim() || null,
                    },
                },
            },
            { onSuccess: close }
        )
    }

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
                else onOpenChange(true)
            }}
            title="Serve the public lane"
            description="One edge provider carries the whole stack. A node opens a port only if the provider you pick says so."
            submitLabel="Serve the public lane"
            pending={serve.pending}
            onSubmit={submit}
            error={serve.error ? errorMessage(serve.error) : undefined}
        >
            <Field label="Edge provider" group>
                <RadioGroup
                    value={providerId}
                    onValueChange={(next) => {
                        setProviderId(next)
                        setValues({})
                        setZoneName('')
                        setSubdomain('')
                        setAcknowledged(false)
                    }}
                    options={providers.map((entry) => ({
                        value: entry.id,
                        label: entry.label,
                        description: entry.summary,
                    }))}
                />
            </Field>
            {provider?.options.map((field) => {
                if (field.type === 'boolean') {
                    const value = values[field.key]
                    return (
                        <Checkbox
                            key={field.key}
                            checked={
                                typeof value === 'boolean'
                                    ? value
                                    : field.defaultValue
                            }
                            onCheckedChange={(next) => {
                                setValues((current) => ({
                                    ...current,
                                    [field.key]: next,
                                }))
                            }}
                            label={field.label}
                            description={field.description ?? undefined}
                        />
                    )
                }
                const value = values[field.key]
                const text = typeof value === 'string' ? value : ''
                const problem =
                    tried && field.required && text.trim() === ''
                        ? `Enter ${field.label.toLowerCase()}`
                        : undefined
                if (field.type === 'dns-account') {
                    const choices = (accounts.data?.providers ?? []).filter(
                        (account) =>
                            account.providerType === field.providerType &&
                            account.isActive
                    )
                    return (
                        <Field
                            key={field.key}
                            label={field.label}
                            hint={field.description ?? undefined}
                            error={problem}
                            required={field.required}
                            optional={!field.required}
                        >
                            <Select
                                value={text}
                                onValueChange={(next) => {
                                    setValues((current) => ({
                                        ...current,
                                        [field.key]: next,
                                    }))
                                    setZoneName('')
                                }}
                                options={choices.map((account) => ({
                                    value: account.id,
                                    label: account.name,
                                }))}
                                placeholder={
                                    accounts.isPending
                                        ? 'Reading the accounts'
                                        : choices.length === 0
                                          ? 'No account to pick'
                                          : 'Choose an account'
                                }
                                disabled={choices.length === 0}
                            />
                            {choices.length === 0 && !accounts.isPending ? (
                                <p className="text-muted-foreground mt-1 text-sm">
                                    {accounts.isError
                                        ? 'The DNS accounts could not be read. Close this sheet and try again.'
                                        : 'Add a DNS account first, under '}
                                    {accounts.isError ? null : (
                                        <AppLink
                                            href={NetworkProviders()}
                                            className="text-foreground underline"
                                        >
                                            DNS accounts
                                        </AppLink>
                                    )}
                                </p>
                            ) : null}
                        </Field>
                    )
                }
                return (
                    <Field
                        key={field.key}
                        label={field.label}
                        hint={field.description ?? undefined}
                        error={problem}
                        required={field.required}
                        optional={!field.required}
                    >
                        <TextInput
                            value={text}
                            onChange={(event) => {
                                setValues((current) => ({
                                    ...current,
                                    [field.key]: event.target.value,
                                }))
                            }}
                            placeholder={field.placeholder ?? undefined}
                            autoComplete="off"
                        />
                    </Field>
                )
            })}
            {pickZone ? (
                <>
                    <Field
                        label="Domain"
                        hint="One of the domains this DNS account manages. Apps answer on a name under it."
                        error={
                            tried
                                ? zoneName === ''
                                    ? 'Choose a domain'
                                    : domainProblem
                                : undefined
                        }
                        required
                    >
                        <Select
                            value={zoneName}
                            onValueChange={setZoneName}
                            options={zoneChoices.map((zone) => ({
                                value: zone.name,
                                label: zone.name,
                            }))}
                            placeholder="Choose a domain"
                        />
                    </Field>
                    <Field
                        label="Subdomain"
                        hint="Leave empty to use the domain itself, or add a prefix such as apps."
                        optional
                    >
                        <TextInput
                            value={subdomain}
                            onChange={(event) => {
                                setSubdomain(event.target.value)
                            }}
                            placeholder="apps"
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    {zoneName !== '' ? (
                        <p className="text-muted-foreground text-sm">
                            Apps will answer on{' '}
                            <span className="text-foreground font-mono">
                                *.{composedDomain}
                            </span>
                        </p>
                    ) : null}
                </>
            ) : (
                <Field
                    label="Public domain"
                    hint={
                        accountField === undefined
                            ? 'Apps answer on a name under this domain, such as web.apps.example.com. The edge routes the wildcard.'
                            : accountId === ''
                              ? 'Choose a DNS account above to pick from its domains, or type one.'
                              : zones.isPending
                                ? 'Reading the account’s domains…'
                                : 'This account’s domains could not be listed, so type the domain.'
                    }
                    error={tried ? domainProblem : undefined}
                    required
                >
                    <TextInput
                        value={domain}
                        onChange={(event) => {
                            setDomain(event.target.value)
                        }}
                        placeholder="apps.example.com"
                        autoComplete="off"
                        mono
                    />
                </Field>
            )}
            {accountField !== undefined && composedDomain.trim() !== '' ? (
                <DomainOwnership
                    state={inspect.data ?? null}
                    checking={inspect.isFetching && inspect.data === undefined}
                    checkError={
                        inspect.isError ? errorMessage(inspect.error) : null
                    }
                    preparing={prepare.pending}
                    prepareError={
                        prepare.error ? errorMessage(prepare.error) : null
                    }
                    onPrepare={() => {
                        prepare.mutate({
                            providerId: accountId,
                            domain: composedDomain.trim(),
                        })
                    }}
                />
            ) : null}
            <div className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">Platform surfaces</p>
                    <Button
                        size="sm"
                        onClick={() => {
                            setConsoleEnabled(true)
                            setConsoleHostEdited(false)
                            setConsoleHost(derivedConsoleHost)
                            setConsolePath('')
                            setApiHostEdited(false)
                            setApiHost(derivedApiHost)
                            setApiPath('')
                        }}
                    >
                        Use lane defaults
                    </Button>
                </div>
                <p className="text-muted-foreground text-sm">
                    Prefilled from the domain above. Edit a host to move that
                    surface, and add a path to publish it under a prefix. A
                    custom host needs DNS pointing at the tunnel and a
                    certificate that covers it.
                </p>
                <Switch
                    checked={consoleEnabled}
                    onCheckedChange={setConsoleEnabled}
                    label="Serve the dashboard"
                    description="Off keeps the API and its HTML console; no dashboard route is published."
                />
                <div className="grid grid-cols-[minmax(0,1fr)_9rem] items-start gap-2">
                    <Field
                        label="Console host"
                        error={tried ? consoleHostProblem : undefined}
                        optional
                    >
                        <TextInput
                            value={consoleHostValue}
                            onChange={(event) => {
                                setConsoleHostEdited(true)
                                setConsoleHost(event.target.value)
                            }}
                            placeholder={derivedConsoleHost}
                            autoComplete="off"
                            mono
                            disabled={!consoleEnabled}
                        />
                    </Field>
                    <Field
                        label="Path"
                        error={tried ? consolePathProblem : undefined}
                        optional
                    >
                        <TextInput
                            value={consolePath}
                            onChange={(event) => {
                                setConsolePath(event.target.value)
                            }}
                            placeholder="/console"
                            autoComplete="off"
                            mono
                            disabled={!consoleEnabled}
                        />
                    </Field>
                </div>
                {consoleEnabled && derivedConsoleHost !== '' ? (
                    <p className="text-muted-foreground text-sm">
                        Console at{' '}
                        <span className="text-foreground font-mono">
                            https://
                            {consoleHostValue.trim() || derivedConsoleHost}
                            {consolePath.trim()}
                        </span>
                    </p>
                ) : null}
                <div className="grid grid-cols-[minmax(0,1fr)_9rem] items-start gap-2">
                    <Field
                        label="API host"
                        error={tried ? apiHostProblem : undefined}
                        optional
                    >
                        <TextInput
                            value={apiHostValue}
                            onChange={(event) => {
                                setApiHostEdited(true)
                                setApiHost(event.target.value)
                            }}
                            placeholder={derivedApiHost}
                            autoComplete="off"
                            mono
                        />
                    </Field>
                    <Field
                        label="Path"
                        error={tried ? apiPathProblem : undefined}
                        optional
                    >
                        <TextInput
                            value={apiPath}
                            onChange={(event) => {
                                setApiPath(event.target.value)
                            }}
                            placeholder="/api"
                            autoComplete="off"
                            mono
                        />
                    </Field>
                </div>
                {derivedApiHost !== '' ? (
                    <p className="text-muted-foreground text-sm">
                        API at{' '}
                        <span className="text-foreground font-mono">
                            https://{apiHostValue.trim() || derivedApiHost}
                            {apiPath.trim()}
                        </span>
                    </p>
                ) : null}
                {apiHostValue.trim() !== '' &&
                consoleEnabled &&
                apiHostValue.trim() === consoleHostValue.trim() ? (
                    <InlineAlert tone="info" title="One domain, two surfaces">
                        The console answers at{' '}
                        <span className="font-mono">
                            {consoleHostValue.trim() || derivedConsoleHost}
                            {consolePath.trim() || '/'}
                        </span>{' '}
                        and the API under{' '}
                        <span className="font-mono">
                            {apiPath.trim() || '/'}
                        </span>
                        .
                    </InlineAlert>
                ) : null}
            </div>
            {provider?.opensInboundPorts === true ? (
                <Field
                    label="Inbound ports"
                    error={
                        tried && needsAck
                            ? 'Confirm that nodes may open inbound ports'
                            : undefined
                    }
                    group
                >
                    <InlineAlert
                        tone="warn"
                        title="This provider opens ports on your nodes"
                    >
                        The stack becomes reachable by address, not through a
                        tunnel.
                    </InlineAlert>
                    <Checkbox
                        checked={acknowledged}
                        onCheckedChange={setAcknowledged}
                        label="Nodes may open inbound ports for this edge"
                    />
                </Field>
            ) : null}
        </FormSheet>
    )
}

/**
 * What the chosen account can do with the typed domain.
 *
 * The sweep is deliberate: `zone` is the only state the serve form accepts. A second-level
 * name (`deployer.sebille.net`) is not a zone until it is created and delegated, and a
 * wildcard there is not covered by Universal SSL — the button does both, and marks the
 * records so the console can say the delegation is Deployer's.
 */
function DomainOwnership({
    state,
    checking,
    checkError,
    preparing,
    prepareError,
    onPrepare,
}: {
    state: NetworkDomainState | null
    checking: boolean
    checkError: string | null
    preparing: boolean
    prepareError: string | null
    onPrepare: () => void
}) {
    if (checking) {
        return (
            <InlineAlert tone="info" title="Checking the domain">
                Reading this account&apos;s zones.
            </InlineAlert>
        )
    }
    if (checkError !== null) {
        return (
            <InlineAlert tone="warn" title="The domain could not be checked">
                {checkError}
            </InlineAlert>
        )
    }
    if (state === null) return null

    if (state.status === 'zone') {
        const active = state.zone?.status === 'active'
        const delegated = state.parent === null || state.delegation.length > 0
        if (!delegated) {
            return (
                <InlineAlert
                    tone="warn"
                    title={`${state.domain} exists but is not delegated yet`}
                    action={
                        <Button
                            size="sm"
                            loading={preparing}
                            onClick={onPrepare}
                        >
                            Write the delegation
                        </Button>
                    }
                >
                    {state.parent?.name} needs the NS records that hand{' '}
                    {state.domain} to its own nameservers. Deployer writes them
                    and marks them as its own.
                    {prepareError === null ? null : ` ${prepareError}`}
                </InlineAlert>
            )
        }
        return (
            <InlineAlert
                tone="info"
                title={
                    active
                        ? `${state.domain} is ready`
                        : `${state.domain} is pending activation`
                }
            >
                {active
                    ? 'This account owns the zone, so the lane can write its records.'
                    : 'Cloudflare has not activated the zone yet. Records can be written, but public answers start once the nameservers settle.'}
                {state.managedByDeployer
                    ? ' The delegation was created by Deployer.'
                    : ''}
            </InlineAlert>
        )
    }

    if (state.status === 'parent-zone') {
        return (
            <InlineAlert
                tone="warn"
                title={`Cloudflare cannot certify *.${state.domain}`}
            >
                {state.detail}
                {prepareError === null ? null : ` ${prepareError}`}
            </InlineAlert>
        )
    }

    return (
        <InlineAlert tone="danger" title="This account cannot host the domain">
            {state.detail}
        </InlineAlert>
    )
}
