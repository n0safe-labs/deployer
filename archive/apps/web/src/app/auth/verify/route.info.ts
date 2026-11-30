import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthVerifyEmail',
    params: z.object({}),
    search: z.object({
        /** The single-use token from the verification mail;
         *         * stripped after read. */
        token: z.string().optional(),
        /** Where the operator was going before they confirmed the address. */
        returnTo: z.string().optional(),
        redirectTo: z.string().optional(),
    }),
}
