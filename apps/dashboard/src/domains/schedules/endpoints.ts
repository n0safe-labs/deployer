'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat aliases for the procedures the schedules screens call: the
 * cross-service picker read (`services.catalog`, cross-domain) and the
 * nested `services.schedules.*` procedures under their actual op names.
 */
export const schedulesEndpoints = {
    catalog: orpc.services.catalog,
    list: orpc.services.schedules.list,
    runs: orpc.services.schedules.runs,
    run: orpc.services.schedules.run,
    runLogs: orpc.services.schedules.runLogs,
    validate: orpc.services.schedules.validate,
    pause: orpc.services.schedules.pause,
    resume: orpc.services.schedules.resume,
    create: orpc.services.schedules.create,
    update: orpc.services.schedules.update,
    remove: orpc.services.schedules.remove,
    runNow: orpc.services.schedules.runNow,
    executorStatus: orpc.scheduleExecutors.status,
    executorOperations: orpc.scheduleExecutors.operations,
    executorConfigure: orpc.scheduleExecutors.configure,
    executorUpdate: orpc.scheduleExecutors.update,
    executorSuspend: orpc.scheduleExecutors.suspend,
    executorResume: orpc.scheduleExecutors.resume,
    executorTrigger: orpc.scheduleExecutors.trigger,
    executorSync: orpc.scheduleExecutors.sync,
    executorDelete: orpc.scheduleExecutors.delete,
} as const

export type SchedulesEndpoints = typeof schedulesEndpoints
