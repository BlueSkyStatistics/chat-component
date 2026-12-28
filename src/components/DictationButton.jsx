import {useCallback, useEffect, useRef, useState} from 'react'
import {configProblem, createDictationProvider, providerName, connectionLabel} from '../dictation/providerTranscription'

// Microphone button for dictating a message. The chat does no speech
// recognition itself: the host passes an adapter as options.dictation, and
// the button is not shown without one.
//
//   options.dictation = {
//     // Optional. Whether dictation can be used now. Returns (or resolves to)
//     // {available: boolean, reason?: string, hidden?: boolean}; reason is
//     // shown as the tooltip of the disabled button, hidden (dictation turned
//     // off) hides it. Called when the chat mounts and when its settings close.
//     check() {},
//     // Optional. Tooltip of the microphone, e.g. where speech is turned
//     // into text. Default 'Dictate'.
//     title: '',
//     // Optional. A Dictation tab in the AI models dialog: see
//     // settings/DictationSettings.jsx.
//     settings: {},
//     // Optional. Longest recording in seconds: the chat shows a timer,
//     // warns 30 seconds before, and stops by itself at the limit.
//     maxSeconds: 300,
//     // Starts listening. Returns (or resolves to) a function that stops
//     // listening. Two kinds of engine are supported:
//     //  - Live: call onText(text) with the whole transcript so far each
//     //    time it changes, and onEnd() when listening stops by itself.
//     //  - After stopping: the stop function returns a Promise for the
//     //    transcript (a string). While it is pending the chat shows
//     //    Transcribing. If the engine stops by itself, call onTranscribing()
//     //    and then onText(text) and onEnd(), or onError(error).
//  - Both: an after-stopping engine may also call onText while listening
//    with a preview; the box shows it read-only and lighter until the
//    final text from the stop function replaces it.
//     // The stop function is called with {cancel: true} when the user
//     // cancels: drop the recording and any transcript still to come.
//     // Call onError(error) when anything fails.
//     // provider: set when the user chose one of their AI connections for
//     // dictation (settings engine): record as usual, then hand the audio to
//     // provider.transcribe(wav) after stopping, or to provider.stream() while
//     // recording (provider.mode 'realtime'); see dictation/providerTranscription.js.
//     start({onText, onEnd, onError, onTranscribing, provider}) {},
//   }
//
// Settings values the chat reads (settings.load()): engine ('local' or a
// connection's credential id), providers ({[credentialId]: {mode, model,
// deployment}}) and consent ({[credentialId]: true} once the user agreed to
// send audio there). The host stores them like the rest.
//
// Dictated text goes into the message box after what was already typed. It
// is never sent automatically: speech recognition often gets terms wrong, so
// the user reads it and presses Send.

const toMessage = (error) => (error?.message || String(error || '')).trim() || 'Dictation failed.'
const isThenable = (value) => !!value && typeof value.then === 'function'

export const formatClock = (seconds) => {
    const s = Math.max(0, Math.floor(seconds))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// Seconds before the limit at which the chat warns that it will stop.
export const DICTATION_WARN_SECONDS = 30

export const useDictation = (adapter, {getText, setText, onError, credentials} = {}) => {
    // idle | consent | listening | transcribing
    const [phase, setPhase] = useState('idle')
    const [elapsed, setElapsed] = useState(0)
    const [availability, setAvailability] = useState({available: true, reason: '', hidden: false})
    const [checks, setChecks] = useState(0)
    // The AI connection dictation goes to ({name, label}), or null for the host's own engine.
    const [engine, setEngine] = useState(null)
    const [consentFor, setConsentFor] = useState(null)
    const credentialsRef = useRef(credentials)
    credentialsRef.current = credentials
    const stopRef = useRef(null)
    const sessionRef = useRef(0)
    const prefixRef = useRef('')
    const phaseRef = useRef('idle')
    phaseRef.current = phase
    // Sets the phase now, so a click before the next render sees it.
    const goTo = useCallback((next) => {
        phaseRef.current = next
        setPhase(next)
    }, [])
    const callbacksRef = useRef({getText, setText, onError})
    callbacksRef.current = {getText, setText, onError}
    const maxSeconds = Number(adapter?.maxSeconds) > 0 ? Number(adapter.maxSeconds) : 0

    useEffect(() => {
        let cancelled = false
        if (!adapter?.check && !adapter?.settings?.load) {
            setAvailability({available: true, reason: '', hidden: false})
            setEngine(null)
            return undefined
        }
        Promise.resolve()
            .then(() => (adapter.check ? adapter.check() : {available: true}))
            .then(async (result) => {
                let next = {
                    available: result?.available !== false,
                    reason: result?.reason || '',
                    hidden: result?.hidden === true,
                }
                let chosen = null
                const values = adapter.settings?.load ? await adapter.settings.load().catch(() => null) : null
                if (values?.engine && values.engine !== 'local' && !next.hidden) {
                    const credential = (credentialsRef.current || []).find((item) => item.id === values.engine)
                    const problem = configProblem(credential, values.providers?.[values.engine])
                    if (problem) next = {available: false, reason: problem, hidden: false}
                    else chosen = {name: providerName(credential), label: connectionLabel(credential)}
                }
                if (cancelled) return
                setEngine(chosen)
                setAvailability(next)
            })
            .catch((error) => {
                if (!cancelled) setAvailability({available: false, reason: toMessage(error), hidden: false})
            })
        return () => {
            cancelled = true
        }
    }, [adapter, checks, credentials])

    // Asks the adapter again, e.g. after its settings changed.
    const refresh = useCallback(() => setChecks((n) => n + 1), [])

    const finish = useCallback((session) => {
        if (session !== sessionRef.current) return
        sessionRef.current += 1
        stopRef.current = null
        goTo('idle')
    }, [goTo])

    const fail = useCallback((session, error) => {
        if (session !== sessionRef.current) return
        finish(session)
        callbacksRef.current.onError?.(toMessage(error))
    }, [finish])

    const putText = useCallback((session, text) => {
        if (session !== sessionRef.current) return
        callbacksRef.current.setText?.(`${prefixRef.current}${text || ''}`)
    }, [])

    const stop = useCallback(() => {
        if (phaseRef.current !== 'listening') return
        const session = sessionRef.current
        const stopFn = stopRef.current
        let result
        try {
            result = typeof stopFn === 'function' ? stopFn() : undefined
        } catch (error) {
            fail(session, error)
            return
        }
        if (!isThenable(result)) {
            finish(session)
            return
        }
        goTo('transcribing')
        result.then(
            (text) => {
                if (typeof text === 'string') putText(session, text)
                finish(session)
            },
            (error) => fail(session, error),
        )
    }, [finish, fail, putText, goTo])

    const cancel = useCallback(() => {
        if (phaseRef.current === 'idle') return
        const stopFn = stopRef.current
        finish(sessionRef.current)
        if (typeof stopFn === 'function') {
            try {
                const result = stopFn({cancel: true})
                if (isThenable(result)) result.catch(() => {})
            } catch (error) {
                console.error('Cancelling dictation failed:', error)
            }
        }
    }, [finish])

    // The provider for the chosen AI connection, null for the host's own engine.
    const chosenProvider = useCallback(async () => {
        const values = adapter?.settings?.load ? await adapter.settings.load() : null
        if (!values?.engine || values.engine === 'local') return {provider: null, values}
        const credential = (credentialsRef.current || []).find((item) => item.id === values.engine)
        const config = values.providers?.[values.engine]
        const problem = configProblem(credential, config)
        if (problem) throw new Error(problem)
        return {provider: createDictationProvider(credential, config), values}
    }, [adapter])

    const start = useCallback(async ({consented = false} = {}) => {
        if (!adapter?.start || (phaseRef.current !== 'idle' && phaseRef.current !== 'consent')) return
        let provider = null
        try {
            const chosen = await chosenProvider()
            provider = chosen.provider
            // The first time audio would go to a connection, the user says yes first.
            if (provider && !consented && !chosen.values?.consent?.[provider.id]) {
                setConsentFor(provider)
                goTo('consent')
                return
            }
        } catch (error) {
            goTo('idle')
            callbacksRef.current.onError?.(toMessage(error))
            return
        }
        setConsentFor(null)
        const session = sessionRef.current + 1
        sessionRef.current = session
        const before = callbacksRef.current.getText?.() || ''
        prefixRef.current = before && !/\s$/.test(before) ? `${before} ` : before
        setElapsed(0)
        goTo('listening')
        try {
            const stopFn = await adapter.start({
                onText: (text) => putText(session, text),
                onEnd: () => finish(session),
                onError: (error) => fail(session, error),
                onTranscribing: () => {
                    if (session === sessionRef.current && phaseRef.current === 'listening') goTo('transcribing')
                },
                ...(provider ? {provider} : {}),
            })
            if (session === sessionRef.current) {
                stopRef.current = stopFn
            } else if (typeof stopFn === 'function') {
                // Cancelled (or the chat closed) while starting up.
                stopFn({cancel: true})
            }
        } catch (error) {
            fail(session, error)
        }
    }, [adapter, finish, fail, putText, goTo, chosenProvider])

    const acceptConsent = useCallback(async () => {
        const provider = consentFor
        if (!provider) return
        try {
            const values = await adapter.settings.load()
            await adapter.settings.save({consent: {...(values?.consent || {}), [provider.id]: true}})
        } catch (error) {
            callbacksRef.current.onError?.(toMessage(error))
            goTo('idle')
            return
        }
        start({consented: true})
    }, [adapter, consentFor, goTo, start])

    const declineConsent = useCallback(() => {
        setConsentFor(null)
        goTo('idle')
    }, [goTo])

    // The recording timer, and the stop at the limit.
    useEffect(() => {
        if (phase !== 'listening') return undefined
        const startedAt = Date.now()
        const timer = setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 250)
        return () => clearInterval(timer)
    }, [phase])

    useEffect(() => {
        if (phase === 'listening' && maxSeconds && elapsed >= maxSeconds) stop()
    }, [phase, elapsed, maxSeconds, stop])

    // Stop listening, and drop any transcript still to come, when the chat unmounts.
    useEffect(() => () => {
        const stopFn = stopRef.current
        const wasBusy = phaseRef.current !== 'idle'
        sessionRef.current += 1
        if (wasBusy && typeof stopFn === 'function') {
            try {
                const result = stopFn({cancel: true})
                if (isThenable(result)) result.catch(() => {})
            } catch (error) {
                console.error('Stopping dictation failed:', error)
            }
        }
    }, [])

    const listening = phase === 'listening'
    const transcribing = phase === 'transcribing'
    return {
        enabled: !!adapter?.start,
        available: availability.available,
        reason: availability.reason,
        hidden: availability.hidden,
        refresh,
        title: engine ? `Dictate. Audio is sent to ${engine.name} to turn it into text.` : adapter?.title || 'Dictate',
        consent: phase === 'consent' ? consentFor : null,
        acceptConsent,
        declineConsent,
        listening,
        transcribing,
        busy: listening || transcribing,
        elapsed,
        maxSeconds,
        start,
        stop,
        cancel,
        toggle: listening ? stop : () => start(),
    }
}

// The line above the message box while dictating: what is happening, the
// timer, and a way out.
export function DictationStatus({dictation}) {
    if (dictation.consent) {
        const {name, label} = dictation.consent
        return (
            <div className="chat-dictation-consent" role="dialog" aria-labelledby="chat-dictation-consent-title">
                <strong id="chat-dictation-consent-title">Turn on dictation with {name}?</strong>
                <span>
                    While the microphone is red, your recording is sent to {name}{label ? ` (connection “${label}”)` : ''} to turn it into text.
                    Nothing is sent to the chat until you press Send. {name} may charge for each minute of audio.
                </span>
                <span className="chat-dictation-consent-actions">
                    <button type="button" className="chat-dictation-consent-no" onClick={dictation.declineConsent}>Not now</button>
                    <button type="button" className="chat-dictation-consent-yes" onClick={dictation.acceptConsent} autoFocus>Turn on and start</button>
                </span>
            </div>
        )
    }
    if (dictation.transcribing) {
        return (
            <div className="chat-dictation-status" role="status">
                <i className="fas fa-circle-notch fa-spin chat-dictation-spinner" aria-hidden="true"></i>
                <span className="chat-dictation-text">Turning your speech into text…</span>
                <button type="button" className="chat-dictation-cancel" onClick={dictation.cancel}>Cancel</button>
            </div>
        )
    }
    if (!dictation.listening) return null
    const {elapsed, maxSeconds} = dictation
    const remaining = maxSeconds ? maxSeconds - elapsed : Infinity
    const text = remaining <= DICTATION_WARN_SECONDS
        ? `Stopping in ${formatClock(Math.ceil(remaining))}. Click the microphone or press Esc to finish now.`
        : 'Listening… Click the microphone or press Esc when you’re done. Nothing is sent until you press Send.'
    return (
        <div className="chat-dictation-status" role="status">
            <span className="chat-dictation-level" aria-hidden="true">
                <span></span><span></span><span></span><span></span>
            </span>
            <span className="chat-dictation-text">{text}</span>
            <span className="chat-dictation-clock" aria-hidden="true">
                {formatClock(elapsed)}{maxSeconds ? ` / ${formatClock(maxSeconds)}` : ''}
            </span>
        </div>
    )
}

function DictationButton({dictation, disabled = false}) {
    if (!dictation.enabled || (dictation.hidden && !dictation.busy)) return null
    const unavailable = !dictation.available
    const label = dictation.listening
        ? 'Stop dictation'
        : dictation.transcribing
            ? 'Transcribing…'
            : unavailable
                ? `Dictation unavailable${dictation.reason ? `: ${dictation.reason}` : ''}`
                : 'Dictate'
    const title = dictation.listening
        ? 'Stop dictation (Esc)'
        : !unavailable && !dictation.transcribing ? dictation.title : label
    const inert = dictation.transcribing || !!dictation.consent || (unavailable && !dictation.listening)
    return (
        <button
            type="button"
            className={`chat-composer-icon-btn chat-dictation-btn${dictation.listening ? ' is-listening' : ''}${dictation.transcribing ? ' is-transcribing' : ''}`}
            // aria-disabled rather than disabled, so the tooltip saying why
            // still shows on hover.
            onClick={inert ? undefined : dictation.toggle}
            aria-disabled={inert ? true : undefined}
            onKeyDown={(event) => {
                if (event.key === 'Escape' && dictation.listening) {
                    event.preventDefault()
                    dictation.stop()
                }
            }}
            disabled={disabled && !dictation.busy}
            aria-pressed={dictation.listening}
            aria-label={label}
            title={title}
        >
            <i className={`fas fa-${dictation.listening ? 'stop' : 'microphone'}`} aria-hidden="true"></i>
        </button>
    )
}

export default DictationButton
