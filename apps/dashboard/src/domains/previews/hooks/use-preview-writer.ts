'use client'

import { useEffect, useRef, useState } from 'react'

import { errorMessage } from '@deployer/ui/dashboard'

import { hasValue, validateWrite } from '../../tree/settings-previews/settings'
import { removeSetting, setSetting } from '../../tree/core/state'

import type { SettingValue, TreeState } from '../../tree/core/types'

export interface PreviewWriteError {
    key: string
    message: string
}

export interface PreviewWriter {
    error: PreviewWriteError | null
    savedKey: string | null
    write: (
        key: string,
        value: SettingValue,
        label: string,
        extraProblem?: string | null
    ) => Promise<boolean>
    reset: (key: string, label: string) => Promise<void>
    clearError: () => void
}

const SAVED_MS = 1800

/**
 * The one write path for the preview settings.
 *
 * A policy field is not local state: it is a `group_settings` row resolved down the tree. The
 * writer checks `validateWrite` first (a locked ancestor, a choice outside the catalogue, a wrong
 * type) and surfaces the sentence instead of letting `setSetting` refuse silently. The actual
 * write goes through `tree.applyPersisted`, so "Saved" means the API accepted the row, not that
 * the browser changed its mind; a refused write keeps its dialog open with the server's reason.
 */
export function usePreviewWriter(
    state: TreeState,
    nodeId: string,
    apply: (
        change: (current: TreeState) => TreeState,
        label?: string
    ) => Promise<void>
): PreviewWriter {
    const [error, setError] = useState<PreviewWriteError | null>(null)
    const [savedKey, setSavedKey] = useState<string | null>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    useEffect(
        () => () => {
            clearTimeout(timer.current)
        },
        []
    )

    function markSaved(key: string) {
        setSavedKey(key)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => {
            setSavedKey(null)
        }, SAVED_MS)
    }

    async function write(
        key: string,
        value: SettingValue,
        label: string,
        extraProblem: string | null = null
    ): Promise<boolean> {
        if (extraProblem !== null) {
            setError({ key, message: extraProblem })
            return false
        }
        const problem = validateWrite(state, nodeId, key, value, null)
        if (problem !== null) {
            setError({ key, message: problem })
            return false
        }
        try {
            await apply(
                (current) => setSetting(current, nodeId, key, value),
                label
            )
            setError(null)
            markSaved(key)
            return true
        } catch (cause) {
            setError({ key, message: errorMessage(cause) })
            return false
        }
    }

    async function reset(key: string, label: string): Promise<void> {
        const own = state.settings.find(
            (entry) =>
                entry.nodeId === nodeId &&
                entry.key === key &&
                entry.envKind === null &&
                hasValue(entry)
        )
        if (own === undefined) return
        try {
            await apply((current) => removeSetting(current, nodeId, key), label)
            setError(null)
            markSaved(key)
        } catch (cause) {
            setError({ key, message: errorMessage(cause) })
        }
    }

    return {
        error,
        savedKey,
        write,
        reset,
        clearError: () => {
            setError(null)
        },
    }
}
