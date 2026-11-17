import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

export const metadata = pageMetadata(
    'Certificates',
    'TLS certificates of your domains, their issuer and expiry'
)

export default function NetworkCertificatesLayout({
    children,
}: {
    children: ReactNode
}) {
    return children
}
