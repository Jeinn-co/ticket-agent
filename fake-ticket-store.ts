import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

// 單元 3｜步驟 1：假寫入工具（已加 Promise 排隊鎖 + idempotencyKey 冪等去重）
// 執行：node fake-ticket-store.ts

const STORE_PATH = 'runs/u3-fake-tickets.json'

export type TicketRecord = {
  ticketId: string
  orderId: string
  category: 'returns' | 'shipping' | 'warranty' | 'other'
  summary: string
  createdAt: string
}

export type TicketStore = {
  writeAttempts: number
  tickets: TicketRecord[]
  appliedKeys: Record<string, string>
}

let writeQueue: Promise<unknown> = Promise.resolve()

function withLock<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task)
  writeQueue = next.catch(() => {})
  return next
}

async function readStore(): Promise<TicketStore> {
  try {
    const raw = await readFile(STORE_PATH, 'utf8')
    const parsed = JSON.parse(raw) as Partial<TicketStore>
    return {
      writeAttempts: parsed.writeAttempts ?? 0,
      tickets: parsed.tickets ?? [],
      appliedKeys: parsed.appliedKeys ?? {},
    }
  } catch {
    return { writeAttempts: 0, tickets: [], appliedKeys: {} }
  }
}

async function writeStore(store: TicketStore): Promise<void> {
  await mkdir(dirname(STORE_PATH), { recursive: true })
  await writeFile(STORE_PATH, JSON.stringify(store, null, 2), 'utf8')
}

export async function createTicket(input: {
  orderId: string
  category: TicketRecord['category']
  summary: string
  idempotencyKey: string
}): Promise<{ ticket: TicketRecord; deduplicated: boolean }> {
  return withLock(async () => {
    const store = await readStore()
    const existingId = store.appliedKeys[input.idempotencyKey]
    if (existingId) {
      const existing = store.tickets.find((t) => t.ticketId === existingId)
      if (existing) return { ticket: existing, deduplicated: true }
    }

    await new Promise((r) => setTimeout(r, 80))

    const ticket: TicketRecord = {
      ticketId: `TK-${store.tickets.length + 1}`,
      orderId: input.orderId,
      category: input.category,
      summary: input.summary,
      createdAt: new Date().toISOString(),
    }

    store.writeAttempts += 1
    store.tickets.push(ticket)
    store.appliedKeys[input.idempotencyKey] = ticket.ticketId
    await writeStore(store)
    return { ticket, deduplicated: false }
  })
}

// 直接執行此檔時：同時送出「同 key 兩次 + 不同 key 一次」，驗證 0 重複且 0 覆蓋
if (import.meta.url === `file://${process.argv[1]}`) {
  await writeStore({ writeAttempts: 0, tickets: [], appliedKeys: {} })

  const [r1, r2, r3] = await Promise.all([
    createTicket({
      orderId: 'ORD-1001',
      category: 'shipping',
      summary: '包裹延遲兩天，建立催件工單',
      idempotencyKey: 'ORD-1001:shipping',
    }),
    createTicket({
      orderId: 'ORD-1001',
      category: 'shipping',
      summary: '包裹延遲兩天，建立催件工單',
      idempotencyKey: 'ORD-1001:shipping',
    }),
    createTicket({
      orderId: 'ORD-1002',
      category: 'warranty',
      summary: '耳機左耳無聲，建立保固工單',
      idempotencyKey: 'ORD-1002:warranty',
    }),
  ])

  const finalStore = await readStore()
  console.log('r1:', r1.ticket.ticketId, 'deduplicated=', r1.deduplicated)
  console.log('r2:', r2.ticket.ticketId, 'deduplicated=', r2.deduplicated)
  console.log('r3:', r3.ticket.ticketId, 'deduplicated=', r3.deduplicated)
  console.log('假 DB 實際狀態:', {
    writeAttempts: finalStore.writeAttempts,
    ticketCount: finalStore.tickets.length,
    tickets: finalStore.tickets.map((t) => `${t.ticketId}:${t.orderId}`),
    appliedKeys: finalStore.appliedKeys,
  })
}
