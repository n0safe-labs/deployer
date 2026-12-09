import { Building2 } from 'lucide-react'

/**
 * Which tenant the billing account belongs to. The console shows one
 * organization's money at a time, so the name is stated once in the page header
 * rather than repeated in every panel.
 */
export function TenantLine({ name }: { name: string | null }) {
    return (
        <span className="inline-flex items-center gap-1.5">
            <Building2 aria-hidden className="size-4" />
            {name ?? 'No active organization'}
        </span>
    )
}
