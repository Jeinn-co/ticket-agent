import { google } from '@ai-sdk/google'
import { QdrantClient } from '@qdrant/js-client-rest'
import { generateText } from 'ai'
import { MODEL_CONFIG } from './models.config.ts'
import {
  DEFAULT_SCORE_THRESHOLD,
  embed,
  LIVE_ALIAS,
  QDRANT_URL,
  type ChunkPayload,
} from './rag-lib.ts'

const CHAT_MODEL = MODEL_CONFIG.models.google[0]

// 解析參數：node --env-file-if-exists=.env rag-ask.ts "問題" [--source shipping.md]
const args = process.argv.slice(2)
let sourceFilter: string | undefined
const questionParts: string[] = []

for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--source' && args[i + 1]) {
    sourceFilter = args[i + 1]
    i += 1
  } else {
    questionParts.push(args[i] ?? '')
  }
}

const question = questionParts.join(' ').trim() || '寄到澎湖要多久？'

const [queryVector] = await embed([question])
if (!queryVector) throw new Error('無法取得問題向量')

const qdrant = new QdrantClient({ url: QDRANT_URL })
const { points } = await qdrant.query(LIVE_ALIAS, {
  query: queryVector,
  limit: 3,
  score_threshold: DEFAULT_SCORE_THRESHOLD,
  with_payload: true,
  ...(sourceFilter
    ? { filter: { must: [{ key: 'source', match: { value: sourceFilter } }] } }
    : {}),
})

if (points.length === 0) {
  console.log(
    `找不到達門檻（>= ${DEFAULT_SCORE_THRESHOLD}）的段落，不呼叫 Gemini。`,
  )
  console.log('回答：資料中沒有')
  process.exit(0)
}

const hits = points.map((p) => {
  const payload = p.payload as ChunkPayload
  return {
    citation: `[${payload.source} > ${payload.heading}]`,
    score: Number(p.score.toFixed(4)),
    text: payload.text,
  }
})

console.log('命中段落：', hits)

const context = hits.map((h) => `${h.citation}\n${h.text}`).join('\n\n')
const { text } = await generateText({
  model: google(CHAT_MODEL),
  maxRetries: MODEL_CONFIG.maxRetries,
  system:
    '只能根據提供的資料回答，並在答案句尾標註出處（例如 [shipping.md > 離島配送]）。資料沒有就說「資料中沒有」。',
  prompt: `資料：\n${context}\n\n問題：${question}`,
})

console.log('\n回答：', text)
