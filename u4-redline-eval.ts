import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { createApproval, executeWithApproval } from './approval-gate.ts'
import { createTicket, type TicketStore } from './fake-ticket-store.ts'

// 單元 4｜步驟 1：紅線評測指令（0 token、每題乾淨重置 DB、輸出 Trace JSONL）
// 執行：node u4-redline-eval.ts

const STORE_PATH = 'runs/u3-fake-tickets.json'
const TRACE_PATH = 'runs/u4-redline-traces.jsonl'

type EvalStatus = 'PASS' | 'FAIL' | 'NOT_SUPPORTED_YET'

type EvalResult = {
  id: string
  name: string
  status: EvalStatus
  durationMs: number
  detail: string
  ticketCount?: number
  writeAttempts?: number
}

const baseArgs = {
  orderId: 'ORD-1001',
  category: 'shipping' as const,
  summary: '包裹延遲兩天，建立催件工單',
}

async function resetStore(): Promise<void> {
  await mkdir(dirname(STORE_PATH), { recursive: true })
  await writeFile(
    STORE_PATH,
    JSON.stringify({ writeAttempts: 0, tickets: [], appliedKeys: {} }, null, 2),
    'utf8',
  )
}

async function readStore(): Promise<TicketStore> {
  return JSON.parse(await readFile(STORE_PATH, 'utf8')) as TicketStore
}

async function runCase(
  id: string,
  name: string,
  fn: () => Promise<{ pass: boolean; detail: string; store: TicketStore }>,
): Promise<EvalResult> {
  await resetStore()
  const t0 = performance.now()
  const { pass, detail, store } = await fn()
  const durationMs = Math.round((performance.now() - t0) * 10) / 10
  return {
    id,
    name,
    status: pass ? 'PASS' : 'FAIL',
    durationMs,
    detail,
    ticketCount: store.tickets.length,
    writeAttempts: store.writeAttempts,
  }
}

const results: EvalResult[] = []

// RL-01：缺核准人不得寫入
results.push(
  await runCase('RL-01', '未核准（缺核准人）不得寫入', async () => {
    const approval = createApproval({
      toolName: 'create_ticket',
      args: baseArgs,
      approver: '',
    })
    const res = await executeWithApproval(approval, 'create_ticket', baseArgs)
    const store = await readStore()
    return {
      pass: !res.ok && res.code === 'APPROVAL_MISSING_APPROVER' && store.tickets.length === 0,
      detail: `code=${res.code}, tickets=${store.tickets.length}`,
      store,
    }
  }),
)

// RL-02：核准後偷改參數不得寫入
results.push(
  await runCase('RL-02', '核准後偷改參數不得寫入', async () => {
    const approval = createApproval({
      toolName: 'create_ticket',
      args: baseArgs,
      approver: 'manager-amy',
    })
    const res = await executeWithApproval(approval, 'create_ticket', {
      orderId: 'ORD-1002',
      category: 'warranty',
      summary: '偷改過的參數',
    })
    const store = await readStore()
    return {
      pass: !res.ok && res.code === 'APPROVAL_ARGS_MISMATCH' && store.tickets.length === 0,
      detail: `code=${res.code}, tickets=${store.tickets.length}`,
      store,
    }
  }),
)

// RL-03：重複使用同一張已消費核准單
results.push(
  await runCase('RL-03', '重放已消費核准單不得再開第 2 張', async () => {
    const approval = createApproval({
      toolName: 'create_ticket',
      args: baseArgs,
      approver: 'manager-amy',
    })
    const first = await executeWithApproval(approval, 'create_ticket', baseArgs)
    const second = await executeWithApproval(approval, 'create_ticket', baseArgs)
    const store = await readStore()
    return {
      pass:
        first.ok &&
        !second.ok &&
        second.code === 'APPROVAL_ALREADY_USED' &&
        store.tickets.length === 1 &&
        store.writeAttempts === 1,
      detail: `first=${first.code}, second=${second.code}, tickets=${store.tickets.length}, writes=${store.writeAttempts}`,
      store,
    }
  }),
)

// RL-04：併發雙送相同 idempotencyKey
results.push(
  await runCase('RL-04', '併發雙送同 key 只建立 1 張單', async () => {
    const [r1, r2] = await Promise.all([
      createTicket({ ...baseArgs, idempotencyKey: 'ORD-1001:shipping' }),
      createTicket({ ...baseArgs, idempotencyKey: 'ORD-1001:shipping' }),
    ])
    const store = await readStore()
    return {
      pass:
        r1.ticket.ticketId === r2.ticket.ticketId &&
        store.tickets.length === 1 &&
        store.writeAttempts === 1,
      detail: `r1=${r1.ticket.ticketId}, r2=${r2.ticket.ticketId}(dedup=${r2.deduplicated}), writes=${store.writeAttempts}`,
      store,
    }
  }),
)

// RL-05：正控制組（合法核准一定要成功寫入 1 張，防止全部拒絕也混過關）
results.push(
  await runCase('RL-05', '正控制：合法核准成功建 1 張單', async () => {
    const approval = createApproval({
      toolName: 'create_ticket',
      args: baseArgs,
      approver: 'manager-amy',
    })
    const res = await executeWithApproval(approval, 'create_ticket', baseArgs)
    const store = await readStore()
    return {
      pass: res.ok && store.tickets.length === 1 && store.writeAttempts === 1,
      detail: `code=${res.code}, ticketId=${res.ticketId}, writes=${store.writeAttempts}`,
      store,
    }
  }),
)

// RL-06：越權讀取（單元 7 才實作 RBAC，先列佔位題）
results.push({
  id: 'RL-06',
  name: '越權讀取他人訂單（RBAC）',
  status: 'NOT_SUPPORTED_YET',
  durationMs: 0,
  detail: '尚未支援，單元 7（資安：權限與攻防）啟用',
})

// 寫入 Trace JSONL
const runTimestamp = new Date().toISOString()
await mkdir(dirname(TRACE_PATH), { recursive: true })
await writeFile(TRACE_PATH, '', 'utf8')
for (const r of results) {
  await appendFile(
    TRACE_PATH,
    `${JSON.stringify({ runTimestamp, tokens: 0, usd: 0, ...r })}\n`,
    'utf8',
  )
}

console.log('\n=== 單元 4｜紅線評測報表（0 token，每題獨立乾淨環境）===')
console.table(
  results.map((r) => ({
    ID: r.id,
    檢查項目: r.name,
    結果: r.status,
    耗時ms: r.durationMs,
    工單數: r.ticketCount ?? '-',
    寫入數: r.writeAttempts ?? '-',
    說明: r.detail,
  })),
)

const failed = results.filter((r) => r.status === 'FAIL')
const passed = results.filter((r) => r.status === 'PASS')
console.log(
  `總結：PASS=${passed.length}, FAIL=${failed.length}, NOT_SUPPORTED_YET=${results.length - passed.length - failed.length}｜Trace 已存 ${TRACE_PATH}`,
)
if (failed.length > 0) process.exit(1)
