// @vitest-environment jsdom
import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import Chat, {DEFAULT_DISCLAIMER} from './Chat'

vi.mock('./Settings', () => ({default: () => null}))
vi.mock('./Conversations', () => ({default: () => null}))
vi.mock('./components/Message', () => ({
    default: ({message}) => <div data-testid={`message-${message.role}`}>{message.content || message.role}</div>
}))
vi.mock('./components/PendingAttachments', () => ({default: () => null}))
vi.mock('./attachmentFormatters', () => ({
    formatAttachment: (attachment) => attachment.data,
    getSystemMessage: () => '',
}))
vi.mock('./utils/modelConfig', () => ({
    getRuntimeModel: (model) => model,
    getSelectedModelId: (models, savedId) => models.find((model) => model.id === savedId)?.id || models[0]?.id || null,
    makeLegacyModelId: (model) => model?.name || 'legacy-model',
    migrateModelConfiguration: (models, credentials) => ({changed: false, models, credentials}),
}))
vi.mock('./utils/streamingHandlers/tooling', () => ({
    executeRegisteredToolCall: vi.fn(),
    getRegisteredModelTools: vi.fn(() => []),
    registerModelTool: vi.fn(() => () => {}),
}))

const makeModelStorage = (credentials = [{id: 'cred-1', label: 'Test credentials'}]) => ({
    getModels: vi.fn().mockResolvedValue([{id: 'model-1', name: 'Test model', credentialId: 'cred-1'}]),
    getSelectedModel: vi.fn().mockResolvedValue('model-1'),
    getCredentials: vi.fn().mockResolvedValue(credentials),
    saveSelectedModel: vi.fn().mockResolvedValue(undefined),
    saveModels: vi.fn().mockResolvedValue(undefined),
    saveCredentials: vi.fn().mockResolvedValue(undefined),
})

const setup = async (options = {}, handler = vi.fn().mockResolvedValue(undefined), credentials) => {
    const modelStorage = makeModelStorage(credentials)
    const view = render(
        <Chat
            modelStorage={modelStorage}
            conversationStorage={null}
            onConversationError={() => {}}
            options={{addModelsAllowed: true, ...options}}
            messageStreamingHandler={handler}
        />
    )
    await waitFor(() => expect(modelStorage.getModels).toHaveBeenCalled())
    await screen.findByRole('button', {name: /Model: Test model/})
    return {...view, handler, input: screen.getByRole('textbox', {name: 'Message'})}
}

beforeEach(() => {
    vi.restoreAllMocks()
    global.ResizeObserver = class {
        observe() {}
        disconnect() {}
    }
    Element.prototype.scrollTo = vi.fn()
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
        cb()
        return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
})

afterEach(() => cleanup())

describe('Chat panel: welcome screen', () => {
    it('shows the welcome instead of the greeting until the first message', async () => {
        const handler = vi.fn(async (_messages, onUpdate) => onUpdate('Hello back'))
        await setup({
            welcome: {title: 'Ask about your data', subtitle: 'I can run dialogs.', prompts: ['Summarise the dataset']},
        }, handler)
        expect(screen.getByRole('heading', {name: 'Ask about your data'})).toBeTruthy()
        expect(screen.getByText('I can run dialogs.')).toBeTruthy()
        expect(screen.queryByTestId('message-assistant')).toBeNull()

        fireEvent.change(screen.getByRole('textbox', {name: 'Message'}), {target: {value: 'Hi'}})
        fireEvent.click(screen.getByRole('button', {name: 'Send'}))

        await waitFor(() => expect(screen.queryByRole('heading', {name: 'Ask about your data'})).toBeNull())
        expect(screen.getByTestId('message-user').textContent).toBe('Hi')
    })

    it('puts a starter prompt in the message box without sending it', async () => {
        const {handler, input} = await setup({welcome: {prompts: ['Make a box plot', {text: 'Explain my output'}]}})
        fireEvent.click(screen.getByRole('button', {name: 'Explain my output'}))
        expect(input.value).toBe('Explain my output')
        expect(handler).not.toHaveBeenCalled()
        expect(screen.getByRole('heading', {name: 'How can I help?'})).toBeTruthy()
    })

    it('keeps the greeting bubble when the host turns the welcome off', async () => {
        await setup({welcome: false})
        expect(screen.queryByRole('heading', {name: 'How can I help?'})).toBeNull()
        expect(screen.getByTestId('message-assistant').textContent).toBe('Hi, how can I help you?')
    })
})

describe('Chat panel: header', () => {
    it('labels the guidance chip and shows the active count', async () => {
        const tier1PromptStorage = {
            getPrompts: vi.fn().mockResolvedValue({
                allowCustom: false,
                prompts: [
                    {id: 'p1', label: 'Plain language', promptText: 'Explain simply.', defaultSelected: true},
                    {id: 'p2', label: 'Show code', promptText: 'Show R code.'},
                ],
            }),
        }
        const modelStorage = makeModelStorage()
        render(
            <Chat
                modelStorage={modelStorage}
                conversationStorage={null}
                onConversationError={() => {}}
                options={{addModelsAllowed: true}}
                messageStreamingHandler={vi.fn()}
                tier1PromptStorage={tier1PromptStorage}
            />
        )
        const chip = await screen.findByRole('button', {name: 'Conversation guidance, 1 active'})
        expect(chip.className).toContain('is-active')
        expect(chip.textContent).toBe('Guidance· 1')
    })

    it('opens the model menu from one button showing the model name', async () => {
        await setup()
        const switcher = screen.getByRole('button', {name: 'Model: Test model. Change model'})
        expect(switcher.textContent).toBe('Test model')
        expect(screen.queryByTitle('Settings')).toBeNull()
    })
})

describe('Chat panel: composer', () => {
    it('shows the default accuracy note, the host text, or none', async () => {
        await setup()
        expect(screen.getByText(DEFAULT_DISCLAIMER)).toBeTruthy()
        cleanup()
        await setup({disclaimer: 'Check results.'})
        expect(screen.getByText('Check results.')).toBeTruthy()
        cleanup()
        const {container} = await setup({disclaimer: ''})
        expect(container.querySelector('.chat-disclaimer')).toBeNull()
    })

    it('enables Send only when there is text, and shows the new-line hint while typing', async () => {
        const {input} = await setup({inputPlaceholder: 'Ask BlueSky…'})
        expect(input.getAttribute('placeholder')).toBe('Ask BlueSky…')
        expect(screen.getByRole('button', {name: 'Send'}).disabled).toBe(true)
        fireEvent.change(input, {target: {value: 'Hello'}})
        expect(screen.getByRole('button', {name: 'Send'}).disabled).toBe(false)

        expect(screen.queryByText('Shift+Enter for a new line')).toBeNull()
        fireEvent.focus(input)
        expect(screen.getByText('Shift+Enter for a new line')).toBeTruthy()
        fireEvent.blur(input)
        expect(screen.queryByText('Shift+Enter for a new line')).toBeNull()
    })
})

describe('Chat panel: dictation', () => {
    const makeAdapter = () => {
        const adapter = {stop: vi.fn(), callbacks: null}
        adapter.start = vi.fn(async (callbacks) => {
            adapter.callbacks = callbacks
            return adapter.stop
        })
        return adapter
    }

    it('has no microphone without a host adapter, or when dictation is turned off', async () => {
        await setup()
        expect(screen.queryByRole('button', {name: /Dictat/})).toBeNull()
        cleanup()

        let hidden = true
        const adapter = {check: vi.fn(() => ({available: false, hidden})), start: vi.fn()}
        await setup({dictation: adapter})
        await waitFor(() => expect(adapter.check).toHaveBeenCalled())
        expect(screen.queryByRole('button', {name: /Dictat/})).toBeNull()
    })

    it('writes the transcript after the typed text and never sends it', async () => {
        const adapter = makeAdapter()
        const {input, handler} = await setup({dictation: adapter})
        fireEvent.change(input, {target: {value: 'Please'}})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalled())

        expect(screen.getByRole('button', {name: 'Stop dictation'}).getAttribute('aria-pressed')).toBe('true')
        expect(screen.getByRole('status').textContent).toMatch(/Listening/)

        act(() => adapter.callbacks.onText('run an'))
        act(() => adapter.callbacks.onText('run an ANOVA'))
        expect(input.value).toBe('Please run an ANOVA')

        fireEvent.click(screen.getByRole('button', {name: 'Stop dictation'}))
        expect(adapter.stop).toHaveBeenCalledTimes(1)
        expect(screen.getByRole('button', {name: 'Dictate'})).toBeTruthy()
        expect(handler).not.toHaveBeenCalled()

        // Late results from a stopped session are ignored.
        act(() => adapter.callbacks.onText('ignored'))
        expect(input.value).toBe('Please run an ANOVA')
    })

    it('stops on Esc in the message box and when listening ends by itself', async () => {
        const adapter = makeAdapter()
        const {input} = await setup({dictation: adapter})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(1))
        fireEvent.keyDown(input, {key: 'Escape'})
        expect(adapter.stop).toHaveBeenCalledTimes(1)

        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2))
        act(() => adapter.callbacks.onEnd())
        expect(screen.getByRole('button', {name: 'Dictate'})).toBeTruthy()
    })

    it('reports a failure and shows why dictation is unavailable', async () => {
        const failing = {start: vi.fn().mockRejectedValue(new Error('Microphone blocked'))}
        await setup({dictation: failing})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        expect(await screen.findByText('Dictation stopped: Microphone blocked')).toBeTruthy()
        cleanup()

        const offline = {check: () => ({available: false, reason: 'No microphone found'}), start: vi.fn()}
        await setup({dictation: offline})
        const button = await screen.findByRole('button', {name: 'Dictation unavailable: No microphone found'})
        expect(button.getAttribute('aria-disabled')).toBe('true')
        fireEvent.click(button)
        expect(offline.start).not.toHaveBeenCalled()
    })

    // Engines that turn the recording into text after it stops (on-device Whisper, provider APIs).
    const makeBatchAdapter = (extra = {}) => {
        const adapter = {callbacks: null, pending: null, ...extra}
        adapter.stop = vi.fn((options) => {
            if (options?.cancel) return undefined
            return new Promise((resolve, reject) => {
                adapter.pending = {resolve, reject}
            })
        })
        adapter.start = vi.fn(async (callbacks) => {
            adapter.callbacks = callbacks
            return adapter.stop
        })
        return adapter
    }

    it('shows Transcribing after the recording stops, then adds the text', async () => {
        const adapter = makeBatchAdapter({title: 'Dictate. Speech is turned into text on this computer.'})
        const {input, handler} = await setup({dictation: adapter})
        fireEvent.change(input, {target: {value: 'Please'}})
        const mic = screen.getByRole('button', {name: 'Dictate'})
        expect(mic.getAttribute('title')).toBe('Dictate. Speech is turned into text on this computer.')
        fireEvent.click(mic)
        await waitFor(() => expect(adapter.start).toHaveBeenCalled())
        expect(screen.getByRole('button', {name: 'Send'}).disabled).toBe(true)

        fireEvent.click(screen.getByRole('button', {name: 'Stop dictation'}))
        expect(screen.getByRole('status').textContent).toMatch(/Turning your speech into text/)
        expect(screen.getByRole('button', {name: 'Transcribing…'}).getAttribute('aria-disabled')).toBe('true')
        expect(input.getAttribute('placeholder')).toBe('Transcribing…')
        // Enter does not send while the words are still on their way.
        fireEvent.keyDown(input, {key: 'Enter'})
        expect(handler).not.toHaveBeenCalled()

        await act(async () => adapter.pending.resolve('run an ANOVA'))
        expect(input.value).toBe('Please run an ANOVA')
        expect(screen.getByRole('button', {name: 'Dictate'})).toBeTruthy()
        expect(screen.getByRole('button', {name: 'Send'}).disabled).toBe(false)
        expect(handler).not.toHaveBeenCalled()
    })

    it('shows a live preview while listening, then the final text', async () => {
        const adapter = makeBatchAdapter()
        const {input} = await setup({dictation: adapter})
        fireEvent.change(input, {target: {value: 'Please'}})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalled())

        act(() => adapter.callbacks.onText('run a cruscal'))
        expect(input.value).toBe('Please run a cruscal')
        expect(input.readOnly).toBe(true)
        expect(input.className).toMatch(/is-dictating/)

        fireEvent.click(screen.getByRole('button', {name: 'Stop dictation'}))
        expect(input.value).toBe('Please run a cruscal')
        expect(input.readOnly).toBe(true)
        await act(async () => adapter.pending.resolve('run a Kruskal-Wallis test'))
        expect(input.value).toBe('Please run a Kruskal-Wallis test')
        expect(input.readOnly).toBe(false)
        expect(input.className).not.toMatch(/is-dictating/)
    })

    it('drops the transcript when the user cancels', async () => {
        const adapter = makeBatchAdapter()
        const {input} = await setup({dictation: adapter})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalled())
        fireEvent.click(screen.getByRole('button', {name: 'Stop dictation'}))
        fireEvent.click(screen.getByRole('button', {name: 'Cancel'}))
        expect(adapter.stop).toHaveBeenLastCalledWith({cancel: true})
        expect(screen.getByRole('button', {name: 'Dictate'})).toBeTruthy()

        await act(async () => adapter.pending.resolve('too late'))
        expect(input.value).toBe('')
    })

    it('reports a transcription failure', async () => {
        const adapter = makeBatchAdapter()
        await setup({dictation: adapter})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalled())
        fireEvent.click(screen.getByRole('button', {name: 'Stop dictation'}))
        await act(async () => adapter.pending.reject(new Error('The speech model did not start.')))
        expect(screen.getByText('Dictation stopped: The speech model did not start.')).toBeTruthy()
        expect(screen.getByRole('button', {name: 'Dictate'})).toBeTruthy()
    })

    it('shows a timer, warns near the limit and stops there by itself', async () => {
        const adapter = makeBatchAdapter({maxSeconds: 60})
        await setup({dictation: adapter})
        vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'Date']})
        try {
            fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
            await waitFor(() => expect(adapter.start).toHaveBeenCalled())
            expect(screen.getByRole('status').textContent).toMatch(/0:00 \/ 1:00/)

            act(() => vi.advanceTimersByTime(12000))
            expect(screen.getByRole('status').textContent).toMatch(/Listening/)
            expect(screen.getByRole('status').textContent).toMatch(/0:12 \/ 1:00/)

            act(() => vi.advanceTimersByTime(23000))
            expect(screen.getByRole('status').textContent).toMatch(/Stopping in 0:25/)
            expect(adapter.stop).not.toHaveBeenCalled()

            act(() => vi.advanceTimersByTime(25500))
            expect(adapter.stop).toHaveBeenCalledTimes(1)
            expect(screen.getByRole('status').textContent).toMatch(/Turning your speech into text/)
        } finally {
            vi.useRealTimers()
        }
    })

    describe('through an AI connection', () => {
        const openai = {id: 'cred-1', provider: 'openai', label: 'Work OpenAI', apiKey: 'sk-test'}
        const withSettings = (values) => {
            const adapter = makeBatchAdapter()
            let stored = {...values}
            adapter.settings = {
                load: vi.fn(async () => ({...stored})),
                save: vi.fn(async (patch) => { stored = {...stored, ...patch}; return {...stored} }),
            }
            return adapter
        }

        it('asks once before any audio goes to the connection, then hands the recorder the provider', async () => {
            const adapter = withSettings({enabled: true, engine: 'cred-1', providers: {}, consent: {}})
            await setup({dictation: adapter}, undefined, [openai])
            const mic = await screen.findByRole('button', {name: 'Dictate'})
            await waitFor(() => expect(mic.getAttribute('title')).toBe('Dictate. Audio is sent to OpenAI to turn it into text.'))

            fireEvent.click(mic)
            expect(await screen.findByRole('dialog', {name: 'Turn on dictation with OpenAI?'})).toBeTruthy()
            expect(screen.getByText(/your recording is sent to OpenAI \(connection “Work OpenAI”\)/)).toBeTruthy()
            expect(adapter.start).not.toHaveBeenCalled()
            fireEvent.click(screen.getByRole('button', {name: 'Not now'}))
            expect(screen.queryByRole('dialog')).toBeNull()
            expect(adapter.start).not.toHaveBeenCalled()

            fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
            fireEvent.click(await screen.findByRole('button', {name: 'Turn on and start'}))
            await waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(1))
            expect(adapter.settings.save).toHaveBeenCalledWith({consent: {'cred-1': true}})
            expect(adapter.start.mock.calls[0][0].provider).toMatchObject({id: 'cred-1', name: 'OpenAI', mode: 'realtime', model: 'gpt-live-transcribe'})
            expect(typeof adapter.start.mock.calls[0][0].provider.stream).toBe('function')

            fireEvent.click(screen.getByRole('button', {name: 'Stop dictation'}))
            await act(async () => adapter.pending.resolve('hello'))
            // Agreed once: the next dictation starts straight away.
            fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
            await waitFor(() => expect(adapter.start).toHaveBeenCalledTimes(2))
            expect(screen.queryByRole('dialog')).toBeNull()
        })

        it('says why the microphone is unavailable when the connection is incomplete or gone', async () => {
            const azure = {id: 'cred-1', provider: 'azure', label: 'Company Azure', resourceName: 'co', clientId: 'x', tenantId: 'y'}
            await setup({dictation: withSettings({enabled: true, engine: 'cred-1'})}, undefined, [azure])
            expect(await screen.findByRole('button', {name: /Dictation unavailable: Enter the name of a transcription deployment/})).toBeTruthy()
            cleanup()

            await setup({dictation: withSettings({enabled: true, engine: 'gone'})}, undefined, [openai])
            expect(await screen.findByRole('button', {name: /Dictation unavailable: The connection chosen for dictation no longer exists/})).toBeTruthy()
        })
    })

    it('follows an engine that stops by itself', async () => {
        const adapter = makeBatchAdapter()
        const {input} = await setup({dictation: adapter})
        fireEvent.click(screen.getByRole('button', {name: 'Dictate'}))
        await waitFor(() => expect(adapter.start).toHaveBeenCalled())
        act(() => adapter.callbacks.onTranscribing())
        expect(screen.getByRole('status').textContent).toMatch(/Turning your speech into text/)
        act(() => {
            adapter.callbacks.onText('make a histogram')
            adapter.callbacks.onEnd()
        })
        expect(input.value).toBe('make a histogram')
        expect(screen.getByRole('button', {name: 'Dictate'})).toBeTruthy()
    })
})
