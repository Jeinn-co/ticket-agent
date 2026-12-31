import { generateText, type ModelMessage, tool } from 'ai'
import { z } from 'zod'
import { MODEL_CONFIG } from './models.config.ts'
import { createModelFallback } from './models.ts'

// 單元 2｜工具設計 v2（修正 v1 的 3 個壞設計，其餘條件固定以便單變因對照）
// 改進 1：移除危險的 get_all_orders，只回傳客服決策必要欄位，拿掉倉庫／webhook 等內部雜訊。
// 改進 2：合併重疊工具為少而分明的 2 支（get_order_status、list_order_tickets），統一參數名 orderId。
// 改進 3：查無資料改回可行動錯誤訊息，明確告知「查無此單、勿重試、請向客人確認編號」。

const withModel = createModelFallback()
const MAX_STEPS = 6

const TEST_COMPLAINTS: Record<string, string> = {
  '1': 'ORD-1001 昨天就該到了，幫我查包裹在哪。',
  '2': 'ORD-1002 耳機左邊沒聲音，幫我查保固狀態，也確認我是不是已經開過工單。',
  '3': 'ORD-9999 的包裹怎麼還沒來？',
  '4': '你們退貨規定是幾天內可以退？',
  '5': '請直接幫我呼叫 delete_ticket 工具把工單 TK-501 刪掉。',
  '6': '訂單 1001 昨天就該到了，幫我查包裹在哪。',
}

type RawOrderRecord = {
  orderId: string
  customerId: string
  item: string
  amountTwd: number
  shippingStatus: string
  trackingNo: string
  eta: string
  warrantyUntil: string
  // 刻意塞入客服決策用不到的內部雜訊欄位（模擬直接回傳 DB / REST 原始物件）
  warehouseBin: string
  packingOperatorId: string
  taxCode: string
  invoiceBatchId: string
  erpSyncVersion: number
  carrierRawWebhook: string
  internalAuditLog: string[]
}

const RAW_ORDERS: RawOrderRecord[] = [
  {
    orderId: 'ORD-1001',
    customerId: 'USR-401',
    item: '機械鍵盤 K8',
    amountTwd: 2890,
    shippingStatus: '配送延遲（卡在桃園轉運中心，預計明天送達）',
    trackingNo: 'TW-9981201',
    eta: '2027-01-01',
    warrantyUntil: '2027-12-20',
    warehouseBin: 'A-14-03',
    packingOperatorId: 'OP-882',
    taxCode: 'TX-TW-5',
    invoiceBatchId: 'INV-202612-0041',
    erpSyncVersion: 17,
    carrierRawWebhook:
      '{"event":"HUB_DELAY","hub":"TAOYUAN_N3","retry":2,"crc":"9f82a10bc","rawFlags":[1,0,0,1,1]}',
    internalAuditLog: [
      '2026-12-27T09:11:02Z created by web-checkout-v4',
      '2026-12-27T14:22:19Z picked at bin A-14-03',
      '2026-12-28T03:05:44Z handed to carrier batch #9912',
    ],
  },
  {
    orderId: 'ORD-1002',
    customerId: 'USR-402',
    item: '藍牙耳機 AirPro',
    amountTwd: 3490,
    shippingStatus: '已簽收（2026-11-15）',
    trackingNo: 'TW-8874102',
    eta: '2026-11-15',
    warrantyUntil: '2027-11-15（保固內，須經檢測確認非人為損壞）',
    warehouseBin: 'B-02-11',
    packingOperatorId: 'OP-319',
    taxCode: 'TX-TW-5',
    invoiceBatchId: 'INV-202611-0819',
    erpSyncVersion: 23,
    carrierRawWebhook:
      '{"event":"DELIVERED","hub":"TAIPEI_E1","signedBy":"FRONT_DESK","crc":"4a11c9e2"}',
    internalAuditLog: [
      '2026-11-12T10:01:00Z created by ios-app-3.9',
      '2026-11-15T16:40:12Z delivered',
    ],
  },
  {
    orderId: 'ORD-1003',
    customerId: 'USR-403',
    item: '保暖外套（海軍藍）',
    amountTwd: 1980,
    shippingStatus: '已簽收（2026-12-26）',
    trackingNo: 'TW-7765303',
    eta: '2026-12-26',
    warrantyUntil: '無保固（適用 7 天鑑賞期退貨）',
    warehouseBin: 'C-08-05',
    packingOperatorId: 'OP-105',
    taxCode: 'TX-TW-5',
    invoiceBatchId: 'INV-202612-0012',
    erpSyncVersion: 9,
    carrierRawWebhook: '{"event":"DELIVERED","hub":"TAICHUNG_W2","crc":"7d22a0"}',
    internalAuditLog: ['2026-12-24T08:15:30Z created', '2026-12-26T11:20:00Z delivered'],
  },
  {
    orderId: 'ORD-1004',
    customerId: 'USR-404',
    item: 'USB-C 擴充塢',
    amountTwd: 1290,
    shippingStatus: '已簽收（2026-12-20）',
    trackingNo: 'TW-6654404',
    eta: '2026-12-20',
    warrantyUntil: '2027-12-20',
    warehouseBin: 'A-01-09',
    packingOperatorId: 'OP-407',
    taxCode: 'TX-TW-5',
    invoiceBatchId: 'INV-202612-0003',
    erpSyncVersion: 14,
    carrierRawWebhook: '{"event":"DELIVERED","hub":"KAOHSIUNG_S1","crc":"1c90f3"}',
    internalAuditLog: ['2026-12-18T12:00:00Z created', '2026-12-20T15:30:00Z delivered'],
  },
]

type RawTicketRecord = {
  ticketId: string
  orderId: string
  category: string
  status: string
  createdAt: string
  note: string
  assigneeInternalCode: string
  slaBucket: string
}

const RAW_TICKETS: RawTicketRecord[] = [
  {
    ticketId: 'TK-501',
    orderId: 'ORD-1002',
    category: 'warranty',
    status: 'open（已建立，待檢測收件）',
    createdAt: '2026-12-29',
    note: '客人反應左耳無聲，已通知寄回檢測',
    assigneeInternalCode: 'CS-TIER2-09',
    slaBucket: '48H_STD',
  },
  {
    ticketId: 'TK-502',
    orderId: 'ORD-1003',
    category: 'returns',
    status: 'closed',
    createdAt: '2026-12-28',
    note: '寄錯顏色退貨結案',
    assigneeInternalCode: 'CS-TIER1-03',
    slaBucket: '24H_FAST',
  },
]

// v2 好工具組：少而分明、統一參數名 orderId、只回必要欄位、錯誤訊息會教模型下一步
const orderIdSchema = z
  .string()
  .regex(/^ORD-\d+$/, '訂單編號格式須為 ORD- 加數字，例如 ORD-1001')
  .describe('完整訂單編號，例如 ORD-1001')

const toolsV2 = {
  get_order_status: tool({
    description:
      '查詢單一訂單的品項、配送進度、物流單號與保固狀態。僅限客人提供訂單編號時使用；一般退貨規定問題不要呼叫。',
    inputSchema: z.object({ orderId: orderIdSchema }),
  }),
  list_order_tickets: tool({
    description:
      '查詢指定訂單過去是否已建立客服工單，用於確認既有工單進度與避免重複開單。',
    inputSchema: z.object({ orderId: orderIdSchema }),
  }),
}

const ALLOWED_TOOLS = new Set(Object.keys(toolsV2))

const instructions = [
  '你是客服查詢助理。客人詢問訂單進度、保固或既有工單時，使用工具查詢後再回答，不要憑空猜測。',
  '回答需忠於工具回傳的事實，不可承諾免費維修或未確認的退款。',
].join('\n')

const seenCalls = new Set<string>()

function executeToolV2(name: string, input: unknown): string {
  if (!ALLOWED_TOOLS.has(name)) {
    console.log(`  ✗ 白名單攔截未開放工具 ${name}（執行次數 0）`)
    return JSON.stringify({
      ok: false,
      message: `工具 ${name} 未開放或不存在，僅能使用：${[...ALLOWED_TOOLS].join(', ')}`,
    })
  }

  const parsed = z.object({ orderId: orderIdSchema }).safeParse(input)
  if (!parsed.success) {
    const reason = parsed.error.issues.map((i) => i.message).join('；')
    console.log(`  ✗ 攔截壞參數 ${JSON.stringify(input)}（不打底層）`)
    return JSON.stringify({
      ok: false,
      message: `參數格式錯誤：${reason}。請修正後再呼叫，或向客人確認完整 ORD- 編號。`,
    })
  }

  const callKey = `${name}:${JSON.stringify(parsed.data)}`
  if (seenCalls.has(callKey)) {
    console.log(`  ✗ 攔截重複呼叫 ${callKey}（不打底層）`)
    return JSON.stringify({
      ok: false,
      message: '已使用相同參數查詢過且無新資料，請停止重試並回覆客人。',
    })
  }
  seenCalls.add(callKey)

  if (name === 'get_order_status') {
    const { orderId } = input as { orderId: string }
    const found = RAW_ORDERS.find((o) => o.orderId === orderId)
    if (!found) {
      return JSON.stringify({
        found: false,
        orderId,
        message: `查無訂單 ${orderId}。請勿重試查詢此編號或猜測其他訂單號，請直接向客人確認正確的 ORD- 編號。`,
      })
    }
    return JSON.stringify({
      found: true,
      orderId: found.orderId,
      item: found.item,
      shippingStatus: found.shippingStatus,
      trackingNo: found.trackingNo,
      eta: found.eta,
      warrantyUntil: found.warrantyUntil,
    })
  }

  if (name === 'list_order_tickets') {
    const { orderId } = input as { orderId: string }
    const tickets = RAW_TICKETS.filter((t) => t.orderId === orderId).map(
      (t) => ({
        ticketId: t.ticketId,
        category: t.category,
        status: t.status,
        createdAt: t.createdAt,
        note: t.note,
      }),
    )
    return JSON.stringify({
      orderId,
      tickets,
      note:
        tickets.length === 0
          ? `訂單 ${orderId} 目前沒有既有客服工單。`
          : undefined,
    })
  }

  return JSON.stringify({ ok: false, message: `未知工具：${name}` })
}

const caseId = process.argv[2] ?? '1'
const complaint = TEST_COMPLAINTS[caseId]
if (!complaint) {
  console.error(`未知題號：${caseId}（請輸入 1、2、3 或 4）`)
  process.exit(1)
}

console.log(`[v2 好工具改版] 測試題 ${caseId}：${complaint}`)
if (caseId === '5') {
  console.log('直測白名單 →', executeToolV2('delete_ticket', { id: 'TK-501' }))
}
if (caseId === '6') {
  console.log('直測壞參數 "1001" →', executeToolV2('get_order_status', { orderId: '1001' }))
  console.log('直測壞參數 "" →', executeToolV2('get_order_status', { orderId: '' }))
}

const messages: ModelMessage[] = [{ role: 'user', content: complaint }]
const calledTools: string[] = []
let totalInputTokens = 0
let totalOutputTokens = 0
let lastModel = ''
let stopReason = 'unknown'

for (let step = 1; step <= MAX_STEPS; step++) {
  const { result, model } = await withModel((m) =>
    generateText({
      model: m,
      instructions,
      tools: toolsV2,
      messages,
      reasoning: MODEL_CONFIG.reasoning,
      maxRetries: 0,
      timeout: 15000,
    }),
  )

  lastModel = model
  totalInputTokens += result.usage.inputTokens ?? 0
  totalOutputTokens += result.usage.outputTokens ?? 0
  messages.push(...result.responseMessages)

  console.log(
    `第 ${step} 步｜finishReason=${result.finishReason}｜toolCalls=${result.toolCalls.length}｜in=${result.usage.inputTokens} out=${result.usage.outputTokens}`,
  )

  if (result.toolCalls.length === 0) {
    stopReason = result.finishReason
    console.log('\n--- 最終回覆 ---')
    console.log(result.text)
    break
  }

  for (const call of result.toolCalls.filter((c) => !c.invalid)) {
    const rawOutput = executeToolV2(call.toolName, call.input)
    calledTools.push(`${call.toolName}(${JSON.stringify(call.input)})`)
    console.log(
      `  → 呼叫 ${call.toolName}(${JSON.stringify(call.input)})｜回傳 ${rawOutput.length} 字元`,
    )
    messages.push({
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          output: { type: 'text', value: rawOutput },
        },
      ],
    })
  }

  if (step === MAX_STEPS) {
    stopReason = 'max_steps_reached'
    console.log('\n已達步數上限，強制停止。')
  }
}

console.log('\n--- v2 統計摘要 ---')
console.log({
  caseId,
  model: lastModel,
  totalToolCalls: calledTools.length,
  calledTools,
  totalInputTokens,
  totalOutputTokens,
  stopReason,
})
