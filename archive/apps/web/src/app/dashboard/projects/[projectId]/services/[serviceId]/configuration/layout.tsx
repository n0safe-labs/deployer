import { RequiresDesktop } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

/**
 * Service configuration is desktop-only (wave-4/39 §3.1).
 *
 * Runtime, build, variables and network are one merged draft: the values are
 * read as a config, edited across sections and written back whole, with a dirty
 * guard between the sections. A phone has no room to show the draft, no
 * keyboard that leaves the save bar visible, and a thumb that lands on the wrong
 * field is a wrong deploy — so the branch refuses instead of shrinking.
 */
export const metadata = pageMetadata(
    'Service configuration',
    'The service settings that need a desktop to change'
)

export default function ServiceConfigurationLayout({
    children,
}: {
    children: ReactNode
}) {
    return (
        <RequiresDesktop
            eyebrow="Service configuration"
            title="Configuration needs a desktop"
            reason="Runtime, build, variables and network settings are one merged draft saved as a whole. A phone cannot keep the draft and the save bar in view, so this page is not offered here."
        >
            {children}
        </RequiresDesktop>
    )
}
