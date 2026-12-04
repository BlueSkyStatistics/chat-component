import React from 'react'
import {describeCredential, getProvider} from './settingsModel'

const SIGN_IN_PILLS = {
    pending: {className: 'bsky-ms-pill-neutral', text: 'Signing in…'},
    ok: {className: 'bsky-ms-pill-success', text: 'Signed in'},
    error: {className: 'bsky-ms-pill-warning', text: 'Sign-in failed'},
}

/**
 * One connection on the home list: its name, what it is, and its models, always visible.
 * `editable` = the user may edit or remove it and change its models (never for an organization's).
 */
function ConnectionCard({
    credential,
    label,
    models,
    selectedModelId,
    managed,
    editable,
    signIn,
    onSignIn,
    onEdit,
    onRemove,
    onRemoveModel,
    onEditModels,
}) {
    const tile = credential ? getProvider(credential.provider).tile : 'IT'
    const isAzure = credential?.provider === 'azure'
    const pill = isAzure && signIn ? SIGN_IN_PILLS[signIn.status] : null

    return (
        <section className={`bsky-ms-card ${managed ? 'bsky-ms-card-managed' : ''}`} aria-label={label}>
            <div className="bsky-ms-card-head">
                <div className={`bsky-ms-tile ${isAzure ? 'bsky-ms-tile-azure' : ''}`} aria-hidden="true">{tile}</div>
                <div className="bsky-ms-card-title">
                    <span className="bsky-ms-card-name">{label}</span>
                    <span className="bsky-ms-muted">{describeCredential(credential, {managed})}</span>
                </div>
                {pill && (
                    <span className={`bsky-ms-pill ${pill.className}`} title={signIn.status === 'error' ? signIn.message : undefined}>
                        {pill.text}
                    </span>
                )}
                {isAzure && signIn?.status !== 'ok' && (
                    <button type="button" className="bsky-ms-btn" onClick={() => onSignIn(credential)} disabled={signIn?.status === 'pending'}>
                        Sign in
                    </button>
                )}
                {editable && (
                    <>
                        <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={() => onEdit(credential)} aria-label={`Edit ${label}`}>
                            Edit
                        </button>
                        <button type="button" className="bsky-ms-btn bsky-ms-btn-text bsky-ms-btn-danger" onClick={() => onRemove(credential)} aria-label={`Remove ${label}`}>
                            Remove
                        </button>
                    </>
                )}
            </div>
            {isAzure && signIn?.status === 'error' && (
                <div className="bsky-ms-card-row bsky-ms-card-note bsky-ms-error-text" role="alert">{signIn.message}</div>
            )}
            {models.length === 0 && (
                <div className="bsky-ms-card-row bsky-ms-muted">No models yet.</div>
            )}
            <ul className="bsky-ms-model-list">
                {models.map((model) => (
                    <li key={model.id || model.name} className="bsky-ms-card-row">
                        <span className={`bsky-ms-model-name ${model.id === selectedModelId ? 'bsky-ms-strong' : ''}`}>{model.name}</span>
                        {model.id === selectedModelId && <span className="bsky-ms-pill bsky-ms-pill-info">In use</span>}
                        {editable && !model.external && (
                            <button
                                type="button"
                                className="bsky-ms-icon-btn"
                                onClick={() => onRemoveModel(model)}
                                aria-label={`Remove model ${model.name}`}
                                title="Remove model"
                            >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
                            </button>
                        )}
                    </li>
                ))}
            </ul>
            {editable && (
                <div className="bsky-ms-card-row bsky-ms-card-actions">
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={() => onEditModels(credential)} aria-label={`Add models to ${label}`}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                        Add models
                    </button>
                </div>
            )}
        </section>
    )
}

export default ConnectionCard
