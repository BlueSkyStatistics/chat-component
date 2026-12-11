// @vitest-environment jsdom
import React from 'react'
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import Settings from './Settings'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const renderSettings = (props = {}) => {
    const onSave = props.onSave || vi.fn().mockResolvedValue(undefined)
    const utils = render(
        <Settings
            models={[]}
            credentials={[]}
            onSave={onSave}
            onClose={() => {}}
            addModelFormVisible
            {...props}
        />
    )
    return {...utils, onSave}
}

const gateway = {id: 'credential-1', provider: 'manual', label: 'Local gateway', endpoint: 'https://example.test/chat'}

describe('Settings', () => {
    it('offers the three providers when nothing is connected', () => {
        renderSettings()
        expect(screen.getByText('Connect an AI provider to get started')).toBeTruthy()
        expect(screen.getByRole('button', {name: /Azure OpenAI/})).toBeTruthy()
        expect(screen.getByRole('button', {name: /^OpenAI/})).toBeTruthy()
        expect(screen.getByRole('button', {name: /Other, OpenAI-compatible/})).toBeTruthy()
    })

    it('adds a manual connection with a model typed by name', async () => {
        const {onSave} = renderSettings()
        fireEvent.click(screen.getByRole('button', {name: /Other, OpenAI-compatible/}))

        expect(screen.getByRole('heading', {name: 'Add connection: Other, OpenAI-compatible'})).toBeTruthy()
        fireEvent.click(screen.getByRole('button', {name: 'Continue'}))
        expect(screen.getByRole('alert').textContent).toBe('Enter the chat completions URL.')

        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Gateway'}})
        fireEvent.change(screen.getByLabelText('Chat completions URL'), {target: {value: 'https://example.test/chat'}})
        fireEvent.click(screen.getByRole('button', {name: 'Continue'}))

        expect(screen.getByText("This connection can't list its models. Add them by name below.")).toBeTruthy()
        expect(screen.getByRole('button', {name: 'Save without models'})).toBeTruthy()
        fireEvent.change(screen.getByLabelText('Model names'), {target: {value: 'alpha, beta'}})
        fireEvent.click(screen.getByRole('button', {name: 'Add'}))
        fireEvent.click(screen.getByRole('checkbox', {name: 'beta'}))
        fireEvent.click(screen.getByRole('button', {name: 'Add 1 model'}))

        await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
        const [savedModels, savedCredentials] = onSave.mock.calls[0]
        expect(savedCredentials).toHaveLength(1)
        expect(savedCredentials[0]).toMatchObject({provider: 'manual', label: 'Gateway', endpoint: 'https://example.test/chat'})
        expect(savedModels).toEqual([expect.objectContaining({name: 'alpha', credentialId: savedCredentials[0].id, external: false})])
        await waitFor(() => expect(screen.getByRole('heading', {name: 'AI models'})).toBeTruthy())
    })

    it('walks the provider step and back', () => {
        renderSettings({models: [{id: 'model-1', name: 'chat-model', credentialId: 'credential-1'}], credentials: [gateway]})
        fireEvent.click(screen.getByRole('button', {name: 'Add connection'}))
        expect(screen.getByRole('heading', {name: 'Add connection'})).toBeTruthy()
        expect(screen.getByRole('radio', {name: /Azure OpenAI/}).checked).toBe(true)

        fireEvent.click(screen.getByRole('radio', {name: /^OpenAI/}))
        fireEvent.click(screen.getByRole('button', {name: 'Continue'}))
        expect(screen.getByLabelText('API key')).toBeTruthy()
        fireEvent.click(screen.getByRole('button', {name: 'Continue'}))
        expect(screen.getByRole('alert').textContent).toBe('Enter your OpenAI API key.')

        fireEvent.click(screen.getByRole('button', {name: 'Back'}))
        expect(screen.getByRole('radio', {name: /^OpenAI/}).checked).toBe(true)
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}))
        expect(screen.getByRole('heading', {name: 'AI models'})).toBeTruthy()
    })

    it('shows every connection with its models and the model in use', () => {
        const onSelectModel = vi.fn()
        renderSettings({
            models: [
                {id: 'model-1', name: 'alpha', credentialId: 'credential-1'},
                {id: 'model-2', name: 'beta', credentialId: 'credential-2'},
            ],
            credentials: [gateway, {id: 'credential-2', provider: 'openai', apiKey: 'sk-test-3fA9'}],
            selectedModelId: 'model-2',
            onSelectModel,
        })

        const gatewayCard = screen.getByRole('region', {name: 'Local gateway'})
        expect(within(gatewayCard).getByText('alpha')).toBeTruthy()
        expect(within(gatewayCard).getByText('OpenAI-compatible · example.test')).toBeTruthy()
        const openaiCard = screen.getByRole('region', {name: 'OpenAI'})
        expect(within(openaiCard).getByText('In use')).toBeTruthy()
        expect(within(openaiCard).getByText('OpenAI · API key ending 3fA9')).toBeTruthy()

        const select = screen.getByLabelText('Model in use')
        expect(select.value).toBe('model-2')
        fireEvent.change(select, {target: {value: 'model-1'}})
        expect(onSelectModel).toHaveBeenCalledWith('model-1')
    })

    it('removes a model and a whole connection', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true)
        const models = [
            {id: 'model-1', name: 'alpha', credentialId: 'credential-1'},
            {id: 'model-2', name: 'beta', credentialId: 'credential-1'},
        ]
        const {onSave} = renderSettings({models, credentials: [gateway]})

        fireEvent.click(screen.getByRole('button', {name: 'Remove model alpha'}))
        await waitFor(() => expect(onSave).toHaveBeenCalledWith([models[1]], [gateway]))

        fireEvent.click(screen.getByRole('button', {name: 'Remove Local gateway'}))
        await waitFor(() => expect(onSave).toHaveBeenLastCalledWith([], []))
    })

    it('edits a connection without touching its models', async () => {
        const models = [{id: 'model-1', name: 'alpha', credentialId: 'credential-1'}]
        const {onSave} = renderSettings({models, credentials: [gateway]})

        fireEvent.click(screen.getByRole('button', {name: 'Edit Local gateway'}))
        expect(screen.getByRole('heading', {name: 'Edit Local gateway'})).toBeTruthy()
        expect(screen.queryByRole('list', {name: 'Steps'})).toBeNull()
        fireEvent.change(screen.getByLabelText('Name'), {target: {value: 'Renamed'}})
        fireEvent.click(screen.getByRole('button', {name: 'Save'}))

        await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
        expect(onSave.mock.calls[0][0]).toBe(models)
        expect(onSave.mock.calls[0][1][0]).toMatchObject({id: 'credential-1', label: 'Renamed'})
    })

    it('opens the models step with the current models ticked and keeps their ids', async () => {
        const models = [
            {id: 'model-1', name: 'alpha', credentialId: 'credential-1'},
            {id: 'model-2', name: 'beta', credentialId: 'credential-1'},
        ]
        const {onSave} = renderSettings({models, credentials: [gateway]})

        fireEvent.click(screen.getByRole('button', {name: 'Add models to Local gateway'}))
        expect(screen.getByRole('heading', {name: 'Models: Local gateway'})).toBeTruthy()
        expect(screen.getByRole('checkbox', {name: 'alpha'}).checked).toBe(true)
        expect(screen.getByRole('checkbox', {name: 'beta'}).checked).toBe(true)

        fireEvent.click(screen.getByRole('checkbox', {name: 'alpha'}))
        fireEvent.change(screen.getByLabelText('Model names'), {target: {value: 'gamma'}})
        fireEvent.keyDown(screen.getByLabelText('Model names'), {key: 'Enter'})
        fireEvent.click(screen.getByRole('button', {name: 'Save'}))

        await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
        const savedModels = onSave.mock.calls[0][0]
        expect(savedModels.map((model) => model.name)).toEqual(['beta', 'gamma'])
        expect(savedModels[0].id).toBe('model-2')
    })

    it('shows a save error inside the flow and stays there', async () => {
        const onSave = vi.fn().mockRejectedValue(new Error('Disk is full'))
        renderSettings({onSave, models: [{id: 'model-1', name: 'alpha', credentialId: 'credential-1'}], credentials: [gateway]})
        fireEvent.click(screen.getByRole('button', {name: 'Edit Local gateway'}))
        fireEvent.click(screen.getByRole('button', {name: 'Save'}))
        await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Disk is full'))
        expect(screen.getByRole('heading', {name: 'Edit Local gateway'})).toBeTruthy()
    })

    it('locks an organization connection inside a personal setup', () => {
        renderSettings({
            models: [
                {id: 'model-1', name: 'company-model', credentialId: 'credential-1'},
                {id: 'model-2', name: 'mine', credentialId: 'credential-2'},
            ],
            credentials: [
                {id: 'credential-1', provider: 'manual', label: 'Company AI', endpoint: 'https://private.example.test/chat', restricted: true},
                {id: 'credential-2', provider: 'manual', label: 'Mine', endpoint: 'https://mine.example.test/chat'},
            ],
        })

        expect(screen.getByRole('heading', {name: 'From your organization'})).toBeTruthy()
        expect(screen.getByRole('heading', {name: 'Your connections'})).toBeTruthy()
        const company = screen.getByRole('region', {name: 'Company AI'})
        expect(within(company).queryByText(/private\.example\.test/)).toBeNull()
        expect(within(company).queryByRole('button', {name: /Edit|Remove|Add models/})).toBeNull()
        expect(screen.getByRole('button', {name: 'Edit Mine'})).toBeTruthy()
    })

    it('explains a locked setup and offers no way to add or change connections', () => {
        renderSettings({
            addModelFormVisible: false,
            models: [{id: 'model-1', name: 'gpt-4o', credentialId: 'credential-1'}],
            credentials: [{id: 'credential-1', provider: 'azure', label: 'Contoso Azure AI', clientId: 'c', tenantId: 't', resourceName: 'contoso'}],
            selectedModelId: 'model-1',
        })

        expect(screen.getByText('Your organization manages AI models')).toBeTruthy()
        expect(screen.queryByRole('button', {name: 'Add connection'})).toBeNull()
        expect(screen.queryByRole('button', {name: /^Edit|^Remove|Add models/})).toBeNull()
        expect(screen.getByText('Azure OpenAI · uses your Microsoft work account')).toBeTruthy()
        expect(screen.getByRole('button', {name: 'Sign in'})).toBeTruthy()
        expect(screen.getByLabelText('Model in use').value).toBe('model-1')
    })

    it('says so when a locked setup has no models', () => {
        renderSettings({addModelFormVisible: false})
        expect(screen.getByText('Your organization has not provided any models yet. Contact your IT team.')).toBeTruthy()
        expect(screen.queryByText('Connect an AI provider to get started')).toBeNull()
    })

    it('lists models fetched by the organization under "Your organization"', () => {
        renderSettings({models: [{id: 'model-3', name: 'external-model', external: true}]})
        const card = screen.getByRole('region', {name: 'Your organization'})
        expect(within(card).getByText('external-model')).toBeTruthy()
        expect(within(card).queryByRole('button', {name: /Remove model/})).toBeNull()
    })

    it('closes on Escape and on Done', () => {
        const onClose = vi.fn()
        renderSettings({onClose})
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'})
        fireEvent.click(screen.getByRole('button', {name: 'Done'}))
        expect(onClose).toHaveBeenCalledTimes(2)
    })
})
