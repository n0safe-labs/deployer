'use client'

import type { Route } from 'next'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback } from 'react'

import { OVERVIEW_PAGE } from './pages/pages'

type UrlKey = 'section' | 'env' | 'view'

/**
 * The state of the settings screen, kept in the URL so it can be linked, survives a reload and
 * answers the back button:
 *
 *   ?section=  the page (a page id; an old section id still works, see `parsePage`)
 *   ?env=      the environment lens: production, other or name:<environment>
 *   ?view=     env for the By environment table; absent for the list
 *
 * Must render under a Suspense boundary (`SettingsEditor` provides one). Nothing is stored in the
 * browser: leaving the node leaves the lens.
 */
export function useSettingsUrl(): {
    section: string | null
    env: string | null
    view: string | null
    update: (patch: Partial<Record<UrlKey, string | null>>) => void
} {
    const router = useRouter()
    const pathname = usePathname()
    const params = useSearchParams()

    const update = useCallback(
        (patch: Partial<Record<UrlKey, string | null>>) => {
            const query = new URLSearchParams(params.toString())
            for (const [key, value] of Object.entries(patch)) {
                if (value === null) query.delete(key)
                else query.set(key, value)
            }
            const text = query.toString()
            // Runtime pathname from usePathname is an in-app route; query built dynamically, no builder covers arbitrary current pathname.
            router.replace(
                (text === '' ? pathname : `${pathname}?${text}`) as Route,
                {
                    scroll: false,
                }
            )
        },
        [params, pathname, router]
    )

    return {
        section: params.get('section'),
        env: params.get('env'),
        view: params.get('view'),
        update,
    }
}

/** The selected settings page as `?section=` (the overview has no param). */
export function useSettingsSection(): {
    section: string
    setSection: (next: string) => void
} {
    const { section, update } = useSettingsUrl()
    const setSection = useCallback(
        (next: string) => {
            update({ section: next === OVERVIEW_PAGE ? null : next })
        },
        [update]
    )
    return { section: section ?? OVERVIEW_PAGE, setSection }
}
