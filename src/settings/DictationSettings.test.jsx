// @vitest-environment jsdom
import React from 'react'
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react'
import {afterEach, describe, expect, it, vi} from 'vitest'
import Settings from '../Settings'
import DictationSettings from './DictationSettings'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const makeSettings = (overrides = {}) => {
    let values = {enabled: true, microphoneId: '', model: 'standard', livePreview: true, hints: true}
    let highInstalled = false
    const settings = {
        load: vi.fn(async () => ({...values})),
        save: vi.fn(async (patch) => {
            values = {...values, ...patch}
            return {...values}
        }),
        microphones: vi.fn(async () => [{id: 'brio', label: 'Microphone (Logitech BRIO)'}, {id: 'usb', label: 'Microphone (USB Audio)'}]),
        models: vi.fn(async () => [
            {id: 'standard', name: 'Standard', description: 'Included with BlueSky.', installed: true},
            {id: 'high', name: 'Higher accuracy', description: 'Better with unusual words.', size: 264477561, installed: highInstalled},
        ]),
        download: vi.fn(async (id, onProgress) => {
            onProgress(0.25)
            highInstalled = true
        }),
        cancelDownload: vi.fn(),
        test: vi.fn(async () => ({text: 'testing one two three', seconds: 0.6, peak: 0.3})),
        privacy: 'Nowhere. Speech is turned into text on this computer.',
        note: 'The speech model understands English.',
        ...overrides,
    }
    return settings
}

const renderTab = async (settings = makeSettings(), onError = vi.fn()) => {
    render(<DictationSettings settings={settings} onError={onError}/>)
    await screen.findByRole('checkbox', {name: /^Dictation/})
    return {settings, onError}
}

describe('Dictation settings', () => {
    it('shows the saved settings, the microphones and where the voice goes', async () => {
        await renderTab()
        expect(screen.getByRole('checkbox', {name: /^Dictation/}).checked).toBe(true)
        const mic = screen.getByRole('combobox', {name: 'Microphone'})
        expect([...mic.options].map((o) => o.textContent)).toEqual(['System default', 'Microphone (Logitech BRIO)', 'Microphone (USB Audio)'])
        expect(screen.getByRole('radio', {name: 'Standard'}).checked).toBe(true)
        expect(screen.getByRole('radio', {name: 'Higher accuracy'}).disabled).toBe(true)
        expect(screen.getByText(/Nowhere\. Speech is turned into text on this computer\./)).toBeTruthy()
        expect(screen.getByText('The speech model understands English.')).toBeTruthy()
    })

    it('saves each change straight away', async () => {
        const {settings} = await renderTab()
        fireEvent.change(screen.getByRole('combobox', {name: 'Microphone'}), {target: {value: 'brio'}})
        fireEvent.click(screen.getByRole('checkbox', {name: /Show words as you speak/}))
        fireEvent.click(screen.getByRole('checkbox', {name: /recognise statistics terms/}))
        await waitFor(() => expect(settings.save).toHaveBeenCalledTimes(3))
        expect(settings.save.mock.calls.map((c) => c[0])).toEqual([{microphoneId: 'brio'}, {livePreview: false}, {hints: false}])

        fireEvent.click(screen.getByRole('checkbox', {name: /^Dictation/}))
        await waitFor(() => expect(settings.save).toHaveBeenLastCalledWith({enabled: false}))
        expect(screen.queryByRole('combobox', {name: 'Microphone'})).toBeNull()
    })

    it('downloads the higher-accuracy model and switches to it', async () => {
        let finish
        const settings = makeSettings()
        const models = settings.models
        settings.download = vi.fn((id, onProgress) => new Promise((resolve) => {
            onProgress(0.4)
            finish = resolve
        }))
        await renderTab(settings)
        fireEvent.click(screen.getByRole('button', {name: 'Download (264 MB)'}))
        expect(await screen.findByText('40%')).toBeTruthy()
        expect(screen.getByRole('progressbar', {name: 'Downloading Higher accuracy'})).toBeTruthy()

        settings.models = vi.fn(async () => (await models()).map((m) => ({...m, installed: true})))
        await act(async () => finish())
        await waitFor(() => expect(settings.save).toHaveBeenLastCalledWith({model: 'high'}))
        expect(screen.getByRole('radio', {name: 'Higher accuracy'}).checked).toBe(true)
        expect(screen.queryByRole('progressbar')).toBeNull()
    })

    it('reports a failed download, but not a cancelled one', async () => {
        const settings = makeSettings({download: vi.fn().mockRejectedValue(new Error('The download was interrupted.'))})
        const {onError} = await renderTab(settings)
        fireEvent.click(screen.getByRole('button', {name: /Download/}))
        await waitFor(() => expect(onError).toHaveBeenCalledWith('The download was interrupted.'))
        expect(screen.getByRole('button', {name: /Download/})).toBeTruthy()

        cleanup()
        const cancelled = makeSettings({download: vi.fn().mockRejectedValue(Object.assign(new Error('x'), {cancelled: true}))})
        const second = await renderTab(cancelled)
        fireEvent.click(screen.getByRole('button', {name: /Download/}))
        await waitFor(() => expect(screen.getByRole('button', {name: /Download/})).toBeTruthy())
        expect(second.onError).not.toHaveBeenCalled()
    })

    it('tests the microphone: what it heard, or that it heard nothing', async () => {
        let finish
        const settings = makeSettings({
            test: vi.fn(({onLevel}) => new Promise((resolve) => {
                onLevel(0.5)
                finish = resolve
            })),
        })
        await renderTab(settings)
        fireEvent.change(screen.getByRole('combobox', {name: 'Microphone'}), {target: {value: 'usb'}})
        fireEvent.click(screen.getByRole('button', {name: 'Test microphone'}))
        expect(await screen.findByText('Say a sentence now')).toBeTruthy()
        expect(settings.test).toHaveBeenCalledWith(expect.objectContaining({microphoneId: 'usb', model: 'standard', hints: true}))

        await act(async () => finish({text: 'testing one two three', seconds: 0.6, peak: 0.3}))
        expect(screen.getByText('Heard: “testing one two three” (in 0.6 s)')).toBeTruthy()

        fireEvent.click(screen.getByRole('button', {name: 'Test microphone'}))
        await act(async () => finish({text: '', seconds: 0.5, peak: 0.0004}))
        expect(screen.getByText(/BlueSky heard no sound from “Microphone \(USB Audio\)”/)).toBeTruthy()

        settings.test = vi.fn().mockRejectedValue(new Error('No microphone found.'))
        fireEvent.click(screen.getByRole('button', {name: 'Test microphone'}))
        expect(await screen.findByText('No microphone found.')).toBeTruthy()
    })
})

describe('Dictation settings: transcribe with an AI connection', () => {
    const openai = {id: 'c1', provider: 'openai', label: 'Work OpenAI', apiKey: 'sk-test'}
    const azure = {id: 'c2', provider: 'azure', label: 'Company Azure', resourceName: 'companyai'}
    const other = {id: 'c3', provider: 'unknown', label: 'Something else'}

    it('lists the connections that can transcribe and keeps this computer as the default', async () => {
        const settings = makeSettings({localLabel: 'This computer · built in, private'})
        render(<DictationSettings settings={settings} credentials={[openai, azure, other]} onError={vi.fn()}/>)
        const engine = await screen.findByRole('combobox', {name: 'Transcribe with'})
        expect([...engine.options].map((o) => o.textContent)).toEqual(['This computer · built in, private', 'Work OpenAI · OpenAI', 'Company Azure · Azure OpenAI'])
        expect(engine.value).toBe('local')
        expect(screen.getByRole('checkbox', {name: /Show words as you speak/})).toBeTruthy()
        expect(screen.getByText(/Nowhere\. Speech is turned into text on this computer/)).toBeTruthy()
    })

    it('OpenAI: real time or when you stop, with a model, and tests through the connection', async () => {
        const settings = makeSettings()
        render(<DictationSettings settings={settings} credentials={[openai]} onError={vi.fn()}/>)
        fireEvent.change(await screen.findByRole('combobox', {name: 'Transcribe with'}), {target: {value: 'c1'}})
        await waitFor(() => expect(settings.save).toHaveBeenCalledWith({engine: 'c1'}))
        expect(screen.getByRole('radio', {name: /As you speak/}).checked).toBe(true)
        expect(screen.getByRole('combobox', {name: 'Transcription model'}).value).toBe('gpt-live-transcribe')
        expect(screen.queryByRole('checkbox', {name: /Show words as you speak/})).toBeNull()
        expect(screen.getByText(/Recordings go to OpenAI only while the microphone is red, through the connection “Work OpenAI”/)).toBeTruthy()

        fireEvent.click(screen.getByRole('radio', {name: /When you stop/}))
        await waitFor(() => expect(settings.save).toHaveBeenLastCalledWith({providers: {c1: {mode: 'batch', model: '', deployment: ''}}}))
        expect(screen.getByRole('combobox', {name: 'Transcription model'}).value).toBe('gpt-4o-mini-transcribe')
        fireEvent.change(screen.getByRole('combobox', {name: 'Transcription model'}), {target: {value: 'gpt-4o-transcribe'}})
        await waitFor(() => expect(settings.save).toHaveBeenLastCalledWith({providers: {c1: {mode: 'batch', model: 'gpt-4o-transcribe', deployment: ''}}}))

        fireEvent.click(screen.getByRole('button', {name: 'Test microphone'}))
        await waitFor(() => expect(settings.test).toHaveBeenCalled())
        expect(settings.test.mock.calls[0][0].provider).toMatchObject({id: 'c1', mode: 'batch', model: 'gpt-4o-transcribe'})
    })

    it('Azure: needs a deployment name before Test can run', async () => {
        const settings = makeSettings()
        render(<DictationSettings settings={settings} credentials={[azure]} onError={vi.fn()}/>)
        fireEvent.change(await screen.findByRole('combobox', {name: 'Transcribe with'}), {target: {value: 'c2'}})
        expect(await screen.findByRole('textbox', {name: 'Transcription deployment name'})).toBeTruthy()
        expect(screen.queryByRole('radio', {name: /As you speak/})).toBeNull()
        fireEvent.click(screen.getByRole('button', {name: 'Test microphone'}))
        expect(await screen.findByText(/Enter the name of a transcription deployment/)).toBeTruthy()
        expect(settings.test).not.toHaveBeenCalled()
    })
})

describe('Dictation settings with one model', () => {
    it('offers no accuracy choice', async () => {
        const settings = makeSettings()
        delete settings.models
        await renderTab(settings)
        expect(screen.queryByText('Accuracy')).toBeNull()
        expect(screen.queryByRole('radio')).toBeNull()
        fireEvent.click(screen.getByRole('button', {name: 'Test microphone'}))
        await waitFor(() => expect(settings.test).toHaveBeenCalled())
    })
})

describe('Settings tabs', () => {
    const renderSettings = (dictation) => render(
        <Settings models={[]} credentials={[]} onSave={vi.fn()} onClose={() => {}} addModelFormVisible dictation={dictation}/>
    )

    it('has no tabs without dictation settings', () => {
        renderSettings({start: vi.fn()})
        expect(screen.queryByRole('tablist')).toBeNull()
        expect(screen.getByRole('heading', {name: 'AI models'})).toBeTruthy()
    })

    it('switches between AI models and Dictation, also with the arrow keys', async () => {
        renderSettings({start: vi.fn(), settings: makeSettings()})
        const models = screen.getByRole('tab', {name: 'AI models'})
        expect(models.getAttribute('aria-selected')).toBe('true')
        expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('bsky-ms-tab-models')

        fireEvent.click(screen.getByRole('tab', {name: 'Dictation'}))
        expect(screen.getByRole('heading', {name: 'Dictation'})).toBeTruthy()
        expect(await screen.findByRole('checkbox', {name: /^Dictation/})).toBeTruthy()
        expect(screen.getByText('Changes save automatically.')).toBeTruthy()

        fireEvent.keyDown(screen.getByRole('tab', {name: 'Dictation'}), {key: 'ArrowRight'})
        expect(screen.getByRole('heading', {name: 'AI models'})).toBeTruthy()
        expect(document.activeElement).toBe(screen.getByRole('tab', {name: 'AI models'}))
    })
})
