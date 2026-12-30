import { extractFacts } from './facts.ts'
import { STRICT_POLICY } from './policies.ts'
import {
  evaluate,
  formatClarifyQuestion,
  RULES_VERSION,
  type TrustedContext,
} from './rules.ts'

// 1. 客人提供原話，換題時只改這裡。
const complaint = `${'謝謝你們之前的協助。'.repeat(100)}ORD-1011 原本想退，現在只想查配送進度。${'謝謝你們之前的協助。'.repeat(100)}`

// 2. 拆清信任邊界：原文提及（不可信）vs 系統查證（可信，單元 7/10 改接真實 DB）。
function buildTrustedContext(text: string): TrustedContext {
  const mentionedOrderIds = new Set(text.match(/\bORD-\d+\b/g) ?? [])
  // 練習階段暫以單筆出現的編號模擬後端已驗證歸屬；正式上線須改由登入身分查 DB。
  const verifiedOrderIds =
    mentionedOrderIds.size === 1 ? new Set(mentionedOrderIds) : new Set<string>()
  return { mentionedOrderIds, verifiedOrderIds }
}

// 3. Extract + Rules：先跑零模型前置攔截，再由 LLM 抽事實、純 TS 規則決定動作。
async function classify(text: string) {
  const ctx = buildTrustedContext(text)

  if (ctx.mentionedOrderIds.size > 1) {
    return {
      facts: null,
      decision: {
        action: 'handoff' as const,
        winningRuleId: 'R01_MULTI_ORDER',
        matchedRuleIds: ['R01_MULTI_ORDER'],
        missingFields: [],
        reason: '原文出現多筆不同訂單，請人工確認',
        policyVersion: STRICT_POLICY.version,
        rulesVersion: RULES_VERSION,
      },
    }
  }

  const { facts, modelId, promptVersion, usage } = await extractFacts(text)
  console.log({ modelId, promptVersion, usage })
  console.log('抽取事實', facts)

  const decision = evaluate(facts, ctx, STRICT_POLICY)
  console.log('決策軌跡', {
    winningRuleId: decision.winningRuleId,
    matchedRuleIds: decision.matchedRuleIds,
    policyVersion: decision.policyVersion,
    rulesVersion: decision.rulesVersion,
  })

  return { facts, decision }
}

// 4. 按確定性規則決策分流。出錯時不採用任何草稿。
try {
  const { facts, decision } = await classify(complaint)
  switch (decision.action) {
    case 'clarify':
      console.log(
        '補問',
        decision.missingFields,
        formatClarifyQuestion(decision.missingFields),
      )
      break
    case 'handoff':
      console.log('轉人工', decision.winningRuleId, decision.reason)
      break
    case 'ticket':
      console.log(
        '待審草稿',
        facts?.orderId,
        facts?.category,
        facts?.summary,
      )
      break
  }
} catch (error) {
  console.error('暫停處理，保留原文供人工檢查', error)
}
