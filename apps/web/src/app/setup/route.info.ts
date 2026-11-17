import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'Setup',
    params: z.object({}),
    search: z.object({
        redirectTo: z.string().optional(),
        callbackUrl: z.string().optional(),
        meshSetupReturn: z.string().optional(),
        meshServer: z.string().optional(),
        /** The installer's claim token, adopted into `sessionStorage` on load. */
        claim: z.string().optional(),
    }),
}
