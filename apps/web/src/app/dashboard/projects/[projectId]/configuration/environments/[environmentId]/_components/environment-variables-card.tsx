'use client'

import { Eye, EyeOff, Plus, Save, X, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { useUpdateEnvironmentVariables } from '@/domains/project/hooks'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import type { EnvironmentVariableEntry } from '@deployer/project-contracts'

interface Row {
    /** Stable React key; the variable key itself may be edited. */
    id: number
    key: string
    value: string
    isSecret: boolean
    /** An existing secret whose value the server never returned. */
    maskedSecret: boolean
}

/**
 * THE ENVIRONMENT LAYER (PROJ-024).
 *
 * Values here beat the project defaults and are beaten by the service's own
 * value. A secret is write-only: reads never return it, so leaving the field
 * empty keeps the stored value (`value: null` on write) instead of blanking it.
 */
export function EnvironmentVariablesCard({
    projectId,
    environmentId,
    variables,
}: {
    projectId: string
    environmentId: string
    variables: readonly EnvironmentVariableEntry[]
}) {
    const update = useUpdateEnvironmentVariables()
    const canWrite = useProjectCan(projectId, 'env.var:write')
    const [rows, setRows] = useState<Row[]>(() =>
        variables.map((variable, index) => ({
            id: index,
            key: variable.key,
            value: variable.isSecret ? '' : (variable.value ?? ''),
            isSecret: variable.isSecret,
            maskedSecret: variable.isSecret,
        }))
    )
    const [nextId, setNextId] = useState(variables.length)
    const [revealed, setRevealed] = useState<Set<number>>(new Set())

    const updateRow = (id: number, patch: Partial<Row>) => {
        setRows((current) =>
            current.map((row) => (row.id === id ? { ...row, ...patch } : row))
        )
    }

    const save = () => {
        const variablesToWrite = rows
            .map((row) => ({ ...row, key: row.key.trim() }))
            .filter((row) => row.key.length > 0)
        void update
            .mutateAsync({
                params: { id: projectId, environmentId },
                body: {
                    variables: variablesToWrite.map((row) => ({
                        key: row.key,
                        // A masked secret left blank keeps its stored value.
                        value:
                            row.maskedSecret && row.value === ''
                                ? null
                                : row.value,
                        isSecret: row.isSecret,
                    })),
                },
            })
            .then(() => {
                toast.success('Environment variables saved')
                setRows((current) =>
                    current.map((row) => ({
                        ...row,
                        maskedSecret: row.isSecret && row.value === '',
                    }))
                )
            })
            .catch((error: unknown) => {
                toast.error('Could not save the environment variables', {
                    description: isDefinedORPCError(error)
                        ? getErrorMessage(error, 'Unknown error')
                        : UNKNOWN_ORPC_ERROR_MESSAGE,
                })
            })
    }

    return (
        <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                    <KeyRound className="text-muted-foreground size-4" />
                    Environment variables
                </CardTitle>
                <CardDescription className="text-xs">
                    Values set here apply to this environment only. Precedence:
                    project default → dependency link →{' '}
                    <strong>this environment</strong> → service → preview.
                    Secrets are write-only: the API never returns their value.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
                {canWrite ? null : <ProjectViewerNote />}
                <fieldset disabled={!canWrite} className="space-y-3">
                    {rows.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No variables in this environment layer.
                        </p>
                    ) : null}
                    {rows.map((row) => {
                        const isRevealed = revealed.has(row.id)
                        return (
                            <div
                                key={row.id}
                                className="flex items-center gap-1.5"
                            >
                                <Input
                                    value={row.key}
                                    onChange={(event) => {
                                        updateRow(row.id, {
                                            key: event.target.value,
                                        })
                                    }}
                                    placeholder="DATABASE_URL"
                                    autoComplete="off"
                                    className="h-8 w-56 font-mono text-xs"
                                    aria-label="Variable key"
                                />
                                <Button
                                    type="button"
                                    size="sm"
                                    variant={
                                        row.isSecret ? 'default' : 'outline'
                                    }
                                    className="h-8 shrink-0 text-xs"
                                    onClick={() => {
                                        updateRow(row.id, {
                                            isSecret: !row.isSecret,
                                            maskedSecret: false,
                                        })
                                    }}
                                    title="Secret values are never returned by the API"
                                >
                                    secret
                                </Button>
                                <span className="text-muted-foreground">=</span>
                                <Input
                                    value={row.value}
                                    type={isRevealed ? 'text' : 'password'}
                                    onChange={(event) => {
                                        updateRow(row.id, {
                                            value: event.target.value,
                                            maskedSecret: false,
                                        })
                                    }}
                                    placeholder={
                                        row.maskedSecret
                                            ? '•••••• (unchanged)'
                                            : 'value'
                                    }
                                    autoComplete="off"
                                    spellCheck={false}
                                    className="h-8 flex-1 font-mono text-xs"
                                    aria-label={`Value for ${row.key || 'variable'}`}
                                />
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-7 shrink-0"
                                    onClick={() => {
                                        setRevealed((current) => {
                                            const nextSet = new Set(current)
                                            if (isRevealed)
                                                nextSet.delete(row.id)
                                            else nextSet.add(row.id)
                                            return nextSet
                                        })
                                    }}
                                    aria-label={
                                        isRevealed
                                            ? 'Hide value'
                                            : 'Reveal value'
                                    }
                                >
                                    {isRevealed ? (
                                        <EyeOff className="size-3.5" />
                                    ) : (
                                        <Eye className="size-3.5" />
                                    )}
                                </Button>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-7 shrink-0"
                                    onClick={() => {
                                        setRows((current) =>
                                            current.filter(
                                                (candidate) =>
                                                    candidate.id !== row.id
                                            )
                                        )
                                    }}
                                    aria-label="Remove variable"
                                >
                                    <X className="size-3.5" />
                                </Button>
                            </div>
                        )
                    })}
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 w-fit gap-1 text-xs"
                            onClick={() => {
                                setRows((current) => [
                                    ...current,
                                    {
                                        id: nextId,
                                        key: '',
                                        value: '',
                                        isSecret: false,
                                        maskedSecret: false,
                                    },
                                ])
                                setNextId((id) => id + 1)
                            }}
                        >
                            <Plus className="size-3" /> Add variable
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            className="h-7 w-fit gap-1 text-xs"
                            onClick={save}
                            disabled={!canWrite || update.isPending}
                        >
                            <Save className="size-3" />
                            {update.isPending ? 'Saving…' : 'Save'}
                        </Button>
                        <Badge variant="outline" className="text-[10px]">
                            {rows.filter((row) => row.isSecret).length} secret
                        </Badge>
                    </div>
                </fieldset>
            </CardContent>
        </Card>
    )
}
