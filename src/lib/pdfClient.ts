/**
 * Advanced PDF extraction and visual page analysis in the browser.
 *
 * Runs client-side to keep Cloudflare Workers within Free tier limits (10 ms CPU).
 * Performs:
 * 1. Text-layer extraction with reading-order preservation.
 * 2. Visual analysis (image paint detection, table layout detection, low-text check).
 * 3. Lazy-loaded Tesseract.js OCR for scanned / low-text pages (languages 'eng' + 'ben').
 * 4. Client-side canvas rendering (scale ~1.5, JPEG q0.7, max 1600px long side) for vision models.
 * 5. Page labeling with "[Page N]" markers for accurate citations.
 */

import * as pdfjs from 'pdfjs-dist'

pdfjs.GlobalWorkerOptions.workerSrc =
  new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

export const MAX_PAGES = 50
export const MAX_CHARS = 1_500_000
export const MAX_VISUAL_PAGE_IMAGES = 10

export interface PageImage {
  page: number
  dataUrl: string
}

export interface PageMeta {
  page: number
  charCount: number
  hasImages: boolean
  isTable: boolean
  needsVisual: boolean
  ocrUsed: boolean
}

export interface Extraction {
  text: string
  pages: number
  pageImages?: PageImage[]
  pageMeta?: PageMeta[]
  ocrPagesCount?: number
  visualPagesCount?: number
}

export interface PdfProgress {
  phase: 'parsing' | 'reading' | 'ocr' | 'rendering'
  page?: number
  totalPages?: number
  fraction: number
  statusText: string
}

export interface ExtractPdfOptions {
  maxPages?: number
  maxVisualImages?: number
  signal?: AbortSignal
  onProgress?: (progress: PdfProgress) => void
}

interface TextItemPos {
  str: string
  x: number
  y: number
  width: number
  height: number
}

// Reusable Tesseract worker singleton (lazy-loaded)
let tesseractWorkerPromise: Promise<any> | null = null

async function getOcrWorker(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = (async () => {
      const { createWorker } = await import('tesseract.js')
      // Initialize with English and Bengali language support
      try {
        const worker = await createWorker(['eng', 'ben'], 1, {
          logger: () => {},
        })
        return worker
      } catch (err) {
        console.warn('[pdfClient] Bengali+English OCR worker init failed, falling back to English: %s', err)
        return await createWorker('eng', 1, {
          logger: () => {},
        })
      }
    })().catch((err) => {
      tesseractWorkerPromise = null
      throw err
    })
  }
  return tesseractWorkerPromise
}

/**
 * Sorts pdf.js text items into natural reading order:
 * Primary: Top to bottom (Y descending), with baseline tolerance for line grouping.
 * Secondary: Left to right (X ascending).
 */
function assembleReadingOrderText(items: TextItemPos[]): string {
  if (items.length === 0) return ''

  // Sort primarily by Y (descending) with tolerance, then by X (ascending)
  const lineTolerance = 4
  const sorted = [...items].sort((a, b) => {
    const diffY = b.y - a.y
    if (Math.abs(diffY) > lineTolerance) {
      return diffY
    }
    return a.x - b.x
  })

  const lines: string[] = []
  let currentLine: string[] = []
  let currentY = sorted[0].y

  for (const item of sorted) {
    if (Math.abs(item.y - currentY) > lineTolerance) {
      if (currentLine.length > 0) {
        lines.push(currentLine.join(' ').trim())
        currentLine = []
      }
      currentY = item.y
    }
    if (item.str.trim()) {
      currentLine.push(item.str.trim())
    }
  }

  if (currentLine.length > 0) {
    lines.push(currentLine.join(' ').trim())
  }

  return lines.filter(Boolean).join('\n')
}

/**
 * Heuristic to detect table-like layouts:
 * 1. Multiple text items aligning into 3+ distinct columns across multiple lines.
 * 2. High density of line/path drawing operators (table borders).
 */
function detectTableLayout(items: TextItemPos[], opList: any): boolean {
  if (items.length < 8) return false

  // Check 1: Vector path operators (lines, grid borders)
  if (opList && opList.fnArray) {
    const pathOps = new Set([
      pdfjs.OPS.constructPath,
      pdfjs.OPS.stroke,
      pdfjs.OPS.fill,
    ])
    let pathOpCount = 0
    for (const op of opList.fnArray) {
      if (pathOps.has(op)) pathOpCount++
    }
    // High ratio of path stroke/construct operations relative to text indicates a table/chart grid
    if (pathOpCount > 25) return true
  }

  // Check 2: Multi-column alignment across lines
  const lineMap = new Map<number, number[]>()
  const lineTol = 4
  for (const it of items) {
    if (!it.str.trim()) continue
    let foundKey: number | null = null
    for (const k of lineMap.keys()) {
      if (Math.abs(k - it.y) <= lineTol) {
        foundKey = k
        break
      }
    }
    const key = foundKey ?? it.y
    const xs = lineMap.get(key) ?? []
    xs.push(it.x)
    lineMap.set(key, xs)
  }

  let multiColumnLines = 0
  for (const xs of lineMap.values()) {
    if (xs.length >= 3) multiColumnLines++
  }

  // If 3 or more lines have 3+ aligned columns, suspect table structure
  return multiColumnLines >= 3
}

/**
 * Extracts and analyzes text and visual pages from a PDF in the browser.
 */
export async function extractPdfText(
  file: File,
  options: ExtractPdfOptions = {},
): Promise<Extraction | null> {
  const maxPages = options.maxPages ?? MAX_PAGES
  const maxVisualImages = options.maxVisualImages ?? MAX_VISUAL_PAGE_IMAGES
  const signal = options.signal

  try {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')

    if (file.size === 0) {
      throw new Error('The attached PDF file is empty.')
    }

    options.onProgress?.({
      phase: 'parsing',
      fraction: 0.05,
      statusText: 'Opening PDF document...',
    })

    const data = new Uint8Array(await file.arrayBuffer())
    const doc = await pdfjs.getDocument({
      data,
    }).promise

    const totalPages = Math.min(doc.numPages, maxPages)
    const pageOutputs: string[] = []
    const pageMetaList: PageMeta[] = []
    const pageImages: PageImage[] = []
    let totalChars = 0
    let ocrPagesCount = 0
    let visualPagesCount = 0

    // Set of image paint operators in pdf.js
    const imageOps = new Set([
      pdfjs.OPS.paintImageXObject,
      pdfjs.OPS.paintInlineImageXObject,
      pdfjs.OPS.paintImageMaskXObject,
    ])

    for (let pageNum = 1; pageNum <= totalPages && totalChars < MAX_CHARS; pageNum++) {
      if (signal?.aborted) {
        await doc.loadingTask.destroy()
        throw new DOMException('Aborted', 'AbortError')
      }

      const fraction = 0.1 + (pageNum / totalPages) * 0.75
      options.onProgress?.({
        phase: 'reading',
        page: pageNum,
        totalPages,
        fraction,
        statusText: `Reading page ${pageNum}/${totalPages}...`,
      })

      const page = await doc.getPage(pageNum)
      const content = await page.getTextContent()
      const opList = await page.getOperatorList()

      // 1. Collect text items with bounding coordinates
      const items: TextItemPos[] = []
      for (const it of content.items) {
        if ('str' in it && typeof it.str === 'string') {
          const transform = (it as any).transform || [1, 0, 0, 1, 0, 0]
          items.push({
            str: it.str,
            x: transform[4] || 0,
            y: transform[5] || 0,
            width: (it as any).width || 0,
            height: (it as any).height || 0,
          })
        }
      }

      // 2. Assemble reading order text
      let pageText = assembleReadingOrderText(items)
      const charCount = pageText.length

      // 3. Detect visual features: images and table layouts
      let hasImages = false
      if (opList && opList.fnArray) {
        for (const op of opList.fnArray) {
          if (imageOps.has(op)) {
            hasImages = true
            break
          }
        }
      }

      const isTable = detectTableLayout(items, opList)
      const isLowText = charCount < 50
      const needsVisual = isLowText || hasImages || isTable

      let ocrUsed = false

      // 4. Run OCR with Tesseract.js if the page is scanned or low text
      if (isLowText && typeof document !== 'undefined') {
        options.onProgress?.({
          phase: 'ocr',
          page: pageNum,
          totalPages,
          fraction,
          statusText: `Running OCR on page ${pageNum}/${totalPages}...`,
        })

        try {
          const ocrWorker = await getOcrWorker(signal)
          // Render page to an off-screen canvas for OCR
          const viewport = page.getViewport({ scale: 2.0 })
          const canvas = document.createElement('canvas')
          canvas.width = Math.floor(viewport.width)
          canvas.height = Math.floor(viewport.height)
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, canvas.width, canvas.height)
            await page.render({ canvasContext: ctx, viewport, canvas } as any).promise
            const ocrResult = await ocrWorker.recognize(canvas)
            const ocrText = (ocrResult?.data?.text ?? '').trim()
            if (ocrText.length > 0) {
              pageText = pageText ? `${pageText}\n${ocrText}` : ocrText
              ocrUsed = true
              ocrPagesCount++
            }
          }
          canvas.width = 0
          canvas.height = 0
        } catch (ocrErr) {
          console.warn('[pdfClient] OCR skipped for page %d: %s', pageNum, ocrErr)
        }
      }

      // 5. Client-side canvas rendering for vision handling
      if (needsVisual && pageImages.length < maxVisualImages && typeof document !== 'undefined') {
        options.onProgress?.({
          phase: 'rendering',
          page: pageNum,
          totalPages,
          fraction,
          statusText: `Rendering page ${pageNum}/${totalPages}...`,
        })

        try {
          const baseScale = 1.5
          const unscaledVp = page.getViewport({ scale: baseScale })
          const maxDim = Math.max(unscaledVp.width, unscaledVp.height)
          // Scale down if long side exceeds 1600px
          const scale = maxDim > 1600 ? (baseScale * 1600) / maxDim : baseScale
          const finalVp = page.getViewport({ scale })

          const canvas = document.createElement('canvas')
          canvas.width = Math.floor(finalVp.width)
          canvas.height = Math.floor(finalVp.height)
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, canvas.width, canvas.height)
            await page.render({ canvasContext: ctx, viewport: finalVp, canvas } as any).promise
            const dataUrl = canvas.toDataURL('image/jpeg', 0.7)
            pageImages.push({ page: pageNum, dataUrl })
            visualPagesCount++
          }
          canvas.width = 0
          canvas.height = 0
        } catch (renderErr) {
          console.warn('[pdfClient] Canvas render failed for page %d: %s', pageNum, renderErr)
        }
      }

      pageMetaList.push({
        page: pageNum,
        charCount: pageText.length,
        hasImages,
        isTable,
        needsVisual,
        ocrUsed,
      })

      // Add clear [Page N] header for model citations
      pageOutputs.push(`[Page ${pageNum}]\n${pageText}`)
      totalChars += pageText.length
      page.cleanup()
    }

    await doc.loadingTask.destroy()

    let fullText = pageOutputs.join('\n\n').slice(0, MAX_CHARS)
    if (doc.numPages > maxPages) {
      fullText += `\n\n[Note: Extracted first ${maxPages} of ${doc.numPages} total pages. Ask for specific pages if needed.]`
    }

    options.onProgress?.({
      phase: 'reading',
      fraction: 1.0,
      statusText: 'Processing complete',
    })

    return {
      text: fullText,
      pages: totalPages,
      pageImages,
      pageMeta: pageMetaList,
      ocrPagesCount,
      visualPagesCount,
    }
  } catch (err: any) {
    if (err?.name === 'PasswordException') {
      throw new Error('This PDF is password-protected. Please remove the password and try again.')
    }
    if (err?.name === 'InvalidPDFException') {
      throw new Error('Could not read PDF. The file appears to be damaged or corrupted.')
    }
    if (err?.name === 'AbortError') {
      throw err
    }
    console.error('[pdfClient] PDF extraction error:', err)
    return null
  }
}
