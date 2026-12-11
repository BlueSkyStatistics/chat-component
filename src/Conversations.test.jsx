// @vitest-environment jsdom
import React from 'react'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import Conversations from './Conversations'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const meta = {id: 'c1', title: 'hello', messageCount: 58, updatedAt: Date.UTC(2026, 11, 10), size: 216371}

const storageWith = (list = [meta]) => ({
    listConversations: vi.fn().mockResolvedValue(list),
    getConversation: vi.fn().mockResolvedValue({...meta, messages: []}),
    saveConversation: vi.fn().mockResolvedValue(undefined),
    deleteConversation: vi.fn().mockResolvedValue(undefined),
})

const renderConversations = (props = {}) => {
    const storage = props.conversationStorage || storageWith()
    const onClose = props.onClose || vi.fn()
    render(<Conversations conversationStorage={storage} activeConversationId="c1" onClose={onClose} {...props}/>)
    return {storage, onClose}
}

describe('Conversations', () => {
    it('is a labelled dialog that lists conversations with the active one marked', async () => {
        renderConversations()
        expect(screen.getByRole('dialog', {name: 'Conversations'})).toBeTruthy()
        const open = await screen.findByRole('button', {name: /^hello/})
        expect(open.getAttribute('aria-current')).toBe('true')
        expect(screen.getByText('Active')).toBeTruthy()
        expect(screen.getByText(/58 messages · updated .* · 211\.3 KiB/)).toBeTruthy()
    })

    it('opens a conversation from its row without closing', async () => {
        const onRestore = vi.fn().mockResolvedValue(undefined)
        const {onClose} = renderConversations({onRestore})
        fireEvent.click(await screen.findByRole('button', {name: /^hello/}))
        await waitFor(() => expect(onRestore).toHaveBeenCalledWith('c1'))
        expect(onClose).not.toHaveBeenCalled()
    })

    it('asks for a second click before deleting', async () => {
        const {storage} = renderConversations()
        fireEvent.click(await screen.findByRole('button', {name: 'Delete hello'}))
        expect(storage.deleteConversation).not.toHaveBeenCalled()
        expect(screen.getByText('Click again to delete')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', {name: 'Confirm delete hello'}))
        await waitFor(() => expect(storage.deleteConversation).toHaveBeenCalledWith('c1'))
    })

    it('Escape in the rename field cancels the rename but keeps the dialog open', async () => {
        const {onClose} = renderConversations()
        fireEvent.click(await screen.findByRole('button', {name: 'Rename hello'}))
        const field = screen.getByLabelText('Conversation name')
        fireEvent.keyDown(field, {key: 'Escape'})
        expect(screen.queryByLabelText('Conversation name')).toBeNull()
        expect(onClose).not.toHaveBeenCalled()
        fireEvent.keyDown(document, {key: 'Escape'})
        expect(onClose).toHaveBeenCalled()
    })

    it('saves a new name', async () => {
        const {storage} = renderConversations()
        fireEvent.click(await screen.findByRole('button', {name: 'Rename hello'}))
        fireEvent.change(screen.getByLabelText('Conversation name'), {target: {value: 'Regression notes'}})
        fireEvent.click(screen.getByRole('button', {name: 'Save'}))
        await waitFor(() => expect(storage.saveConversation).toHaveBeenCalledWith(expect.objectContaining({title: 'Regression notes'})))
    })

    it('says when there are no conversations and disables the export buttons', async () => {
        renderConversations({conversationStorage: storageWith([])})
        expect(await screen.findByText(/No saved conversations yet/)).toBeTruthy()
        expect(screen.getByRole('button', {name: 'Export all'}).disabled).toBe(true)
        expect(screen.getByRole('button', {name: 'Export all (HTML)'}).disabled).toBe(true)
    })
})
