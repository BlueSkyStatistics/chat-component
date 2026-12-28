import React, {useRef, useState} from 'react'

/**
 * The conversation's title as a tab joined to the message area below it, so the header reads as the
 * name of the conversation it sits on. With `canRename`, a pencil button turns the title into a field:
 * Enter or leaving the field saves, Escape cancels.
 */
function ConversationTab({title, displayTitle = title, canRename = false, onRename}) {
    const [editing, setEditing] = useState(false)
    const [value, setValue] = useState(title)
    // Set once the edit has ended, so a blur that follows Enter or Escape does nothing more.
    const doneRef = useRef(false)

    const start = () => {
        setValue(title)
        doneRef.current = false
        setEditing(true)
    }
    const finish = (save) => {
        if (doneRef.current) return
        doneRef.current = true
        setEditing(false)
        const next = value.trim()
        if (save && next && next !== title) onRename?.(next)
    }

    return (
        <div className="chat-conversation-tab">
            <svg className="chat-conversation-tab-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M4 5h16v11H9l-5 4z"/>
            </svg>
            {editing ? (
                <input
                    type="text"
                    className="chat-conversation-tab-input"
                    aria-label="Conversation name"
                    value={value}
                    autoFocus
                    onChange={(event) => setValue(event.target.value)}
                    onBlur={() => finish(true)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault()
                            finish(true)
                        } else if (event.key === 'Escape') {
                            event.preventDefault()
                            finish(false)
                        }
                    }}
                />
            ) : (
                <span className="chat-conversation-title" title={title}>{displayTitle}</span>
            )}
            {canRename && !editing && (
                <button type="button" className="chat-tab-rename" onClick={start} aria-label="Rename conversation" title="Rename">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M4 20h4L19 9l-4-4L4 16v4z"/>
                    </svg>
                </button>
            )}
        </div>
    )
}

export default ConversationTab
