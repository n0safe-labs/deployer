'use client'

/**
 * Device authorization approval page.
 *
 * The one page two flows share, because both are the same protocol:
 *
 * 1. **CLI login** (`useDeviceAuthorization`) — the CLI prints a user code and
 *    polls; this page turns that code into a real session.
 * 2. **Agent capability approval** (`agentAuth({ deviceAuthorizationPage })`)
 *    — an agent requests capabilities; this page grants or denies them.
 *
 * Approval is deliberate: a code alone must not be enough, so the user is shown
 * WHAT is being approved before the request is sent. The code lives in the URL
 * (`?user_code=ABCD-1234`) so a CLI can print a link that pre-fills the field.
 */

import { TriangleAlert } from 'lucide-react'
import * as React from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { useLinkToken } from '@/app/auth/_utils/link-token'
import { Form, FormField } from '@/components/forms'
import { PublicShell } from '@/components/public/PublicShell'
import { authClient } from '@/lib/auth'
import { AuthDashboard, AuthSignin } from '@/routes'

type Outcome =
    | { kind: 'idle' }
    | { kind: 'approved'; detail?: string }
    | { kind: 'denied' }
    | { kind: 'error'; message: string }

/** Known capability names in the words the operator grants them, not the wire token. */
const SCOPE_ACTIONS: Record<string, string> = {
    'project:read': 'read projects',
    'project:write': 'manage projects',
    'deployment:create': 'trigger deploys',
    'deployment:read': 'read deployments',
    'service:read': 'read services',
    'service:write': 'manage services',
    'node:read': 'read nodes',
    'node:write': 'manage nodes',
    'secret:read': 'read secrets',
    'secret:write': 'manage secrets',
    'provider:read': 'read providers',
    'provider:write': 'manage providers',
}

/** A scope the table does not know yet still reads as words, never as `a:b`. */
function describeScope(scope: string): string {
    return SCOPE_ACTIONS[scope] ?? scope.replace(/[:_.-]+/g, ' ').trim()
}

/** `abcd 1234` / `abcd1234` → `ABCD-1234`. */
function normaliseUserCode(value: string): string {
    const chars = value.replace(/[^a-z0-9]/gi, '').toUpperCase()
    return chars.length > 4 ? `${chars.slice(0, 4)}-${chars.slice(4)}` : chars
}

/**
 * The one exit for every terminal state. Settings → Sessions is the durable
 * home of an approved device, but that route does not exist yet, so the link
 * says where it actually goes (wave-3/32 §3.5): the console.
 */
function Terminal({
    title,
    children,
}: {
    title: string
    children: React.ReactNode
}) {
    return (
        <div className="space-y-4">
            <p className="text-sm font-medium">{title}</p>
            <p className="text-muted-foreground text-sm">{children}</p>
            <Button asChild size="sm" variant="outline">
                <AuthDashboard.Link>
                    Back to the command center
                </AuthDashboard.Link>
            </Button>
        </div>
    )
}

function DeviceApprovalForm() {
    // The code arrives in the URL once; the shared hook reads it after mount
    // and strips it from the address bar (AUDIT D1). It is derived, not copied
    // into state, so the link resolving never cascades a second render.
    const link = useLinkToken('user_code')
    const [typedCode, setTypedCode] = React.useState<string | null>(null)
    const userCode =
        typedCode ??
        (link.state === 'token' ? normaliseUserCode(link.token) : '')

    const [busy, setBusy] = React.useState(false)
    const [outcome, setOutcome] = React.useState<Outcome>({ kind: 'idle' })
    /**
     * What the code would grant, fetched before approval (`AUTH-068`).
     *
     * A code alone must never be enough: the plugin's `GET /device` returns the
     * requesting client and the exact scopes for the authenticated owner, so the
     * page can show them and ask again. Cleared when the code changes, so a
     * review can never approve a different request.
     */
    const [review, setReview] = React.useState<{
        clientId: string | null
        clientName: string | null
        scopes: string[]
    } | null>(null)

    const reviewCode = async (code: string): Promise<boolean> => {
        const result = await authClient.$fetch<{
            client_id?: string
            client_name?: string
            scope?: string
            status?: string
        }>(`/device?user_code=${encodeURIComponent(code)}`, { method: 'GET' })
        if (result.error) {
            setOutcome({
                kind: 'error',
                message: result.error.message ?? 'The code was rejected',
            })
            return false
        }

        const data = result.data
        if (data.status !== 'pending') {
            setOutcome({
                kind: 'error',
                message: `This request was already ${data.status ?? 'processed'}.`,
            })
            return false
        }

        setReview({
            clientId: data.client_id ?? null,
            clientName: data.client_name ?? null,
            scopes: (data.scope ?? '')
                .split(/\s+/)
                .filter((scope) => scope.length > 0),
        })
        return true
    }

    const submit = async (approve: boolean): Promise<void> => {
        const code = userCode.trim()
        if (!code) {
            setOutcome({
                kind: 'error',
                message: 'Enter the code shown on your device.',
            })
            return
        }

        setBusy(true)
        try {
            // Approving is two steps: review what it grants, then confirm. Denying is one.
            if (approve && review === null) {
                await reviewCode(code)
                return
            }

            // `/device/approve` and `/device/deny` are the plugin's own
            // endpoints; a code that is unknown or expired is rejected there.
            const result = approve
                ? await authClient.$fetch<{ detail?: string }>(
                      '/device/approve',
                      {
                          method: 'POST',
                          body: { userCode: code },
                      }
                  )
                : await authClient.$fetch('/device/deny', {
                      method: 'POST',
                      body: { userCode: code },
                  })

            if (result.error) {
                setOutcome({
                    kind: 'error',
                    message: result.error.message ?? 'The code was rejected',
                })
                return
            }

            setOutcome(
                approve
                    ? {
                          kind: 'approved',
                          detail: (result.data as { detail?: string } | null)
                              ?.detail,
                      }
                    : { kind: 'denied' }
            )
        } catch (err) {
            setOutcome({
                kind: 'error',
                message:
                    err instanceof Error ? err.message : 'The request failed',
            })
        } finally {
            setBusy(false)
        }
    }

    if (outcome.kind === 'approved') {
        return (
            <Terminal title="Approved">
                {outcome.detail ??
                    'You can close this page. The device will finish signing in on its own.'}
            </Terminal>
        )
    }

    if (outcome.kind === 'denied') {
        return (
            <Terminal title="Denied">
                The request was rejected. Nothing was granted.
            </Terminal>
        )
    }

    const clientLabel =
        review?.clientName ??
        (review?.clientId
            ? `Client ${review.clientId.slice(0, 8)}…`
            : 'An unnamed client')

    return (
        <Form
            onSubmit={() => void submit(true)}
            pending={busy}
            className="space-y-4"
        >
            {outcome.kind === 'error' ? (
                <p className="text-destructive text-sm" role="alert">
                    {outcome.message}
                </p>
            ) : null}

            <FormField
                label="Device code"
                hint="Shown on the device that requested access."
                required
            >
                <Input
                    value={userCode}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="ABCD-1234"
                    className="font-mono tracking-widest uppercase"
                    onChange={(e) => {
                        setTypedCode(normaliseUserCode(e.target.value))
                        setReview(null)
                    }}
                />
            </FormField>

            {review !== null && (
                <div className="border-border/60 rounded-xl border p-3 text-sm">
                    <p className="font-medium">{clientLabel}</p>
                    {review.clientName !== null &&
                        review.clientId !== null && (
                            <p className="text-muted-foreground mt-0.5 font-mono text-xs break-all">
                                client {review.clientId.slice(0, 8)}…
                            </p>
                        )}
                    <p className="mt-2 font-medium">Permissions</p>
                    {review.scopes.length === 0 ? (
                        <p className="text-muted-foreground mt-1 text-xs">
                            Full access to your account.
                        </p>
                    ) : (
                        <ul className="text-muted-foreground mt-1 space-y-0.5 text-xs">
                            {review.scopes.map((scope) => (
                                <li key={scope} title={scope}>
                                    Can {describeScope(scope)}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}

            <div className="flex gap-2">
                <Button type="submit" disabled={busy}>
                    {busy
                        ? 'Checking…'
                        : review === null
                          ? 'Review request'
                          : 'Approve device'}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void submit(false)}
                >
                    Deny
                </Button>
            </div>
        </Form>
    )
}

/** The single exit while there is no session to approve anything as. */
function SignedOut() {
    return (
        <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium">
                <TriangleAlert
                    className="text-status-pending size-4"
                    aria-hidden
                />
                Not signed in
            </p>
            <p className="text-muted-foreground text-sm">
                Sign in first, then reopen this page with the device code.
            </p>
            <Button asChild size="sm" variant="outline">
                <AuthSignin.Link>Sign in</AuthSignin.Link>
            </Button>
        </div>
    )
}

/** Who this approval acts as. */
function ActingAs({ name, email }: { name: string; email: string }) {
    return (
        <div className="border-border/60 flex items-center justify-between gap-3 rounded-xl border px-3 py-2">
            <div className="min-w-0">
                <div className="truncate text-sm font-medium">{name}</div>
                <div className="text-muted-foreground truncate text-xs">
                    {email}
                </div>
            </div>
            <span className="text-muted-foreground font-mono text-xs">
                acting as
            </span>
        </div>
    )
}

export function DeviceView() {
    const { data: session, isPending } = authClient.useSession()

    return (
        <PublicShell
            eyebrow="Deployer · Device access"
            title="Approve device access"
            description="Confirm the code shown on your device or tool. Approving signs it in as you — only do this if you started the request."
            footer="Approval is per request. Any device you approve can act as this account until you end its session."
        >
            {isPending ? (
                <Skeleton className="h-10 w-full" />
            ) : !session?.user ? (
                <SignedOut />
            ) : (
                <>
                    <ActingAs
                        name={session.user.name}
                        email={session.user.email}
                    />
                    <DeviceApprovalForm />
                </>
            )}
        </PublicShell>
    )
}
