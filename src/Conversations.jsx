import {useEffect, useRef, useState} from 'react'
import {
    exportAllConversations,
    exportAllConversationsAsHtml,
    exportConversation,
    exportConversationAsHtml,
    parseImportedConversations,
} from './utils/conversationIO'
import BskyDialog, {Icons} from './components/BskyDialog'

const formatDateTime = (ts) => {
    if (!ts) return ''
    try {
        return new Date(ts).toLocaleString()
    } catch {
        return ''
    }
}
/**
 * Format bytes as human-readable text.
 *
 * @param bytes Number of bytes.
 * @param si True to use metric (SI) units, aka powers of 1000. False to use
 *           binary (IEC), aka powers of 1024.
 * @param dp Number of decimal places to display.
 *
 * @return Formatted string.
 */
const formatFileSize = (bytes, si = false, dp = 1) => {
    const thresh = si ? 1000 : 1024;

    if (Math.abs(bytes) < thresh) {
        return bytes + ' B';
    }

    const units = si
        ? ['kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB']
        : ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
    let u = -1;
    const r = 10 ** dp;

    do {
        bytes /= thresh;
        ++u;
    } while (Math.round(Math.abs(bytes) * r) / r >= thresh && u < units.length - 1);

    return bytes.toFixed(dp) + ' ' + units[u];
}

/**
 * Conversation manager modal.
 *
 * Props:
 *  - conversationStorage: storage provider (see ConversationStorageInterface)
 *  - activeConversationId: id of the conversation currently loaded in Chat
 *  - onRestore(id): called when the user picks a conversation to continue
 *  - onNew(): called when the user wants to start a new conversation
 *  - onClose(): close the modal
 *  - onActiveConversationDeleted(): invoked when the active conversation is
 *      removed so Chat can fall back to a fresh conversation
 *  - onActiveConversationChanged(conversation): called when the user renames
 *      the currently active conversation so Chat can reflect the new title
 *  - onStorageError(err): optional, forwards any storage provider error up to
 *      the chat component so host apps can surface it in their own UI
 */
function Conversations({
                           conversationStorage,
                           activeConversationId,
                           onRestore,
                           onNew,
                           onClose,
                           onActiveConversationDeleted,
                           onActiveConversationChanged,
                           onStorageError,
                       }) {
    const [conversations, setConversations] = useState([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(null)
    const [importError, setImportError] = useState(null)
    const [importSuccess, setImportSuccess] = useState(null)
    const [renamingId, setRenamingId] = useState(null)
    const [renameValue, setRenameValue] = useState('')
    const [confirmDeleteId, setConfirmDeleteId] = useState(null)
    // Tool call steps are left out of exports unless the user opts in.
    const [includeToolCalls, setIncludeToolCalls] = useState(false)
    const exportOptions = {includeToolCalls}
    const fileInputRef = useRef(null)

    const reportError = (err, userMessage) => {
        console.error(err)
        if (onStorageError) {
            try {
                onStorageError(err)
            } catch (cbErr) {
                console.error('onStorageError callback threw:', cbErr)
            }
        }
        setError(userMessage)
    }

    const refresh = async () => {
        setLoading(true)
        setError(null)
        try {
            const list = await conversationStorage.listConversations()
            setConversations(list || [])
        } catch (err) {
            reportError(err, 'Failed to load conversations.')
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        refresh()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [conversationStorage])

    const handleRestore = async (id, close = true) => {
        if (onRestore) await onRestore(id)
        close && onClose()
    }

    const handleNew = async () => {
        if (onNew) await onNew()
        onClose()
    }

    const handleDelete = async (id) => {
        try {
            await conversationStorage.deleteConversation(id)
            if (id === activeConversationId && onActiveConversationDeleted) {
                await onActiveConversationDeleted()
            }
            setConfirmDeleteId(null)
            await refresh()
        } catch (err) {
            reportError(err, 'Failed to delete conversation.')
        }
    }

    const beginRename = (meta) => {
        setRenamingId(meta.id)
        setRenameValue(meta.title || '')
    }

    const commitRename = async () => {
        if (!renamingId) return
        const id = renamingId
        const newTitle = renameValue.trim()
        setRenamingId(null)
        if (!newTitle) return
        try {
            const existing = await conversationStorage.getConversation(id)
            if (!existing) return
            const updated = {
                ...existing,
                title: newTitle,
                updatedAt: Date.now(),
            }
            await conversationStorage.saveConversation(updated)
            if (id === activeConversationId && onActiveConversationChanged) {
                onActiveConversationChanged(updated)
            }
            await refresh()
        } catch (err) {
            reportError(err, 'Failed to rename conversation.')
        }
    }

    const handleExportOne = async (id) => {
        try {
            const full = await conversationStorage.getConversation(id)
            if (!full) return
            exportConversation(full, exportOptions)
        } catch (err) {
            reportError(err, 'Failed to export conversation.')
        }
    }

    const handleExportOneAsHtml = async (id) => {
        try {
            const full = await conversationStorage.getConversation(id)
            if (!full) return
            exportConversationAsHtml(full, exportOptions)
        } catch (err) {
            reportError(err, 'Failed to export conversation as HTML.')
        }
    }

    // Load every saved conversation in full. Shared by both export-all flows
    // (JSON and HTML) so they stay in sync if storage changes.
    const loadAllForExport = async () => {
        const metas = await conversationStorage.listConversations()
        const fullList = await Promise.all(
            (metas || []).map((m) => conversationStorage.getConversation(m.id))
        )
        return fullList.filter(Boolean)
    }

    const handleExportAll = async () => {
        try {
            const toExport = await loadAllForExport()
            if (toExport.length === 0) {
                setError('There are no conversations to export.')
                return
            }
            exportAllConversations(toExport, exportOptions)
        } catch (err) {
            reportError(err, 'Failed to export conversations.')
        }
    }

    const handleExportAllAsHtml = async () => {
        try {
            const toExport = await loadAllForExport()
            if (toExport.length === 0) {
                setError('There are no conversations to export.')
                return
            }
            exportAllConversationsAsHtml(toExport, exportOptions)
        } catch (err) {
            reportError(err, 'Failed to export conversations as HTML.')
        }
    }

    const handleImportClick = () => {
        setImportError(null)
        setImportSuccess(null)
        fileInputRef.current?.click()
    }

    const handleImportChange = async (e) => {
        const file = e.target.files?.[0]
        e.target.value = '' // allow re-selecting the same file later
        if (!file) return
        try {
            const text = await file.text()
            const existingTitles = (await conversationStorage.listConversations() || [])
                .map((c) => c.title)
            const imported = parseImportedConversations(text, {existingTitles})
            for (const conversation of imported) {
                await conversationStorage.saveConversation(conversation)
            }
            setImportSuccess(`Imported ${imported.length} conversation${imported.length === 1 ? '' : 's'}.`)
            await refresh()
        } catch (err) {
            console.error('Import failed:', err)
            setImportError(err.message || 'Import failed.')
            if (onStorageError) {
                try {
                    onStorageError(err)
                } catch (cbErr) {
                    console.error('onStorageError callback threw:', cbErr)
                }
            }
        }
    }

    const deleteClick = async (id) => {
        if (confirmDeleteId === id) await handleDelete(id)
        else setConfirmDeleteId(id)
    }

    return (
        <BskyDialog
            title="Conversations"
            icon={<Icons.chats/>}
            subtitle="Saved on this computer. Click a conversation to open it."
            width={800}
            onClose={onClose}
            footer={(
                <>
                    <span className="bsky-ms-foot-note"><Icons.info/>Conversations save automatically.</span>
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={onClose}>Done</button>
                </>
            )}
        >
            <div className="bsky-ms-toolbar">
                <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={handleNew}>
                    <Icons.plus/>New conversation
                </button>
                <button type="button" className="bsky-ms-btn" onClick={handleImportClick}>
                    <Icons.upload/>Import…
                </button>
                <button type="button" className="bsky-ms-btn" onClick={handleExportAll} disabled={conversations.length === 0}
                        title="Export all conversations as a JSON file">
                    <Icons.download/>Export all
                </button>
                <button type="button" className="bsky-ms-btn" onClick={handleExportAllAsHtml} disabled={conversations.length === 0}
                        title="Export all conversations as a self-contained HTML viewer">
                    <Icons.code/>Export all (HTML)
                </button>
                <label className="bsky-ms-check bsky-ms-toolbar-end" title="Include tool call steps (arguments and results) in exported files">
                    <input type="checkbox" checked={includeToolCalls} onChange={(e) => setIncludeToolCalls(e.target.checked)}/>
                    Include tool calls in exports
                </label>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/json,.json"
                    style={{display: 'none'}}
                    onChange={handleImportChange}
                />
            </div>

            {error && <div className="bsky-ms-alert bsky-ms-alert-error" role="alert">{error}</div>}
            {importError && <div className="bsky-ms-alert bsky-ms-alert-error" role="alert">Import failed: {importError}</div>}
            {importSuccess && <div className="bsky-ms-alert bsky-ms-alert-success" role="status">{importSuccess}</div>}

            {loading ? (
                <p className="bsky-ms-muted">Loading conversations…</p>
            ) : conversations.length === 0 ? (
                <div className="bsky-ms-card bsky-ms-empty-row bsky-ms-muted">
                    No saved conversations yet. Start chatting and your conversation will be saved automatically.
                </div>
            ) : (
                <ul className="bsky-ms-card bsky-ms-model-list bsky-ms-conv-list">
                    {conversations.map((meta) => {
                        const isActive = meta.id === activeConversationId
                        const isRenaming = renamingId === meta.id
                        const isConfirmingDelete = confirmDeleteId === meta.id
                        const name = meta.title || 'Untitled'
                        const details = [
                            `${meta.messageCount ?? 0} message${meta.messageCount === 1 ? '' : 's'}`,
                            meta.updatedAt ? `updated ${formatDateTime(meta.updatedAt)}` : '',
                            meta.size ? formatFileSize(meta.size) : '',
                        ].filter(Boolean).join(' · ')
                        return (
                            <li key={meta.id} className={`bsky-ms-conv-row ${isActive ? 'bsky-ms-conv-active' : ''}`}>
                                {isRenaming ? (
                                    <div className="bsky-ms-inline bsky-ms-conv-rename">
                                        <label htmlFor={`bsky-conv-rename-${meta.id}`} className="bsky-ms-visually-hidden">Conversation name</label>
                                        <input
                                            id={`bsky-conv-rename-${meta.id}`}
                                            type="text"
                                            className="bsky-ms-input"
                                            value={renameValue}
                                            autoFocus
                                            onChange={(e) => setRenameValue(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') commitRename()
                                                if (e.key === 'Escape') {
                                                    e.preventDefault()
                                                    setRenamingId(null)
                                                }
                                            }}
                                        />
                                        <button type="button" className="bsky-ms-btn" onClick={() => setRenamingId(null)}>Cancel</button>
                                        <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={commitRename}>Save</button>
                                    </div>
                                ) : (
                                    <>
                                        <button type="button" className="bsky-ms-conv-open" onClick={() => handleRestore(meta.id, false)}
                                                aria-current={isActive ? 'true' : undefined}>
                                            <span className="bsky-ms-checklist-title">
                                                <span className="bsky-ms-strong bsky-ms-truncate" title={name}>{name}</span>
                                                {isActive && <span className="bsky-ms-pill bsky-ms-pill-info">Active</span>}
                                            </span>
                                            <span className="bsky-ms-muted bsky-ms-conv-meta">{details}</span>
                                        </button>
                                        {isConfirmingDelete && <span className="bsky-ms-error-text bsky-ms-conv-confirm" role="status">Click again to delete</span>}
                                        <div className="bsky-ms-conv-actions">
                                            <button type="button" className="bsky-ms-icon-btn" onClick={() => beginRename(meta)}
                                                    aria-label={`Rename ${name}`} title="Rename"><Icons.pen/></button>
                                            <button type="button" className="bsky-ms-icon-btn" onClick={() => handleExportOne(meta.id)}
                                                    aria-label={`Export ${name} as JSON`} title="Export as JSON"><Icons.download/></button>
                                            <button type="button" className="bsky-ms-icon-btn" onClick={() => handleExportOneAsHtml(meta.id)}
                                                    aria-label={`Export ${name} as HTML`} title="Export as HTML"><Icons.code/></button>
                                            <button
                                                type="button"
                                                className={`bsky-ms-icon-btn bsky-ms-icon-btn-danger ${isConfirmingDelete ? 'bsky-ms-icon-btn-armed' : ''}`}
                                                onClick={() => deleteClick(meta.id)}
                                                onBlur={() => setConfirmDeleteId((cur) => (cur === meta.id ? null : cur))}
                                                aria-label={isConfirmingDelete ? `Confirm delete ${name}` : `Delete ${name}`}
                                                title={isConfirmingDelete ? 'Click again to confirm' : 'Delete conversation'}
                                            ><Icons.trash/></button>
                                        </div>
                                    </>
                                )}
                            </li>
                        )
                    })}
                </ul>
            )}
        </BskyDialog>
    )
}

export default Conversations
