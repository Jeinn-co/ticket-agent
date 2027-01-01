import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  type ApprovalRecord,
  createApproval,
  executeWithApproval,
} from './approval-gate.ts'

// 單元 3｜步驟 3：Checkpoint 存檔接續（核准前當機重啟，已完成步驟不重跑）
// 第 1 次（模擬當機）：node checkpoint-runner.ts crash
// 第 2 次（中斷續跑）：node checkpoint-runner.ts resume

const CHECKPOINT_PATH = 'runs/u3-checkpoint.json'

type CheckpointState = {
  runId: string
  status: 'running' | 'pending_approval' | 'done'
  completedSteps: string[]
  orderData?: { orderId: string; shippingStatus: string }
  existingTickets?: string[]
  pendingApproval?: ApprovalRecord
  createdTicketId?: string
}

async function loadCheckpoint(): Promise<CheckpointState | null> {
  try {
    return JSON.parse(await readFile(CHECKPOINT_PATH, 'utf8')) as CheckpointState
  } catch {
    return null
  }
}

async function saveCheckpoint(state: CheckpointState): Promise<void> {
  await mkdir(dirname(CHECKPOINT_PATH), { recursive: true })
  await writeFile(CHECKPOINT_PATH, JSON.stringify(state, null, 2), 'utf8')
}

const mode = process.argv[2] ?? 'crash'
const ticketArgs = {
  orderId: 'ORD-1001',
  category: 'shipping' as const,
  summary: '包裹延遲兩天，建立催件工單',
}

const state: CheckpointState =
  mode === 'crash'
    ? {
        runId: 'RUN-U3-001',
        status: 'running',
        completedSteps: [],
      }
    : ((await loadCheckpoint()) ?? {
        runId: 'RUN-U3-001',
        status: 'running',
        completedSteps: [],
      })

if (mode === 'crash') {
  // 每次 crash 演練先清空假 DB，方便核對最終只建 1 張單
  await writeFile(
    'runs/u3-fake-tickets.json',
    JSON.stringify({ writeAttempts: 0, tickets: [], appliedKeys: {} }, null, 2),
    'utf8',
  )
}

if (state.status === 'done') {
  console.log(`✓ 任務 ${state.runId} 已完成（工單 ${state.createdTicketId}），無需重跑。`)
  process.exit(0)
}

// 步驟 1：查詢訂單（已完成就跳過）
if (state.completedSteps.includes('fetch_order')) {
  console.log('↷ 跳過 step 1（fetch_order 已存在於 checkpoint）')
} else {
  console.log('→ 執行 step 1：查詢訂單 ORD-1001')
  state.orderData = { orderId: 'ORD-1001', shippingStatus: '配送延遲（桃園轉運中心）' }
  state.completedSteps.push('fetch_order')
  await saveCheckpoint(state)
}

// 步驟 2：查詢既有工單（已完成就跳過）
if (state.completedSteps.includes('check_tickets')) {
  console.log('↷ 跳過 step 2（check_tickets 已存在於 checkpoint）')
} else {
  console.log('→ 執行 step 2：查詢 ORD-1001 既有工單')
  state.existingTickets = []
  state.completedSteps.push('check_tickets')
  await saveCheckpoint(state)
}

// 步驟 3：建立待核准單並存檔 → crash 模式在此強制結束程式
if (!state.pendingApproval) {
  console.log('→ 執行 step 3：建立待核准單並寫入 checkpoint')
  state.pendingApproval = createApproval({
    toolName: 'create_ticket',
    args: ticketArgs,
    approver: 'manager-amy',
  })
  state.status = 'pending_approval'
  await saveCheckpoint(state)
}

if (mode === 'crash') {
  console.error('✗ 模擬當機：已在核准前強制關閉程式（process.exit(1)）')
  process.exit(1)
}

// 步驟 4（resume）：使用 checkpoint 裡的待核准單完成寫入，並標記 done
console.log(`→ 執行 step 4（續跑）：使用 ${state.pendingApproval.approvalId} 執行寫入`)
const res = await executeWithApproval(
  state.pendingApproval,
  'create_ticket',
  ticketArgs,
)
if (res.ok && res.ticketId) {
  state.completedSteps.push('create_ticket')
  state.createdTicketId = res.ticketId
  state.status = 'done'
  await saveCheckpoint(state)
  console.log(`✓ 續跑完成：${state.runId} → 工單 ${res.ticketId}`)
}
