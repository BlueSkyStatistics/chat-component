import {useState} from 'react'
import BskyDialog, {Icons} from './BskyDialog'

/**
 * Tier 1 "Conversation Guidance" picker. Applies to the whole conversation:
 * selected prompts' text is folded into the system message on every request
 * (see Chat.jsx's streamResponse), and the selection is persisted with the
 * conversation itself so it survives switching away and back.
 *
 * Props:
 *  - prompts: merged managed + custom prompt list, each {id, label, description?, promptText, managed}
 *  - allowCustom: whether this host allows the user to add their own Tier 1 prompts
 *  - selectedIds: Set<string> of currently-selected prompt ids
 *  - onToggle(id): flip one prompt's selection
 *  - onAddCustomPrompt({label, promptText}): only called when allowCustom is true
 *  - onClose(): dismiss the picker
 */
function GuidancePicker({prompts, allowCustom, selectedIds, onToggle, onAddCustomPrompt, onClose}) {
    const [showAddForm, setShowAddForm] = useState(false)
    const [newLabel, setNewLabel] = useState('')
    const [newPromptText, setNewPromptText] = useState('')
    const [addError, setAddError] = useState(null)

    const handleAdd = async (e) => {
        e.preventDefault()
        if (!newLabel.trim() || !newPromptText.trim()) return
        try {
            await onAddCustomPrompt({label: newLabel.trim(), promptText: newPromptText.trim()})
            setNewLabel('')
            setNewPromptText('')
            setShowAddForm(false)
            setAddError(null)
        } catch (err) {
            setAddError(err?.message || 'Could not save this playbook.')
        }
    }

    return (
        <BskyDialog
            title="Conversation guidance"
            icon={<Icons.shield/>}
            subtitle="Selections apply to every message in this conversation."
            width={600}
            onClose={onClose}
            footer={(
                <>
                    <span className="bsky-ms-foot-note" aria-live="polite">{selectedIds.size} of {prompts.length} selected</span>
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={onClose}>Done</button>
                </>
            )}
        >
            {!allowCustom && (
                <div className="bsky-ms-banner">
                    <Icons.lock/>
                    <div>
                        <span className="bsky-ms-strong">Managed by your organization</span>
                        <span className="bsky-ms-muted">Ask your admin to add or update playbooks.</span>
                    </div>
                </div>
            )}

            {prompts.length === 0 ? (
                <div className="bsky-ms-card bsky-ms-empty-row bsky-ms-muted">No guidance playbooks are configured yet.</div>
            ) : (
                <ul className="bsky-ms-checklist bsky-ms-checklist-rich">
                    {prompts.map((prompt) => {
                        const checked = selectedIds.has(prompt.id)
                        return (
                            <li key={prompt.id}>
                                <label className={checked ? 'bsky-ms-checked' : ''}>
                                    <input type="checkbox" checked={checked} onChange={() => onToggle(prompt.id)}/>
                                    <span className="bsky-ms-option-text">
                                        <span className="bsky-ms-checklist-title">
                                            <span className="bsky-ms-strong">{prompt.label}</span>
                                            {prompt.managed && (
                                                <span className="bsky-ms-muted" title="Managed by your organization">
                                                    <Icons.lock/>
                                                    <span className="bsky-ms-visually-hidden">Managed by your organization</span>
                                                </span>
                                            )}
                                        </span>
                                        {prompt.description && <span>{prompt.description}</span>}
                                    </span>
                                </label>
                            </li>
                        )
                    })}
                </ul>
            )}

            {allowCustom && (!showAddForm ? (
                <div>
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={() => setShowAddForm(true)}>
                        <Icons.plus/>
                        Add your own playbook
                    </button>
                </div>
            ) : (
                <form onSubmit={handleAdd} className="bsky-ms-card bsky-ms-panel bsky-ms-stack">
                    <h3 className="bsky-ms-h3">New playbook</h3>
                    {addError && <div className="bsky-ms-alert bsky-ms-alert-error" role="alert">{addError}</div>}
                    <div className="bsky-ms-field">
                        <label htmlFor="bsky-gp-name">Name</label>
                        <input id="bsky-gp-name" type="text" className="bsky-ms-input" autoFocus
                               value={newLabel} onChange={(e) => setNewLabel(e.target.value)}/>
                    </div>
                    <div className="bsky-ms-field">
                        <label htmlFor="bsky-gp-text">Guidance text</label>
                        <textarea id="bsky-gp-text" className="bsky-ms-input bsky-ms-textarea" rows="4"
                                  value={newPromptText} onChange={(e) => setNewPromptText(e.target.value)}/>
                        <span className="bsky-ms-help">Sent to the model with every message in this conversation.</span>
                    </div>
                    <div className="bsky-ms-actions">
                        <button type="button" className="bsky-ms-btn" onClick={() => { setShowAddForm(false); setAddError(null) }}>Cancel</button>
                        <button type="submit" className="bsky-ms-btn bsky-ms-btn-primary" disabled={!newLabel.trim() || !newPromptText.trim()}>Add playbook</button>
                    </div>
                </form>
            ))}
        </BskyDialog>
    )
}


export default GuidancePicker
