import {useCallback, useEffect, useRef, useState} from 'react'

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
//     start({onText, onEnd, onError, onTranscribing}) {},
//   }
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

export const useDictation = (adapter, {getText, setText, onError} = {}) => {
    // idle | listening | transcribing
    const [phase, setPhase] = useState('idle')
    const [elapsed, setElapsed] = useState(0)
    const [availability, setAvailability] = useState({available: true, reason: '', hidden: false})
    const [checks, setChecks] = useState(0)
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
        if (!adapter?.check) {
            setAvailability({available: true, reason: '', hidden: false})
            return undefined
        }
        Promise.resolve()
            .then(() => adapter.check())
            .then((result) => {
                if (cancelled) return
                setAvailability({
                    available: result?.available !== false,
                    reason: result?.reason || '',
                    hidden: result?.hidden === true,
                })
            })
            .catch((error) => {
                if (!cancelled) setAvailability({available: false, reason: toMessage(error), hidden: false})
            })
        return () => {
            cancelled = true
        }
    }, [adapter, checks])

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

    const start = useCallback(async () => {
        if (!adapter?.start || phaseRef.current !== 'idle') return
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
    }, [adapter, finish, fail, putText, goTo])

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
        title: adapter?.title || 'Dictate',
        listening,
        transcribing,
        busy: listening || transcribing,
        elapsed,
        maxSeconds,
        start,
        stop,
        cancel,
        toggle: listening ? stop : start,
    }
}

// The line above the message box while dictating: what is happening, the
// timer, and a way out.
export function DictationStatus({dictation}) {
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
    const inert = dictation.transcribing || (unavailable && !dictation.listening)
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
