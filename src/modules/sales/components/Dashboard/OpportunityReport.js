import React, { useEffect, useMemo, useState } from 'react'
import moment from 'moment'
import store from 'store'
import { Table, Select, Input, Button, message } from 'antd'
import { FileExcelOutlined, FilePdfOutlined, FullscreenOutlined } from '@ant-design/icons'
import { indentFileUpload } from 'services/common/AppeovedDocumentService/adddocumentservice'
import SalesFunnel, { exportFunnelPdf, FunnelPreviewModal } from './SalesFunnel'

// Sales "Opportunity" report: enquiries in one of the statuses below (client's sales stages + On Hold + Lost;
// Reject / Won / No Bid left out) whose Expected PO Date falls in the selected financial year, with Month /
// Quarter / Enquiry Type list filters, column filters, search, CSV export and a status-wise funnel of
// the rows currently shown (table 75% / funnel 25% on large screens).
// Table columns follow the client's layout; the Enquiry Status column filter also limits the funnel pieces.

const { Option } = Select

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4']

// enquiry statuses in funnel order: the client's sales stages, then On Hold and Lost (DS001, DS029, DS030,
// DS065, DS066, DS067, DS172, DS173, DS174, DS068, DS005, DS004). Must match the stage names in
// SalesMisDAO.getSalesOpportunityReport. All are always listed in the funnel, even with no enquiries.
const OPP_STAGES = [
  'New',
  'Enquiry - Approved',
  'Validation In Progress',
  'Technical Discussion',
  'Technical Closed',
  'Commercial Discussion',
  'DFM Submission',
  'Offer Submission',
  'Revised Offer Submission',
  'Negotiation',
  'Order On Hold',
  'Order Lost',
]

const fmtDate = d => (d ? moment(d, 'YYYY-MM-DD').format('DD-MMM-YY') : '')
const fmtValue = v =>
  Number(v || 0).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  })
// cell value as a string, so filter options, table filtering, total and CSV all match the same way
const cellVal = v => (v === null || v === undefined ? '' : String(v))
const distinctFilter = (rows, key, fmt) => {
  const values = [...new Set(rows.map(r => cellVal(r[key])))]
  if (key === 'poValue') values.sort((a, b) => Number(a) - Number(b))
  else if (key === 'poMonth') {
    // month filter in calendar order (Apr-26, May-26 ...), not alphabetical
    const firstDate = new Map()
    rows.forEach(r => {
      const m = cellVal(r.poMonth)
      if (!firstDate.has(m) || cellVal(r.poExpDate) < firstDate.get(m))
        firstDate.set(m, cellVal(r.poExpDate))
    })
    values.sort((a, b) => firstDate.get(a).localeCompare(firstDate.get(b)))
  } else values.sort()
  return values.map(v => ({ text: v === '' ? '(blank)' : fmt ? fmt(v) : v, value: v }))
}

const OpportunityReport = () => {
  const tenantId = store.get('tenantId')

  const [fyList, setFyList] = useState([])
  const [fyId, setFyId] = useState(null)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [months, setMonths] = useState([])
  const [qtrs, setQtrs] = useState([])
  const [enqTypes, setEnqTypes] = useState([])
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({})
  const [previewOpen, setPreviewOpen] = useState(false)

  const selectedFy = fyList.find(f => f.fyId === fyId)

  const loadReport = async fy => {
    if (!fy) return
    setLoading(true)
    try {
      const response = await indentFileUpload({
        requestPath: 'getSalesOpportunityReport',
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

  const clearAll = () => {
    setMonths([])
    setQtrs([])
    setEnqTypes([])
    setFilters({})
    setSearch('')
  }

  const handleFyChange = val => {
    setFyId(val)
    clearAll()
    loadReport(fyList.find(f => f.fyId === val))
  }

  // dropdown options in FY order (months) / funnel order (stages)
  // months of the picked quarter(s) only (all months when no quarter is picked)
  const monthOptions = useMemo(() => {
    const seen = new Map()
    rows.forEach(r => {
      if (r.poMonth && (qtrs.length === 0 || qtrs.includes(r.poQtr)) && !seen.has(r.poMonth))
        seen.set(r.poMonth, r.poExpDate)
    })
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(e => e[0])
  }, [rows, qtrs])

  // changing the quarter drops any picked month that is outside the new quarter(s)
  const handleQtrChange = val => {
    setQtrs(val)
    if (val.length > 0) {
      const qtrOfMonth = new Map(rows.map(r => [r.poMonth, r.poQtr]))
      setMonths(prev => prev.filter(m => val.includes(qtrOfMonth.get(m))))
    }
  }

  const stageOrder = OPP_STAGES

  const enqTypeOptions = useMemo(() => [...new Set(rows.map(r => cellVal(r.enquiryType)))].sort(), [
    rows,
  ])

  // top filters + search -> table data source; column filters on top of that -> rows on screen
  const searched = useMemo(() => {
    const s = search.trim().toLowerCase()
    return rows.filter(
      r =>
        (months.length === 0 || months.includes(r.poMonth)) &&
        (qtrs.length === 0 || qtrs.includes(r.poQtr)) &&
        (enqTypes.length === 0 || enqTypes.includes(cellVal(r.enquiryType))) &&
        (!s ||
          [r.enquiryCode, r.customerName, r.projectName, r.stage, r.industry, r.enquiryType]
            .join(' ')
            .toLowerCase()
            .includes(s)),
    )
  }, [rows, months, qtrs, enqTypes, search])

  const visibleRows = useMemo(
    () =>
      searched.filter(r =>
        Object.keys(filters).every(
          k => !filters[k] || filters[k].length === 0 || filters[k].includes(cellVal(r[k])),
        ),
      ),
    [searched, filters],
  )

  const totalValue = visibleRows.reduce((sum, r) => sum + Number(r.poValue || 0), 0)

  const hasFilters =
    months.length > 0 ||
    qtrs.length > 0 ||
    enqTypes.length > 0 ||
    search.trim() !== '' ||
    Object.keys(filters).some(k => filters[k] && filters[k].length > 0)

  // funnel: built from the rows on screen, so it follows every header filter, search and column filter.
  // No filter: all statuses in funnel order (0 enq when none). Any filter: only the statuses that still have
  // enquiries (or exactly the ones picked in the Enquiry Status column filter).
  const funnel = useMemo(() => {
    const agg = new Map()
    visibleRows.forEach(r => {
      const a = agg.get(r.stage) || { value: 0, count: 0 }
      a.value += Number(r.poValue || 0)
      a.count += 1
      agg.set(r.stage, a)
    })
    const picked = filters.stage || []
    const order = picked.length > 0 ? stageOrder.filter(s => picked.includes(s)) : stageOrder
    return order
      .filter(s => !hasFilters || picked.length > 0 || agg.has(s))
      .map(s => ({
        label: s || '(blank)',
        value: (agg.get(s) || {}).value || 0,
        count: (agg.get(s) || {}).count || 0,
      }))
  }, [visibleRows, stageOrder, filters, hasFilters])

  const baseColumns = [
    { title: 'S.No', key: 'sno', width: 60, render: (t, r, i) => i + 1 },
    {
      title: 'Enquiry No',
      dataIndex: 'enquiryCode',
      key: 'enquiryCode',
      width: 110,
      sorter: (a, b) => cellVal(a.enquiryCode).localeCompare(cellVal(b.enquiryCode)),
    },
    {
      title: 'Customer',
      dataIndex: 'customerName',
      key: 'customerName',
      width: 220,
      sorter: (a, b) => cellVal(a.customerName).localeCompare(cellVal(b.customerName)),
    },
    { title: 'Project Name', dataIndex: 'projectName', key: 'projectName', width: 260 },
    { title: 'Enquiry Status', dataIndex: 'stage', key: 'stage', width: 180 },
    { title: 'Enquiry Type', dataIndex: 'enquiryType', key: 'enquiryType', width: 150 },
    { title: 'Industrial Type', dataIndex: 'industry', key: 'industry', width: 150 },
    {
      title: 'PO Date',
      dataIndex: 'poExpDate',
      key: 'poExpDate',
      width: 105,
      render: fmtDate,
      sorter: (a, b) => cellVal(a.poExpDate).localeCompare(cellVal(b.poExpDate)),
    },
    {
      title: 'Tentative PO Month',
      dataIndex: 'poMonth',
      key: 'poMonth',
      width: 130,
      sorter: (a, b) => cellVal(a.poExpDate).localeCompare(cellVal(b.poExpDate)),
    },
    {
      title: 'Order Values (Rs.)',
      dataIndex: 'poValue',
      key: 'poValue',
      width: 150,
      align: 'right',
      render: fmtValue,
      sorter: (a, b) => Number(a.poValue || 0) - Number(b.poValue || 0),
    },
  ]
  const tableWidth = baseColumns.reduce((w, c) => w + (c.width || 0), 0)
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
      'Enquiry No',
      'Customer',
      'Project Name',
      'Enquiry Status',
      'Enquiry Type',
      'Industrial Type',
      'PO Date',
      'Tentative PO Month',
      'Order Values (Rs.)',
    ]
    const esc = v => `"${String(v === null || v === undefined ? '' : v).replace(/"/g, '""')}"`
    const lines = visibleRows.map((r, i) =>
      [
        i + 1,
        r.enquiryCode,
        r.customerName,
        r.projectName,
        r.stage,
        r.enquiryType,
        r.industry,
        fmtDate(r.poExpDate),
        r.poMonth,
        Number(r.poValue || 0),
      ]
        .map(esc)
        .join(','),
    )
    lines.push([...Array(header.length - 2).fill(''), 'Total', totalValue].map(esc).join(','))
    // BOM so Excel opens the ₹ / special characters correctly
    const csv = String.fromCharCode(0xfeff) + [header.map(esc).join(','), ...lines].join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Opportunity_${(selectedFy && selectedFy.fyName) || ''}.csv`.replace(/\//g, '-')
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const downloadFunnelPdf = () =>
    exportFunnelPdf(funnel, {
      title: `Opportunity Funnel - FY ${(selectedFy && selectedFy.fyName) || ''}`,
      labelHeader: 'Enquiry Status',
      countHeader: 'No. of Enquiries',
      fileName: `Opportunity_Funnel_${(selectedFy && selectedFy.fyName) || ''}.pdf`,
      funnelProps: { unit: 'enq', showInside: 'value' },
    }).catch(() => message.error('Could not create the PDF'))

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
              gap: '8px',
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
              Opportunity
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span>Financial Year</span>
              <Select value={fyId} onChange={handleFyChange} style={{ width: '100px' }}>
                {fyList.map(f => (
                  <Option key={f.fyId} value={f.fyId}>
                    {f.fyName}
                  </Option>
                ))}
              </Select>
              <Select
                mode="multiple"
                allowClear
                maxTagCount={1}
                placeholder="Months"
                value={months}
                onChange={setMonths}
                style={{ minWidth: '130px' }}
              >
                {monthOptions.map(m => (
                  <Option key={m} value={m}>
                    {m}
                  </Option>
                ))}
              </Select>
              <Select
                mode="multiple"
                allowClear
                maxTagCount={2}
                placeholder="Qtr"
                value={qtrs}
                onChange={handleQtrChange}
                style={{ minWidth: '100px' }}
              >
                {QUARTERS.map(q => (
                  <Option key={q} value={q}>
                    {q}
                  </Option>
                ))}
              </Select>
              <Select
                mode="multiple"
                allowClear
                maxTagCount={1}
                placeholder="Enquiry Type"
                value={enqTypes}
                onChange={setEnqTypes}
                style={{ minWidth: '150px' }}
              >
                {enqTypeOptions.map(t => (
                  <Option key={t} value={t}>
                    {t || '(blank)'}
                  </Option>
                ))}
              </Select>
              <Input.Search
                allowClear
                placeholder="Search enquiry / customer / project"
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={{ width: '220px' }}
              />
              <Button onClick={clearAll} disabled={!hasFilters}>
                Clear
              </Button>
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
            scroll={{ x: tableWidth, y: 500 }}
            summary={() => (
              <Table.Summary fixed>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={baseColumns.length - 1} align="right">
                    <b>Total ({visibleRows.length} enquiries)</b>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={baseColumns.length - 1} align="right">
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
              Opportunity Funnel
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
          <SalesFunnel
            items={funnel}
            unit="enq"
            showInside="value"
            emptyText="No opportunities for the funnel"
            loading={loading}
            empty={visibleRows.length === 0}
          />
        </div>
      </div>
      <FunnelPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={`Opportunity Funnel - FY ${(selectedFy && selectedFy.fyName) || ''}`}
        onPdf={downloadFunnelPdf}
        pdfDisabled={visibleRows.length === 0}
        funnel={
          <SalesFunnel
            items={funnel}
            unit="enq"
            showInside="value"
            fill
            emptyText="No opportunities for the funnel"
            loading={loading}
            empty={visibleRows.length === 0}
          />
        }
      />
    </div>
  )
}

export default OpportunityReport
