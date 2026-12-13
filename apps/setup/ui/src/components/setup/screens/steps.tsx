import { ClipboardPaste, Dices } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import {
    Badge,
    Button,
    Checkbox,
    CopyButton,
    Disclosure,
    Field,
    InlineAlert,
    RadioGroup,
    StatusMark,
    Switch,
    TextInput,
    Textarea,
} from '@deployer/ui/dashboard'

import { getErrorMessage } from '@/lib/errors'
import {
    type DatabaseMode,
    type Draft,
    type Mode,
    type Policy,
    type StepId,
} from '@/lib/machine'
import {
    accountFieldErrors,
    isPostgresUrl,
    sentence,
    tokenProblem,
} from '@/lib/validation'
import { useSetupSessionContext } from '@/session/session-context'

import { MeshPanel } from '../mesh/mesh-panel'

type Patch = (change: Partial<Draft>) => void

/* ── Start ───────────────────────────────────────────────────────────────── */

/** The advice on an option, as one consistent mark instead of words tacked onto its name. */
function Recommended() {
    return <Badge className="ml-2 align-middle">Recommended</Badge>
}

export function StartStep({
    mode,
    onChoose,
    facts,
    showMesh,
    hosted,
}: {
    mode: Mode | null
    onChoose: (mode: Mode) => void
    /** What setup found on this machine, shown above the choices. */
    facts?: ReactNode
    showMesh: boolean
    hosted: boolean
}) {
    return (
        <div className="space-y-8">
            {facts}
            <Field label="How do you want to start?" group hideLabel>
                <RadioGroup
                    variant="cards"
                    value={mode ?? ''}
                    onValueChange={(value) => {
                        onChoose(value as Mode)
                    }}
                    options={[
                        {
                            value: 'local',
                            label: 'Start a new platform',
                            description:
                                'This server founds the cluster. You choose its role, where the data lives, and create the admin account.',
                        },
                        {
                            value: 'remote',
                            label: 'Join an existing cluster',
                            description:
                                'Add this server to a platform you already run. You need a join token from one of its nodes.',
                        },
                    ]}
                />
            </Field>
            {/* From `lg` up the sign beside the form says this; a phone has no sign. */}
            <div className="lg:hidden">
                <InlineAlert tone="info" title="Why this page lets you in">
                    {hosted
                        ? 'This page is paired with a setup session the installer started on the node. The session approves every change.'
                        : 'The installer printed a one-time link when this service started. Only the session it opened can start the install.'}
                </InlineAlert>
            </div>
            {showMesh ? (
                <Disclosure
                    title="Already part of a mesh?"
                    meta="See this server’s mesh state"
                >
                    <MeshPanel />
                </Disclosure>
            ) : null}
        </div>
    )
}

/* ── Server (a new platform) ─────────────────────────────────────────────── */

/** How this server takes part in the cluster. Founding and joining offer different advice. */
function RoleField({
    draft,
    patch,
    joining,
}: {
    draft: Draft
    patch: Patch
    /** Joining an existing cluster, or founding a new one. */
    joining: boolean
}) {
    return (
        <Field label="Role of this server" group>
            <RadioGroup
                variant="cards"
                value={draft.policy}
                onValueChange={(policy) => {
                    patch({ policy: policy as Policy })
                }}
                options={
                    joining
                        ? [
                              {
                                  value: 'worker',
                                  label: (
                                      <>
                                          Worker
                                          <Recommended />
                                      </>
                                  ),
                                  description:
                                      'Runs apps only. The usual way to add capacity to a running cluster.',
                              },
                              {
                                  value: 'auto',
                                  label: 'Manager and worker',
                                  description:
                                      'Runs apps and shares cluster management. Good once the cluster has three or more nodes.',
                              },
                              {
                                  value: 'manager',
                                  label: 'Dedicated manager',
                                  description:
                                      'Manages the cluster and runs no apps. For larger clusters with a dedicated controller.',
                              },
                          ]
                        : [
                              {
                                  value: 'auto',
                                  label: (
                                      <>
                                          Manager and worker
                                          <Recommended />
                                      </>
                                  ),
                                  description:
                                      'Manages the cluster and also runs your apps. Right for one to three servers.',
                              },
                              {
                                  value: 'manager',
                                  label: 'Dedicated manager',
                                  description:
                                      'Manages the cluster and runs no apps. Only useful once you add other nodes.',
                              },
                          ]
                }
            />
        </Field>
    )
}

/**
 * Three decisions about THIS machine, on one screen: its role, whether it runs
 * the web dashboard, and (rarely) which address the cluster should reach it on.
 */
export function ServerStep({ draft, patch }: { draft: Draft; patch: Patch }) {
    return (
        <div className="space-y-8">
            <RoleField draft={draft} patch={patch} joining={false} />
            <div className="border-border rounded-lg border p-4">
                <Switch
                    checked={draft.dashboard === 'managed'}
                    onCheckedChange={(on) => {
                        patch({ dashboard: on ? 'managed' : 'api-only' })
                    }}
                    label="Run the web dashboard on this server"
                    description={
                        draft.dashboard === 'managed'
                            ? 'The platform runs and supervises its own web app here.'
                            : 'No web app on this server. Point your own frontend at the API.'
                    }
                />
            </div>
            <Disclosure title="Advanced" meta="Advertise address">
                <Field
                    label="Advertise address"
                    optional
                    hint="Only needed when this server has several IP addresses. Leave it empty to let Docker choose."
                >
                    <TextInput
                        mono
                        value={draft.advertiseAddr}
                        onChange={(event) => {
                            patch({ advertiseAddr: event.target.value })
                        }}
                        placeholder="10.0.0.5:2377"
                        autoCapitalize="none"
                        autoComplete="off"
                        spellCheck={false}
                    />
                </Field>
            </Disclosure>
        </div>
    )
}

/* ── Database ────────────────────────────────────────────────────────────── */

type Probe =
    | { state: 'idle' }
    | { state: 'checking' }
    | { state: 'ok'; detail: string }
    | { state: 'fail'; detail: string }

export function DatabaseStep({
    draft,
    patch,
    onChecking,
}: {
    draft: Draft
    patch: Patch
    /** Lets the wizard hold Continue while a connection check is running. */
    onChecking: (checking: boolean) => void
}) {
    const { channel } = useSetupSessionContext()
    // The answer carries the URL it belongs to: a new URL is "checking" by
    // derivation, so the effect never synchronously resets state on input.
    const [checked, setChecked] = useState<{
        url: string
        result: Probe
    } | null>(null)
    const url = draft.database.url.trim()
    const existing = draft.database.mode === 'existing'
    const valid = existing && url !== '' && isPostgresUrl(url)
    const check: Probe = !valid
        ? { state: 'idle' }
        : checked?.url !== url
          ? { state: 'checking' }
          : checked.result

    useEffect(() => {
        if (!valid) return
        let cancelled = false
        const handle = setTimeout(() => {
            void channel.probeDatabase({ url }).then(
                (result) => {
                    if (cancelled) return
                    const errorDetail = result.error?.trim()
                    setChecked({
                        url,
                        result: result.reachable
                            ? {
                                  state: 'ok',
                                  detail: result.latencyMs
                                      ? `Connected in ${String(result.latencyMs)} ms`
                                      : 'Connected',
                              }
                            : {
                                  state: 'fail',
                                  detail:
                                      errorDetail === undefined ||
                                      errorDetail === ''
                                          ? 'Not reachable'
                                          : errorDetail,
                              },
                    })
                },
                (error: unknown) => {
                    if (cancelled) return
                    setChecked({
                        url,
                        result: {
                            state: 'fail',
                            detail: getErrorMessage(error),
                        },
                    })
                }
            )
        }, 500)
        return () => {
            cancelled = true
            clearTimeout(handle)
        }
    }, [valid, url, channel])

    const checking = check.state === 'checking'
    useEffect(() => {
        onChecking(checking)
    }, [checking, onChecking])
    // Leaving the step must not leave Continue held by a check that no longer runs.
    useEffect(
        () => () => {
            onChecking(false)
        },
        [onChecking]
    )

    const formatError =
        existing && url !== '' && !isPostgresUrl(url)
            ? 'The connection string must start with postgresql://'
            : undefined

    return (
        <div className="space-y-6">
            <Field label="Database" group>
                <RadioGroup
                    variant="cards"
                    value={draft.database.mode}
                    onValueChange={(mode) => {
                        patch({
                            database: {
                                ...draft.database,
                                mode: mode as DatabaseMode,
                            },
                        })
                    }}
                    options={[
                        {
                            value: 'managed',
                            label: (
                                <>
                                    Managed PostgreSQL
                                    <Recommended />
                                </>
                            ),
                            description:
                                'Setup creates and runs PostgreSQL 16 on this server, with a generated password. Nothing to configure.',
                        },
                        {
                            value: 'existing',
                            label: 'Existing PostgreSQL',
                            description:
                                'Connect to a database you already run.',
                        },
                    ]}
                />
            </Field>
            {existing ? (
                <div className="space-y-3">
                    <Field
                        label="Connection string"
                        required
                        hint="Format: postgresql://user:password@host:5432/database"
                        error={formatError}
                    >
                        <TextInput
                            mono
                            value={draft.database.url}
                            onChange={(event) => {
                                patch({
                                    database: {
                                        ...draft.database,
                                        url: event.target.value,
                                    },
                                })
                            }}
                            placeholder="postgresql://user:password@host:5432/database"
                            autoCapitalize="none"
                            autoComplete="off"
                            spellCheck={false}
                        />
                    </Field>
                    <div role="status" aria-live="polite" className="min-h-5">
                        {check.state === 'checking' ? (
                            <StatusMark
                                tone="motion"
                                word="Checking the connection"
                            />
                        ) : null}
                        {check.state === 'ok' ? (
                            <StatusMark tone="live" word={check.detail} />
                        ) : null}
                        {check.state === 'fail' ? (
                            <div className="space-y-1">
                                <StatusMark
                                    tone="fault"
                                    word="Could not verify this connection"
                                />
                                <p className="text-muted-foreground">
                                    {check.detail}. If the database is on
                                    another machine, use the address this server
                                    can reach, or continue anyway.
                                </p>
                            </div>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </div>
    )
}

/* ── Admin account ───────────────────────────────────────────────────────── */

type FieldName = 'username' | 'email' | 'password'

/** 20 characters from an alphabet without the look-alikes (0/O, 1/l/I): about 116 bits. */
const PASSWORD_ALPHABET =
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function generatePassword(length = 20): string {
    // Rejection sampling: a byte above the largest multiple of the alphabet size
    // is discarded, so no character is more likely than another.
    const limit = 256 - (256 % PASSWORD_ALPHABET.length)
    let out = ''
    while (out.length < length) {
        for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
            if (byte < limit && out.length < length) {
                out += PASSWORD_ALPHABET.charAt(byte % PASSWORD_ALPHABET.length)
            }
        }
    }
    return out
}

export function AccountStep({
    draft,
    patch,
    attempted,
}: {
    draft: Draft
    patch: Patch
    /** The operator tried to continue: show every error, not only the visited ones. */
    attempted: boolean
}) {
    const [touched, setTouched] = useState<Record<FieldName, boolean>>({
        username: false,
        email: false,
        password: false,
    })
    const [reveal, setReveal] = useState(false)
    const errors = accountFieldErrors(draft.account)
    const shown = (name: FieldName) =>
        attempted || touched[name] ? errors[name] : undefined
    const visit = (name: FieldName) => {
        setTouched((current) => ({ ...current, [name]: true }))
    }
    const set = (name: FieldName, value: string) => {
        patch({ account: { ...draft.account, [name]: value } })
    }

    return (
        <div className="space-y-6">
            <Field
                label="Username"
                required
                hint="You sign in with this name."
                error={shown('username')}
            >
                <TextInput
                    value={draft.account.username}
                    onChange={(event) => {
                        set('username', event.target.value)
                    }}
                    onBlur={() => {
                        visit('username')
                    }}
                    placeholder="admin"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <Field
                label="Email"
                required
                hint="For account recovery and security notices."
                error={shown('email')}
            >
                <TextInput
                    type="email"
                    value={draft.account.email}
                    onChange={(event) => {
                        set('email', event.target.value)
                    }}
                    onBlur={() => {
                        visit('email')
                    }}
                    placeholder="admin@example.com"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <div className="space-y-2">
                <Field
                    label="Password"
                    required
                    hint="At least 8 characters. The CLI may ask for it on the terminal before installation; it stays in this tab for the final sign-in and is asked again after a reload."
                    error={shown('password')}
                >
                    <TextInput
                        type={reveal ? 'text' : 'password'}
                        value={draft.account.password}
                        onChange={(event) => {
                            set('password', event.target.value)
                        }}
                        onBlur={() => {
                            visit('password')
                        }}
                        autoComplete="new-password"
                        autoCapitalize="none"
                        spellCheck={false}
                    />
                </Field>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <Checkbox
                        checked={reveal}
                        onCheckedChange={setReveal}
                        label="Show password"
                    />
                    <Button
                        variant="quiet"
                        size="sm"
                        iconStart={<Dices aria-hidden />}
                        onClick={() => {
                            set('password', generatePassword())
                            visit('password')
                            setReveal(true)
                        }}
                    >
                        Generate a strong password
                    </Button>
                    {draft.account.password === '' ? null : (
                        <CopyButton
                            value={draft.account.password}
                            label="password"
                        />
                    )}
                </div>
            </div>
        </div>
    )
}

/* ── Join (an existing cluster) ──────────────────────────────────────────── */

function TokenField({
    draft,
    patch,
    attempted,
}: {
    draft: Draft
    patch: Patch
    attempted: boolean
}) {
    const [touched, setTouched] = useState(false)
    const [pasteBlocked, setPasteBlocked] = useState(false)
    const problem = tokenProblem(draft.token)
    const error = touched || attempted ? problem : undefined

    const paste = async () => {
        setPasteBlocked(false)
        try {
            patch({ token: (await navigator.clipboard.readText()).trim() })
            setTouched(true)
        } catch {
            // Clipboard reads need permission and a secure context.
            setPasteBlocked(true)
        }
    }

    return (
        <div className="space-y-3">
            <Field
                label="Join token"
                required
                hint={
                    pasteBlocked
                        ? 'Your browser blocked clipboard access. Paste with Ctrl+V or Cmd+V instead.'
                        : 'On a node of the cluster, open Fleet and issue a join token. It is shown once and valid for one hour. It stays in this window and is sent only to your cluster.'
                }
                error={error}
            >
                <Textarea
                    mono
                    rows={5}
                    value={draft.token}
                    onChange={(event) => {
                        patch({ token: event.target.value })
                    }}
                    onBlur={() => {
                        setTouched(true)
                    }}
                    placeholder="Paste the join token"
                    className="break-all"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                />
            </Field>
            <Button
                variant="quiet"
                size="sm"
                iconStart={<ClipboardPaste aria-hidden />}
                onClick={() => {
                    void paste()
                }}
            >
                Paste from clipboard
            </Button>
        </div>
    )
}

/* ── Review ──────────────────────────────────────────────────────────────── */

const POLICY: Record<Draft['policy'], string> = {
    auto: 'Manager and worker',
    manager: 'Dedicated manager',
    worker: 'Worker',
}

/** Host and database name only: never print a connection string's credentials. */
function describeDatabase(draft: Draft): string {
    if (draft.database.mode === 'managed') return 'Managed PostgreSQL'
    try {
        const url = new URL(draft.database.url.trim())
        return `${url.host}${url.pathname}`
    } catch {
        return 'Existing PostgreSQL'
    }
}

/** One thing the install will do, in the order it does it. */
interface PlanItem {
    text: string
    /** A quiet qualifier: "Default", or the account's name. */
    detail?: string
    /** The step that edits it; `undefined` for what nothing in the form controls. */
    step?: StepId
}

/**
 * The review as a list of CHANGES to this server, not a recap of what was typed:
 * a person about to install software wants to read what will happen to the
 * machine, in the order the install does it.
 */
function planFor(draft: Draft): PlanItem[] {
    if (draft.mode === 'remote') {
        return [
            {
                text: 'Authenticate with the join token and enter the cluster',
                step: 'join',
            },
            {
                text: `Take the role: ${POLICY[draft.policy].toLowerCase()}`,
                step: 'join',
            },
            { text: 'Sync the cluster’s shared identity to this server' },
        ]
    }
    const managedDatabase = draft.database.mode === 'managed'
    return [
        {
            text: `Create a Docker Swarm cluster on this server, as ${POLICY[draft.policy].toLowerCase()}`,
            step: 'server',
        },
        {
            text: managedDatabase
                ? 'Start a managed PostgreSQL database on this server'
                : `Check and set up your PostgreSQL database at ${describeDatabase(draft)}`,
            step: 'database',
        },
        {
            text:
                draft.dashboard === 'managed'
                    ? 'Start the web dashboard'
                    : 'Skip the web dashboard (API only)',
            step: 'server',
        },
        {
            text: `Create the admin account ${draft.account.email.trim() || '(email missing)'}`,
            detail: draft.account.username.trim() || undefined,
            step: 'account',
        },
        { text: 'Start the platform services' },
    ]
}

export function ReviewStep({
    draft,
    blockers,
    onEdit,
}: {
    draft: Draft
    blockers: readonly string[]
    onEdit: (step: StepId) => void
}) {
    const plan = planFor(draft)
    return (
        <div className="space-y-6">
            {blockers.length > 0 ? (
                <InlineAlert
                    tone="danger"
                    title="Something required is missing"
                >
                    You still need {sentence(blockers)}. Use Change next to the
                    answer to add it.
                </InlineAlert>
            ) : null}
            <ol className="border-border divide-border divide-y border-y">
                {plan.map((item, index) => {
                    const step = item.step
                    return (
                        <li
                            key={item.text}
                            className="flex items-start gap-4 py-3.5"
                        >
                            <span
                                aria-hidden
                                className="font-display text-muted-foreground w-5 shrink-0 pt-px text-xl leading-6 font-semibold"
                            >
                                {index + 1}
                            </span>
                            <div className="min-w-0 flex-1">
                                <p className="text-base leading-6 font-medium">
                                    {item.text}
                                </p>
                                {item.detail ? (
                                    <p className="text-muted-foreground">
                                        {item.detail}
                                    </p>
                                ) : null}
                            </div>
                            {step ? (
                                <Button
                                    variant="quiet"
                                    size="sm"
                                    aria-label={`Change: ${item.text}`}
                                    onClick={() => {
                                        onEdit(step)
                                    }}
                                >
                                    Change
                                </Button>
                            ) : null}
                        </li>
                    )
                })}
            </ol>
            <p className="text-muted-foreground">
                Progress is shown live. You can safely reload this page.
            </p>
        </div>
    )
}

/** Joining takes two answers, both about THIS node: the cluster's token and the role it takes. */
export function JoinStep({
    draft,
    patch,
    attempted,
}: {
    draft: Draft
    patch: Patch
    attempted: boolean
}) {
    return (
        <div className="space-y-8">
            <TokenField draft={draft} patch={patch} attempted={attempted} />
            <RoleField draft={draft} patch={patch} joining />
        </div>
    )
}
