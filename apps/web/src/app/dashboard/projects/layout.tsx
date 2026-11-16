import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// Title lives in the layout, not `page.tsx`: the page is a thin server loader
// around the client view, so the section owns its document metadata.
export const metadata = pageMetadata(
    'Projects',
    'Everything you deploy, grouped by project'
)

export default function ProjectsLayout({ children }: { children: ReactNode }) {
    return children
}
