import { createContext, useContext, type ReactNode } from 'react'

import type { SetupRuntimeConfig } from '@/runtime-config'
import type {
    SetupSessionChannel,
    SetupSessionDraft,
    SetupSnapshot,
    SetupStreamEvent,
} from '@/transport/session-channel'

import type { ConnectionState } from './use-setup-session'

export interface SetupSessionContextValue {
    readonly channel: SetupSessionChannel
    readonly runtime: SetupRuntimeConfig
    readonly snapshot: SetupSnapshot | null
    readonly engineDraft: SetupSessionDraft | null
    readonly events: readonly SetupStreamEvent[]
    readonly loading: boolean
    readonly loadError: string | null
    readonly loadErrorCode: string | null
    readonly connection: ConnectionState
    readonly refresh: () => Promise<SetupSnapshot | null>
    readonly replaceSnapshot: (snapshot: SetupSnapshot) => void
    readonly restartStream: () => void
    readonly reconnect: () => void
}

const SetupSessionContext = createContext<SetupSessionContextValue | null>(null)

export function SetupSessionProvider({
    value,
    children,
}: {
    value: SetupSessionContextValue
    children: ReactNode
}) {
    return (
        <SetupSessionContext.Provider value={value}>
            {children}
        </SetupSessionContext.Provider>
    )
}

export function useSetupSessionContext(): SetupSessionContextValue {
    const value = useContext(SetupSessionContext)
    if (value === null) {
        throw new Error(
            'useSetupSessionContext must be used inside SetupSessionProvider'
        )
    }
    return value
}
