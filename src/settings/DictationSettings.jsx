import React, {useEffect, useRef, useState} from 'react'

// The Dictation tab of the AI models dialog. The chat does no speech recognition itself: everything
// here comes from the host's dictation adapter (options.dictation.settings):
//
//   settings = {
//     load(): Promise<{enabled, microphoneId, model, livePreview, hints}>,
//     save(patch): Promise<same, after the change>,
//     microphones(): Promise<[{id, label}]>       id '' is the system default
//     models?(): Promise<[{id, name, description, size?, installed}]>   an Accuracy
//                                                 choice, shown when it lists more than one
//     download?(id, onProgress(fraction)): Promise  a model that isn't installed yet
//     cancelDownload?(id)
//     test({microphoneId, model, hints, onLevel(0..1)}): Promise<{text, seconds, peak}>
//                                                 records a few seconds and transcribes them
//     privacy?: string                            where the recording goes, for the user
//     note?: string                               e.g. which languages it understands
//   }
//
// Every change is saved straight away, like the rest of the dialog.

// Below this the microphone is as good as silent (the earlier Windows default-device trap).
export const SILENT_PEAK = 0.002

const formatSize = (bytes) => {
    if (!bytes) return ''
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`
}

function DictationSettings({settings, onError}) {
    const [values, setValues] = useState(null)
    const [microphones, setMicrophones] = useState([])
    const [models, setModels] = useState([])
    const [downloads, setDownloads] = useState({}) // id -> fraction, or 'error'
    const [test, setTest] = useState({status: 'idle'}) // idle | recording | done | error
    const [level, setLevel] = useState(0)
    const mounted = useRef(true)

    useEffect(() => {
        mounted.current = true
        Promise.all([settings.load(), settings.microphones(), settings.models ? settings.models() : []])
            .then(([loaded, mics, list]) => {
                if (!mounted.current) return
                setValues(loaded)
                setMicrophones(Array.isArray(mics) ? mics : [])
                setModels(Array.isArray(list) ? list : [])
            })
            .catch((error) => onError?.(error.message || 'Could not load dictation settings.'))
        return () => {
            mounted.current = false
        }
    }, [settings])

    const change = async (patch) => {
        setValues((previous) => ({...previous, ...patch}))
        try {
            const saved = await settings.save(patch)
            if (mounted.current && saved) setValues(saved)
        } catch (error) {
            onError?.(error.message || 'Could not save dictation settings.')
        }
    }

    const download = async (model) => {
        setDownloads((previous) => ({...previous, [model.id]: 0}))
        try {
            await settings.download(model.id, (fraction) => {
                if (mounted.current) setDownloads((previous) => ({...previous, [model.id]: fraction}))
            })
            if (!mounted.current) return
            setModels(await settings.models())
            setDownloads((previous) => ({...previous, [model.id]: undefined}))
            await change({model: model.id})
        } catch (error) {
            if (!mounted.current) return
            setDownloads((previous) => ({...previous, [model.id]: undefined}))
            if (!error?.cancelled) onError?.(error.message || 'The download failed.')
        }
    }

    const runTest = async () => {
        setTest({status: 'recording'})
        setLevel(0)
        try {
            const result = await settings.test({
                microphoneId: values.microphoneId,
                model: values.model,
                hints: values.hints,
                onLevel: (value) => mounted.current && setLevel(Math.max(0, Math.min(1, value))),
            })
            if (mounted.current) setTest({status: 'done', ...result})
        } catch (error) {
            if (mounted.current) setTest({status: 'error', message: error.message || 'The test failed.'})
        }
    }

    if (!values) {
        return <p className="bsky-ms-muted" role="status">Loading dictation settings…</p>
    }

    const silent = test.status === 'done' && typeof test.peak === 'number' && test.peak < SILENT_PEAK
    const micLabel = microphones.find((mic) => mic.id === values.microphoneId)?.label

    return (
        <div className="bsky-ms-stack">
            <label className="bsky-ms-check bsky-ms-switch-row">
                <span className="bsky-ms-option-text">
                    <span className="bsky-ms-strong">Dictation</span>
                    <span>Show a microphone in the chat to speak your message.</span>
                </span>
                <input type="checkbox" checked={!!values.enabled} onChange={(event) => change({enabled: event.target.checked})}/>
            </label>

            {values.enabled && (
                <>
                    <div className="bsky-ms-field">
                        <label htmlFor="bsky-ms-dictation-mic">Microphone</label>
                        <select
                            id="bsky-ms-dictation-mic"
                            className="bsky-ms-select"
                            value={values.microphoneId || ''}
                            onChange={(event) => change({microphoneId: event.target.value})}
                        >
                            <option value="">System default</option>
                            {microphones.filter((mic) => mic.id).map((mic, index) => (
                                <option key={mic.id} value={mic.id}>{mic.label || `Microphone ${index + 1}`}</option>
                            ))}
                            {values.microphoneId && !micLabel && (
                                <option value={values.microphoneId}>Saved microphone (not connected)</option>
                            )}
                        </select>
                        <span className="bsky-ms-help">If dictation hears nothing, choose another microphone and use Test.</span>
                    </div>

                    <div className="bsky-ms-field">
                        <div className="bsky-ms-test-row">
                            <button type="button" className="bsky-ms-btn" onClick={runTest} disabled={test.status === 'recording'}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v3"/></svg>
                                {test.status === 'recording' ? 'Listening…' : 'Test microphone'}
                            </button>
                            {test.status === 'recording' && (
                                <span className="bsky-ms-level" role="status">
                                    <span className="bsky-ms-level-track" aria-hidden="true">
                                        <span className="bsky-ms-level-fill" style={{width: `${Math.round(level * 100)}%`}}/>
                                    </span>
                                    <span>Say a sentence now</span>
                                </span>
                            )}
                        </div>
                        <div role="status" aria-live="polite">
                            {test.status === 'done' && silent && (
                                <div className="bsky-ms-alert bsky-ms-alert-error">
                                    BlueSky heard no sound from {micLabel ? `“${micLabel}”` : 'this microphone'}. Check it isn’t muted, or choose another microphone.
                                </div>
                            )}
                            {test.status === 'done' && !silent && (
                                <div className={`bsky-ms-alert ${test.text ? 'bsky-ms-alert-success' : 'bsky-ms-alert-error'}`}>
                                    {test.text
                                        ? <span>Heard: “{test.text}”{typeof test.seconds === 'number' ? ` (in ${test.seconds.toFixed(1)} s)` : ''}</span>
                                        : 'The microphone works, but no words were recognised. Try again a little closer to it.'}
                                </div>
                            )}
                            {test.status === 'error' && (
                                <div className="bsky-ms-alert bsky-ms-alert-error">{test.message}</div>
                            )}
                        </div>
                    </div>

                    {models.length > 1 && (
                        <fieldset className="bsky-ms-fieldset">
                            <legend>Accuracy</legend>
                            {models.map((model) => {
                                const progress = downloads[model.id]
                                const downloading = typeof progress === 'number'
                                const selected = values.model === model.id
                                return (
                                    <div key={model.id} className={`bsky-ms-option${selected ? ' bsky-ms-option-selected' : ''}`}>
                                        <input
                                            type="radio"
                                            name="bsky-ms-dictation-model"
                                            id={`bsky-ms-dictation-model-${model.id}`}
                                            checked={selected}
                                            disabled={!model.installed}
                                            onChange={() => change({model: model.id})}
                                        />
                                        <span className="bsky-ms-option-text">
                                            <label htmlFor={`bsky-ms-dictation-model-${model.id}`} className="bsky-ms-strong">{model.name}</label>
                                            <span>{model.description}</span>
                                            {!model.installed && !downloading && settings.download && (
                                                <span className="bsky-ms-inline">
                                                    <button type="button" className="bsky-ms-btn" onClick={() => download(model)}>
                                                        Download{model.size ? ` (${formatSize(model.size)})` : ''}
                                                    </button>
                                                </span>
                                            )}
                                            {downloading && (
                                                <span className="bsky-ms-download">
                                                    <progress
                                                        className="bsky-ms-progress"
                                                        max="1"
                                                        value={progress}
                                                        aria-label={`Downloading ${model.name}`}
                                                    />
                                                    <span role="status">{Math.round(progress * 100)}%</span>
                                                    {settings.cancelDownload && (
                                                        <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={() => settings.cancelDownload(model.id)}>Cancel</button>
                                                    )}
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                )
                            })}
                        </fieldset>
                    )}

                    <label className="bsky-ms-check bsky-ms-check-top">
                        <input type="checkbox" checked={!!values.livePreview} onChange={(event) => change({livePreview: event.target.checked})}/>
                        <span className="bsky-ms-option-text">
                            <span className="bsky-ms-strong">Show words as you speak</span>
                            <span>Uses more of the computer’s processor while you talk. Turn it off if the computer slows down; the words then appear when you stop.</span>
                        </span>
                    </label>

                    <label className="bsky-ms-check bsky-ms-check-top">
                        <input type="checkbox" checked={!!values.hints} onChange={(event) => change({hints: event.target.checked})}/>
                        <span className="bsky-ms-option-text">
                            <span className="bsky-ms-strong">Help it recognise statistics terms and my variable names</span>
                            <span>Uses the active dataset’s name, its variable names and common test names such as ANOVA or Kruskal-Wallis.</span>
                        </span>
                    </label>

                    {(settings.privacy || settings.note) && (
                        <div className="bsky-ms-banner bsky-ms-banner-info">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6l8-3z"/></svg>
                            <div>
                                {settings.privacy && <span><span className="bsky-ms-strong">Where your voice goes. </span>{settings.privacy}</span>}
                                {settings.note && <span>{settings.note}</span>}
                            </div>
                        </div>
                    )}

                </>
            )}
        </div>
    )
}

export default DictationSettings
