'use client'

import { useEffect, useState } from 'react'

/** Below this, authoring surfaces are refused (wave-4/39 §3.1). */
const DESKTOP_QUERY = '(min-width: 1024px)'

/**
 * `useDesktop()` — is this viewport an authoring one?
 *
 * The CSS refusal (`RequiresDesktop`) hides the editor; this hook is for the
 * cases CSS cannot settle because the control changes the *data* a component
 * passes down (a selection column that would otherwise render with no bulk bar
 * to act on it). It starts `false`, so the server and the small screen agree
 * for one frame and no authoring control is ever live on a phone; a desktop
 * flips it on before the first interaction.
 *
 * ponytail: one media query, no context provider. Add a provider only if a
 * subtree starts re-registering dozens of listeners.
 */
export function useDesktop(): boolean {
    const [desktop, setDesktop] = useState(false)

    useEffect(() => {
        const query = window.matchMedia(DESKTOP_QUERY)
        const sync = () => {
            setDesktop(query.matches)
        }
        sync()
        query.addEventListener('change', sync)
        return () => {
            query.removeEventListener('change', sync)
        }
    }, [])

    return desktop
}
