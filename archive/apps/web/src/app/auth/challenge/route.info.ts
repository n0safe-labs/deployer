import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthChallenge',
    params: z.object({}),
    search: z.object({
        /** Carried from the door so the operator resumes where they were. */
        returnTo: z.string().optional(),
        redirectTo: z.string().optional(),
    }),
}
