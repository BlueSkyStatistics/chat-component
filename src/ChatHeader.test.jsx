// @vitest-environment jsdom
import React from 'react'
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import Chat from './Chat'

vi.mock('./Settings', () => ({default: () => null}))
vi.mock('./Conversations', () => ({default: () => null}))
vi.mock('./components/Message', () => ({
    default: ({message}) => <div data-testid={`message-${message.role}`}>{message.content || message.role}</div>
}))
vi.mock('./components/PendingAttachments', () => ({default: () => null}))
vi.mock('./utils/streamingHandlers/tooling', () => ({
    executeRegisteredToolCall: vi.fn(),
    getRegisteredModelTools: vi.fn(() => []),
    registerModelTool: vi.fn(() => () => {}),
}))

const modelStorage = () => ({
    getModels: vi.fn().mockResolvedValue([{id: 'model-1', name: 'Test model', credentialId: 'cred-1'}]),
    getSelectedModel: vi.fn().mockResolvedValue('model-1'),
    getCredentials: vi.fn().mockResolvedValue([{id: 'cred-1', label: 'Test credentials'}]),
    saveSelectedModel: vi.fn().mockResolvedValue(undefined),
    saveModels: vi.fn().mockResolvedValue(undefined),
    saveCredentials: vi.fn().mockResolvedValue(undefined),
})

const saved = {
    id: 'c1',
    title: 'plot a histogram of mpg',
    createdAt: 1,
    updatedAt: 2,
    messages: [{id: 'm1', role: 'user', content: 'plot a histogram of mpg'}],
    version: 1,
}

const conversationStorage = (active = saved) => ({
    getActiveConversationId: vi.fn().mockResolvedValue(active?.id ?? null),
    getConversation: vi.fn().mockResolvedValue(active),
    saveConversation: vi.fn().mockResolvedValue(undefined),
    setActiveConversationId: vi.fn().mockResolvedValue(undefined),
    listConversations: vi.fn().mockResolvedValue(active ? [active] : []),
    deleteConversation: vi.fn().mockResolvedValue(undefined),
})

const renderChat = (storage) => render(
    <Chat
        modelStorage={modelStorage()}
        conversationStorage={storage}
        onConversationError={() => {}}
        options={{addModelsAllowed: true}}
        messageStreamingHandler={vi.fn()}
    />
)

beforeEach(() => {
    global.ResizeObserver = class {
        observe() {}
        disconnect() {}
    }
    Element.prototype.scrollTo = vi.fn()
})

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

describe('Chat header', () => {
    it('shows the conversation name in a tab, with Conversations and New conversation buttons', async () => {
        const {container} = renderChat(conversationStorage())
        expect(await screen.findByText('plot a histogram of mpg', {selector: '.chat-conversation-title'})).toBeTruthy()
        expect(screen.getByRole('button', {name: 'Conversations'})).toBeTruthy()
        expect(screen.getByRole('button', {name: 'New conversation'})).toBeTruthy()
        expect(container.querySelector('.chat-messages-shell.has-tab')).toBeTruthy()
    })

    it('names a fresh conversation "New conversation" and offers no rename yet', async () => {
        renderChat(conversationStorage(null))
        expect(await screen.findByText('New conversation', {selector: '.chat-conversation-title'})).toBeTruthy()
        expect(screen.queryByRole('button', {name: 'Rename conversation'})).toBeNull()
    })

    it('renames the conversation from the tab and saves it', async () => {
        const storage = conversationStorage()
        renderChat(storage)
        fireEvent.click(await screen.findByRole('button', {name: 'Rename conversation'}))
        const field = screen.getByRole('textbox', {name: 'Conversation name'})
        fireEvent.change(field, {target: {value: 'MPG histogram'}})
        fireEvent.keyDown(field, {key: 'Enter'})
        expect(await screen.findByText('MPG histogram', {selector: '.chat-conversation-title'})).toBeTruthy()
        await waitFor(() => expect(storage.saveConversation).toHaveBeenCalledWith(expect.objectContaining({id: 'c1', title: 'MPG histogram'})))
    })

    it('Escape leaves the name as it was', async () => {
        const storage = conversationStorage()
        renderChat(storage)
        fireEvent.click(await screen.findByRole('button', {name: 'Rename conversation'}))
        const field = screen.getByRole('textbox', {name: 'Conversation name'})
        fireEvent.change(field, {target: {value: 'Something else'}})
        fireEvent.keyDown(field, {key: 'Escape'})
        fireEvent.blur(field)
        expect(screen.getByText('plot a histogram of mpg', {selector: '.chat-conversation-title'})).toBeTruthy()
        expect(storage.saveConversation).not.toHaveBeenCalledWith(expect.objectContaining({title: 'Something else'}))
    })

    it('has no tab without conversation storage, only a Clear conversation button', async () => {
        const {container} = renderChat(null)
        expect(await screen.findByRole('button', {name: 'Clear conversation'})).toBeTruthy()
        expect(container.querySelector('.chat-conversation-tab')).toBeNull()
        expect(screen.queryByRole('button', {name: 'Conversations'})).toBeNull()
    })
})
