import { useEffect, useMemo, useState } from 'react'

import type { SetupVerificationTarget } from '@deployer/contracts-entities'

import { usePostSetupVerification } from '../core/hooks'
import {
    buildVerificationTasks,
    isVerified,
    probeFromBrowser,
    verificationFailed,
    type BrowserProbe,
} from './verification'

/**
 * How long the platform has to start answering before the check gives up.
 *
 * The ingress swap legitimately fails every probe for a while (the entry port changes owner, the
 * new ingress loads its routers, the API restarts behind it), so the first failure is never
 * final. 90 seconds covers a warm swap with margin; past it the wizard offers a retry rather than
 * a dead end.
 */
export const VERIFICATION_DEADLINE_MS = 90_000

/** Cadence of the browser's own probes. The server half is polled by `usePostSetupVerification`. */
const BROWSER_PROBE_INTERVAL_MS = 2_000

/**
 * Runs the final verification while mounted.
 *
 * MOUNT IT ONLY WHEN THE PIPELINE REPORTED DONE, and re-mount it (change its key) to retry: the
 * deadline starts at mount, which keeps a retry from inheriting a clock that already ran out.
 *
 * `passed` LATCHES: once every step passed it stays passed, so one transient blip in the polling
 * cannot take the Continue button away from an operator who is already clicking it.
 */
export function usePlatformVerification() {
    const query = usePostSetupVerification({ enabled: true })
    const verification = query.data ?? null
    const serverUnavailable = verification === null && query.error !== null

    const [startedAt] = useState(() => Date.now())
    const [now, setNow] = useState(() => Date.now())
    const [browser, setBrowser] = useState<
        Partial<Record<SetupVerificationTarget['id'], BrowserProbe>>
    >({})
    const [latched, setLatched] = useState(false)

    useEffect(() => {
        const timer = setInterval(() => {
            setNow(Date.now())
        }, 1_000)
        return () => {
            clearInterval(timer)
        }
    }, [])

    // The browser only probes what the SERVER says is routed: probing earlier would only record
    // "unreachable" for a hostname that has no router yet, which is the server's finding to report.
    const probeTargets = useMemo(
        () =>
            (verification?.targets ?? [])
                .filter(
                    (target) =>
                        target.expected &&
                        target.routed.ok &&
                        target.probeUrl !== null
                )
                .map((target) => ({
                    id: target.id,
                    url: target.probeUrl ?? '',
                })),
        [verification]
    )
    // A stable key, because `verification` is a NEW object on every poll and an effect keyed on it
    // would restart the probe loop every two seconds.
    const probeKey = JSON.stringify(probeTargets)
    useEffect(() => {
        const targets = JSON.parse(probeKey) as {
            id: SetupVerificationTarget['id']
            url: string
        }[]
        let cancelled = false
        // A target that answered is not probed again; a changed key starts over.
        const reached = new Set<string>()
        const run = async (): Promise<void> => {
            for (const target of targets) {
                if (reached.has(target.id)) continue
                const result = await probeFromBrowser(target.url)
                if (cancelled) return
                if (result.ok) reached.add(target.id)
                setBrowser((previous) => ({ ...previous, [target.id]: result }))
            }
        }
        void run()
        const timer = setInterval(() => {
            void run()
        }, BROWSER_PROBE_INTERVAL_MS)
        return () => {
            cancelled = true
            clearInterval(timer)
        }
    }, [probeKey])

    const expired = now - startedAt > VERIFICATION_DEADLINE_MS
    const tasks = buildVerificationTasks({
        verification,
        browserByTarget: browser,
        serverUnavailable,
        active: true,
        expired,
    })

    // Adjusted during render: React's documented pattern for state derived from data. An effect
    // would commit one frame of "not passed" before latching.
    const passedNow = isVerified(tasks)
    if (passedNow && !latched) setLatched(true)

    return {
        tasks,
        passed: latched || passedNow,
        failed: !latched && !passedNow && verificationFailed(tasks),
        /** Seconds left before a target that still fails is called a failure. */
        remainingSeconds: Math.max(
            0,
            Math.ceil((VERIFICATION_DEADLINE_MS - (now - startedAt)) / 1000)
        ),
    }
}
