'use client'

import { useMutation } from '@tanstack/react-query'
import type { Route } from 'next'
import { useParams, useRouter } from 'next/navigation'
import { useState, type ReactNode } from 'react'

import {
    Button,
    errorMessage,
    Field,
    Form,
    InlineAlert,
    Logo,
    rules,
    Skeleton,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { useSession } from '@/lib/auth'
import { orpc, orpcClient } from '@/lib/orpc'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'
import { useQuery } from '@/lib/query'
import { Signin } from '@/routes'

/**
 * Where an invitation link lands. PUBLIC: it lives outside `(app)`, so the auth gate never runs
 * here, and the single-use token in the address is the only credential. The page asks the server
 * what the link is, shows the form only while it still works, and sends the new account to sign in.
 */

function Shell({ children }: { children: ReactNode }) {
    return (
        <div className="grid min-h-dvh md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="bg-sidebar text-sidebar-foreground hidden flex-col justify-between p-10 md:flex">
                <Logo tone="on-ink" className="h-8" />
                <p className="font-display text-sidebar-primary max-w-[14ch] text-5xl leading-[1.05] font-semibold">
                    Ship it. Watch it land.
                </p>
            </div>
            <div className="grid place-items-center px-6 py-12">
                <div className="w-full max-w-sm space-y-8">{children}</div>
            </div>
        </div>
    )
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="space-y-1">
            <h1 className="font-display text-[28px] leading-8 font-bold">
                {title}
            </h1>
            {children ? (
                <p className="text-muted-foreground">{children}</p>
            ) : null}
        </div>
    )
}

/** What each lapsed state says: what happened, then what to do. */
const LAPSED = {
    expired: {
        tone: 'warn',
        title: 'Expired',
        body: 'This invitation ran out before it was used. Ask whoever invited you to send a new one.',
    },
    used: {
        tone: 'info',
        title: 'Already used',
        body: 'An account was already created from this invitation. Sign in with it, or ask whoever invited you to send a new one.',
    },
    revoked: {
        tone: 'danger',
        title: 'Withdrawn',
        body: 'This invitation was withdrawn. Ask whoever invited you to send a new one.',
    },
} as const

/** The server's refusal, with the two known races named instead of a generic failure. */
function acceptProblem(error: unknown): string {
    const message = errorMessage(error)
    const lower = message.toLowerCase()
    if (
        lower.includes('invalid, expired or already used') ||
        lower.includes('expired')
    ) {
        return 'This invitation expired before the account was created. Ask whoever invited you for a new one.'
    }
    if (
        lower.includes('duplicate key') ||
        lower.includes('unique constraint') ||
        (lower.includes('email') &&
            (lower.includes('taken') || lower.includes('exists')))
    ) {
        return 'An account already uses this email address. Sign in with it instead, or ask whoever invited you for a new invitation for a different address.'
    }
    if (lower.includes('too many') || lower.includes('rate')) {
        return 'Too many attempts on this invitation link. Wait a few minutes and try again.'
    }
    return message
}

function AcceptForm({
    token,
    email,
    onDone,
}: {
    token: string
    email: string
    onDone: (redirectTo: string) => void
}) {
    const [problem, setProblem] = useState<string | null>(null)
    const form = useFormState({
        initial: { name: '', password: '', confirm: '' },
        rules: {
            name: [
                rules.required('Enter your name'),
                rules.maxLength(120, 'Use 120 characters or fewer'),
            ],
            password: [
                rules.minLength(
                    PASSWORD_MIN,
                    `Use at least ${String(PASSWORD_MIN)} characters`
                ),
                rules.maxLength(
                    PASSWORD_MAX,
                    `Use ${String(PASSWORD_MAX)} characters or fewer`
                ),
            ],
        },
        validate: (values) =>
            values.confirm !== values.password
                ? { confirm: 'Type the same password in both boxes' }
                : {},
    })

    const accept = useMutation({
        mutationFn: (input: { name: string; password: string }) =>
            orpcClient.access.invitations.accept({ token, ...input }),
        onSuccess: (done) => {
            onDone(done.redirectTo)
        },
        onError: (error) => {
            setProblem(acceptProblem(error))
        },
    })

    return (
        <Form
            onSubmit={form.submit((values) => {
                setProblem(null)
                accept.mutate({
                    name: values.name.trim(),
                    password: values.password,
                })
            })}
        >
            <Field
                label="Email"
                hint="The address this invitation was sent to."
            >
                <TextInput value={email} readOnly disabled autoComplete="off" />
            </Field>
            <Field
                label="Your name"
                hint="Shown to other people on the platform. You can change it later."
                error={form.error('name')}
                required
            >
                <TextInput
                    {...form.bind('name')}
                    autoComplete="name"
                    maxLength={120}
                />
            </Field>
            <Field
                label="Password"
                hint={`${String(PASSWORD_MIN)} to ${String(PASSWORD_MAX)} characters. A few unrelated words make a strong one.`}
                error={form.error('password')}
                required
            >
                <PasswordInput
                    {...form.bind('password')}
                    autoComplete="new-password"
                    maxLength={PASSWORD_MAX}
                    strength
                />
            </Field>
            <Field
                label="Confirm password"
                error={form.error('confirm')}
                required
            >
                <PasswordInput
                    {...form.bind('confirm')}
                    autoComplete="new-password"
                />
            </Field>
            {problem ? (
                <InlineAlert tone="danger" title="Couldn’t create the account">
                    {problem}
                </InlineAlert>
            ) : null}
            <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                loading={accept.isPending}
            >
                Create account
            </Button>
        </Form>
    )
}

export default function InvitePage() {
    const router = useRouter()
    const params = useParams<{ token: string }>()
    const token = params.token
    const { data: session } = useSession()
    const [created, setCreated] = useState(false)

    const preview = useQuery({
        ...orpc.access.invitations.preview.queryOptions({
            input: { params: { token } },
        }),
        retry: false,
    })

    if (created) {
        return (
            <Shell>
                <Heading title="Account created">
                    Taking you to sign in…
                </Heading>
            </Shell>
        )
    }

    if (preview.isPending) {
        return (
            <Shell>
                <Heading title="Join Deployer" />
                <div aria-busy="true" className="space-y-4">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                </div>
            </Shell>
        )
    }

    if (preview.isError) {
        return (
            <Shell>
                <Heading title="Join Deployer" />
                <InlineAlert
                    tone="danger"
                    title="This link doesn’t work"
                    action={
                        <Button
                            variant="secondary"
                            onClick={() => void preview.refetch()}
                        >
                            Try again
                        </Button>
                    }
                >
                    We couldn’t find an invitation for this link. Check that you
                    copied the whole address, or ask whoever invited you to send
                    a new one.
                </InlineAlert>
            </Shell>
        )
    }

    const invitation = preview.data

    if (invitation.state !== 'pending') {
        const lapsed = LAPSED[invitation.state]
        return (
            <Shell>
                <Heading title="Join Deployer" />
                <InlineAlert tone={lapsed.tone} title={lapsed.title}>
                    {lapsed.body}
                </InlineAlert>
                {invitation.state === 'used' ? (
                    <Button
                        variant="secondary"
                        className="w-full"
                        onClick={() => {
                            router.replace(Signin())
                        }}
                    >
                        Go to sign in
                    </Button>
                ) : null}
            </Shell>
        )
    }

    return (
        <Shell>
            <Heading title="Create your account">
                {invitation.invitedBy
                    ? `${invitation.invitedBy} invited you to Deployer as ${invitation.roleLabel}.`
                    : `You were invited to Deployer as ${invitation.roleLabel}.`}{' '}
                This link works until{' '}
                {new Date(invitation.expiresAt).toLocaleString()}.
            </Heading>
            {session ? (
                <InlineAlert tone="info" title="You are already signed in">
                    You are signed in as{' '}
                    {session.user.name || session.user.email}. Accepting this
                    invitation creates a separate account for {invitation.email}
                    ; it does not add the role to your current account.
                </InlineAlert>
            ) : null}
            <AcceptForm
                token={token}
                email={invitation.email}
                onDone={(redirectTo) => {
                    setCreated(true)
                    // Server-supplied redirectTo; only the startsWith('/') guard exists.
                    router.replace(
                        (redirectTo.startsWith('/')
                            ? redirectTo
                            : Signin()) as Route
                    )
                }}
            />
        </Shell>
    )
}
