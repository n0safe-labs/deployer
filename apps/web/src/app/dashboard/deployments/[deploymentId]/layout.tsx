import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

// A run's own name is only known after its read, which the client view does;
// the static title stays at the object kind rather than inventing an id here.
export const metadata = pageMetadata(
    'Run',
    'One deployment run: recorded phases, output and verification'
)

export default function DeploymentRunLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
