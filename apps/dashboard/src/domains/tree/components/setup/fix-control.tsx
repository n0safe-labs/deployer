'use client'

import { TriangleAlert } from 'lucide-react'
import { useId, useState, type KeyboardEvent } from 'react'

import { Button, Checkbox, Select, TextInput } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { GroupsPath } from '@/routes'

import { groupById, pathOfGroup } from '../../core/path'
import { optionsOf } from '../../schema/availability'
import { specOf } from '../../schema/default-schema'
import { declareEnvironment, setSetting } from '../../core/state'
import { chooseProblem, USE_ROWS } from '../uses/uses-model'

import type { Fix, Requirement } from '../../overview/readiness'
import type { SchemaContext, SettingsSchema } from '../../schema/types'
import type { TreeState } from '../../core/types'

/** What an inline fix needs to read the tree and change it. */
export interface FixEnv {
    state: TreeState
    apply: (change: (current: TreeState) => TreeState, label?: string) => void
    context: SchemaContext
    schema: SettingsSchema
    /** The group the requirement is being fixed for (the fix itself may target a group above it). */
    groupId: string
}

const lower = (text: string): string =>
    text.charAt(0).toLowerCase() + text.slice(1)

/** Where a fix that cannot be done in place sends the person: the right tab or Settings section of the group. */
export function fixHref(
    state: TreeState,
    target: string,
    section: string | undefined
): string {
    const segments = pathOfGroup(state, target)
        .split('/')
        .filter((part) => part !== '')
    if (section === undefined) return GroupsPath({ path: segments })
    if (section === 'access' || section === 'environments')
        return GroupsPath({ path: segments }, { tab: section })
    return GroupsPath({ path: segments }, { tab: 'settings', section })
}

function Problem({ id, children }: { id: string; children: string }) {
    return (
        <p
            id={id}
            role="alert"
            className="text-fault flex items-start gap-1.5 text-sm"
        >
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>
                <span className="font-medium">Not saved. </span>
                {children}
            </span>
        </p>
    )
}

/** Enter inside the Add service sheet must not submit the sheet's own form. */
function onEnter(action: () => void) {
    return (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.stopPropagation()
        action()
    }
}

/** Where a value goes: the target group (everything below it) or only the group being set up. */
function ScopeToggle({
    env,
    target,
    only,
    onChange,
}: {
    env: FixEnv
    target: string
    only: boolean
    onChange: (next: boolean) => void
}) {
    if (target === env.groupId) return null
    const targetName = groupById(env.state, target)?.name ?? 'the company'
    const here = groupById(env.state, env.groupId)?.name ?? 'this group'
    return (
        <Checkbox
            checked={only}
            onCheckedChange={onChange}
            label={`Only for ${here}`}
            description={
                only
                    ? 'Other groups keep choosing for themselves.'
                    : `Used by ${targetName} and everything below it.`
            }
        />
    )
}

function SelectFix({
    fix,
    requirement,
    env,
}: {
    fix: Extract<Fix, { kind: 'choose-provider' | 'set-setting' }>
    requirement: Requirement
    env: FixEnv
}) {
    const spec = specOf(fix.settingKey, env.schema)
    const [only, setOnly] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const problemId = useId()
    if (spec === undefined) return null
    const node = only ? env.groupId : fix.target
    const options = optionsOf(spec, env.state, node, env.context).filter(
        (option) => !option.disabled
    )
    const purpose = USE_ROWS.find((row) => row.key === fix.settingKey)?.purpose

    const choose = (value: string) => {
        const found = chooseProblem(spec, value, env.state, node, env.context)
        if (found !== null) {
            setProblem(found)
            return
        }
        setProblem(null)
        const name =
            options.find((option) => option.value === value)?.label ?? value
        env.apply(
            (current) => setSetting(current, node, fix.settingKey, value),
            purpose === undefined
                ? `Set ${lower(spec.label)} to ${name}`
                : `Chose ${name} for ${purpose}`
        )
    }

    const only1 = options.length === 1 ? options[0] : undefined
    return (
        <div className="space-y-2">
            {only1 !== undefined ? (
                <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                        choose(only1.value)
                    }}
                >
                    Use {only1.label}
                    <span className="sr-only">
                        {' '}
                        as the {lower(requirement.label.replace(/^An? /, ''))}
                    </span>
                </Button>
            ) : (
                <Select
                    aria-label={requirement.label}
                    aria-describedby={problem === null ? undefined : problemId}
                    aria-invalid={problem === null ? undefined : true}
                    value={undefined}
                    placeholder={`Choose ${lower(requirement.label)}`}
                    options={options.map((option) => ({
                        value: option.value,
                        label: option.label,
                        ...(option.hint === undefined
                            ? {}
                            : { description: option.hint }),
                    }))}
                    onValueChange={choose}
                    className="w-full sm:w-64"
                />
            )}
            <ScopeToggle
                env={env}
                target={fix.target}
                only={only}
                onChange={setOnly}
            />
            {problem === null ? null : (
                <Problem id={problemId}>{problem}</Problem>
            )}
        </div>
    )
}

function TextFix({
    fix,
    requirement,
    env,
}: {
    fix: Extract<Fix, { kind: 'set-setting' }>
    requirement: Requirement
    env: FixEnv
}) {
    const spec = specOf(fix.settingKey, env.schema)
    const [text, setText] = useState('')
    const [only, setOnly] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const problemId = useId()
    if (spec?.control.type !== 'text') return null
    const node = only ? env.groupId : fix.target
    const placeholder = spec.control.placeholder

    const save = () => {
        const value = text.trim().toLowerCase()
        const found = chooseProblem(spec, value, env.state, node, env.context)
        if (found !== null) {
            setProblem(found)
            return
        }
        setProblem(null)
        env.apply(
            (current) => setSetting(current, node, fix.settingKey, value),
            `Set the ${lower(spec.label)} to ${value}`
        )
    }

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <TextInput
                    value={text}
                    mono
                    autoComplete="off"
                    aria-label={requirement.label}
                    aria-describedby={problem === null ? undefined : problemId}
                    aria-invalid={problem === null ? undefined : true}
                    placeholder={placeholder ?? ''}
                    className="w-full sm:w-56"
                    onChange={(event) => {
                        setText(event.target.value)
                        setProblem(null)
                    }}
                    onKeyDown={onEnter(save)}
                />
                <Button
                    size="sm"
                    variant="primary"
                    disabled={text.trim() === ''}
                    onClick={save}
                >
                    Set the {lower(spec.label)}
                </Button>
            </div>
            <ScopeToggle
                env={env}
                target={fix.target}
                only={only}
                onChange={setOnly}
            />
            {problem === null ? null : (
                <Problem id={problemId}>{problem}</Problem>
            )}
        </div>
    )
}

/**
 * The one inline control for an unmet requirement: a strict choice from what is connected and
 * allowed (written with `setSetting`, the same data as the Uses control), a checked text field for
 * a domain, a one-click environment, a link to connect something, or who to ask.
 */
export function FixControl({
    requirement,
    env,
}: {
    requirement: Requirement
    env: FixEnv
}) {
    const fix = requirement.fix
    if (requirement.state !== 'unmet' || fix === null) return null
    switch (fix.kind) {
        case 'choose-provider':
            return <SelectFix fix={fix} requirement={requirement} env={env} />
        case 'set-setting': {
            const spec = specOf(fix.settingKey, env.schema)
            if (spec?.control.type === 'text')
                return <TextFix fix={fix} requirement={requirement} env={env} />
            return <SelectFix fix={fix} requirement={requirement} env={env} />
        }
        case 'declare-environment':
            return (
                <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                        env.apply(
                            (current) =>
                                declareEnvironment(current, fix.target, {
                                    name: 'production',
                                    kind: 'production',
                                }),
                            'Declared the production environment'
                        )
                    }}
                >
                    Declare production
                </Button>
            )
        case 'connect-provider':
            return (
                <div className="space-y-1">
                    <Button size="sm" variant="primary" asChild>
                        <AppLink href={fix.href}>{fix.label}</AppLink>
                    </Button>
                    <p className="text-muted-foreground text-xs">
                        Come back here once it is connected. This list updates
                        by itself.
                    </p>
                </div>
            )
        case 'open':
            return (
                <Button size="sm" asChild>
                    <AppLink href={fixHref(env.state, fix.target, fix.section)}>
                        Open
                    </AppLink>
                </Button>
            )
        case 'ask':
            return (
                <p className="text-sm">
                    Ask {fix.who} to fix this. You cannot change it here.
                </p>
            )
    }
}
