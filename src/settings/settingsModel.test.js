import {describe, expect, it} from 'vitest'
import {applyModelSelection, describeCredential, validateCredential, createCredentialForm} from './settingsModel'

describe('applyModelSelection', () => {
    const models = [
        {id: 'a', name: 'alpha', credentialId: 'c1'},
        {id: 'x', name: 'other', credentialId: 'c2'},
        {id: 'b', name: 'beta', credentialId: 'c1'},
    ]

    it('keeps ids of models that stay, adds new ones and drops unticked ones', () => {
        const result = applyModelSelection(models, 'c1', ['beta', 'gamma'])
        expect(result.map((model) => model.name)).toEqual(['beta', 'gamma', 'other'])
        expect(result[0].id).toBe('b')
        expect(result[1]).toMatchObject({name: 'gamma', credentialId: 'c1', external: false})
    })

    it('keeps the connection where it was in the list, since the first model is the default', () => {
        const result = applyModelSelection(models, 'c2', ['other', 'new'])
        expect(result.map((model) => model.name)).toEqual(['alpha', 'other', 'new', 'beta'])
    })

    it('appends a connection that had no models', () => {
        const result = applyModelSelection(models, 'c3', ['z'])
        expect(result.map((model) => model.name)).toEqual(['alpha', 'other', 'beta', 'z'])
    })
})

describe('describeCredential', () => {
    it('never shows keys or endpoints of an organization connection', () => {
        const credential = {provider: 'manual', endpoint: 'https://secret.example/chat', apiKey: 'k'}
        expect(describeCredential(credential, {managed: true})).toBe('OpenAI-compatible')
        expect(describeCredential(credential)).toBe('OpenAI-compatible · secret.example')
    })

    it('shows only the last four characters of an OpenAI key', () => {
        expect(describeCredential({provider: 'openai', apiKey: 'sk-abcdef1234'})).toBe('OpenAI · API key ending 1234')
    })
})

describe('validateCredential', () => {
    it('needs the three Azure values', () => {
        expect(validateCredential(createCredentialForm('azure'))).toBe('Enter the tenant, client ID and resource name.')
        expect(validateCredential({...createCredentialForm('azure'), tenantId: 't', clientId: 'c', resourceName: 'r'})).toBe('')
    })
})
