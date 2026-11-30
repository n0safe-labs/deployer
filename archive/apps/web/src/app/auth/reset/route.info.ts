import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthReset',
    params: z.object({}),
    search: z.object({
        /** The single-use token from the reset mail;
         *         * stripped after first read. */
        token: z.string().optional(),
    }),
}
