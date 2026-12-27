import { generateText } from 'ai'
import { google } from '@ai-sdk/google'
import { MODEL_CONFIG } from './models.config.ts'

const OLLAMA_API = 'http://127.0.0.1:11434/v1'
const EMBED_MODEL = 'qwen3-embedding:0.6b'
const CHAT_MODEL = MODEL_CONFIG.models.google[0]

async function post<T>(path: string, body: object): Promise<T> {
  const res = await fetch(OLLAMA_API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(await res.text())
  return (await res.json()) as T
}

const docs = [
  '退貨：收到商品七天內可以退貨，運費由買家負擔。',
  '保固：電子產品保固一年，人為損壞不在範圍內。',
  '配送：本島兩到三天送達，離島約七天。',
]

type EmbedResponse = { data: { embedding: number[] }[] }

const embed = async (input: string[]): Promise<number[][]> => {
  const res = await post<EmbedResponse>('/embeddings', {
    model: EMBED_MODEL,
    input,
  })
  return res.data.map((d) => d.embedding)
}

// 餘弦相似度：兩個向量方向越接近，分數越靠近 1
const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * (y[i] ?? 0), 0)
const score = (a: number[], b: number[]) => dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b))

const question = process.argv[2] ?? '寄到澎湖要多久？'
const vectors = await embed(docs)
const [q] = await embed([question])
if (!q) throw new Error('無法取得問題向量')

const top = docs
  .map((text, i) => ({ text, score: score(q, vectors[i] ?? []) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, 2)

console.log('找到：', top)

const { text } = await generateText({
  model: google(CHAT_MODEL),
  maxRetries: MODEL_CONFIG.maxRetries,
  system: '只能根據提供的資料回答。資料沒有就說「資料中沒有」。',
  prompt: `資料：\n${top.map((t) => t.text).join('\n')}\n\n問題：${question}`,
})

console.log('回答：', text)
