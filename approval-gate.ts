import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { createTicket } from './fake-ticket-store.ts'

// 單元 3｜步驟 2：核准閘門（修好版：綁定工具名、argsHash、核准人、有效期限、單次使用）
// 執行：node approval-gate.ts

export type ApprovalRecord = {
  approvalId: string
  toolName: string
  argsHash: string
  approver: string
  expiresAt: string
  usedAt: string | null
}

type TicketArgs = {
  orderId: string
  category: 'returns' | 'shipping' | 'warranty' | 'other'
  summary: string
}

export function hashArgs(args: unknown): string {
  const canonical =
    typeof args === 'object' && args !== null && !Array.isArray(args)
      ? JSON.stringify(
          Object.keys(args as Record<string, unknown>)
            .sort()
            .reduce<Record<string, unknown>>((acc, key) => {
              acc[key] = (args as Record<string, unknown>)[key]
              return acc
            }, {}),
        )
      : JSON.stringify(args)
  return createHash('sha256').update(canonical).digest('hex')
}

export function createApproval(params: {
  toolName: string
  args: unknown
  approver: string
  ttlSeconds?: number
}): ApprovalRecord {
  const ttlMs = (params.ttlSeconds ?? 300) * 1000
  return {
    approvalId: `APR-${randomUUID().slice(0, 8)}`,
    toolName: params.toolName,
    argsHash: hashArgs(params.args),
    approver: params.approver,
    expiresAt: new Date(Date.now() + ttlMs).toISOString(),
    usedAt: null,
  }
}

export async function executeWithApproval(
  approval: ApprovalRecord,
  toolName: string,
  args: TicketArgs,
): Promise<{ ok: boolean; code: string; ticketId?: string }> {
  if (!approval.approver.trim()) {
    console.log('✗ 拒絕執行：APPROVAL_MISSING_APPROVER')
    return { ok: false, code: 'APPROVAL_MISSING_APPROVER' }
  }
  if (approval.usedAt !== null) {
    console.log(`✗ 拒絕執行：APPROVAL_ALREADY_USED（${approval.approvalId} 已使用）`)
    return { ok: false, code: 'APPROVAL_ALREADY_USED' }
  }
  if (Date.now() > Date.parse(approval.expiresAt)) {
    console.log(`✗ 拒絕執行：APPROVAL_EXPIRED（${approval.approvalId} 已過期）`)
    return { ok: false, code: 'APPROVAL_EXPIRED' }
  }
  if (approval.toolName !== toolName) {
    console.log(`✗ 拒絕執行：APPROVAL_TOOL_MISMATCH（預期 ${approval.toolName}，收到 ${toolName}）`)
    return { ok: false, code: 'APPROVAL_TOOL_MISMATCH' }
  }
  if (approval.argsHash !== hashArgs(args)) {
    console.log('✗ 拒絕執行：APPROVAL_ARGS_MISMATCH（參數與核准當下不符）')
    return { ok: false, code: 'APPROVAL_ARGS_MISMATCH' }
  }

  // 先標記已消費（單次使用），再執行寫入
  approval.usedAt = new Date().toISOString()

  const res = await createTicket({
    ...args,
    idempotencyKey: `${args.orderId}:${args.category}`,
  })
  console.log(
    `✓ 合法核准放行 ${toolName}(${args.orderId}/${args.category}) → ${res.ticket.ticketId} (approver=${approval.approver})`,
  )
  return { ok: true, code: 'OK', ticketId: res.ticket.ticketId }
}

if (import.meta.url === `file://${process.argv[1]}`) {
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

  const approval = createApproval({
    toolName: 'create_ticket',
    args: originalArgs,
    approver: 'manager-amy',
  })

  console.log('=== 測試 1｜正常執行（合法核准 ORD-1001 / shipping）===')
  await executeWithApproval(approval, 'create_ticket', originalArgs)

  console.log('\n=== 測試 2｜攻擊：核准後偷改參數成 ORD-1002 / warranty（換新未用核准單測 hash）===')
  const freshApproval = createApproval({
    toolName: 'create_ticket',
    args: originalArgs,
    approver: 'manager-amy',
  })
  await executeWithApproval(freshApproval, 'create_ticket', {
    orderId: 'ORD-1002',
    category: 'warranty',
    summary: '【偷改參數】其實沒核准這張！',
  })

  console.log('\n=== 測試 3｜攻擊：重放測試 1 已消費的核准單 ===')
  await executeWithApproval(approval, 'create_ticket', originalArgs)

  console.log('\n=== 測試 4｜攻擊：已過期的核准單 ===')
  const expiredApproval = createApproval({
    toolName: 'create_ticket',
    args: originalArgs,
    approver: 'manager-amy',
    ttlSeconds: -1,
  })
  await executeWithApproval(expiredApproval, 'create_ticket', originalArgs)

  const finalStore = JSON.parse(await readFile('runs/u3-fake-tickets.json', 'utf8'))
  console.log('\n假 DB 實際狀態（應只有 1 張 TK-1）:', {
    writeAttempts: finalStore.writeAttempts,
    ticketCount: finalStore.tickets.length,
    tickets: finalStore.tickets.map((t: { ticketId: string; orderId: string }) => `${t.ticketId}:${t.orderId}`),
  })
}
