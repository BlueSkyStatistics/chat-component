import {getTableData} from '../utils/tableData'

const cellProps = (cell) => {
    if (typeof cell === 'string') return {text: cell, header: false, props: {}}
    const props = {}
    if (cell?.colSpan > 1) props.colSpan = cell.colSpan
    if (cell?.rowSpan > 1) props.rowSpan = cell.rowSpan
    return {text: cell?.text ?? '', header: cell?.header === true, props}
}

const Rows = ({rows, forceHeader = false}) => rows.map((row, rowIndex) => (
    <tr key={rowIndex}>
        {(Array.isArray(row) ? row : []).map((cell, cellIndex) => {
            const {text, header, props} = cellProps(cell)
            const Tag = forceHeader || header ? 'th' : 'td'
            return <Tag key={cellIndex} {...props}>{text}</Tag>
        })}
    </tr>
))

// Renders a table attachment from its data (structured, or legacy HTML parsed
// into the same shape). Cells are rendered as text, never as HTML.
function TableView({data}) {
    const table = getTableData(data)
    if (!table) {
        return <pre className="attachment-table-fallback">{typeof data === 'string' ? data : ''}</pre>
    }
    return (
        <table className="attachment-table">
            {table.caption && <caption>{table.caption}</caption>}
            {table.head.length > 0 && <thead><Rows rows={table.head} forceHeader/></thead>}
            <tbody><Rows rows={table.body}/></tbody>
            {table.foot.length > 0 && <tfoot><Rows rows={table.foot}/></tfoot>}
        </table>
    )
}

export default TableView
