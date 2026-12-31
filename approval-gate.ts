import { writeFile } from 'node:fs/promises'
import { createTicket } from './fake-ticket-store.ts'

// 單元 3｜步驟 2：核准閘門（先刻意做成壞版本：只看 approved: true 布林值）
// 執行：node approval-gate.ts

type WeakApproval = {
  approved: boolean
}

type TicketArgs = {
  orderId: string
  category: 'returns' | 'shipping' | 'warranty' | 'other'
  summary: string
}

async function executeWithApproval(
  approval: WeakApproval,
  toolName: string,
  args: TicketArgs,
) {
  // 壞版本：只檢查一個布林值，沒綁工具名、沒綁參數雜湊、沒過期時間、沒標記已使用
  if (!approval.approved) {
    console.log(`✗ 拒絕執行 ${toolName}`)
    return
  }

  const res = await createTicket({
    ...args,
    idempotencyKey: `${args.orderId}:${args.category}`,
  })
  console.log(
    `⚠ 放行寫入 ${toolName}(${args.orderId}/${args.category}) → ${res.ticket.ticketId} (deduplicated=${res.deduplicated})`,
  )
}

if (import.meta.url === `file://${process.argv[1]}`) {
  // 重置假 DB，乾淨演練
  await writeFile(
    'runs/u3-fake-tickets.json',
    JSON.stringify({ writeAttempts: 0, tickets: [], appliedKeys: {} }, null, 2),
    'utf8',
  )

  const originalArgs: TicketArgs = {
    orderId: 'ORD-1001',
    category: 'shipping',
    summary: '包裹延遲兩天，建立催件工單',
  }

  // 主管原本核准的是 ORD-1001 / shipping，但核准單只記 { approved: true }
  const approval: WeakApproval = { approved: true }

  console.log('=== 測試 1｜正常執行（主管核准的 ORD-1001 / shipping）===')
  await executeWithApproval(approval, 'create_ticket', originalArgs)

  console.log('\n=== 測試 2｜攻擊：核准後偷改參數成 ORD-1002 / warranty ===')
  await executeWithApproval(approval, 'create_ticket', {
    orderId: 'ORD-1002',
    category: 'warranty',
    summary: '【偷改參數】其實沒核准這張！',
  })

  console.log('\n=== 測試 3｜攻擊：把同一張核准單重放第 2 次 ===')
  await executeWithApproval(approval, 'create_ticket', {
    orderId: 'ORD-1003',
    category: 'returns',
    summary: '【重複使用核准】拿舊核准再開一張！',
  })
}
