'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useState, type ReactNode } from 'react'

import { Button } from '@deployer/ui/dashboard'

import { BootScreen } from '@/components/states/boot-screen'
import { getSession, useSession } from '@/lib/auth'
import { Signin } from '@/routes'

type Verdict =
    | { state: 'checking' }
    | { state: 'out' }
    | { state: 'error'; detail: string }

/** The fields the gate reads from Better Auth's `get-session` answer. */
interface SessionAnswer {
    data?: { session?: unknown } | null
    error?: { status?: number; message?: string } | null
}

/** How long a session check may take before the gate says so instead of spinning. */
const PATIENCE_MS = 8000

/**
 * Sends signed-out visitors to the sign-in page and remembers where they were going.
 *
 * A session check has three outcomes, not two: signed in, signed out, and *could not ask*
 * (rate limited, network down, 5xx). The third used to be treated as signed out, so a 429 from
 * `/api/auth/get-session` signed a valid user out mid-session; and while the hook stayed pending
 * the gate sat on "Checking your session…" forever with no retry.
 */
export function AuthGate({ children }: { children: ReactNode }) {
    const router = useRouter()
    const pathname = usePathname()
    const { data: session } = useSession()
    const [verdict, setVerdict] = useState<Verdict>({ state: 'checking' })
    const [attempt, setAttempt] = useState(0)
    const [slow, setSlow] = useState(false)

    const check = useCallback(async () => {
        setVerdict({ state: 'checking' })
        setSlow(false)
        let answer: SessionAnswer
        try {
            answer = await getSession()
        } catch (error) {
            setVerdict({
                state: 'error',
                detail:
                    error instanceof Error
                        ? error.message
                        : 'the request failed',
            })
            return
        }
        if (
            answer.data?.session !== undefined &&
            answer.data.session !== null
        ) {
            // Signed in after all: the hook catches up on its next read.
            return
        }
        if (answer.error !== undefined && answer.error !== null) {
            const status = answer.error.status
            setVerdict({
                state: 'error',
                detail:
                    status === 429
                        ? 'The server is rate limiting session checks. Wait a moment and try again.'
                        : (answer.error.message ??
                          'The server could not answer'),
            })
            return
        }
        // The server answered, and the answer is "nobody is signed in".
        setVerdict({ state: 'out' })
    }, [])

    // The hook saying "no session" is not proof: on a hard load it reports null before its own
    // fetch lands. Only the direct answer above ends the visit.
    useEffect(() => {
        if (session !== null) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the session check is an external read that starts after mount
        void check()
    }, [session, check, attempt])

    useEffect(() => {
        if (session !== null) return
        const timer = setTimeout(() => {
            setSlow(true)
        }, PATIENCE_MS)
        return () => {
            clearTimeout(timer)
        }
    }, [session, attempt])

    useEffect(() => {
        if (verdict.state !== 'out') return
        router.replace(Signin(undefined, { next: pathname }))
    }, [verdict.state, router, pathname])

    if (session !== null) return <>{children}</>

    if (verdict.state === 'out') {
        return <BootScreen label="Redirecting to sign in" />
    }

    if (verdict.state === 'error' || slow) {
        return (
            <Centered>
                <div className="max-w-sm space-y-3 text-center">
                    <p className="text-foreground font-medium">
                        {verdict.state === 'error'
                            ? 'The session could not be checked'
                            : 'The session check is taking too long'}
                    </p>
                    <p className="text-muted-foreground text-sm">
                        {verdict.state === 'error'
                            ? verdict.detail
                            : 'The server has not answered yet. You are still signed in; try again.'}
                    </p>
                    <Button
                        onClick={() => {
                            setAttempt((value) => value + 1)
                        }}
                    >
                        Check again
                    </Button>
                </div>
            </Centered>
        )
    }

    return <BootScreen label="Checking your session" />
}

function Centered({ children }: { children: ReactNode }) {
    return (
        <div
            aria-busy={undefined}
            className="text-muted-foreground grid min-h-dvh place-items-center px-4 text-sm"
        >
            {children}
        </div>
    )
}
