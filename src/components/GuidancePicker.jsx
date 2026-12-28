import {useState} from 'react'
import BskyDialog, {Icons} from './BskyDialog'
import AddPromptForm from './AddPromptForm'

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
 *  - onUpdateCustomPrompt(id, {label, promptText}): optional. The user's own playbooks get an edit
 *    button only when allowCustom is true (the organization's allowCustomTier1Prompts) and this is given;
 *    the organization's playbooks are never editable.
 *  - onDeleteCustomPrompt(id): optional; adds Delete to the edit form
 *  - onClose(): dismiss the picker
 */
function GuidancePicker({prompts, allowCustom, selectedIds, onToggle, onAddCustomPrompt, onUpdateCustomPrompt, onDeleteCustomPrompt, onClose}) {
    // null (no form), 'new', or the id of the playbook being edited.
    const [formFor, setFormFor] = useState(null)
    const canEdit = allowCustom && !!onUpdateCustomPrompt
    const editing = canEdit && formFor && formFor !== 'new'
        ? prompts.find((prompt) => prompt.id === formFor && !prompt.managed)
        : null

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
        <BskyDialog
            title="Conversation guidance"
            icon={<Icons.list/>}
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
                            <li key={prompt.id} className={[checked && 'bsky-ms-checked', formFor === prompt.id && 'bsky-ms-editing'].filter(Boolean).join(' ')}>
                                <label>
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
                    title="Edit playbook"
                    textLabel="Guidance text"
                    initialLabel={editing.label}
                    initialText={editing.promptText}
                    help="Sent to the model with every message in this conversation."
                    submitLabel="Save"
                    onSubmit={handleSave}
                    onDelete={onDeleteCustomPrompt ? handleDelete : undefined}
                    onCancel={() => setFormFor(null)}
                />
            ) : allowCustom && (formFor !== 'new' ? (
                <div>
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={() => setFormFor('new')}>
                        <Icons.plus/>
                        Add your own playbook
                    </button>
                </div>
            ) : (
                <AddPromptForm
                    key="new"
                    title="New playbook"
                    textLabel="Guidance text"
                    help="Sent to the model with every message in this conversation."
                    submitLabel="Add playbook"
                    onSubmit={handleAdd}
                    onCancel={() => setFormFor(null)}
                />
            ))}
        </BskyDialog>
    )
}


export default GuidancePicker
