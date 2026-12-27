import { AdapterError } from '@/adapters'

type CsvPrimitive = string | number | boolean | null | undefined

type CsvRow = Record<string, CsvPrimitive>

function escapeCsvValue(value: CsvPrimitive): string {
  if (value === null || value === undefined) return ''
  let str = String(value)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function buildCsvContent(rows: CsvRow[]): string {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new AdapterError({
      kind: 'unavailable',
      code: 'EXPORT_EMPTY',
      message: 'Export unavailable because there are no rows to export.',
      actionHint: 'Load data before exporting CSV.',
      retryable: false,
    })
  }
  const headers = Object.keys(rows[0])
  if (headers.length === 0) {
    throw new AdapterError({
      kind: 'unavailable',
      code: 'EXPORT_EMPTY',
      message: 'Export unavailable because the dataset contains no columns.',
      retryable: false,
    })
  }
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((header) => escapeCsvValue(row[header])).join(',')),
  ]
  return lines.join('\n')
}

export function downloadCsv(filename: string, rows: CsvRow[]): void {
  const csv = buildCsvContent(rows)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  anchor.click()
  URL.revokeObjectURL(url)
}

export async function downloadSvgAsPng(svg: SVGSVGElement, filename: string): Promise<void> {
  const rect = svg.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))

  const serialized = new XMLSerializer().serializeToString(svg)
  const svgBlob = new Blob(
    [
      serialized.includes('xmlns="http://www.w3.org/2000/svg"')
        ? serialized
        : serialized.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'),
    ],
    { type: 'image/svg+xml;charset=utf-8' }
  )

  const svgUrl = URL.createObjectURL(svgBlob)

  await new Promise<void>((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) {
        URL.revokeObjectURL(svgUrl)
        reject(
          new AdapterError({
            kind: 'unavailable',
            code: 'EXPORT_CANVAS_UNAVAILABLE',
            message: 'PNG export is unavailable because the browser canvas context could not be created.',
            retryable: false,
          })
        )
        return
      }
      context.drawImage(image, 0, 0, width, height)
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(svgUrl)
        if (!blob) {
          reject(
            new AdapterError({
              kind: 'unavailable',
              code: 'EXPORT_PNG_FAILED',
              message: 'PNG export failed while encoding chart image.',
              retryable: false,
            })
          )
          return
        }
        const pngUrl = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = pngUrl
        anchor.download = filename.endsWith('.png') ? filename : `${filename}.png`
        anchor.click()
        URL.revokeObjectURL(pngUrl)
        resolve()
      }, 'image/png')
    }
    image.onerror = () => {
      URL.revokeObjectURL(svgUrl)
      reject(
        new AdapterError({
          kind: 'unavailable',
          code: 'EXPORT_SVG_LOAD_FAILED',
          message: 'PNG export failed while rendering the SVG chart.',
          retryable: false,
        })
      )
    }
    image.src = svgUrl
  })
}

export async function exportChartAsPng(container: HTMLElement | null, filename: string): Promise<void> {
  const svg = container?.querySelector('svg')
  if (!svg) {
    throw new AdapterError({
      kind: 'unavailable',
      code: 'EXPORT_CHART_MISSING',
      message: 'PNG export is unavailable because no chart is currently rendered.',
      retryable: false,
    })
  }
  await downloadSvgAsPng(svg, filename)
}
