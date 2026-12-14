// @vitest-environment jsdom
import {describe, expect, it} from 'vitest'
import {render} from '@testing-library/react'
import {createElement} from 'react'
import {getTableData, normalizeTableData, parseTableHtml, tableDataToText, toModelAttachment} from './tableData'
import {paginateAttachmentResult} from './attachmentPaging'
import {formatMessage} from '../messagePipeline'
import TableView from '../components/TableView'

// Shaped like a kableExtra table from BlueSky output: caption, a grouped
// header row with colspans, a rowspan in the body, an empty spacer column,
// a footnote marker and a tfoot note.
const KABLE_HTML = `
<table class="table lightable-classic" style="width: auto !important;">
 <caption>Descriptive statistics by group</caption>
 <thead>
  <tr>
   <th style="empty-cells: hide;" colspan="2"></th>
   <th style="padding-bottom:0;" colspan="2"><div style="border-bottom: 1px solid #ddd;">Treatment</div></th>
   <th></th>
   <th colspan="2">Control</th>
  </tr>
  <tr>
   <th>Sex</th><th>Variable</th><th>Mean<sup>a</sup></th><th>SD</th><th></th><th>Mean</th><th>SD</th>
  </tr>
 </thead>
 <tbody>
  <tr><td rowspan="2">Male</td><td>Age</td><td>34.2</td><td>5.1</td><td></td><td>33.0</td><td>4.8</td></tr>
  <tr><td>BMI | kg/m2</td><td>26.1</td><td>3.2</td><td></td><td>25.7</td><td>3.0</td></tr>
  <tr><td colspan="7"><b>Female</b></td></tr>
  <tr><td>Female</td><td>Age</td><td>31.9</td><td>6.0</td><td></td><td>32.4</td><td>5.5</td></tr>
 </tbody>
 <tfoot>
  <tr><td colspan="7"><sup>a</sup> Adjusted for<br>baseline.</td></tr>
 </tfoot>
</table>`

const EXPECTED_TEXT = [
    'Table: Descriptive statistics by group',
    '| Sex | Variable | Treatment / Mean^a | Treatment / SD | Control / Mean | Control / SD |',
    '|---|---|---|---|---|---|',
    '| Male | Age | 34.2 | 5.1 | 33.0 | 4.8 |',
    '| Male | BMI \\| kg/m2 | 26.1 | 3.2 | 25.7 | 3.0 |',
    '| Female |  |  |  |  |  |',
    '| Female | Age | 31.9 | 6.0 | 32.4 | 5.5 |',
    'Note: ^a Adjusted for baseline.',
].join('\n')

describe('table data', () => {
    it('extracts caption, header, body and notes from table HTML', () => {
        const table = parseTableHtml(KABLE_HTML)
        expect(table.caption).toBe('Descriptive statistics by group')
        expect(table.head).toHaveLength(2)
        expect(table.body).toHaveLength(4)
        expect(table.body[0][0]).toEqual({text: 'Male', rowSpan: 2})
        expect(table.body[0][1]).toBe('Age')
        expect(table.foot).toHaveLength(1)
    })

    it('turns a table into compact text, flattening merged headers and spans', () => {
        expect(tableDataToText(KABLE_HTML)).toBe(EXPECTED_TEXT)
        // Same text from the stored (structured) shape as from legacy HTML.
        expect(tableDataToText(normalizeTableData(KABLE_HTML))).toBe(EXPECTED_TEXT)
        // And much smaller than the HTML it replaces.
        expect(EXPECTED_TEXT.length).toBeLessThan(KABLE_HTML.length / 2)
    })

    it('survives a JSON round trip (conversation storage)', () => {
        const stored = JSON.parse(JSON.stringify(normalizeTableData(KABLE_HTML)))
        expect(tableDataToText(stored)).toBe(EXPECTED_TEXT)
    })

    it('treats leading all-<th> rows as the header when there is no thead', () => {
        const html = '<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>'
        expect(tableDataToText(html)).toBe('| a | b |\n|---|---|\n| 1 | 2 |')
    })

    it('writes header-less tables as rows only', () => {
        const html = '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>'
        expect(tableDataToText(html)).toBe('| 1 | 2 |\n| 3 | 4 |')
    })

    it('leaves non-table data alone and falls back to plain text for the model', () => {
        expect(normalizeTableData('<p>no table</p>')).toBe('<p>no table</p>')
        expect(getTableData('<p>no table</p>')).toBeNull()
        expect(tableDataToText('<p>no <b>table</b></p>')).toBe('no table')
    })

    it('ignores scripts and hidden content', () => {
        const html = '<table><tr><th>a</th></tr><tr><td>1<script>alert(1)</script><span style="display:none">x</span></td></tr></table>'
        expect(tableDataToText(html)).toBe('| a |\n|---|\n| 1 |')
    })
})

describe('table attachments on their way to the model', () => {
    const legacy = {id: 't1', type: 'table', data: KABLE_HTML, metadata: {title: 'Stats'}}
    const current = {...legacy, data: normalizeTableData(KABLE_HTML)}

    it('inlines legacy HTML and structured tables as compact text', () => {
        for (const attachment of [legacy, current]) {
            const out = formatMessage({role: 'user', content: 'explain', attachments: [attachment]})
            expect(out.content).toBe(`explain\n\n${EXPECTED_TEXT}`)
            expect(out.content).not.toContain('<t')
        }
    })

    it('returns tables from fetchAttachmentById as text, paged', () => {
        const whole = paginateAttachmentResult({ok: true, attachment: legacy})
        expect(whole.attachment.data).toBe(EXPECTED_TEXT)
        const paged = paginateAttachmentResult({ok: true, attachment: current}, {limit: 40}, {pageChars: 100})
        expect(paged.attachment.data).toBe(EXPECTED_TEXT.slice(0, 40))
        expect(paged.hasMore).toBe(true)
        expect(paged.totalChars).toBe(EXPECTED_TEXT.length)
    })

    it('does not change other attachment types', () => {
        const code = {id: 'k', type: 'code', data: '<b>x</b>'}
        expect(toModelAttachment(code)).toBe(code)
    })
})

describe('TableView', () => {
    it('renders legacy HTML and structured data as the same text-only table', () => {
        const a = render(createElement(TableView, {data: KABLE_HTML}))
        const b = render(createElement(TableView, {data: normalizeTableData(KABLE_HTML)}))
        for (const {container} of [a, b]) {
            expect(container.querySelector('caption').textContent).toBe('Descriptive statistics by group')
            expect(container.querySelectorAll('thead tr')).toHaveLength(2)
            expect(container.querySelector('thead th[colspan="2"]').textContent).toBe('')
            expect(container.querySelector('tbody td[rowspan="2"]').textContent).toBe('Male')
            expect(container.querySelectorAll('tbody tr')).toHaveLength(4)
            expect(container.querySelector('tfoot td').textContent).toBe('^a Adjusted for baseline.')
            expect(container.querySelector('sup, b, div, script')).toBeNull()
        }
        expect(a.container.innerHTML).toBe(b.container.innerHTML)
    })

    it('shows non-table data as text', () => {
        const {container} = render(createElement(TableView, {data: '<img src=x onerror=alert(1)>'}))
        expect(container.querySelector('img')).toBeNull()
        expect(container.textContent).toContain('<img')
    })
})
