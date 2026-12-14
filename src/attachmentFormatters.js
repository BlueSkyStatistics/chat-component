import {toModelAttachment} from './utils/tableData'

// Initialize templates object in window if it doesn't exist
if (typeof window !== 'undefined' && !window.attachmentTemplates) {
    window.attachmentTemplates = '__PRELOADED_TEMPLATES__' in window ? {...__PRELOADED_TEMPLATES__} : {}
    // Initialize with preloaded templates from Vite build
}

// Map of attachment types to their default templates
const defaultAttachmentTemplates = {
    code: '```{{language}}\n{{data}}\n```',
    // chart: '![{{title}}]({{data}})',
    table: '{{data}}',
};

// Get template from window object or fallback to default
const getTemplate = (type) => {
    if (type === 'chart') {
        // Charts are handled as images, no template needed
        return null;
    }
    if (typeof window !== 'undefined' && window.attachmentTemplates[type]) {
        return typeof window.attachmentTemplates[type] === 'function' ?
            window.attachmentTemplates[type]() :
            window.attachmentTemplates[type]
    }
    return defaultAttachmentTemplates[type] || null;
};

// Allow runtime updates to templates
export const setTemplate = (type, template) => {
    if (typeof window !== 'undefined') {
        window.attachmentTemplates = window.attachmentTemplates || {};
        window.attachmentTemplates[type] = template;
    }
};
/**
 * Gets the optional system message preloaded from attachmentTemplates/system.template.
 * The value can also be overridden at runtime through window.attachmentTemplates.system.
 * @returns {string} System message content, or an empty string when it is not configured
 */
export const getSystemMessage = () => {
    const template = typeof window !== 'undefined'
        ? window.attachmentTemplates?.system
        : null;
    const value = typeof template === 'function' ? template() : template;

    return typeof value === 'string' ? value : '';
};

const applyTemplate = (template, data, metadata = {}) => {
    let result = template;
    // Replace metadata placeholders
    for (const [key, value] of Object.entries(metadata)) {
        result = result.replace(new RegExp(`{{${key}}}`, 'g'), () => (value || ''));
    }
    // Replace data placeholder (a function, so "$&" etc. in the data stay literal)
    result = result.replace(/{{data}}/g, () => data);
    return result;
};

/**
 * Format a single attachment based on its type
 * @param {Object} attachment - The attachment object to format
 * @param {string} attachment.type - The type of attachment ('code', 'chart', 'table')
 * @param {string|Object} attachment.data - The attachment data (tables: structured data or legacy HTML)
 * @param {Object} attachment.metadata - Additional metadata for the attachment
 * @returns {string} Formatted attachment string
 */
export const formatAttachment = (rawAttachment) => {
    // Tables are sent as compact text built from their data, never as HTML.
    const attachment = toModelAttachment(rawAttachment);
    const template = getTemplate(attachment.type);
    return template ? applyTemplate(template, attachment.data, attachment.metadata) : attachment.data;
};

// Building request messages from chat messages (formatMessage) lives in
// src/messagePipeline/requestTransforms.js; this file only owns the templates.
