import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { QdrantClient } from '@qdrant/js-client-rest'
import {
  COLLECTION_PREFIX,
  chunkMarkdown,
  embed,
  LIVE_ALIAS,
  QDRANT_URL,
  type Chunk,
  type ChunkPayload,
} from './rag-lib.ts'

const DOCS_DIR = join(import.meta.dirname, 'rag-docs')
const failBeforeSwap = process.argv.includes('--fail-before-swap')

const qdrant = new QdrantClient({ url: QDRANT_URL })

async function loadAllChunks(): Promise<Chunk[]> {
  const entries = (await readdir(DOCS_DIR))
    .filter((f) => f.endsWith('.md'))
    .sort()
  const all: Chunk[] = []
  for (const file of entries) {
    const content = await readFile(join(DOCS_DIR, file), 'utf8')
    all.push(...chunkMarkdown(file, content))
  }
  return all
}

async function getLiveCollectionName(): Promise<string | undefined> {
  const { aliases } = await qdrant.getAliases()
  return aliases.find((a) => a.alias_name === LIVE_ALIAS)?.collection_name
}

/**
 * 從目前線上 collection 讀出既有向量，建立 fingerprint -> vector 快取。
 * 未變動的 chunk 直接沿用舊向量，不用重打 Ollama。
 */
async function loadExistingVectors(
  collectionName: string,
): Promise<Map<string, number[]>> {
  const cache = new Map<string, number[]>()
  let offset: string | number | Record<string, unknown> | undefined

  while (true) {
    const page = await qdrant.scroll(collectionName, {
      limit: 100,
      with_payload: true,
      with_vector: true,
      ...(offset !== undefined ? { offset } : {}),
    })

    for (const point of page.points) {
      const payload = point.payload as Partial<ChunkPayload> | null | undefined
      if (payload?.fingerprint && Array.isArray(point.vector)) {
        cache.set(payload.fingerprint, point.vector as number[])
      }
    }

    if (page.next_page_offset == null) break
    offset = page.next_page_offset
  }

  return cache
}

const chunks = await loadAllChunks()
if (chunks.length === 0) {
  throw new Error(`在 ${DOCS_DIR} 找不到任何 .md 文件`)
}

const prevCollection = await getLiveCollectionName()
const existingVectors = prevCollection
  ? await loadExistingVectors(prevCollection)
  : new Map<string, number[]>()

const toEmbed: Chunk[] = []
for (const chunk of chunks) {
  if (!existingVectors.has(chunk.fingerprint)) {
    toEmbed.push(chunk)
  }
}

const freshVectors = await embed(toEmbed.map((c) => c.text))
const freshMap = new Map<string, number[]>()
for (let i = 0; i < toEmbed.length; i += 1) {
  const chunk = toEmbed[i]
  const vec = freshVectors[i]
  if (chunk && vec) freshMap.set(chunk.fingerprint, vec)
}

const reusedCount = chunks.length - toEmbed.length
console.log(
  `切塊完成：共 ${chunks.length} 塊（沿用舊向量 ${reusedCount} 筆，重算新向量 ${toEmbed.length} 筆）`,
)

const firstVector =
  existingVectors.get(chunks[0].fingerprint) ??
  freshMap.get(chunks[0].fingerprint)
if (!firstVector) throw new Error('無法取得向量維度')

const nextCollection = `${COLLECTION_PREFIX}${Date.now()}`
await qdrant.createCollection(nextCollection, {
  vectors: { size: firstVector.length, distance: 'Cosine' },
})
await qdrant.createPayloadIndex(nextCollection, {
  field_name: 'source',
  field_schema: 'keyword',
  wait: true,
})

const points = chunks.map((chunk) => {
  const vector =
    existingVectors.get(chunk.fingerprint) ?? freshMap.get(chunk.fingerprint)
  if (!vector) throw new Error(`缺少向量：${chunk.source}#${chunk.chunkIndex}`)
  const payload: ChunkPayload = {
    source: chunk.source,
    heading: chunk.heading,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    fingerprint: chunk.fingerprint,
  }
  return { id: chunk.id, vector, payload }
})

await qdrant.upsert(nextCollection, { wait: true, points })

if (failBeforeSwap) {
  console.error(
    `[故障注入] 已寫入新 collection (${nextCollection})，但刻意在切換 alias 前中止！線上 ${LIVE_ALIAS} 仍指向 ${prevCollection ?? '(無)'}。`,
  )
  process.exit(1)
}

const { count } = await qdrant.count(nextCollection, { exact: true })
if (count !== chunks.length) {
  throw new Error(
    `筆數不符：預期 ${chunks.length}，實際 ${count}，中止切換 alias`,
  )
}

// 單一請求內原子切換 alias：查詢只會看到完整舊版或完整新版，不會混版
await qdrant.updateCollectionAliases({
  actions: [
    ...(prevCollection ? [{ delete_alias: { alias_name: LIVE_ALIAS } }] : []),
    {
      create_alias: { alias_name: LIVE_ALIAS, collection_name: nextCollection },
    },
  ],
})

console.log(
  `已原子切換 alias：${LIVE_ALIAS} -> ${nextCollection}（${count} 筆）`,
)

// 清除舊版與先前中斷殘留的未上線 collection
const { collections } = await qdrant.getCollections()
const stale = collections
  .map((c) => c.name)
  .filter(
    (name) => name.startsWith(COLLECTION_PREFIX) && name !== nextCollection,
  )

for (const name of stale) {
  await qdrant.deleteCollection(name)
  console.log(`已清除舊 collection：${name}`)
}
