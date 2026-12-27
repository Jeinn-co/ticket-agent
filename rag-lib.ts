import { createHash } from 'node:crypto'

export const OLLAMA_API = 'http://127.0.0.1:11434/v1'
export const QDRANT_URL = 'http://127.0.0.1:6333'
export const EMBED_MODEL = 'qwen3-embedding:0.6b'
export const LIVE_ALIAS = 'docs_live'
export const COLLECTION_PREFIX = 'docs_'
export const CHUNKER_VERSION = 'md-v1'
export const DEFAULT_SCORE_THRESHOLD = 0.45

export type Chunk = {
  id: string
  source: string
  heading: string
  chunkIndex: number
  text: string
  fingerprint: string
}

export type ChunkPayload = {
  source: string
  heading: string
  chunkIndex: number
  text: string
  fingerprint: string
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}

// Qdrant point ID 接受 UUID 或整數；用雜湊前 32 碼組成決定性 UUID
function hashToUuid(input: string): string {
  const hex = sha256(input).slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function splitLongText(
  text: string,
  maxChars: number,
  overlap: number,
): string[] {
  if (text.length <= maxChars) return [text]
  const step = Math.max(1, maxChars - overlap)
  const parts: string[] = []
  for (let start = 0; start < text.length; start += step) {
    const slice = text.slice(start, start + maxChars).trim()
    if (slice) parts.push(slice)
    if (start + maxChars >= text.length) break
  }
  return parts
}

/**
 * 依 Markdown `##` 標題與段落切塊，過長段落再依字數與重疊細切。
 * 指紋同時包含切塊版本、embedding 模型名、來源、標題與內容，
 * 確保換模型或改切塊規則時一定會重算向量。
 */
export function chunkMarkdown(
  source: string,
  content: string,
  maxChars = 300,
  overlap = 50,
): Chunk[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const sections: { heading: string; body: string[] }[] = []
  let current = { heading: '簡介', body: [] as string[] }

  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (current.body.join('\n').trim()) sections.push(current)
      current = { heading: line.slice(3).trim(), body: [] }
    } else if (!line.startsWith('# ')) {
      current.body.push(line)
    }
  }
  if (current.body.join('\n').trim()) sections.push(current)

  const chunks: Chunk[] = []
  let chunkIndex = 0

  for (const section of sections) {
    const paragraphs = section.body
      .join('\n')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)

    for (const para of paragraphs) {
      for (const piece of splitLongText(para, maxChars, overlap)) {
        const text = `${section.heading}：${piece}`
        const fingerprint = sha256(
          JSON.stringify({
            chunker: CHUNKER_VERSION,
            model: EMBED_MODEL,
            source,
            heading: section.heading,
            text,
          }),
        )
        const id = hashToUuid(`${source}:${chunkIndex}:${fingerprint}`)
        chunks.push({
          id,
          source,
          heading: section.heading,
          chunkIndex,
          text,
          fingerprint,
        })
        chunkIndex += 1
      }
    }
  }

  return chunks
}

type EmbedResponse = { data: { embedding: number[] }[] }

export async function embed(input: string[]): Promise<number[][]> {
  if (input.length === 0) return []
  const res = await fetch(`${OLLAMA_API}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: EMBED_MODEL, input }),
  })
  if (!res.ok) throw new Error(`Ollama embeddings 失敗：${await res.text()}`)
  const data = (await res.json()) as EmbedResponse
  return data.data.map((d) => d.embedding)
}
