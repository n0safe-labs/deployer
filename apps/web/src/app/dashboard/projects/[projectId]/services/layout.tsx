import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives in the layout, not `page.tsx`: the page is a thin server loader
// around the client view, so the section owns its document metadata.
export const metadata = pageMetadata(
    'Services',
    'The services defined in this project'
)

export default function ProjectServicesLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
