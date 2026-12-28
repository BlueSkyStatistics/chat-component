// @vitest-environment jsdom
import React from 'react'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import GuidancePicker from './GuidancePicker'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const prompts = [
    {id: 'p1', label: 'Cite sources', description: 'Name the R function used.', managed: true},
    {id: 'p2', label: 'Plain English', managed: false},
]

const renderPicker = (props = {}) => {
    const onClose = props.onClose || vi.fn()
    const onToggle = props.onToggle || vi.fn()
    render(<GuidancePicker prompts={prompts} allowCustom={false} selectedIds={new Set(['p1'])}
                           onToggle={onToggle} onClose={onClose} {...props}/>)
    return {onClose, onToggle}
}

describe('GuidancePicker', () => {
    it('is a labelled dialog listing playbooks with their selection', () => {
        renderPicker()
        expect(screen.getByRole('dialog', {name: 'Conversation guidance'})).toBeTruthy()
        expect(screen.getByRole('checkbox', {name: /Cite sources/}).checked).toBe(true)
        expect(screen.getByRole('checkbox', {name: /Plain English/}).checked).toBe(false)
        expect(screen.getByText('1 of 2 selected')).toBeTruthy()
    })

    it('toggles a playbook and closes on Done', () => {
        const {onToggle, onClose} = renderPicker()
        fireEvent.click(screen.getByRole('checkbox', {name: /Plain English/}))
        expect(onToggle).toHaveBeenCalledWith('p2')
        fireEvent.click(screen.getByRole('button', {name: 'Done'}))
        expect(onClose).toHaveBeenCalled()
    })

    it('explains organization management and the empty state', () => {
        renderPicker({prompts: [], selectedIds: new Set()})
        expect(screen.getByText('Ask your admin to add or update playbooks.')).toBeTruthy()
        expect(screen.getByText('No guidance playbooks are configured yet.')).toBeTruthy()
        expect(screen.queryByRole('button', {name: /Add your own playbook/})).toBeNull()
    })

    it('adds a custom playbook when allowed', async () => {
        const onAddCustomPrompt = vi.fn().mockResolvedValue(undefined)
        renderPicker({allowCustom: true, onAddCustomPrompt})
        expect(screen.queryByText('Ask your admin to add or update playbooks.')).toBeNull()
        fireEvent.click(screen.getByRole('button', {name: /Add your own playbook/}))
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Short answers'}})
        fireEvent.change(screen.getByLabelText('Guidance text'), {target: {value: 'Keep answers under 100 words.'}})
        fireEvent.click(screen.getByRole('button', {name: 'Add playbook'}))
        await waitFor(() => expect(onAddCustomPrompt).toHaveBeenCalledWith({label: 'Short answers', promptText: 'Keep answers under 100 words.'}))
    })

    it('closes on Escape', () => {
        const {onClose} = renderPicker()
        fireEvent.keyDown(document, {key: 'Escape'})
        expect(onClose).toHaveBeenCalled()
    })
})

describe('GuidancePicker editing', () => {
    const playbooks = [
        {id: 'p1', label: 'Cite sources', promptText: 'Name the R function.', managed: true},
        {id: 'p2', label: 'Plain English', promptText: 'Avoid jargon.', managed: false},
    ]

    it('edits the user\'s own playbook, never the organization\'s', async () => {
        const onUpdateCustomPrompt = vi.fn().mockResolvedValue(undefined)
        renderPicker({prompts: playbooks, allowCustom: true, onAddCustomPrompt: vi.fn(), onUpdateCustomPrompt})
        expect(screen.queryByRole('button', {name: 'Edit Cite sources'})).toBeNull()
        fireEvent.click(screen.getByRole('button', {name: 'Edit Plain English'}))
        expect(screen.getByLabelText('Guidance text').value).toBe('Avoid jargon.')
        fireEvent.change(screen.getByLabelText('Guidance text'), {target: {value: 'Avoid jargon; define any test you name.'}})
        fireEvent.click(screen.getByRole('button', {name: 'Save'}))
        await waitFor(() => expect(onUpdateCustomPrompt).toHaveBeenCalledWith('p2', {label: 'Plain English', promptText: 'Avoid jargon; define any test you name.'}))
    })

    it('has no edit buttons when the organization does not allow custom playbooks', () => {
        renderPicker({prompts: playbooks, allowCustom: false, onUpdateCustomPrompt: vi.fn()})
        expect(screen.queryByRole('button', {name: /^Edit /})).toBeNull()
    })

    it('asks once more before deleting a playbook', async () => {
        const onDeleteCustomPrompt = vi.fn().mockResolvedValue(undefined)
        renderPicker({prompts: playbooks, allowCustom: true, onAddCustomPrompt: vi.fn(), onUpdateCustomPrompt: vi.fn(), onDeleteCustomPrompt})
        fireEvent.click(screen.getByRole('button', {name: 'Edit Plain English'}))
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}))
        expect(onDeleteCustomPrompt).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', {name: 'Delete?'}))
        await waitFor(() => expect(onDeleteCustomPrompt).toHaveBeenCalledWith('p2'))
    })
})
