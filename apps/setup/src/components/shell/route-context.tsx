'use client'

import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react'

import type { StepId } from '@/lib/setup/machine/machine'

/**
 * The install's route, shared between the wizard (which owns the steps) and the shell (which draws
 * them on the sign).
 *
 * Two contexts on purpose. The wizard only WRITES the route, so it reads a setter that never changes
 * and does not re-render when the route does; the shell only READS it. One context holding both
 * would make the wizard re-render on every route update it caused itself.
 */
export interface Route {
    readonly steps: readonly StepId[]
    /** Index of the current step in `steps`. */
    readonly current: number
    /** Go back to a step already finished. */
    readonly onSelect: (step: StepId) => void
}

const RouteValue = createContext<Route | null>(null)
const RouteSetter = createContext<(route: Route | null) => void>(
    () => undefined
)

export function RouteProvider({ children }: { children: ReactNode }) {
    const [route, setRoute] = useState<Route | null>(null)
    return (
        <RouteSetter.Provider value={setRoute}>
            <RouteValue.Provider value={route}>{children}</RouteValue.Provider>
        </RouteSetter.Provider>
    )
}

/** What the sign draws, or `null` when no wizard is showing. */
export function useRoute(): Route | null {
    return useContext(RouteValue)
}

/**
 * Publish the wizard's route while it is mounted, and withdraw it when it goes away (so a later
 * screen, such as the install or the "done" page, does not show a stale list).
 */
export function usePublishRoute(
    steps: readonly StepId[],
    current: number,
    onSelect: (step: StepId) => void
): void {
    const set = useContext(RouteSetter)
    // The latest handler without re-publishing on every render of the caller.
    const select = useRef(onSelect)
    useEffect(() => {
        select.current = onSelect
    }, [onSelect])
    const signature = steps.join('>')

    const value = useMemo<Route>(
        () => ({
            steps,
            current,
            onSelect: (step) => {
                select.current(step)
            },
        }),
        // `signature` stands for `steps`: a new array with the same ids is the same route.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [signature, current]
    )

    useEffect(() => {
        set(value)
        return () => {
            set(null)
        }
    }, [set, value])
}
