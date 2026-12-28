import {useEffect, useRef, useState} from 'react'
import AddPromptForm from './AddPromptForm'
import {Icons} from './BskyDialog'
import '../settings/Settings.css'

/**
 * Tier 2 "Quick Prompts" picker -- message-level, not conversation-level.
 * Selections stay checked in this menu (and reflected in the toggle button's
 * badge count) and are folded into the *next* outgoing message only;
 * Chat.jsx clears the selection right after send.
 *
 * The popup opens above the composer with the scoped .bsky-ms look (as the
 * Conversation guidance dialog), so the host's dark-dialog .form-control and
 * .btn rules can't turn its text and buttons white. Done, Escape or a click
 * outside closes it.
 *
 * The user's own prompts (not managed ones) have an edit button, which opens the
 * same form filled in, with Save and Delete.
 *
 * Props:
 *  - prompts: merged managed + custom prompt list, each {id, label, promptText, managed}
 *  - allowCustom: whether this host allows the user to add their own Tier 2 prompts
 *  - selectedIds: Set<string>
 *  - onToggle(id)
 *  - onAddCustomPrompt({label, promptText})
 *  - onUpdateCustomPrompt(id, {label, promptText}): optional; without it there is no edit button
 *  - onDeleteCustomPrompt(id): optional; without it the edit form has no Delete
 */
function QuickPromptsMenu({prompts, allowCustom, selectedIds, onToggle, onAddCustomPrompt, onUpdateCustomPrompt, onDeleteCustomPrompt}) {
    const [open, setOpen] = useState(false)
    // null (no form), 'new', or the id of the prompt being edited.
    const [formFor, setFormFor] = useState(null)
    const wrapperRef = useRef(null)
    const triggerRef = useRef(null)
    const count = selectedIds.size
    const canEdit = allowCustom && !!onUpdateCustomPrompt
    const editing = formFor && formFor !== 'new' ? prompts.find((prompt) => prompt.id === formFor) : null

    const close = (returnFocus = false) => {
        setOpen(false)
        setFormFor(null)
        if (returnFocus) triggerRef.current?.focus()
    }

    useEffect(() => {
        if (!open) return undefined
        const onMouseDown = (event) => {
            if (!wrapperRef.current?.contains(event.target)) close()
        }
        const onKeyDown = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault()
                close(true)
            }
        }
        document.addEventListener('mousedown', onMouseDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
            document.removeEventListener('mousedown', onMouseDown)
            document.removeEventListener('keydown', onKeyDown)
        }
    }, [open])

    // Errors propagate to AddPromptForm, which shows them above its fields.
    const handleAdd = async (prompt) => {
        await onAddCustomPrompt(prompt)
        setFormFor(null)
    }
    const handleSave = async (prompt) => {
        await onUpdateCustomPrompt(editing.id, prompt)
        setFormFor(null)
    }
    const handleDelete = async () => {
        await onDeleteCustomPrompt(editing.id)
        setFormFor(null)
    }

    return (
        <div className="chat-quick-prompts" ref={wrapperRef}>
            <button
                ref={triggerRef}
                type="button"
                className={`chat-composer-icon-btn position-relative${count > 0 ? ' is-active' : ''}`}
                onClick={() => (open ? close() : setOpen(true))}
                aria-expanded={open}
                aria-haspopup="dialog"
                title="Quick prompts"
                aria-label={count > 0 ? `Quick prompts, ${count} selected` : 'Quick prompts'}
            >
                <i className="fas fa-clipboard-check" aria-hidden="true"></i>
                {count > 0 && <span className="chat-composer-badge">{count}</span>}
            </button>

            {open && (
                <div className="bsky-ms bsky-ms-popover" role="dialog" aria-label="Quick prompts">
                    <div className="bsky-ms-popover-head">
                        <h2 className="bsky-ms-h3">Quick prompts</h2>
                        <p className="bsky-ms-help">Added to your next message only, then cleared.</p>
                    </div>

                    <div className="bsky-ms-popover-body">
                        {prompts.length === 0 ? (
                            <p className="bsky-ms-muted bsky-ms-popover-empty">No quick prompts are configured yet.</p>
                        ) : (
                            <ul className="bsky-ms-checklist bsky-ms-checklist-compact">
                                {prompts.map((prompt) => {
                                    const checked = selectedIds.has(prompt.id)
                                    const rowClass = [checked && 'bsky-ms-checked', formFor === prompt.id && 'bsky-ms-editing'].filter(Boolean).join(' ')
                                    return (
                                        <li key={prompt.id} className={rowClass}>
                                            <label>
                                                <input type="checkbox" checked={checked} onChange={() => onToggle(prompt.id)}/>
                                                <span className="bsky-ms-truncate bsky-ms-popover-label" title={prompt.label}>{prompt.label}</span>
                                                {prompt.managed && (
                                                    <span className="bsky-ms-muted" title="Managed by your organization">
                                                        <Icons.lock/>
                                                        <span className="bsky-ms-visually-hidden">Managed by your organization</span>
                                                    </span>
                                                )}
                                            </label>
                                            {canEdit && !prompt.managed && (
                                                <button type="button" className="bsky-ms-icon-btn bsky-ms-row-btn"
                                                        onClick={() => setFormFor(prompt.id)}
                                                        aria-label={`Edit ${prompt.label}`} title="Edit">
                                                    <Icons.pen size={14}/>
                                                </button>
                                            )}
                                        </li>
                                    )
                                })}
                            </ul>
                        )}

                        {editing ? (
                            <AddPromptForm
                                key={editing.id}
                                title="Edit prompt"
                                textLabel="Prompt text"
                                initialLabel={editing.label}
                                initialText={editing.promptText}
                                submitLabel="Save"
                                onSubmit={handleSave}
                                onDelete={onDeleteCustomPrompt ? handleDelete : undefined}
                                onCancel={() => setFormFor(null)}
                            />
                        ) : allowCustom && (formFor === 'new' ? (
                            <AddPromptForm
                                key="new"
                                title="New prompt"
                                textLabel="Prompt text"
                                help="Sent with the message it is ticked for. The box grows as you type."
                                submitLabel="Add prompt"
                                onSubmit={handleAdd}
                                onCancel={() => setFormFor(null)}
                            />
                        ) : (
                            <div>
                                <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={() => setFormFor('new')}>
                                    <Icons.plus/>
                                    Add your own prompt
                                </button>
                            </div>
                        ))}
                    </div>

                    <div className="bsky-ms-popover-foot">
                        <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={() => close(true)}>Done</button>
                    </div>
                </div>
            )}
        </div>
    )
}

export default QuickPromptsMenu
