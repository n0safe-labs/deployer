import type { ReactNode } from 'react'

/**
 * The public status page. `generateMetadata` lives on the page itself, because the
 * honest title comes from the published payload: a raw slug is not a page name, and
 * an unpublished address must not be advertised as one.
 */
export default function StatusLayout({ children }: { children: ReactNode }) {
    return children
}
