import React, { useEffect, useMemo, useState } from 'react'
import moment from 'moment'
import store from 'store'
import { Table, Select, Input, Button } from 'antd'
import { FileExcelOutlined } from '@ant-design/icons'
import { indentFileUpload } from 'services/common/AppeovedDocumentService/adddocumentservice'

// Sales "Order Booked" FY report: Order Won enquiries whose Expected PO Date falls in the selected
// financial year, with FY quarters (Q1 = Apr-Jun), column filters, search and CSV export
// of the rows currently shown.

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

const FyOrderReport = () => {
  const tenantId = store.get('tenantId')

  const [fyList, setFyList] = useState([])
  const [fyId, setFyId] = useState(null)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState({})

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
      [r.customerName, r.projectCode, r.projectName, r.industry, r.orderType]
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
        Number(r.orderValue || 0),
      ]
        .map(esc)
        .join(','),
    )
    lines.push(['', '', '', '', '', '', '', '', '', '', 'Total', totalValue].map(esc).join(','))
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

  return (
    <div className="chart_card" style={{ padding: '8px' }}>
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
        scroll={{ x: 1600, y: 500 }}
        summary={() => (
          <Table.Summary fixed>
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={11} align="right">
                <b>Total ({visibleRows.length} orders)</b>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={11} align="right">
                <b>{fmtValue(totalValue)}</b>
              </Table.Summary.Cell>
            </Table.Summary.Row>
          </Table.Summary>
        )}
      />
    </div>
  )
}

export default FyOrderReport
