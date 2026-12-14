// Table attachments: the chat keeps a table as plain data and sends the model a
// compact text form of it instead of the table's HTML.
//
// Stored shape (attachment.data of a 'table' attachment):
//   {
//     kind: 'table',
//     caption: string,
//     head: Row[],   // header rows (thead, or leading all-<th> rows)
//     body: Row[],
//     foot: Row[],   // tfoot rows, usually footnotes
//   }
//   Row  = Cell[]
//   Cell = string                                   // plain data cell
//        | {text, colSpan?, rowSpan?, header?}      // merged and/or <th> cell
//
// Older conversations (and hosts that still send HTML) hold the table's HTML
// string instead. getTableData() accepts both, so display, requests and
// fetchAttachmentById work on old and new attachments alike.
//
// Text form (tableToText), markdown-like, one line per row:
//   Table: <caption>
//   | Variable | Group A / Mean | Group A / SD |
//   |---|---|---|
//   | Age | 34.2 | 5.1 |
//   Note: <tfoot text>
// Multi-row headers with column spans are flattened to "upper / lower" labels;
// a body cell spanning rows is repeated in each row it covers (the value holds
// for all of them); a body cell spanning columns is written once, followed by
// empty cells. Columns and rows that are empty everywhere are dropped.

export const TABLE_KIND = 'table'

const MAX_CACHE = 64
const parseCache = new Map()

const collapse = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

const isHidden = (element) => {
    const style = element.getAttribute?.('style') || ''
    return /display\s*:\s*none/i.test(style) || element.hasAttribute?.('hidden')
}

// Visible text of a cell: <br> and block breaks become spaces, <sup> markers
// keep a caret so "Mean<sup>a</sup>" reads "Mean^a" rather than "Meana".
const cellText = (node) => {
    let out = ''
    const walk = (current) => {
        for (const child of current.childNodes) {
            if (child.nodeType === 3) {
                out += child.nodeValue
                continue
            }
            if (child.nodeType !== 1 || isHidden(child)) continue
            const tag = child.tagName
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE') continue
            if (tag === 'BR') {
                out += ' '
                continue
            }
            if (tag === 'SUP') {
                const sup = collapse(child.textContent)
                if (sup) out += `^${sup}`
                continue
            }
            const block = /^(P|DIV|LI|TR|TABLE)$/.test(tag)
            if (block) out += ' '
            walk(child)
            if (block) out += ' '
        }
    }
    walk(node)
    return collapse(out)
}

const spanOf = (cell, name) => {
    const value = Number.parseInt(cell.getAttribute(name), 10)
    return Number.isFinite(value) && value > 1 ? Math.min(value, 1000) : 1
}

const toCell = (cellElement) => {
    const text = cellText(cellElement)
    const colSpan = spanOf(cellElement, 'colspan')
    const rowSpan = spanOf(cellElement, 'rowspan')
    const header = cellElement.tagName === 'TH'
    if (colSpan === 1 && rowSpan === 1 && !header) return text
    return {
        text,
        ...(colSpan > 1 ? {colSpan} : {}),
        ...(rowSpan > 1 ? {rowSpan} : {}),
        ...(header ? {header: true} : {}),
    }
}

const cellValue = (cell) => (typeof cell === 'string' ? cell : collapse(cell?.text))
const isHeaderCell = (cell) => typeof cell === 'object' && cell !== null && cell.header === true

const parseDocument = (html) => {
    if (typeof DOMParser === 'undefined') return null
    try {
        return new DOMParser().parseFromString(String(html), 'text/html')
    } catch {
        return null
    }
}

// Parses an HTML string holding a table into the stored table shape.
// Returns null when the HTML holds no table.
export const parseTableHtml = (html) => {
    if (typeof html !== 'string' || !html.trim()) return null
    const doc = parseDocument(html)
    const table = doc?.querySelector('table')
    if (!table) return null

    const caption = table.caption ? cellText(table.caption) : ''
    const head = []
    const body = []
    const foot = []
    for (const row of Array.from(table.rows || [])) {
        if (isHidden(row)) continue
        const cells = Array.from(row.cells || []).filter((cell) => !isHidden(cell)).map(toCell)
        if (cells.length === 0) continue
        const section = row.parentElement?.tagName
        if (section === 'THEAD') head.push(cells)
        else if (section === 'TFOOT') foot.push(cells)
        else body.push(cells)
    }
    // No <thead>: leading rows made only of <th> cells are the header.
    if (head.length === 0) {
        while (body.length > 1 && body[0].every(isHeaderCell)) head.push(body.shift())
    }
    return {kind: TABLE_KIND, caption, head, body, foot}
}

const remember = (key, value) => {
    if (parseCache.size >= MAX_CACHE) parseCache.delete(parseCache.keys().next().value)
    parseCache.set(key, value)
    return value
}

export const isTableData = (data) =>
    Boolean(data) && typeof data === 'object' && data.kind === TABLE_KIND && Array.isArray(data.body)

// The structured table of a table attachment's data, whether it is already
// structured or legacy HTML. Null when it cannot be read as a table.
export const getTableData = (data) => {
    if (isTableData(data)) {
        return {
            kind: TABLE_KIND,
            caption: collapse(data.caption),
            head: Array.isArray(data.head) ? data.head : [],
            body: data.body,
            foot: Array.isArray(data.foot) ? data.foot : [],
        }
    }
    if (typeof data !== 'string') return null
    if (parseCache.has(data)) return parseCache.get(data)
    return remember(data, parseTableHtml(data))
}

// Converts incoming table HTML to the stored shape; anything else is kept as is.
export const normalizeTableData = (data) => {
    if (typeof data !== 'string') return data
    return parseTableHtml(data) || data
}

// Lays rows out on a grid, resolving column and row spans.
// Each grid slot is {text, origin, colOrigin, rowOrigin, header} or undefined.
export const layoutRows = (rows) => {
    const grid = []
    rows.forEach((row, rowIndex) => {
        grid[rowIndex] = grid[rowIndex] || []
        let column = 0
        for (const cell of Array.isArray(row) ? row : []) {
            while (grid[rowIndex][column]) column += 1
            const text = cellValue(cell)
            const colSpan = typeof cell === 'object' && cell ? Math.max(1, cell.colSpan || 1) : 1
            const rowSpan = typeof cell === 'object' && cell
                ? Math.max(1, Math.min(cell.rowSpan || 1, rows.length - rowIndex))
                : 1
            for (let r = 0; r < rowSpan; r += 1) {
                grid[rowIndex + r] = grid[rowIndex + r] || []
                for (let c = 0; c < colSpan; c += 1) {
                    grid[rowIndex + r][column + c] = {
                        text,
                        origin: r === 0 && c === 0,
                        rowOrigin: r === 0,
                        colOrigin: c === 0,
                        header: isHeaderCell(cell),
                    }
                }
            }
            column += colSpan
        }
    })
    return grid
}

const escapeCell = (text) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')

// Compact text the model receives for a table.
export const tableToText = (table) => {
    if (!table) return ''
    const headGrid = layoutRows(table.head)
    const bodyGrid = layoutRows(table.body)
    const width = Math.max(0, ...headGrid.map((row) => row.length), ...bodyGrid.map((row) => row.length))

    // Header label per column: distinct labels of the header rows, top to bottom.
    const labels = Array.from({length: width}, (_, column) => {
        const parts = []
        headGrid.forEach((row) => {
            const text = row[column]?.text || ''
            if (text && parts[parts.length - 1] !== text) parts.push(text)
        })
        return parts.join(' / ')
    })
    const bodyRows = bodyGrid.map((row) => Array.from({length: width}, (_, column) => {
        const slot = row[column]
        // Spanned rows repeat the value; spanned columns are left empty.
        return slot && slot.colOrigin ? slot.text : ''
    }))

    const keep = Array.from({length: width}, (_, column) =>
        Boolean(labels[column]) || bodyRows.some((row) => row[column]))
    const pick = (row) => row.filter((_, column) => keep[column])
    const line = (cells) => `| ${cells.map(escapeCell).join(' | ')} |`

    const lines = []
    if (table.caption) lines.push(`Table: ${table.caption}`)
    const columns = keep.filter(Boolean).length
    if (columns > 0) {
        if (labels.some((label, column) => label && keep[column])) {
            lines.push(line(pick(labels)))
            lines.push(`|${'---|'.repeat(columns)}`)
        }
        bodyRows.forEach((row) => {
            const cells = pick(row)
            if (cells.some(Boolean)) lines.push(line(cells))
        })
    }
    ;(table.foot || []).forEach((row) => {
        const text = collapse((Array.isArray(row) ? row : []).map(cellValue).filter(Boolean).join(' '))
        if (text) lines.push(`Note: ${text}`)
    })
    return lines.join('\n')
}

// Fallback text for table data that is not a readable table.
const plainText = (data) => {
    if (typeof data !== 'string') return data == null ? '' : JSON.stringify(data)
    const doc = parseDocument(data)
    if (doc?.body) return collapse(doc.body.textContent)
    return collapse(data.replace(/<[^>]*>/g, ' '))
}

// What the model gets for a table attachment's data.
export const tableDataToText = (data) => {
    const table = getTableData(data)
    return table ? tableToText(table) : plainText(data)
}

// The attachment with its data as the text the model receives: tables become
// their compact text form, every other attachment is returned unchanged.
export const toModelAttachment = (attachment) => {
    if (attachment?.type !== 'table') return attachment
    return {...attachment, data: tableDataToText(attachment.data)}
}
