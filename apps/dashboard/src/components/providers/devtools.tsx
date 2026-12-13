'use client'

import { formDevtoolsPlugin } from '@tanstack/react-form-devtools'
import { hotkeysDevtoolsPlugin } from '@tanstack/react-hotkeys-devtools'
import { pacerDevtoolsPlugin } from '@tanstack/react-pacer-devtools'
import { tableDevtoolsPlugin } from '@tanstack/react-table-devtools'
import dynamic from 'next/dynamic'

import {
    chartsDevtoolsPlugin,
    highlightDevtoolsPlugin,
    queryDevtoolsPlugin,
    virtualDevtoolsPlugin,
} from './devtools-custom'

const TanStackDevtools = dynamic(
    () =>
        import('@tanstack/react-devtools').then(
            (module) => module.TanStackDevtools
        ),
    { ssr: false }
)

/**
 * One devtools host for the dashboard. Table, Form, Pacer and Hotkeys use their official
 * TanStack Devtools plugins; Query's cache panel is embedded as a plugin too, so it no longer
 * draws a second floating trigger. Charts, Virtual and Highlight have no official devtools
 * package, so their components publish a record to the design-system registry and three local
 * panels render it in the same shell (`devtools-custom.tsx`).
 *
 * The factories are created once at module scope so the plugin identity is stable across
 * renders. The whole component is a no-op in production builds.
 */
const PLUGINS = [
    tableDevtoolsPlugin(),
    formDevtoolsPlugin(),
    pacerDevtoolsPlugin(),
    hotkeysDevtoolsPlugin(),
    queryDevtoolsPlugin(),
    chartsDevtoolsPlugin(),
    virtualDevtoolsPlugin(),
    highlightDevtoolsPlugin(),
]

export function DashboardDevtools() {
    if (process.env.NODE_ENV === 'production') return null
    return <TanStackDevtools plugins={PLUGINS} />
}
