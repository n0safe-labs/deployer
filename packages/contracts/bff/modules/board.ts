import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * THE BOARD — the dashboard's home screen, in ONE round trip.
 *
 * ── WHY THE SERVER SPLITS "ROLLING OUT" FROM "JUST LEFT" ────────────────────
 * Whether a run is still moving is a fact about the deployment lifecycle, not
 * about how a screen draws it. Deciding it here means every client (the dashboard
 * today, a CLI or a phone tomorrow) agrees on what "in motion" is, and the
 * dashboard carries no status table that can drift from the runtime's states.
 *
 * ── WHY `notChecked` AND NOT A DEFAULT ──────────────────────────────────────
 * A list that could not be read and a list that is empty are different facts.
 * Each composed source that fails is NAMED here and its block is empty, so the
 * screen can say "not checked" instead of drawing a healthy-looking nothing.
 *
 * ── WHY `to` IS A ROUTE AND NOT A URL ───────────────────────────────────────
 * Each "needs you" row says where in the DASHBOARD resolving it starts. The BFF
 * owns that mapping, so a page that moves is one change here, not a hunt through
 * every client.
 */
export const releaseStatusSchema = z.enum([
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
    'success',
    'failed',
    'cancelled',
])

export const releaseSchema = z.object({
    id: z.string(),
    /** The container's name, or `run <id prefix>` when the run has none yet. */
    name: z.string(),
    environment: z.string(),
    status: releaseStatusSchema,
    createdAt: z.string(),
})
export type Release = z.output<typeof releaseSchema>

export const needsYouSchema = z.object({
    id: z.string(),
    title: z.string(),
    detail: z.string(),
    /** `blocking` stops work; `action` is something a person should do. */
    severity: z.enum(['blocking', 'action']),
    kind: z.enum([
        'approval',
        'admission',
        'deployment',
        'node',
        'edge',
        'mesh',
    ]),
    /** The approval request behind an `approval` row, so the row can open its decision sheet. */
    approvalId: z.string().nullable(),
    /** A dashboard route, e.g. `/fleet`. */
    to: z.string(),
    createdAt: z.string(),
    seenAt: z.string().nullable(),
})
export type NeedsYou = z.output<typeof needsYouSchema>

export const boardSchema = z.object({
    rollingOut: z.array(releaseSchema),
    recent: z.object({
        items: z.array(releaseSchema),
        /** Every release ever started (not only finished ones), for "8 of 41 releases". */
        total: z.number(),
    }),
    needsYou: z.array(needsYouSchema),
    /** Sources that did not answer: their blocks above are empty, not zero. */
    notChecked: z.array(z.enum(['releases', 'needsYou'])),
    generatedAt: z.string(),
})
export type Board = z.output<typeof boardSchema>

const boardOps = standard.zod(boardSchema, 'board')

export const boardGetContract = boardOps
    .list()
    .path('/board')
    .input(z.object({}).optional())
    .output(boardSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const boardContract = oc.router({
    get: boardGetContract,
})
