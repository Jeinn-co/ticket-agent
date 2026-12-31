import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

// 單元 3｜步驟 1：假寫入工具（先刻意「不加冪等／不加鎖」，讓你看併發雙送怎麼多開一張單）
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
}

async function readStore(): Promise<TicketStore> {
  try {
    const raw = await readFile(STORE_PATH, 'utf8')
    return JSON.parse(raw) as TicketStore
  } catch {
    return { writeAttempts: 0, tickets: [] }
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
}): Promise<TicketRecord> {
  // 壞版本：read → await（模擬網路延遲）→ write，完全沒檢查重複、沒加鎖
  const store = await readStore()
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
  await writeStore(store)
  return ticket
}

// 直接執行此檔時：清空假 DB，模擬「同一筆工單被同時送出兩次」
if (import.meta.url === `file://${process.argv[1]}`) {
  await writeStore({ writeAttempts: 0, tickets: [] })

  const payload = {
    orderId: 'ORD-1001',
    category: 'shipping' as const,
    summary: '包裹延遲兩天，建立催件工單',
  }

  const [t1, t2] = await Promise.all([
    createTicket(payload),
    createTicket(payload),
  ])

  const finalStore = await readStore()
  console.log('呼叫端收到 t1:', t1.ticketId, '| t2:', t2.ticketId)
  console.log('假 DB 實際狀態（writeAttempts / tickets.length）:', {
    writeAttempts: finalStore.writeAttempts,
    ticketCount: finalStore.tickets.length,
    tickets: finalStore.tickets.map((t) => `${t.ticketId}:${t.orderId}`),
  })
}
