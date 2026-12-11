import React from 'react'
import { Empty, Modal, Button } from 'antd'
import { FilePdfOutlined } from '@ant-design/icons'
import { renderToStaticMarkup } from 'react-dom/server'

// Funnel chart shared by the Sales dashboard reports (Opportunity, Order Booked).
// items: [{ label, value, count }] in funnel order (top -> bottom); every item is drawn, even with 0.
// showInside: 'count' (default) = count inside the piece, value + % beside it;
//             'value' = value inside the piece, count + % beside it.
// Drawn as an SVG of joined pieces with one smooth curved outline; width steps down by ORDER, not value.
// Colours: one per piece from the ApexCharts default palette, the same colours as the other charts
// on the Sales dashboard (Stage-wise, Customer Order, Order Contribution).

const FN_W = 420 // viewBox width
const FN_TOP_PAD = 8
const FN_CX = 280 // funnel centre x; the left part is the label gutter
const FN_TOP_W = 250 // width of the funnel mouth
const FN_NECK_W = 70 // width at the bottom
const FN_CURVE = 1.6 // >1 = sides bow inward (narrows faster near the top); 1 = straight sides
const FN_PALETTE = [
  '#008FFB',
  '#00E396',
  '#FEB019',
  '#FF4560',
  '#775DD0',
  '#546E7A',
  '#26a69a',
  '#D10CE8',
  '#3A79D1',
  '#D17C10',
]

// dark text on light colours (green / amber), white text on the rest
const textOn = hex => {
  const n = parseInt(hex.slice(1), 16)
  // eslint-disable-next-line no-bitwise
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum > 0.6 ? '#1f3b57' : '#fff'
}

const fmtValue = v =>
  Number(v || 0).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  })
const fmtCr = v => `₹${(Number(v || 0) / 1e7).toFixed(2)} Cr`

// funnel SVG -> PNG data URL (2x for sharpness), drawn off-screen from the same component
const funnelPng = (items, funnelProps) =>
  new Promise((resolve, reject) => {
    const height = funnelHeight(Math.max(items.length, 1))
    const markup = renderToStaticMarkup(
      // eslint-disable-next-line no-use-before-define
      <SalesFunnel items={items} {...funnelProps} />,
    ).replace('width="100%"', `width="${FN_W}"`)
    const img = new Image()
    img.onload = () => {
      const scale = 2
      const canvas = document.createElement('canvas')
      canvas.width = FN_W * scale
      canvas.height = height * scale
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve({ data: canvas.toDataURL('image/png'), w: FN_W, h: height })
    }
    img.onerror = reject
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
  })

// PDF (A4 portrait): title + generated date, the funnel picture, then a table of the same figures.
// funnelProps: the props the report passes to <SalesFunnel> (unit, unitOne, showInside) so the picture matches.
// The built-in PDF fonts have no ₹ glyph, so the table uses "Rs." (the picture keeps ₹).
export const exportFunnelPdf = async (
  items,
  { title, labelHeader, countHeader, fileName, funnelProps },
) => {
  const mod = await import('jspdf')
  const JsPDF = mod.jsPDF || mod.default
  const doc = new JsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 15
  let y = margin + 4

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(14)
  doc.text(title, margin, y)
  y += 6
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(120)
  doc.text(`Generated on ${new Date().toLocaleString('en-IN')}`, margin, y)
  doc.setTextColor(0)
  y += 6

  const png = await funnelPng(items, funnelProps)
  // 110mm wide, but never taller than 150mm (many stages), centred
  let imgW = 110
  let imgH = (png.h / png.w) * imgW
  if (imgH > 150) {
    imgW *= 150 / imgH
    imgH = 150
  }
  doc.addImage(png.data, 'PNG', (pageW - imgW) / 2, y, imgW, imgH)
  y += imgH + 8

  const total = items.reduce((sum, f) => sum + Number(f.value || 0), 0)
  const totalCount = items.reduce((sum, f) => sum + Number(f.count || 0), 0)
  const rs = v => Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })
  // [header, width mm, align]
  const cols = [
    ['S.No', 12, 'left'],
    [labelHeader, 58, 'left'],
    ['Value (Rs.)', 34, 'right'],
    ['Value (Rs. Cr)', 26, 'right'],
    [countHeader, 26, 'right'],
    ['% of Total', 24, 'right'],
  ]
  const rowH = 7
  const drawRow = (cells, opts = {}) => {
    if (y + rowH > pageH - margin) {
      doc.addPage()
      y = margin
    }
    if (opts.fill) {
      doc.setFillColor(240, 240, 240)
      doc.rect(margin, y, 180, rowH, 'F')
    }
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal')
    doc.setFontSize(9)
    let x = margin
    cols.forEach(([, w, align], i) => {
      doc.rect(x, y, w, rowH)
      const text = String(cells[i])
      const label = i === 1 && text.length > 34 ? `${text.slice(0, 31)}...` : text
      if (align === 'right') doc.text(label, x + w - 2, y + 4.8, { align: 'right' })
      else doc.text(label, x + 2, y + 4.8)
      x += w
    })
    y += rowH
  }
  doc.setDrawColor(200)
  drawRow(
    cols.map(c => c[0]),
    { bold: true, fill: true },
  )
  items.forEach((f, i) =>
    drawRow([
      i + 1,
      f.label,
      rs(f.value),
      (Number(f.value || 0) / 1e7).toFixed(2),
      Number(f.count || 0),
      (total > 0 ? (Number(f.value || 0) / total) * 100 : 0).toFixed(1),
    ]),
  )
  drawRow(
    ['', 'Total', rs(total), (total / 1e7).toFixed(2), totalCount, total > 0 ? '100.0' : '0.0'],
    {
      bold: true,
      fill: true,
    },
  )

  doc.save(fileName.replace(/\//g, '-'))
}

// piece height: big pieces for a few items, at least 48px each for many
export const funnelHeight = n => FN_TOP_PAD * 2 + n * (n <= 4 ? 90 : Math.max(48, 400 / n))

// fill: grow to the parent's height (full-screen preview) instead of the fixed dashboard height
const SalesFunnel = ({
  items,
  unit,
  unitOne,
  emptyText,
  loading,
  empty,
  showInside = 'count',
  fill = false,
}) => {
  const n = items.length
  const height = funnelHeight(Math.max(n, 1))
  if (empty || n === 0) {
    return (
      <div
        style={{
          height: fill ? '100%' : `${height}px`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {!loading && <Empty description={emptyText} />}
      </div>
    )
  }
  const total = items.reduce((sum, f) => sum + Number(f.value || 0), 0)
  const segH = (height - FN_TOP_PAD * 2) / n
  // one smooth curve for the whole outline: width at fraction u (0 = top, 1 = bottom)
  const widthAtU = u => FN_NECK_W + (FN_TOP_W - FN_NECK_W) * (1 - u) ** FN_CURVE
  const yAtU = u => FN_TOP_PAD + u * n * segH
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${FN_W} ${height}`}
      width="100%"
      height={fill ? '100%' : height}
      preserveAspectRatio={fill ? 'xMidYMid meet' : 'xMidYMin meet'}
      style={{ fontFamily: 'Arial, sans-serif', display: 'block' }}
    >
      {items.map((f, i) => {
        const share = total > 0 ? (Number(f.value || 0) / total) * 100 : 0
        const color = FN_PALETTE[i % FN_PALETTE.length]
        // sample the curved sides: right edge top->bottom, then left edge bottom->top
        const STEPS = 12
        const us = [...Array(STEPS + 1)].map((x, k) => (i + k / STEPS) / n)
        const right = us.map(u => `${FN_CX + widthAtU(u) / 2},${yAtU(u)}`)
        const left = us
          .slice()
          .reverse()
          .map(u => `${FN_CX - widthAtU(u) / 2},${yAtU(u)}`)
        const midY = FN_TOP_PAD + (i + 0.5) * segH
        // labels sit just left of the piece's curved edge, like a standard funnel chart
        const labelX = FN_CX - widthAtU((i + 0.5) / n) / 2 - 8
        const unitText = f.count === 1 && unitOne ? unitOne : unit
        const countText = `${f.count} ${unitText}`
        const valueInside = showInside === 'value'
        return (
          <g key={f.label}>
            <title>
              {`${f.label}: ${fmtValue(f.value)} | ${share.toFixed(1)}% | ${f.count} ${unitText}`}
            </title>
            <polygon
              points={[...right, ...left].join(' ')}
              fill={color}
              stroke="#fff"
              strokeWidth="1.5"
            />
            <text
              x={FN_CX}
              y={midY + 4}
              fontSize="12"
              fontWeight="700"
              textAnchor="middle"
              fill={textOn(color)}
            >
              {valueInside ? fmtCr(f.value) : countText}
            </text>
            <text x={labelX} y={midY - 3} fontSize="12" fill="#222" textAnchor="end">
              {f.label.length > 25 ? `${f.label.slice(0, 24)}…` : f.label}
            </text>
            <text x={labelX} y={midY + 12} fontSize="11" textAnchor="end">
              <tspan fontWeight="700" fill="#222">
                {valueInside ? countText : fmtCr(f.value)}
              </tspan>
              <tspan fill="#999">{` | ${share.toFixed(1)}%`}</tspan>
            </text>
          </g>
        )
      })}
    </svg>
  )
}

// Full-screen preview of a funnel: big funnel on the left, optional side panel (summary table etc.) on the right.
// Same items as the dashboard funnel, so it follows the report's filters.
export const FunnelPreviewModal = ({
  open,
  onClose,
  title,
  onPdf,
  pdfDisabled,
  funnel,
  side,
  extraTop,
}) => (
  <Modal
    open={open}
    onCancel={onClose}
    footer={null}
    width="95vw"
    style={{ top: 16, paddingBottom: 0 }}
    bodyStyle={{ height: 'calc(100vh - 100px)', padding: '12px 20px' }}
    destroyOnClose
    title={
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', paddingRight: '32px' }}>
        <span style={{ fontWeight: 700 }}>{title}</span>
        <Button size="small" icon={<FilePdfOutlined />} onClick={onPdf} disabled={pdfDisabled}>
          PDF
        </Button>
      </div>
    }
  >
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {extraTop}
      <div style={{ display: 'flex', gap: '24px', flex: 1, minHeight: 0 }}>
        <div style={{ flex: side ? '1 1 62%' : '1 1 100%', minWidth: 0, height: '100%' }}>
          {funnel}
        </div>
        {side && (
          <div style={{ flex: '1 1 38%', minWidth: 0, overflowY: 'auto', alignSelf: 'center' }}>
            {side}
          </div>
        )}
      </div>
    </div>
  </Modal>
)

export default SalesFunnel
