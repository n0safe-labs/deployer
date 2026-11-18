import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
/** The four record types the writer can create and edit (contract `cloudflareDnsRecordCreateInputSchema`). */
export const DNS_RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT'] as const
export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number]

export const Route = {
    name: 'AuthDashboardNetworkDns',
    params: z.object({}),
    search: z.object({
        tab: z.enum(['zones', 'providers']).default('zones'),
        /** DNS provider account whose zones to browse. */
        provider: z.string().default(''),
        /** Cloudflare zone id (resolved against the account's zone list). */
        zone: z.string().default(''),
        type: z.enum(['any', 'A', 'AAAA', 'CNAME', 'TXT']).default('any'),
        /** Exact record name the provider filters by. */
        q: z.string().default(''),
        page: z.number().int().min(1).default(1),
        /**
         * The selected record ids (`wave-3/17` `?sel=`). A selection, not a
         * filter: it survives reload and a copied link, and the read prunes ids
         * the current page no longer contains.
         */
        sel: z.array(z.string()).default([]),
    }),
}
