import React, {useEffect, useMemo, useState} from 'react'
import {parseModelNames} from '../utils/modelConfig'
import {credentialHasModelList, listCredentialModels} from '../utils/providers/modelListing'
import {getAzureAccessToken} from '../utils/providers/azureAuth'
import {
    AZURE_CHAT_SCOPE,
    PROVIDERS,
    createCredentialForm,
    getProvider,
    validateCredential,
} from './settingsModel'

const STEPS = ['Provider', 'Connect', 'Models']

function Stepper({step}) {
    return (
        <ol className="bsky-ms-stepper" aria-label="Steps">
            {STEPS.map((name, index) => {
                const number = index + 1
                const state = number < step ? 'done' : number === step ? 'current' : 'todo'
                return (
                    <li key={name} className={`bsky-ms-step bsky-ms-step-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                        <span className="bsky-ms-step-num" aria-hidden="true">{state === 'done' ? '✓' : `${number} ·`}</span>
                        {name}
                    </li>
                )
            })}
        </ol>
    )
}

function Field({id, label, help, type = 'text', value, onChange, placeholder, suffix, autoFocus}) {
    const input = (
        <input
            id={id}
            type={type}
            className="bsky-ms-input"
            value={value || ''}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
            aria-describedby={help ? `${id}-help` : undefined}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
        />
    )
    return (
        <div className="bsky-ms-field">
            <label htmlFor={id}>{label}</label>
            {suffix ? <div className="bsky-ms-input-suffix">{input}<span>{suffix}</span></div> : input}
            {help && <span id={`${id}-help`} className="bsky-ms-help">{help}</span>}
        </div>
    )
}

function ProviderStep({provider, onChange}) {
    return (
        <fieldset className="bsky-ms-fieldset">
            <legend>Where do your models come from?</legend>
            {PROVIDERS.map((option) => (
                <label key={option.id} className={`bsky-ms-option ${provider === option.id ? 'bsky-ms-option-selected' : ''}`}>
                    <input type="radio" name="bsky-ms-provider" checked={provider === option.id} onChange={() => onChange(option.id)}/>
                    <span className={`bsky-ms-tile ${option.id === 'azure' ? 'bsky-ms-tile-azure' : ''}`} aria-hidden="true">{option.tile}</span>
                    <span className="bsky-ms-option-text">
                        <span className="bsky-ms-strong">{option.name}</span>
                        <span className="bsky-ms-muted">{option.summary}</span>
                        <span>You'll need: {option.needs.charAt(0).toLowerCase() + option.needs.slice(1)}</span>
                    </span>
                </label>
            ))}
        </fieldset>
    )
}

function TestResult({test}) {
    if (test.status === 'testing') return <span className="bsky-ms-muted" role="status">Checking…</span>
    if (test.status === 'ok') {
        return (
            <span className="bsky-ms-success-text" role="status">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>
                {test.message}
            </span>
        )
    }
    if (test.status === 'error') return <span className="bsky-ms-error-text" role="alert">{test.message}</span>
    return null
}

function ConnectStep({form, setForm, test, onTest, isEdit}) {
    const set = (name) => (value) => setForm({...form, [name]: value})
    const canTest = form.provider === 'azure' || credentialHasModelList(form)
    const provider = form.provider
    return (
        <div className="bsky-ms-stack">
            {provider === 'azure' && (
                <p className="bsky-ms-muted bsky-ms-lead">
                    Ask your Azure admin for these three values. You sign in with your own work account; no key is stored.
                </p>
            )}
            <Field id="bsky-ms-label" label="Name" value={form.label} onChange={set('label')}
                   placeholder={getProvider(provider).name} autoFocus={!isEdit}
                   help="Shown in the model picker. Use something you'll recognise."/>
            {provider === 'openai' && (
                <Field id="bsky-ms-apikey" label="API key" type="password" value={form.apiKey} onChange={set('apiKey')}
                       help="Find it under API keys in your OpenAI account. Stored encrypted on this computer."/>
            )}
            {provider === 'azure' && (
                <>
                    <div className="bsky-ms-grid-2">
                        <Field id="bsky-ms-tenant" label="Tenant" value={form.tenantId} onChange={set('tenantId')}
                               placeholder="contoso.onmicrosoft.com" help="Domain or directory (tenant) ID."/>
                        <Field id="bsky-ms-client" label="Client ID" value={form.clientId} onChange={set('clientId')}
                               help="The app registration's application ID."/>
                    </div>
                    <Field id="bsky-ms-resource" label="Resource name" value={form.resourceName} onChange={set('resourceName')}
                           suffix=".openai.azure.com"/>
                </>
            )}
            {provider === 'manual' && (
                <>
                    <Field id="bsky-ms-endpoint" label="Chat completions URL" value={form.endpoint} onChange={set('endpoint')}
                           placeholder="https://gateway.example.com/v1/chat/completions"/>
                    <Field id="bsky-ms-manualkey" label="API key (optional)" type="password" value={form.apiKey} onChange={set('apiKey')}/>
                </>
            )}

            <div className="bsky-ms-test-row">
                {canTest ? (
                    <>
                        <button type="button" className="bsky-ms-btn" onClick={onTest} disabled={test.status === 'testing'}>
                            {provider === 'azure' ? 'Sign in with Microsoft' : 'Test connection'}
                        </button>
                        <TestResult test={test}/>
                    </>
                ) : (
                    <span className="bsky-ms-help">Add a model list URL under Advanced to test this connection. Otherwise you'll find out on your first message.</span>
                )}
            </div>

            <details className="bsky-ms-advanced">
                <summary>{provider === 'azure' ? 'Advanced: scopes, API version, deployment listing' : 'Advanced'}</summary>
                <div className="bsky-ms-stack">
                    {provider === 'azure' && (
                        <>
                            <Field id="bsky-ms-chatscopes" label="Chat scopes (comma-separated)" value={form.chatScopes} onChange={set('chatScopes')}/>
                            <Field id="bsky-ms-apiversion" label="API version" value={form.apiVersion} onChange={set('apiVersion')}/>
                        </>
                    )}
                    <label className="bsky-ms-check">
                        <input type="checkbox" checked={!!form.modelListEnabled} onChange={(event) => setForm({...form, modelListEnabled: event.target.checked})}/>
                        {provider === 'azure' ? 'List deployments from Azure (needs Reader access on the resource)' : 'List available models from the provider'}
                    </label>
                    {form.modelListEnabled && (
                        <Field id="bsky-ms-listurl" label={provider === 'azure' ? 'Deployment list URL' : 'Model list URL'}
                               value={form.modelListUrl} onChange={set('modelListUrl')}
                               help={provider === 'openai' ? 'Leave as is unless you use a proxy.' : undefined}/>
                    )}
                    {provider === 'azure' && form.modelListEnabled && (
                        <Field id="bsky-ms-listscopes" label="Deployment list scopes (comma-separated)" value={form.modelListScopes} onChange={set('modelListScopes')}/>
                    )}
                </div>
            </details>
        </div>
    )
}

function ModelsStep({form, listed, listing, onRetry, selected, setSelected}) {
    const [search, setSearch] = useState('')
    const [extra, setExtra] = useState('')
    const all = useMemo(() => [...new Set([...selected, ...listed.names])], [selected, listed.names])
    const shown = all.filter((name) => name.toLowerCase().includes(search.trim().toLowerCase()))
    const canList = credentialHasModelList(form)
    const toggle = (name) => setSelected(selected.includes(name) ? selected.filter((item) => item !== name) : [...selected, name])
    const addExtra = () => {
        const names = parseModelNames(extra)
        if (!names.length) return
        setSelected([...new Set([...selected, ...names])])
        setExtra('')
    }

    return (
        <div className="bsky-ms-stack bsky-ms-models-step">
            <div className="bsky-ms-row-between">
                <h3 className="bsky-ms-h3">Which models should appear in the chat?</h3>
                <span className="bsky-ms-muted" aria-live="polite">{selected.length} selected</span>
            </div>
            {listing && <span className="bsky-ms-muted" role="status">Loading models…</span>}
            {listed.error && (
                <div className="bsky-ms-alert bsky-ms-alert-error" role="alert">
                    {listed.error}
                    <button type="button" className="bsky-ms-btn bsky-ms-btn-text" onClick={onRetry}>Try again</button>
                </div>
            )}
            {!canList && (
                <p className="bsky-ms-help bsky-ms-lead">This connection can't list its models. Add them by name below.</p>
            )}
            {all.length > 8 && (
                <>
                    <label htmlFor="bsky-ms-search" className="bsky-ms-visually-hidden">Search models</label>
                    <input id="bsky-ms-search" className="bsky-ms-input" placeholder={`Search ${all.length} models`}
                           value={search} onChange={(event) => setSearch(event.target.value)}/>
                </>
            )}
            {all.length > 0 && (
                <ul className="bsky-ms-checklist" aria-label="Models">
                    {shown.map((name) => (
                        <li key={name}>
                            <label className={selected.includes(name) ? 'bsky-ms-checked' : ''}>
                                <input type="checkbox" checked={selected.includes(name)} onChange={() => toggle(name)}/>
                                <span>{name}</span>
                            </label>
                        </li>
                    ))}
                    {shown.length === 0 && <li className="bsky-ms-muted bsky-ms-empty-row">No models match "{search}".</li>}
                </ul>
            )}
            <div className="bsky-ms-field">
                <label htmlFor="bsky-ms-extra">{canList ? 'Not listed? Add by name' : 'Model names'}</label>
                <div className="bsky-ms-inline">
                    <input id="bsky-ms-extra" className="bsky-ms-input" value={extra} placeholder="e.g. gpt-4o, gpt-4o-mini"
                           onChange={(event) => setExtra(event.target.value)}
                           onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addExtra() } }}/>
                    <button type="button" className="bsky-ms-btn" onClick={addExtra} disabled={!extra.trim()}>Add</button>
                </div>
                {form.provider === 'azure' && <span className="bsky-ms-help">For Azure, use the deployment name.</span>}
            </div>
        </div>
    )
}

/**
 * Adding a connection (mode "add": provider → connect → models), editing one (mode "edit": the
 * connect step alone) or changing its models (mode "models": the models step alone).
 * onSubmit({credential, modelNames}) saves; it returns false when saving failed.
 */
function ConnectionWizard({mode, credential, initialProvider, existingModelNames = [], onSubmit, onCancel, frame}) {
    const [step, setStep] = useState(mode === 'add' ? (initialProvider ? 2 : 1) : mode === 'edit' ? 2 : 3)
    const [provider, setProvider] = useState(credential?.provider || initialProvider || 'azure')
    const [form, setForm] = useState(() => credential
        ? {...createCredentialForm(credential.provider), ...credential}
        : createCredentialForm(initialProvider || 'azure'))
    const [test, setTest] = useState({status: 'idle', message: ''})
    const [listed, setListed] = useState({names: [], error: '', loaded: false})
    const [listing, setListing] = useState(false)
    const [selected, setSelected] = useState(existingModelNames)
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)

    const updateForm = (next) => {
        setForm(next)
        setTest({status: 'idle', message: ''})
        setListed({names: [], error: '', loaded: false})
    }

    const loadModels = async () => {
        if (!credentialHasModelList(form)) return null
        setListing(true)
        try {
            const names = await listCredentialModels(form)
            setListed({names, error: '', loaded: true})
            return names
        } catch (listError) {
            setListed({names: [], error: listError.message || 'Could not list models.', loaded: true})
            throw listError
        } finally {
            setListing(false)
        }
    }

    useEffect(() => {
        if (step === 3 && !listed.loaded && !listing && credentialHasModelList(form)) {
            loadModels().catch(() => {})
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [step])

    const runTest = async () => {
        const problem = validateCredential(form)
        if (problem) {
            setTest({status: 'error', message: problem})
            return
        }
        setTest({status: 'testing', message: ''})
        try {
            if (credentialHasModelList(form)) {
                const names = await loadModels()
                setTest({status: 'ok', message: `Connected. ${names.length} ${names.length === 1 ? 'model' : 'models'} available.`})
            } else {
                await getAzureAccessToken(form, form.chatScopes, [AZURE_CHAT_SCOPE])
                setTest({status: 'ok', message: 'Signed in.'})
            }
        } catch (testError) {
            setTest({status: 'error', message: testError.message || 'Could not connect.'})
        }
    }

    const submit = async (payload) => {
        setSaving(true)
        setError('')
        try {
            const saved = await onSubmit(payload)
            if (saved === false) setSaving(false)
        } catch (submitError) {
            setError(submitError.message || 'Could not save.')
            setSaving(false)
        }
    }

    const next = () => {
        setError('')
        if (step === 1) {
            if (form.provider !== provider) updateForm(createCredentialForm(provider))
            setStep(2)
            return
        }
        if (step === 2) {
            const problem = validateCredential(form)
            if (problem) {
                setError(problem)
                return
            }
            if (mode === 'edit') {
                submit({credential: form})
                return
            }
            setStep(3)
            return
        }
        submit({credential: form, modelNames: selected})
    }

    const back = () => {
        setError('')
        if (mode === 'add' && step > 1) setStep(step - 1)
        else onCancel()
    }

    const label = form.label?.trim() || getProvider(form.provider).name
    const title = mode === 'edit' ? `Edit ${label}`
        : mode === 'models' ? `Models: ${label}`
            : step === 1 ? 'Add connection' : `Add connection: ${getProvider(form.provider).name}`
    const primary = step === 1 ? 'Continue'
        : step === 2 ? (mode === 'edit' ? 'Save' : 'Continue')
            : mode === 'models' ? 'Save'
                : selected.length ? `Add ${selected.length} ${selected.length === 1 ? 'model' : 'models'}` : 'Save without models'
    const backLabel = mode === 'add' && step > 1 ? 'Back' : 'Cancel'

    return frame({
        title,
        error,
        header: mode === 'add' ? <Stepper step={step}/> : null,
        body: (
            <>
                {step === 1 && <ProviderStep provider={provider} onChange={setProvider}/>}
                {step === 2 && <ConnectStep form={form} setForm={updateForm} test={test} onTest={runTest} isEdit={mode === 'edit'}/>}
                {step === 3 && (
                    <ModelsStep form={form} listed={listed} listing={listing} onRetry={() => loadModels().catch(() => {})}
                                selected={selected} setSelected={setSelected}/>
                )}
            </>
        ),
        footer: (
            <>
                <button type="button" className="bsky-ms-btn" onClick={back} disabled={saving}>{backLabel}</button>
                <button type="button" className="bsky-ms-btn bsky-ms-btn-primary" onClick={next} disabled={saving}>{primary}</button>
            </>
        ),
    })
}

export default ConnectionWizard
