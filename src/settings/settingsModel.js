import {OPENAI_MODEL_LIST_URL, createModelId} from '../utils/modelConfig'

export const AZURE_CHAT_SCOPE = 'https://cognitiveservices.azure.com/.default'
export const AZURE_MANAGEMENT_SCOPE = 'https://management.azure.com/.default'

// The three ways to connect, in the order the provider step offers them.
export const PROVIDERS = [
    {
        id: 'azure',
        name: 'Azure OpenAI',
        tile: 'Az',
        summary: 'Sign in with your work Microsoft account. No key to paste.',
        needs: 'Tenant, client ID and resource name from your Azure admin.',
    },
    {
        id: 'openai',
        name: 'OpenAI',
        tile: 'AI',
        summary: 'Use models from your OpenAI account.',
        needs: 'An API key.',
    },
    {
        id: 'manual',
        name: 'Other, OpenAI-compatible',
        tile: '{ }',
        summary: 'A company gateway, a local model server, or another provider.',
        needs: 'Its chat completions URL, and a key if it uses one.',
    },
]

export const getProvider = (id) => PROVIDERS.find((provider) => provider.id === id) || PROVIDERS[2]

export const createCredentialForm = (provider = 'openai') => {
    if (provider === 'azure') {
        return {
            provider,
            label: '',
            clientId: '',
            tenantId: '',
            resourceName: '',
            chatScopes: AZURE_CHAT_SCOPE,
            apiVersion: '2025-04-01-preview',
            modelListEnabled: false,
            modelListUrl: '',
            modelListScopes: AZURE_MANAGEMENT_SCOPE,
        }
    }
    if (provider === 'manual') {
        return {
            provider,
            label: '',
            endpoint: '',
            apiKey: '',
            modelListEnabled: false,
            modelListUrl: '',
        }
    }
    return {
        provider: 'openai',
        label: '',
        apiKey: '',
        modelListEnabled: true,
        modelListUrl: OPENAI_MODEL_LIST_URL,
    }
}

const blank = (value) => !String(value ?? '').trim()

/** The first problem with a connection form, as a sentence for the user; '' when it can be saved. */
export const validateCredential = (credential) => {
    if (credential.provider === 'openai' && blank(credential.apiKey)) {
        return 'Enter your OpenAI API key.'
    }
    if (credential.provider === 'azure') {
        if (blank(credential.tenantId) || blank(credential.clientId) || blank(credential.resourceName)) {
            return 'Enter the tenant, client ID and resource name.'
        }
        if (blank(credential.chatScopes) || blank(credential.apiVersion)) {
            return 'Chat scopes and API version (under Advanced) cannot be empty.'
        }
        if (credential.modelListEnabled && (blank(credential.modelListUrl) || blank(credential.modelListScopes))) {
            return 'Deployment listing needs a URL and scopes (under Advanced).'
        }
    }
    if (credential.provider === 'manual') {
        if (blank(credential.endpoint)) {
            return 'Enter the chat completions URL.'
        }
        if (credential.modelListEnabled && blank(credential.modelListUrl)) {
            return 'Model listing needs a model list URL (under Advanced).'
        }
    }
    return ''
}

const hostOf = (url) => {
    try {
        return new URL(url).host
    } catch (_) {
        return String(url || '')
    }
}

/**
 * The grey line under a connection's name. Organization connections never show keys, endpoints
 * or resource names: only an explicit label is meant for display there.
 */
export const describeCredential = (credential, {managed = false} = {}) => {
    if (!credential) return 'Provided by your organization'
    const provider = getProvider(credential.provider)
    const kind = credential.provider === 'manual' ? 'OpenAI-compatible' : provider.name
    if (managed) {
        return credential.provider === 'azure' ? `${kind} · uses your Microsoft work account` : kind
    }
    if (credential.provider === 'openai') {
        const key = String(credential.apiKey || '')
        return key.length >= 4 ? `${kind} · API key ending ${key.slice(-4)}` : kind
    }
    if (credential.provider === 'azure') {
        return credential.resourceName ? `${kind} · ${credential.resourceName}.openai.azure.com` : kind
    }
    return credential.endpoint ? `${kind} · ${hostOf(credential.endpoint)}` : kind
}

/**
 * Makes `names` the models of one connection. Models that stay keep their ids (the selected model
 * is remembered by id); the connection's models keep their place in the list, because the first
 * model in the list is the default.
 */
export const applyModelSelection = (models, credentialId, names) => {
    const wanted = [...new Set(names)]
    const existing = models.filter((model) => model.credentialId === credentialId)
    const kept = existing.filter((model) => wanted.includes(model.name))
    const keptNames = new Set(kept.map((model) => model.name))
    const added = wanted
        .filter((name) => !keptNames.has(name))
        .map((name) => ({id: createModelId(), name, credentialId, external: false}))
    const group = [...kept, ...added]

    const result = []
    let placed = false
    for (const model of models) {
        if (model.credentialId === credentialId) {
            if (!placed) {
                result.push(...group)
                placed = true
            }
        } else {
            result.push(model)
        }
    }
    if (!placed) result.push(...group)
    return result
}
