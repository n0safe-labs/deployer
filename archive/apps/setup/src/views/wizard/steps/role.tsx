'use client'

import { Crown, Layers, Server } from 'lucide-react'

import { Field, Heading, IconInput, ChoiceGroup } from '../ui'

import type { Draft, Policy } from '../machine'

interface Props {
    draft: Draft
    patch: (patch: Partial<Draft>) => void
    /** Joining an existing cluster, or founding a new one. */
    joining: boolean
}

export function RoleStep({ draft, patch, joining }: Props) {
    return (
        <div className="flex flex-col gap-6">
            <Heading
                eyebrow={joining ? 'Role' : 'Cluster'}
                title={joining ? 'Your role in the cluster' : 'How should this node run?'}
                description={
                    joining
                        ? 'This node joins the cluster your fleet already runs. It never starts one of its own.'
                        : 'This node starts the cluster. Choose whether it also runs your apps.'
                }
            />
            <ChoiceGroup<Policy>
                label="Node role"
                value={draft.policy}
                onChange={(policy) => {
                    patch({ policy })
                }}
                options={
                    joining
                        ? [
                              {
                                  value: 'worker',
                                  icon: Server,
                                  badge: 'Recommended',
                                  title: 'Worker',
                                  description:
                                      'Runs apps only. The usual way to add capacity to a running cluster.',
                              },
                              {
                                  value: 'auto',
                                  icon: Layers,
                                  title: 'Manager and worker',
                                  description:
                                      'Runs apps and shares cluster management. Good once the cluster has three or more nodes.',
                              },
                              {
                                  value: 'manager',
                                  icon: Crown,
                                  title: 'Dedicated manager',
                                  description:
                                      'Manages the cluster and runs no apps. For larger clusters with a dedicated controller.',
                              },
                          ]
                        : [
                              {
                                  value: 'auto',
                                  icon: Layers,
                                  badge: 'Recommended',
                                  title: 'Manager and worker',
                                  description:
                                      'Manages the cluster and also runs your apps. Right for one to three servers.',
                              },
                              {
                                  value: 'manager',
                                  icon: Crown,
                                  title: 'Dedicated manager',
                                  description:
                                      'Manages the cluster and runs no apps. Only useful once you add other nodes.',
                              },
                          ]
                }
            />
            {joining ? null : (
                <details className="border-border rounded-xl border">
                    <summary className="text-muted-foreground hover:text-foreground cursor-pointer list-none px-4 py-3 text-sm transition-colors [&::-webkit-details-marker]:hidden">
                        Advanced: advertise address
                    </summary>
                    <div className="border-border border-t p-4">
                        <Field
                            id="setup-advertise"
                            label="Advertise address"
                            hint="Only needed when this machine has several IP addresses. Leave empty to let Docker choose."
                        >
                            <IconInput
                                id="setup-advertise"
                                icon={Server}
                                hasHint
                                value={draft.advertiseAddr}
                                onChange={(event) => {
                                    patch({ advertiseAddr: event.target.value })
                                }}
                                placeholder="10.0.0.5:2377"
                                autoCapitalize="none"
                                spellCheck={false}
                            />
                        </Field>
                    </div>
                </details>
            )}
        </div>
    )
}
