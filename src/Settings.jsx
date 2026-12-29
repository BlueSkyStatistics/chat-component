import React, {useEffect, useMemo, useRef, useState} from 'react'
import {createCredentialId, getCredentialLabel} from './utils/modelConfig'
import {getAzureAccessToken} from './utils/providers/azureAuth'
import ConnectionCard from './settings/ConnectionCard'
import ConnectionWizard from './settings/ConnectionWizard'
import DictationSettings from './settings/DictationSettings'
import {AZURE_CHAT_SCOPE, PROVIDERS, applyModelSelection} from './settings/settingsModel'
import './settings/Settings.css'

const LockIcon = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>
    </svg>
)

/** Header, scrolling body and footer shared by every view of the dialog. */
function DialogFrame({title, subtitle, header, error, body, footer, onClose}) {
    return (
        <>
            <div className="bsky-ms-band">
                <div className="bsky-ms-head">
                    <div className="bsky-ms-head-text">
                        <h2 id="bsky-ms-title" className="bsky-ms-title">{title}</h2>
                        {subtitle && <p className="bsky-ms-subtitle">{subtitle}</p>}
                    </div>
                    <button type="button" className="bsky-ms-icon-btn bsky-ms-close" onClick={onClose} aria-label="Close">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                    </button>
                </div>
                {header}
            </div>
            <div className="bsky-ms-body">
                {error && <div className="bsky-ms-alert bsky-ms-alert-error" role="alert">{error}</div>}
                {body}
            </div>
            <div className="bsky-ms-foot">{footer}</div>
        </>
    )
}

function ModelInUse({groups, selectedModelId, onSelectModel, editable}) {
    const hasModels = groups.some((group) => group.models.length)
    if (!hasModels) {
        return (
            <div className="bsky-ms-in-use">
                <span className="bsky-ms-in-use-label">Model in use</span>
                <span className="bsky-ms-muted">
                    {editable ? 'No model yet. Add a connection to get started.' : 'Your organization has not provided any models yet. Contact your IT team.'}
                </span>
            </div>
        )
    }
    return (
        <div className="bsky-ms-in-use">
            <label htmlFor="bsky-ms-model-in-use" className="bsky-ms-in-use-label">Model in use</label>
            <select
                id="bsky-ms-model-in-use"
                className="bsky-ms-select"
                value={selectedModelId || ''}
                onChange={(event) => onSelectModel?.(event.target.value)}
            >
                {!selectedModelId && <option value="">Choose a model</option>}
                {groups.filter((group) => group.models.length).map((group) => (
                    <optgroup key={group.key} label={group.label}>
                        {group.models.map((model) => (
                            <option key={model.id} value={model.id}>{model.name}</option>
                        ))}
                    </optgroup>
                ))}
            </select>
        </div>
    )
}

const TABS = [{id: 'models', label: 'AI models'}, {id: 'dictation', label: 'Dictation'}]

/** Models | Dictation, in the header band. Arrow keys move between them. */
function SettingsTabs({tab, onChange}) {
    const onKeyDown = (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
        event.preventDefault()
        const index = TABS.findIndex((item) => item.id === tab)
        const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
        onChange(next.id)
        document.getElementById(`bsky-ms-tab-${next.id}`)?.focus()
    }
    return (
        <div className="bsky-ms-tabs" role="tablist" aria-label="Settings" onKeyDown={onKeyDown}>
            {TABS.map((item) => (
                <button
                    key={item.id}
                    id={`bsky-ms-tab-${item.id}`}
                    type="button"
                    role="tab"
                    className="bsky-ms-tab"
                    aria-selected={tab === item.id}
                    aria-controls="bsky-ms-tabpanel"
                    tabIndex={tab === item.id ? 0 : -1}
                    onClick={() => onChange(item.id)}
                >
                    {item.label}
                </button>
            ))}
        </div>
    )
}

function ProviderChoices({onPick}) {
    return (
        <div className="bsky-ms-empty">
            <div className="bsky-ms-empty-text">
                <h3 className="bsky-ms-h3">Connect an AI provider to get started</h3>
                <p className="bsky-ms-muted">The AI Assistant needs a model to talk to. Choose where yours comes from; you can add more later.</p>
            </div>
            {PROVIDERS.map((provider) => (
                <button key={provider.id} type="button" className="bsky-ms-choice" onClick={() => onPick(provider.id)}>
                    <span className={`bsky-ms-tile ${provider.id === 'azure' ? 'bsky-ms-tile-azure' : ''}`} aria-hidden="true">{provider.tile}</span>
                    <span className="bsky-ms-option-text">
                        <span className="bsky-ms-strong">{provider.name}</span>
                        <span className="bsky-ms-muted">{provider.summary}</span>
                    </span>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
                </button>
            ))}
        </div>
    )
}

/**
 * The AI models dialog. `addModelFormVisible` false = the organization manages models: the user
 * can only choose between them. Every change is saved straight away through onSave.
 * `dictation`: the chat's dictation adapter; with a `settings` object it adds a Dictation tab.
 */
function Settings({models, credentials, onSave, onClose, addModelFormVisible, selectedModelId, onSelectModel, dictation, initialTab = 'models'}) {
    const editable = !!addModelFormVisible
    const hasDictationTab = !!dictation?.settings
    const [tab, setTab] = useState(hasDictationTab ? initialTab : 'models')
    // {name: 'home'} or {name: 'wizard', mode: 'add' | 'edit' | 'models', credentialId?, provider?}
    const [view, setView] = useState({name: 'home'})
    const [formError, setFormError] = useState('')
    const [signIns, setSignIns] = useState({})
    const dialogRef = useRef(null)

    useEffect(() => {
        dialogRef.current?.focus()
    }, [view.name])

    // Escape closes the dialog wherever focus is (a button that disables itself drops focus to the page)
    useEffect(() => {
        const onKeyDown = (event) => {
            if (event.key === 'Escape') onClose()
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
    }, [onClose])

    const credentialsById = useMemo(
        () => new Map(credentials.map((credential) => [credential.id, credential])),
        [credentials]
    )

    // One group per connection, plus models with no connection (fetched from an organization's
    // model-list service). Organization groups are never editable.
    const groups = useMemo(() => {
        const byCredential = new Map(credentials.map((credential) => [credential.id, {credential, models: []}]))
        const unassigned = {credential: null, models: []}
        models.forEach((model) => {
            const group = byCredential.get(model.credentialId) || unassigned
            group.models.push(model)
        })
        return [...byCredential.values(), ...(unassigned.models.length ? [unassigned] : [])].map((group) => {
            const managed = !editable || !group.credential || !!group.credential.restricted
            const label = !group.credential ? 'Your organization'
                : managed ? group.credential.label?.trim() || 'Managed connection'
                    : getCredentialLabel(group.credential)
            return {...group, managed, label, key: group.credential?.id || 'unassigned'}
        })
    }, [credentials, models, editable])

    const orgGroups = groups.filter((group) => group.managed)
    const ownGroups = groups.filter((group) => !group.managed)

    // '' when saved, else the message to show
    const save = async (nextModels, nextCredentials) => {
        try {
            await onSave(nextModels, nextCredentials)
            return ''
        } catch (error) {
            return error.message || 'Could not save model settings.'
        }
    }

    const persist = async (nextModels, nextCredentials) => {
        setFormError('')
        const error = await save(nextModels, nextCredentials)
        if (error) setFormError(error)
        return !error
    }

    const isLocked = (credential) => !editable || !credential || credential.restricted

    const removeConnection = async (credential) => {
        if (isLocked(credential)) return
        if (!window.confirm(`Remove ${getCredentialLabel(credential)} and its models?`)) return
        await persist(
            models.filter((model) => model.credentialId !== credential.id),
            credentials.filter((item) => item.id !== credential.id)
        )
    }

    const removeModel = async (model) => {
        if (model.external || isLocked(credentialsById.get(model.credentialId))) return
        await persist(models.filter((item) => item.id !== model.id), credentials)
    }

    const signIn = async (credential) => {
        setSignIns((previous) => ({...previous, [credential.id]: {status: 'pending'}}))
        try {
            await getAzureAccessToken(credential, credential.chatScopes, [AZURE_CHAT_SCOPE])
            setSignIns((previous) => ({...previous, [credential.id]: {status: 'ok'}}))
        } catch (error) {
            setSignIns((previous) => ({...previous, [credential.id]: {status: 'error', message: error.message || 'Sign-in failed.'}}))
        }
    }

    const submitWizard = async ({credential, modelNames}) => {
        let error
        if (view.mode === 'add') {
            const saved = {...credential, id: createCredentialId(), label: credential.label.trim()}
            error = await save(applyModelSelection(models, saved.id, modelNames), [...credentials, saved])
        } else if (view.mode === 'edit') {
            if (isLocked(credentialsById.get(credential.id))) return false
            const saved = {...credential, label: credential.label.trim()}
            error = await save(models, credentials.map((item) => item.id === saved.id ? saved : item))
        } else {
            if (isLocked(credentialsById.get(credential.id))) return false
            error = await save(applyModelSelection(models, credential.id, modelNames), credentials)
        }
        if (error) throw new Error(error)
        setView({name: 'home'})
        return true
    }

    const renderCard = (group) => (
        <ConnectionCard
            key={group.key}
            credential={group.credential}
            label={group.label}
            models={group.models}
            selectedModelId={selectedModelId}
            managed={group.managed}
            editable={!group.managed}
            signIn={group.credential ? signIns[group.credential.id] : undefined}
            onSignIn={signIn}
            onEdit={(credential) => setView({name: 'wizard', mode: 'edit', credentialId: credential.id})}
            onRemove={removeConnection}
            onRemoveModel={removeModel}
            onEditModels={(credential) => setView({name: 'wizard', mode: 'models', credentialId: credential.id})}
        />
    )

    const frame = (props) => <DialogFrame onClose={onClose} {...props}/>
    // With tabs, the body is the selected tab's panel.
    const inPanel = (children) => hasDictationTab
        ? <div id="bsky-ms-tabpanel" role="tabpanel" aria-labelledby="bsky-ms-tab-models">{children}</div>
        : children

    let content
    if (view.name === 'wizard') {
        const credential = view.credentialId ? credentialsById.get(view.credentialId) : null
        content = (
            <ConnectionWizard
                key={`${view.mode}-${view.credentialId || view.provider || ''}`}
                mode={view.mode}
                credential={credential}
                initialProvider={view.provider}
                existingModelNames={credential ? models.filter((model) => model.credentialId === credential.id).map((model) => model.name) : []}
                onSubmit={submitWizard}
                onCancel={() => setView({name: 'home'})}
                frame={frame}
            />
        )
    } else if (tab === 'dictation' && hasDictationTab) {
        content = frame({
            title: 'Dictation',
            subtitle: 'Speak your message to the AI Assistant instead of typing it.',
            header: <SettingsTabs tab={tab} onChange={(next) => { setFormError(''); setTab(next) }}/>,
            error: formError,
            body: (
                <div id="bsky-ms-tabpanel" role="tabpanel" aria-labelledby="bsky-ms-tab-dictation">
                    <DictationSettings settings={dictation.settings} credentials={credentials} onError={setFormError}/>
                </div>
            ),
            footer: (
                <>
                    <span className="bsky-ms-foot-note">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>
                        Changes save automatically.
                    </span>
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={onClose}>Done</button>
                </>
            ),
        })
    } else {
        content = frame({
            title: 'AI models',
            header: hasDictationTab ? <SettingsTabs tab={tab} onChange={(next) => { setFormError(''); setTab(next) }}/> : undefined,
            subtitle: editable ? 'Pick the model the AI Assistant uses, or connect your own provider.' : 'Pick the model the AI Assistant uses.',
            error: formError,
            body: inPanel(
                <>
                    {!editable && (
                        <div className="bsky-ms-banner">
                            <LockIcon/>
                            <div>
                                <span className="bsky-ms-strong">Your organization manages AI models</span>
                                <span>You can choose between the models below. Adding your own providers is turned off. To request another model, contact your IT team.</span>
                            </div>
                        </div>
                    )}
                    {(groups.length > 0 || !editable) && (
                        <ModelInUse groups={groups} selectedModelId={selectedModelId} onSelectModel={onSelectModel} editable={editable}/>
                    )}
                    {editable && orgGroups.length > 0 && (
                        <div className="bsky-ms-section">
                            <h3 className="bsky-ms-section-title"><LockIcon/>From your organization</h3>
                            {orgGroups.map(renderCard)}
                        </div>
                    )}
                    {!editable && orgGroups.length > 0 && (
                        <div className="bsky-ms-section">{orgGroups.map(renderCard)}</div>
                    )}
                    {editable && groups.length === 0 && (
                        <ProviderChoices onPick={(provider) => setView({name: 'wizard', mode: 'add', provider})}/>
                    )}
                    {editable && groups.length > 0 && (
                        <div className="bsky-ms-section">
                            {orgGroups.length > 0 && <h3 className="bsky-ms-section-title">Your connections</h3>}
                            {ownGroups.map(renderCard)}
                            <button type="button" className="bsky-ms-btn bsky-ms-add-connection" onClick={() => setView({name: 'wizard', mode: 'add'})}>
                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                                Add connection
                            </button>
                        </div>
                    )}
                </>
            ),
            footer: (
                <>
                    <span className="bsky-ms-foot-note">
                        {editable && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>}
                        {editable ? 'Changes save automatically.' : ''}
                    </span>
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={onClose}>Done</button>
                </>
            ),
        })
    }

    return (
        <div className="bsky-ms-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
            <div
                ref={dialogRef}
                className="bsky-ms"
                role="dialog"
                aria-modal="true"
                aria-labelledby="bsky-ms-title"
                tabIndex={-1}
            >
                {content}
            </div>
        </div>
    )
}

export default Settings
