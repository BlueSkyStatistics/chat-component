import React, {useId, useLayoutEffect, useRef, useState} from 'react'

const LINE_HEIGHT = 20
const MAX_LINES = 8

/**
 * "Add your own" form shared by Conversation guidance (playbooks) and Quick prompts. Labels stay
 * visible while typing; the text box grows with its text up to MAX_LINES, then scrolls, so it needs no
 * resize handle. The submit button stays disabled until both fields have text. Styled by the scoped
 * .bsky-ms rules (settings/Settings.css), so it must sit inside a .bsky-ms element.
 *
 * It is a group, not a <form>: Quick prompts opens it inside the chat composer's form, and forms can't
 * nest. Enter in the Name field adds the prompt (and never submits the chat message).
 *
 * To edit a prompt, pass initialLabel/initialText (and a key, so the fields reset per prompt). With onDelete,
 * a Delete button asks once more ("Delete?") before calling it.
 *
 * onSubmit({label, promptText}) and onDelete() may throw; the message is shown above the fields.
 */
function AddPromptForm({
    title,
    textLabel = 'Prompt text',
    help,
    submitLabel = 'Add',
    minLines = 4,
    initialLabel = '',
    initialText = '',
    onSubmit,
    onDelete,
    onCancel,
}) {
    const id = useId()
    const [label, setLabel] = useState(initialLabel)
    const [text, setText] = useState(initialText)
    const [confirmDelete, setConfirmDelete] = useState(false)
    const [error, setError] = useState(null)
    const [saving, setSaving] = useState(false)
    const textRef = useRef(null)

    // Grow with the text: measure the content height, capped at MAX_LINES.
    useLayoutEffect(() => {
        const box = textRef.current
        if (!box) return
        box.style.height = 'auto'
        const max = MAX_LINES * LINE_HEIGHT + 18
        box.style.height = `${Math.min(box.scrollHeight, max)}px`
        box.style.overflowY = box.scrollHeight > max ? 'auto' : 'hidden'
    }, [text])

    const canSubmit = !!label.trim() && !!text.trim() && !saving

    const submit = async (event) => {
        event?.preventDefault()
        event?.stopPropagation()
        if (!canSubmit) return
        setSaving(true)
        try {
            await onSubmit({label: label.trim(), promptText: text.trim()})
            setError(null)
        } catch (err) {
            setError(err?.message || 'Could not save this prompt.')
        } finally {
            setSaving(false)
        }
    }

    const remove = async () => {
        if (!confirmDelete) {
            setConfirmDelete(true)
            return
        }
        setSaving(true)
        try {
            await onDelete()
        } catch (err) {
            setError(err?.message || 'Could not delete this prompt.')
            setConfirmDelete(false)
        } finally {
            setSaving(false)
        }
    }

    return (
        <div role="group" aria-labelledby={title ? `${id}-title` : undefined} className="bsky-ms-card bsky-ms-panel bsky-ms-stack bsky-ms-add-prompt">
            {title && <h3 id={`${id}-title`} className="bsky-ms-h3">{title}</h3>}
            {error && <div className="bsky-ms-alert bsky-ms-alert-error" role="alert">{error}</div>}
            <div className="bsky-ms-field">
                <label htmlFor={`${id}-name`}>Name</label>
                <input id={`${id}-name`} type="text" className="bsky-ms-input" autoFocus
                       value={label} onChange={(event) => setLabel(event.target.value)}
                       onKeyDown={(event) => { if (event.key === 'Enter') submit(event) }}/>
            </div>
            <div className="bsky-ms-field">
                <label htmlFor={`${id}-text`}>{textLabel}</label>
                <textarea id={`${id}-text`} ref={textRef} className="bsky-ms-input bsky-ms-textarea bsky-ms-autogrow"
                          rows={minLines} value={text} onChange={(event) => setText(event.target.value)}/>
                {help && <span className="bsky-ms-help">{help}</span>}
            </div>
            <div className="bsky-ms-actions">
                {onDelete && (
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-text bsky-ms-btn-danger bsky-ms-actions-start"
                            onClick={remove} onBlur={() => setConfirmDelete(false)} disabled={saving}>
                        {confirmDelete ? 'Delete?' : 'Delete'}
                    </button>
                )}
                <button type="button" className="bsky-ms-btn" onClick={onCancel}>Cancel</button>
                <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={submit} disabled={!canSubmit}>{submitLabel}</button>
            </div>
        </div>
    )
}

export default AddPromptForm
