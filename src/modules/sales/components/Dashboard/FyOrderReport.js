import React, { useEffect, useMemo, useState } from 'react'
import moment from 'moment'
import store from 'store'
import { Table, Select, Input, Button, message } from 'antd'
import { FileExcelOutlined, FilePdfOutlined, FullscreenOutlined } from '@ant-design/icons'
import { indentFileUpload } from 'services/common/AppeovedDocumentService/adddocumentservice'
import SalesFunnel, { exportFunnelPdf, FunnelPreviewModal } from './SalesFunnel'
import BUSINESS_VERTICALS from '../businessVerticals'

// Sales "Order Booked" FY report: Order Won enquiries whose Expected PO Date falls in the selected
// financial year, with FY quarters (Q1 = Apr-Jun), column filters, search and CSV export
// of the rows currently shown, and a Business Vertical funnel of those same rows
// (table 75% / funnel 25% on large screens).

const { Option } = Select

const fmtDate = d => (d ? moment(d, 'YYYY-MM-DD').format('DD-MMM-YY') : '')
const fmtValue = v =>
  Number(v || 0).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  })
// cell value as a string, so filter options, table filtering, total and CSV all match the same way
const cellVal = v => (v === null || v === undefined ? '' : String(v))
// distinct values of a column for its filter list, shown in the same format as the cell
const distinctFilter = (rows, key, fmt) => {
  const values = [...new Set(rows.map(r => cellVal(r[key])))]
  if (key === 'orderValue') values.sort((a, b) => Number(a) - Number(b))
  else values.sort()
  return values.map(v => ({ text: v === '' ? '(blank)' : fmt ? fmt(v) : v, value: v }))
}

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4']
const fmtCrNum = v => (Number(v || 0) / 1e7).toFixed(2)

const FyOrderReport = () => {
  const tenantId = store.get('tenantId')

  const [fyList, setFyList] = useState([])
  const [fyId, setFyId] = useState(null)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({})
  const [previewOpen, setPreviewOpen] = useState(false)

  const selectedFy = fyList.find(f => f.fyId === fyId)

  const loadReport = async fy => {
    if (!fy) return
    setLoading(true)
    try {
      const response = await indentFileUpload({
        requestPath: 'getSalesFyOrderReport',
        requestData: { tenantId, fromDate: fy.startDate, toDate: fy.endDate },
      })
      setRows(
        response && response.responseData
          ? response.responseData.map((r, i) => ({ ...r, key: `${r.seId}-${i}` }))
          : [],
      )
    } catch (err) {
      console.log(err)
      setRows([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const loadFy = async () => {
      const response = await indentFileUpload({
        requestPath: 'getFinancialYearList',
        requestData: { tenantId },
      })
      const list = (response && response.responseData) || []
      setFyList(list)
      const today = moment().format('YYYY-MM-DD')
      const current = list.find(f => f.startDate <= today && today <= f.endDate) || list[0]
      if (current) {
        setFyId(current.fyId)
        loadReport(current)
      }
    }
    loadFy()
  }, [])

  const handleFyChange = val => {
    setFyId(val)
    setFilters({})
    setSearch('')
    loadReport(fyList.find(f => f.fyId === val))
  }

  // search over the text columns, then the column filters -> rows on screen (also used for CSV)
  const searched = useMemo(() => {
    const s = search.trim().toLowerCase()
    if (!s) return rows
    return rows.filter(r =>
      [r.customerName, r.projectCode, r.projectName, r.industry, r.businessVertical, r.orderType]
        .join(' ')
        .toLowerCase()
        .includes(s),
    )
  }, [rows, search])

  const visibleRows = useMemo(
    () =>
      searched.filter(r =>
        Object.keys(filters).every(
          k => !filters[k] || filters[k].length === 0 || filters[k].includes(cellVal(r[k])),
        ),
      ),
    [searched, filters],
  )

  const totalValue = visibleRows.reduce((sum, r) => sum + Number(r.orderValue || 0), 0)

  // funnel: one piece per Business Vertical (client order), built from the rows on screen, so it follows
  // the search and every column filter; a Vertical column filter shows only the picked verticals.
  // Rows with no vertical (should not happen after the pre-fill) get their own "(Not set)" piece.
  const funnel = useMemo(() => {
    const agg = new Map()
    visibleRows.forEach(r => {
      const k = cellVal(r.businessVertical)
      const a = agg.get(k) || { value: 0, count: 0 }
      a.value += Number(r.orderValue || 0)
      a.count += 1
      agg.set(k, a)
    })
    const picked = filters.businessVertical || []
    const order = [...BUSINESS_VERTICALS, ...(agg.has('') ? [''] : [])].filter(
      v => picked.length === 0 || picked.includes(v),
    )
    return order.map(v => ({
      label: v || '(Not set)',
      value: (agg.get(v) || {}).value || 0,
      count: (agg.get(v) || {}).count || 0,
    }))
  }, [visibleRows, filters])

  // quarter buttons drive the table's PO Qtr column filter, so table, total, CSV and funnel stay in sync
  const pickedQtrs = filters.poQtr || []
  const toggleQtr = q => {
    const next =
      q === null
        ? []
        : pickedQtrs.includes(q)
        ? pickedQtrs.filter(x => x !== q)
        : [...pickedQtrs, q]
    setFilters({ ...filters, poQtr: next.length > 0 ? next : null })
  }

  // Vertical x Quarter summary (client's Excel layout): same search + column filters as the table, except
  // PO Qtr, so every quarter column always has its numbers
  const summary = useMemo(() => {
    const rowsNoQtr = searched.filter(r =>
      Object.keys(filters).every(
        k =>
          k === 'poQtr' ||
          !filters[k] ||
          filters[k].length === 0 ||
          filters[k].includes(cellVal(r[k])),
      ),
    )
    const cell = new Map()
    rowsNoQtr.forEach(r => {
      const k = `${cellVal(r.businessVertical)}|${r.poQtr}`
      cell.set(k, (cell.get(k) || 0) + Number(r.orderValue || 0))
    })
    const verticals = [
      ...BUSINESS_VERTICALS,
      ...(rowsNoQtr.some(r => cellVal(r.businessVertical) === '') ? [''] : []),
    ]
    const lines = verticals.map(v => {
      const q = QUARTERS.map(x => cell.get(`${v}|${x}`) || 0)
      return { vertical: v || '(Not set)', q, total: q.reduce((a, b) => a + b, 0) }
    })
    const qTotals = QUARTERS.map((x, i) => lines.reduce((a, l) => a + l.q[i], 0))
    return { lines, qTotals, total: qTotals.reduce((a, b) => a + b, 0) }
  }, [searched, filters])
  const fyLabel = selectedFy ? `FY ${selectedFy.fyName}` : 'FY'

  const baseColumns = [
    { title: 'S.No', key: 'sno', width: 60, render: (t, r, i) => i + 1 },
    { title: 'Project No', dataIndex: 'projectCode', key: 'projectCode', width: 100 },
    {
      title: 'Customer',
      dataIndex: 'customerName',
      key: 'customerName',
      width: 200,
      sorter: (a, b) => (a.customerName || '').localeCompare(b.customerName || ''),
    },
    { title: 'Project - Application', dataIndex: 'projectName', key: 'projectName', width: 260 },
    {
      title: 'Type',
      dataIndex: 'orderType',
      key: 'orderType',
      width: 95,
    },
    { title: 'Status', dataIndex: 'orderStatus', key: 'orderStatus', width: 120 },
    {
      title: 'PO Date',
      dataIndex: 'poDate',
      key: 'poDate',
      width: 100,
      render: fmtDate,
      sorter: (a, b) => (a.poDate || '').localeCompare(b.poDate || ''),
    },
    {
      title: 'PO Qtr',
      dataIndex: 'poQtr',
      key: 'poQtr',
      width: 80,
    },
    {
      title: 'Delivery Date',
      dataIndex: 'deliveryDate',
      key: 'deliveryDate',
      width: 110,
      render: fmtDate,
      sorter: (a, b) => (a.deliveryDate || '').localeCompare(b.deliveryDate || ''),
    },
    {
      title: 'Delivery Qtr',
      dataIndex: 'deliveryQtr',
      key: 'deliveryQtr',
      width: 95,
    },
    {
      title: 'Industry',
      dataIndex: 'industry',
      key: 'industry',
      width: 140,
    },
    {
      title: 'Vertical',
      dataIndex: 'businessVertical',
      key: 'businessVertical',
      width: 130,
    },
    {
      title: `Order Value ${fyLabel}`,
      dataIndex: 'orderValue',
      key: 'orderValue',
      width: 150,
      align: 'right',
      render: fmtValue,
      sorter: (a, b) => Number(a.orderValue || 0) - Number(b.orderValue || 0),
    },
  ]
  // every data column gets a searchable filter list; same match rule as visibleRows, so the
  // table, the total and the CSV always agree
  const columns = baseColumns.map(c =>
    c.dataIndex
      ? {
          ...c,
          filters: distinctFilter(searched, c.dataIndex, c.render),
          filterSearch: true,
          filteredValue: filters[c.dataIndex] || null,
          onFilter: (value, record) => cellVal(record[c.dataIndex]) === value,
        }
      : c,
  )

  const exportCsv = () => {
    const header = [
      'S.No',
      'Project No',
      'Customer',
      'Project - Application',
      'Type',
      'Status',
      'PO Date',
      'PO Qtr',
      'Delivery Date',
      'Delivery Qtr',
      'Industry',
      'Vertical',
      `Order Value ${fyLabel}`,
    ]
    const esc = v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`
    const lines = visibleRows.map((r, i) =>
      [
        i + 1,
        r.projectCode,
        r.customerName,
        r.projectName,
        r.orderType,
        r.orderStatus,
        fmtDate(r.poDate),
        r.poQtr,
        fmtDate(r.deliveryDate),
        r.deliveryQtr,
        r.industry,
        r.businessVertical,
        Number(r.orderValue || 0),
      ]
        .map(esc)
        .join(','),
    )
    lines.push(['', '', '', '', '', '', '', '', '', '', '', 'Total', totalValue].map(esc).join(','))
    // BOM so Excel opens the ₹ / special characters correctly
    const csv = String.fromCharCode(0xfeff) + [header.map(esc).join(','), ...lines].join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Order_Booked_${(selectedFy && selectedFy.fyName) || ''}.csv`.replace(/\//g, '-')
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const downloadFunnelPdf = () =>
    exportFunnelPdf(funnel, {
      title: `Order Booked by Business Vertical - ${fyLabel}`,
      labelHeader: 'Business Vertical',
      countHeader: 'No. of Orders',
      fileName: `Order_Booked_Funnel_${(selectedFy && selectedFy.fyName) || ''}.pdf`,
      funnelProps: { unit: 'orders', unitOne: 'order', showInside: 'value' },
    }).catch(() => message.error('Could not create the PDF'))

  // quarter buttons + Vertical x Quarter table: shown beside the funnel on the dashboard and in the preview
  const qtrButtons = (
    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '6px' }}>
      <Button
        size="small"
        type={pickedQtrs.length === 0 ? 'primary' : 'default'}
        onClick={() => toggleQtr(null)}
      >
        All
      </Button>
      {QUARTERS.map(q => (
        <Button
          key={q}
          size="small"
          type={pickedQtrs.includes(q) ? 'primary' : 'default'}
          onClick={() => toggleQtr(q)}
        >
          {q}
        </Button>
      ))}
    </div>
  )
  const renderQtrTable = (fontSize = '11px') => (
    <table
      style={{
        width: '100%',
        marginTop: '10px',
        borderCollapse: 'collapse',
        fontSize,
        fontFamily: 'Arial, sans-serif',
      }}
    >
      <thead>
        <tr style={{ background: '#fafafa' }}>
          <th style={{ border: '1px solid #e8e8e8', padding: '4px' }}>Vertical (₹ Cr)</th>
          {QUARTERS.map(q => (
            <th
              key={q}
              style={{
                border: '1px solid #e8e8e8',
                padding: '4px',
                textAlign: 'right',
                background: pickedQtrs.includes(q) ? '#e6f4ff' : undefined,
              }}
            >
              {q}
            </th>
          ))}
          <th style={{ border: '1px solid #e8e8e8', padding: '4px', textAlign: 'right' }}>Total</th>
        </tr>
      </thead>
      <tbody>
        {[...summary.lines, { vertical: 'Total', q: summary.qTotals, total: summary.total }].map(
          l => (
            <tr
              key={l.vertical}
              style={l.vertical === 'Total' ? { fontWeight: 700, background: '#fafafa' } : {}}
            >
              <td style={{ border: '1px solid #e8e8e8', padding: '4px' }}>{l.vertical}</td>
              {l.q.map((v, i) => (
                <td
                  key={QUARTERS[i]}
                  title={fmtValue(v)}
                  style={{
                    border: '1px solid #e8e8e8',
                    padding: '4px',
                    textAlign: 'right',
                    background: pickedQtrs.includes(QUARTERS[i]) ? '#e6f4ff' : undefined,
                  }}
                >
                  {v ? fmtCrNum(v) : '-'}
                </td>
              ))}
              <td
                title={fmtValue(l.total)}
                style={{
                  border: '1px solid #e8e8e8',
                  padding: '4px',
                  textAlign: 'right',
                  fontWeight: 700,
                }}
              >
                {l.total ? fmtCrNum(l.total) : '-'}
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  )

  return (
    <div className="chart_card" style={{ padding: '8px' }}>
      <div className="row m-0">
        <div className="col-12 col-lg-9 p-1">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              marginBottom: '8px',
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: 'small',
                color: 'grey',
                fontWeight: 800,
                fontFamily: 'Arial, sans-serif',
              }}
            >
              Order Booked
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span>Financial Year</span>
              <Select value={fyId} onChange={handleFyChange} style={{ width: '110px' }}>
                {fyList.map(f => (
                  <Option key={f.fyId} value={f.fyId}>
                    {f.fyName}
                  </Option>
                ))}
              </Select>
              <Input.Search
                allowClear
                placeholder="Search customer / project / enquiry"
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{ width: '260px' }}
              />
              <Button
                type="primary"
                icon={<FileExcelOutlined />}
                onClick={exportCsv}
                disabled={visibleRows.length === 0}
              >
                Export to CSV
              </Button>
            </div>
          </div>
          <Table
            columns={columns}
            dataSource={searched}
            loading={loading}
            size="small"
            bordered
            onChange={(pagination, f) => setFilters(f || {})}
            pagination={{
              defaultPageSize: 20,
              showSizeChanger: true,
              pageSizeOptions: ['20', '50', '100'],
              showTotal: (total, range) => `${range[0]}-${range[1]} of ${total}`,
            }}
            scroll={{ x: 1730, y: 500 }}
            summary={() => (
              <Table.Summary fixed>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={12} align="right">
                    <b>Total ({visibleRows.length} orders)</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={12} align="right">
                    <b>{fmtValue(totalValue)}</b>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </Table.Summary>
            )}
          />
        </div>
        <div className="col-12 col-lg-3 p-1">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              margin: '4px 0 8px',
            }}
          >
            <p
              style={{
                margin: 0,
                fontSize: 'small',
                color: 'grey',
                fontWeight: 800,
                fontFamily: 'Arial, sans-serif',
              }}
            >
              Order Booked by Business Vertical
            </p>
            <div style={{ display: 'flex', gap: '4px' }}>
              <Button
                size="small"
                icon={<FilePdfOutlined />}
                title="Export funnel to PDF (picture + table)"
                disabled={visibleRows.length === 0}
                onClick={downloadFunnelPdf}
              >
                PDF
              </Button>
              <Button
                size="small"
                icon={<FullscreenOutlined />}
                title="Full screen preview"
                onClick={() => setPreviewOpen(true)}
              />
            </div>
          </div>
          {qtrButtons}
          <SalesFunnel
            items={funnel}
            unit="orders"
            unitOne="order"
            showInside="value"
            emptyText="No orders for the funnel"
            loading={loading}
            empty={visibleRows.length === 0}
          />
          {renderQtrTable()}
        </div>
      </div>
      <FunnelPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={`Order Booked by Business Vertical - ${fyLabel}`}
        onPdf={downloadFunnelPdf}
        pdfDisabled={visibleRows.length === 0}
        extraTop={qtrButtons}
        funnel={
          <SalesFunnel
            items={funnel}
            unit="orders"
            unitOne="order"
            showInside="value"
            fill
            emptyText="No orders for the funnel"
            loading={loading}
            empty={visibleRows.length === 0}
          />
        }
        side={renderQtrTable('15px')}
      />
    </div>
  )
}

export default FyOrderReport
