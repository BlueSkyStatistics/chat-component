// @vitest-environment jsdom
import React from 'react'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import QuickPromptsMenu from './QuickPromptsMenu'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const prompts = [
    {id: 'q1', label: 'Check assumptions first', managed: false},
    {id: 'q2', label: 'Cite the R function used', managed: true},
]

const renderMenu = (props = {}) => {
    const onToggle = props.onToggle || vi.fn()
    render(<QuickPromptsMenu prompts={prompts} allowCustom selectedIds={new Set(['q1'])} onToggle={onToggle}
                             onAddCustomPrompt={vi.fn().mockResolvedValue(undefined)} {...props}/>)
    return {onToggle}
}

const open = () => fireEvent.click(screen.getByRole('button', {name: /Quick prompts/}))

describe('QuickPromptsMenu', () => {
    it('shows the selected count on its button and opens a labelled popup', () => {
        renderMenu()
        const trigger = screen.getByRole('button', {name: 'Quick prompts, 1 selected'})
        expect(trigger.getAttribute('aria-expanded')).toBe('false')
        expect(screen.queryByRole('dialog', {name: 'Quick prompts'})).toBeNull()
        open()
        expect(trigger.getAttribute('aria-expanded')).toBe('true')
        expect(screen.getByRole('dialog', {name: 'Quick prompts'})).toBeTruthy()
        expect(screen.getByText('Added to your next message only, then cleared.')).toBeTruthy()
    })

    it('ticks prompts from their rows and marks managed ones', () => {
        const {onToggle} = renderMenu()
        open()
        expect(screen.getByRole('checkbox', {name: /Check assumptions first/}).checked).toBe(true)
        fireEvent.click(screen.getByRole('checkbox', {name: /Cite the R function used/}))
        expect(onToggle).toHaveBeenCalledWith('q2')
        expect(screen.getByText('Managed by your organization')).toBeTruthy()
    })

    it('closes on Escape and on a click outside', () => {
        renderMenu()
        open()
        fireEvent.keyDown(document, {key: 'Escape'})
        expect(screen.queryByRole('dialog', {name: 'Quick prompts'})).toBeNull()
        open()
        fireEvent.mouseDown(document.body)
        expect(screen.queryByRole('dialog', {name: 'Quick prompts'})).toBeNull()
    })

    it('adds a prompt with visible labels; Add prompt waits for both fields', async () => {
        const onAddCustomPrompt = vi.fn().mockResolvedValue(undefined)
        renderMenu({onAddCustomPrompt})
        open()
        fireEvent.click(screen.getByRole('button', {name: /Add your own prompt/}))
        const add = screen.getByRole('button', {name: 'Add prompt'})
        expect(add.disabled).toBe(true)
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Short answers'}})
        expect(add.disabled).toBe(true)
        fireEvent.change(screen.getByLabelText('Prompt text'), {target: {value: 'Keep it under 100 words.'}})
        expect(add.disabled).toBe(false)
        fireEvent.click(add)
        await waitFor(() => expect(onAddCustomPrompt).toHaveBeenCalledWith({label: 'Short answers', promptText: 'Keep it under 100 words.'}))
        await waitFor(() => expect(screen.queryByLabelText('Prompt text')).toBeNull())
    })

    it('shows a save error and keeps the typed text', async () => {
        renderMenu({onAddCustomPrompt: vi.fn().mockRejectedValue(new Error('Prompt store is read-only.'))})
        open()
        fireEvent.click(screen.getByRole('button', {name: /Add your own prompt/}))
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Short answers'}})
        fireEvent.change(screen.getByLabelText('Prompt text'), {target: {value: 'Keep it short.'}})
        fireEvent.click(screen.getByRole('button', {name: 'Add prompt'}))
        expect((await screen.findByRole('alert')).textContent).toBe('Prompt store is read-only.')
        expect(screen.getByLabelText('Name').value).toBe('Short answers')
    })

    it('has no add button when the host turns custom prompts off', () => {
        renderMenu({allowCustom: false, prompts: []})
        open()
        expect(screen.getByText('No quick prompts are configured yet.')).toBeTruthy()
        expect(screen.queryByRole('button', {name: /Add your own prompt/})).toBeNull()
    })
})

describe('QuickPromptsMenu inside the composer form', () => {
    it('adds on Enter in the Name field without submitting the chat form', async () => {
        const onAddCustomPrompt = vi.fn().mockResolvedValue(undefined)
        const onChatSubmit = vi.fn((event) => event.preventDefault())
        const {container} = render(
            <form onSubmit={onChatSubmit}>
                <QuickPromptsMenu prompts={prompts} allowCustom selectedIds={new Set()} onToggle={vi.fn()}
                                  onAddCustomPrompt={onAddCustomPrompt}/>
            </form>
        )
        open()
        fireEvent.click(screen.getByRole('button', {name: /Add your own prompt/}))
        expect(container.querySelectorAll('form')).toHaveLength(1)
        fireEvent.change(screen.getByLabelText('Prompt text'), {target: {value: 'Keep it short.'}})
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Short answers'}})
        fireEvent.keyDown(screen.getByLabelText('Name'), {key: 'Enter'})
        await waitFor(() => expect(onAddCustomPrompt).toHaveBeenCalledWith({label: 'Short answers', promptText: 'Keep it short.'}))
        expect(onChatSubmit).not.toHaveBeenCalled()
    })
})

describe('QuickPromptsMenu editing and Done', () => {
    const editable = [
        {id: 'q1', label: 'Check assumptions first', promptText: 'Check the assumptions.', managed: false},
        {id: 'q2', label: 'Cite the R function used', promptText: 'Cite it.', managed: true},
    ]

    it('edits only the user\'s own prompts, filled in, and saves the change', async () => {
        const onUpdateCustomPrompt = vi.fn().mockResolvedValue(undefined)
        renderMenu({prompts: editable, onUpdateCustomPrompt})
        open()
        expect(screen.queryByRole('button', {name: 'Edit Cite the R function used'})).toBeNull()
        fireEvent.click(screen.getByRole('button', {name: 'Edit Check assumptions first'}))
        expect(screen.getByLabelText('Name').value).toBe('Check assumptions first')
        expect(screen.getByLabelText('Prompt text').value).toBe('Check the assumptions.')
        fireEvent.change(screen.getByLabelText('Prompt text'), {target: {value: 'Check normality and equal variance.'}})
        fireEvent.click(screen.getByRole('button', {name: 'Save'}))
        await waitFor(() => expect(onUpdateCustomPrompt).toHaveBeenCalledWith('q1', {label: 'Check assumptions first', promptText: 'Check normality and equal variance.'}))
        await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull())
    })

    it('has no edit buttons when the host gives no update handler', () => {
        renderMenu({prompts: editable})
        open()
        expect(screen.queryByRole('button', {name: /^Edit /})).toBeNull()
    })

    it('asks once more before deleting', async () => {
        const onDeleteCustomPrompt = vi.fn().mockResolvedValue(undefined)
        renderMenu({prompts: editable, onUpdateCustomPrompt: vi.fn(), onDeleteCustomPrompt})
        open()
        fireEvent.click(screen.getByRole('button', {name: 'Edit Check assumptions first'}))
        fireEvent.click(screen.getByRole('button', {name: 'Delete'}))
        expect(onDeleteCustomPrompt).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole('button', {name: 'Delete?'}))
        await waitFor(() => expect(onDeleteCustomPrompt).toHaveBeenCalledWith('q1'))
    })

    it('closes on Done and returns focus to its button', () => {
        renderMenu()
        open()
        fireEvent.click(screen.getByRole('button', {name: 'Done'}))
        expect(screen.queryByRole('dialog', {name: 'Quick prompts'})).toBeNull()
        expect(document.activeElement).toBe(screen.getByRole('button', {name: /Quick prompts/}))
    })
})
