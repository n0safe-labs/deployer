import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import { dockerContainerTerminalCloseContract } from './close'
import { dockerContainerTerminalHistoryContract } from './history'
import { dockerContainerTerminalInputContract } from './input'
import { dockerContainerTerminalOpenContract } from './open'
import { dockerContainerTerminalResizeContract } from './resize'
import { dockerContainerTerminalSessionsContract } from './sessions'
import { dockerContainerTerminalStreamContract } from './stream'

export const dockerContainerTerminalContract = oc
    .meta(openapi({ tags: ['Docker Container Terminal'], prefix: '/terminal' }))
    .router({
        open: dockerContainerTerminalOpenContract,
        stream: dockerContainerTerminalStreamContract,
        sendInput: dockerContainerTerminalInputContract,
        close: dockerContainerTerminalCloseContract,
        resize: dockerContainerTerminalResizeContract,
        sessions: dockerContainerTerminalSessionsContract,
        history: dockerContainerTerminalHistoryContract,
    })

export {
    dockerContainerTerminalOpenContract,
    dockerContainerTerminalStreamContract,
    dockerContainerTerminalInputContract,
    dockerContainerTerminalCloseContract,
    dockerContainerTerminalResizeContract,
    dockerContainerTerminalSessionsContract,
    dockerContainerTerminalHistoryContract,
}
