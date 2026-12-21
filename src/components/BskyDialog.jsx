import React, {useEffect, useId, useRef} from 'react'
import '../settings/Settings.css'

/**
 * Dialog shell in the Menu Manager look shared with the AI models dialog: slate header band, light grey
 * body, white footer. It carries its own scoped styles (.bsky-ms), so the host's Bootstrap .modal-content
 * theme (slate background, light text) doesn't reach it.
 *
 * Escape closes it unless the key was already handled (preventDefault), e.g. by an inline rename field.
 */
function BskyDialog({title, icon, subtitle, width = 720, footer, onClose, children}) {
    const titleId = useId()
    const dialogRef = useRef(null)

    useEffect(() => {
        dialogRef.current?.focus()
    }, [])

    useEffect(() => {
        const onKeyDown = (event) => {
            if (event.key === 'Escape' && !event.defaultPrevented) onClose?.()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [onClose])

    return (
        <div className="bsky-ms-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}>
            <div
                ref={dialogRef}
                className="bsky-ms"
                style={{width: `min(${width}px, 100%)`}}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
            >
                <div className="bsky-ms-band">
                    <div className="bsky-ms-head">
                        <div className="bsky-ms-head-text">
                            <h2 id={titleId} className="bsky-ms-title bsky-ms-title-icon">{icon}{title}</h2>
                            {subtitle && <p className="bsky-ms-subtitle">{subtitle}</p>}
                        </div>
                        <button type="button" className="bsky-ms-icon-btn bsky-ms-close" onClick={onClose} aria-label="Close">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                        </button>
                    </div>
                </div>
                <div className="bsky-ms-body">{children}</div>
                <div className="bsky-ms-foot">{footer}</div>
            </div>
        </div>
    )
}

/** Stroke icons used by the dialogs (inline, so they don't depend on the host's icon font). */
const path = (d) => <path d={d}/>
const make = (children, size = 16) => function Icon({size: s = size}) {
    return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
}

export const Icons = {
    plus: make(path('M12 5v14M5 12h14')),
    upload: make(<>{path('M12 15V4M7 9l5-5 5 5')}{path('M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4')}</>),
    download: make(<>{path('M12 4v11M7 10l5 5 5-5')}{path('M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4')}</>),
    code: make(<>{path('M9 8l-4 4 4 4')}{path('M15 8l4 4-4 4')}</>),
    pen: make(path('M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4')),
    trash: make(<>{path('M4 7h16M10 11v6M14 11v6')}{path('M6 7l1 13h10l1-13M9 7V4h6v3')}</>),
    check: make(path('M5 12l5 5L20 7')),
    x: make(path('M6 6l12 12M18 6L6 18')),
    lock: make(<><rect x="5" y="11" width="14" height="10" rx="2"/>{path('M8 11V7a4 4 0 018 0v4')}</>, 14),
    info: make(<><circle cx="12" cy="12" r="9"/>{path('M12 11v5M12 8h.01')}</>),
    shield: make(path('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z'), 20),
    list: make(path('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'), 20),
    chats: make(<>{path('M4 5h11a1 1 0 011 1v7a1 1 0 01-1 1H9l-4 3v-3H4a1 1 0 01-1-1V6a1 1 0 011-1z')}{path('M16 9h4a1 1 0 011 1v6a1 1 0 01-1 1h-1v3l-4-3h-3')}</>, 20),
}

export default BskyDialog
