import {useCallback, useEffect, useRef, useState} from 'react'

// Microphone button for dictating a message. The chat does no speech
// recognition itself: the host passes an adapter as options.dictation, and
// the button is not shown without one.
//
//   options.dictation = {
//     // Optional. Whether dictation can be used now. Returns (or resolves to)
//     // {available: boolean, reason?: string}; reason is shown as the tooltip
//     // of the disabled button. Called once when the chat mounts.
//     check() {},
//     // Starts listening. Call onText(text) with the whole transcript so far
//     // each time it changes, onEnd() when listening stops by itself, and
//     // onError(error) when it fails. Returns (or resolves to) a function
//     // that stops listening.
//     start({onText, onEnd, onError}) {},
//   }
//
// Dictated text goes into the message box after what was already typed. It
// is never sent automatically: speech recognition often gets terms wrong, so
// the user reads it and presses Send.

const toMessage = (error) => (error?.message || String(error || '')).trim() || 'Dictation failed.'

export const useDictation = (adapter, {getText, setText, onError} = {}) => {
    const [listening, setListening] = useState(false)
    const [availability, setAvailability] = useState({available: true, reason: ''})
    const stopRef = useRef(null)
    const sessionRef = useRef(0)
    const callbacksRef = useRef({getText, setText, onError})
    callbacksRef.current = {getText, setText, onError}

    useEffect(() => {
        let cancelled = false
        if (!adapter?.check) {
            setAvailability({available: true, reason: ''})
            return undefined
        }
        Promise.resolve()
            .then(() => adapter.check())
            .then((result) => {
                if (cancelled) return
                setAvailability({
                    available: result?.available !== false,
                    reason: result?.reason || '',
                })
            })
            .catch((error) => {
                if (!cancelled) setAvailability({available: false, reason: toMessage(error)})
            })
        return () => {
            cancelled = true
        }
    }, [adapter])

    const finish = useCallback((session) => {
        if (session !== sessionRef.current) return
        sessionRef.current += 1
        stopRef.current = null
        setListening(false)
    }, [])

    const stop = useCallback(() => {
        const stopFn = stopRef.current
        finish(sessionRef.current)
        if (typeof stopFn === 'function') {
            try {
                stopFn()
            } catch (error) {
                console.error('Stopping dictation failed:', error)
            }
        }
    }, [finish])

    const start = useCallback(async () => {
        if (!adapter?.start || listening) return
        const session = sessionRef.current + 1
        sessionRef.current = session
        const before = callbacksRef.current.getText?.() || ''
        const prefix = before && !/\s$/.test(before) ? `${before} ` : before
        setListening(true)
        try {
            const stopFn = await adapter.start({
                onText: (text) => {
                    if (session !== sessionRef.current) return
                    callbacksRef.current.setText?.(`${prefix}${text || ''}`)
                },
                onEnd: () => finish(session),
                onError: (error) => {
                    if (session !== sessionRef.current) return
                    finish(session)
                    callbacksRef.current.onError?.(toMessage(error))
                },
            })
            if (session === sessionRef.current) {
                stopRef.current = stopFn
            } else if (typeof stopFn === 'function') {
                // Stopped (or the chat closed) while starting up.
                stopFn()
            }
        } catch (error) {
            if (session !== sessionRef.current) return
            finish(session)
            callbacksRef.current.onError?.(toMessage(error))
        }
    }, [adapter, listening, finish])

    // Stop listening when the chat unmounts.
    useEffect(() => () => {
        const stopFn = stopRef.current
        sessionRef.current += 1
        if (typeof stopFn === 'function') stopFn()
    }, [])

    return {
        enabled: !!adapter?.start,
        available: availability.available,
        reason: availability.reason,
        listening,
        start,
        stop,
        toggle: listening ? stop : start,
    }
}

function DictationButton({dictation, disabled = false}) {
    if (!dictation.enabled) return null
    const unavailable = !dictation.available
    const label = dictation.listening
        ? 'Stop dictation'
        : unavailable
            ? `Dictation unavailable${dictation.reason ? `: ${dictation.reason}` : ''}`
            : 'Dictate'
    return (
        <button
            type="button"
            className={`chat-composer-icon-btn chat-dictation-btn${dictation.listening ? ' is-listening' : ''}`}
            // aria-disabled rather than disabled when unavailable, so the
            // tooltip saying why still shows on hover.
            onClick={unavailable && !dictation.listening ? undefined : dictation.toggle}
            aria-disabled={unavailable && !dictation.listening ? true : undefined}
            onKeyDown={(event) => {
                if (event.key === 'Escape' && dictation.listening) {
                    event.preventDefault()
                    dictation.stop()
                }
            }}
            disabled={disabled && !dictation.listening}
            aria-pressed={dictation.listening}
            aria-label={label}
            title={label}
        >
            <i className="fas fa-microphone" aria-hidden="true"></i>
        </button>
    )
}

export default DictationButton
