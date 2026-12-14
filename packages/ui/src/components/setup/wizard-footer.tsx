'use client'

import { ArrowLeft, ArrowRight, Loader2, Rocket } from 'lucide-react'
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import { cn } from '@n0safe-labs/ui/lib/utils'

/**
 * The wizard's pinned action bar.
 *
 * WHY IT EXISTS: every step used to render its own Back / Continue row, so the
 * buttons sat wherever that step's content ended and jumped between screens.
 * Now the wizard owns ONE bar at the bottom of the card, and a step only says
 * what the bar should show:
 *
 *   <StepFooter
 *       back={{ onClick: onBack }}
 *       next={{ label: 'Continue', onClick: go, disabled: !valid }}
 *   />
 *
 * The bar is always in the same place; the label, the disabled state and the
 * spinner follow the step. Rendered outside the wizard (a step used on its own),
 * `StepFooter` draws the same bar inline, so a step never depends on the wizard
 * to have buttons.
 */

export interface FooterBack {
    label?: string
    onClick: () => void
}

export interface FooterNext {
    label: string
    /** `next` (arrow) for moving on, `start` (rocket) for the one irreversible action. */
    icon?: 'next' | 'start'
    onClick?: () => void
    /** Submit this form (by id) instead of calling `onClick`: the button lives outside the form. */
    form?: string
    disabled?: boolean
    loading?: boolean
    /** Why it is disabled, shown as a line above the buttons. */
    disabledReason?: string
}

export interface FooterConfig {
    /** Omitted on the first step: Back is still drawn (disabled) so Continue never moves. */
    back?: FooterBack | undefined
    next: FooterNext
}

interface FooterView {
    readonly owner: string
    readonly hasBack: boolean
    readonly backLabel: string
    readonly nextLabel: string
    readonly icon: 'next' | 'start'
    readonly form: string | undefined
    readonly disabled: boolean
    readonly loading: boolean
    readonly disabledReason: string | undefined
    readonly onBack: () => void
    readonly onNext: () => void
}

interface FooterContextValue {
    register: (view: FooterView) => void
    unregister: (owner: string) => void
}

const FooterContext = createContext<FooterContextValue | null>(null)

// A layout effect so the bar updates in the same frame as the step that owns
// it (no flash of an empty bar). It is not available on the server.
const useIsoLayoutEffect =
    typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Owned by the wizard: the current view and the context steps register into. */
export function useWizardFooter() {
    const [view, setView] = useState<FooterView | null>(null)
    const register = useCallback((next: FooterView) => {
        setView(next)
    }, [])
    // Only the step that registered may clear it: when one step replaces another
    // the new step registers BEFORE the old one cleans up, and must not be erased.
    const unregister = useCallback((owner: string) => {
        setView((current) => (current?.owner === owner ? null : current))
    }, [])
    const context = useMemo(
        () => ({ register, unregister }),
        [register, unregister]
    )
    return { view, context }
}

export const WizardFooterProvider = FooterContext.Provider

export function ActionBar({ view }: { view: FooterView }) {
    const NextIcon = view.icon === 'start' ? Rocket : ArrowRight
    const reason = view.disabled ? view.disabledReason : undefined
    return (
        <div className="flex flex-col gap-2">
            {/* ALWAYS in the layout, even when empty: the reason appears and
                disappears as the form changes, and the buttons must not move
                when it does. */}
            <p
                role="status"
                aria-live="polite"
                className={cn(
                    'min-h-4 text-xs leading-4',
                    reason ? 'text-muted-foreground' : 'invisible'
                )}
            >
                {reason ?? '\u00a0'}
            </p>
            <div className="flex items-center gap-3">
                <Button
                    type="button"
                    variant="ghost"
                    onClick={view.onBack}
                    disabled={!view.hasBack}
                    className="gap-2"
                >
                    <ArrowLeft
                        className="size-4 rtl:rotate-180"
                        aria-hidden="true"
                    />
                    {view.backLabel}
                </Button>
                <Button
                    type={view.form ? 'submit' : 'button'}
                    form={view.form}
                    size="lg"
                    onClick={view.form ? undefined : view.onNext}
                    disabled={view.disabled || view.loading}
                    aria-busy={view.loading || undefined}
                    className="min-w-0 flex-1 gap-2"
                >
                    {view.loading ? (
                        <Loader2
                            className="size-4 animate-spin"
                            aria-hidden="true"
                        />
                    ) : null}
                    {view.nextLabel}
                    {/* Only the arrow flips in RTL; Rocket (icon="start") points up in both directions. */}
                    {view.loading ? null : (
                        <NextIcon
                            className={cn(
                                'size-4',
                                view.icon !== 'start' && 'rtl:rotate-180'
                            )}
                            aria-hidden="true"
                        />
                    )}
                </Button>
            </div>
        </div>
    )
}

/** A bar with nothing to offer yet: keeps the footer's height so the card does not jump. */
export function EmptyActionBar() {
    return <div className="h-16" aria-hidden="true" />
}

export function StepFooter({ back, next }: FooterConfig) {
    const context = useContext(FooterContext)
    const owner = useId()

    // Callbacks change on every render of the step; the bar must not
    // re-register for that. It calls through this ref instead, and re-registers
    // only when something it DISPLAYS changes.
    const latest = useRef({ back, next })
    useEffect(() => {
        latest.current = { back, next }
    }, [back, next])

    const hasBack = back !== undefined
    const backLabel = back?.label ?? 'Back'
    const nextLabel = next.label
    const icon = next.icon ?? 'next'
    const form = next.form
    const disabled = next.disabled ?? false
    const loading = next.loading ?? false
    const disabledReason = next.disabledReason

    const view: FooterView = useMemo(
        () => ({
            owner,
            hasBack,
            backLabel,
            nextLabel,
            icon,
            form,
            disabled,
            loading,
            disabledReason,
            onBack: () => {
                latest.current.back?.onClick()
            },
            onNext: () => {
                latest.current.next.onClick?.()
            },
        }),
        [
            owner,
            hasBack,
            backLabel,
            nextLabel,
            icon,
            form,
            disabled,
            loading,
            disabledReason,
        ]
    )

    useIsoLayoutEffect(() => {
        if (!context) return undefined
        context.register(view)
        return () => {
            context.unregister(owner)
        }
    }, [context, view, owner])

    if (context) return null
    return (
        <div className="pt-2">
            <ActionBar view={view} />
        </div>
    )
}
