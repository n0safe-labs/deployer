'use client'

import { useEffect } from 'react'

/**
 * The gallery's light side needs a light page. `next-themes` puts `dark` on
 * `<html>`, so on a dark-preferring machine both columns would render dark.
 * Dropping the class once on mount gives the light column real light tokens,
 * while the dark column re-adds `.dark` locally — no palette copied into a
 * fixture that would then drift from `globals.css`.
 */
export function ForceLightTheme() {
    useEffect(() => {
        document.documentElement.classList.remove('dark')
    }, [])
    return null
}
