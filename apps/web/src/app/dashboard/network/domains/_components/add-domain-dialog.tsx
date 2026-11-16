'use client'

import { useState } from 'react'

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import {
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
} from '@n0safe-labs/ui/components/shadcn/tabs'

import { ManualDomainForm } from './manual-domain-form'
import { ProviderDomainForm } from './provider-domain-form'

import type { CreatedDomain } from './domain-types'

export function AddDomainDialog({
    open,
    projectId,
    projects,
    onOpenChange,
    onAdded,
}: {
    open: boolean
    projectId: string
    /** Supply for the cross-project inventory: the dialog then asks which project. */
    projects?: readonly { id: string; name: string }[]
    onOpenChange: (open: boolean) => void
    onAdded?: (created: CreatedDomain) => void
}) {
    const [tab, setTab] = useState('manual')
    const [target, setTarget] = useState(
        projectId !== '' ? projectId : (projects?.[0]?.id ?? '')
    )
    const done = (created?: CreatedDomain) => {
        if (created) onAdded?.(created)
        onOpenChange(false)
    }
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Add a domain</DialogTitle>
                    <DialogDescription>
                        A domain must be verified before it can serve traffic:
                        you prove you own it with a DNS record.
                    </DialogDescription>
                </DialogHeader>
                {projects && projects.length > 0 ? (
                    <div className="space-y-1.5">
                        <Label htmlFor="add-domain-project">Project</Label>
                        <Select value={target} onValueChange={setTarget}>
                            <SelectTrigger id="add-domain-project">
                                <SelectValue placeholder="Choose a project" />
                            </SelectTrigger>
                            <SelectContent>
                                {projects.map((project) => (
                                    <SelectItem
                                        key={project.id}
                                        value={project.id}
                                    >
                                        {project.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                ) : null}
                <Tabs value={tab} onValueChange={setTab}>
                    <TabsList className="grid w-full grid-cols-2">
                        <TabsTrigger value="manual">
                            I create the record
                        </TabsTrigger>
                        <TabsTrigger value="provider">
                            Via a DNS provider
                        </TabsTrigger>
                    </TabsList>
                    <TabsContent value="manual">
                        <ManualDomainForm
                            key={target}
                            projectId={target}
                            onDone={done}
                        />
                    </TabsContent>
                    <TabsContent value="provider">
                        <ProviderDomainForm
                            key={target}
                            projectId={target}
                            onDone={done}
                        />
                    </TabsContent>
                </Tabs>
            </DialogContent>
        </Dialog>
    )
}
