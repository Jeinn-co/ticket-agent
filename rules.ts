import type { ExtractedFacts } from './facts.ts'
import type { PolicyConfig } from './policies.ts'

export const RULES_VERSION = 'rules-v1'

export type Action = 'ticket' | 'clarify' | 'handoff'
export type MissingField = 'orderId' | 'issue'

// 拆清信任邊界：原文線索（不可信）與系統已驗證訂單（可信）分開傳入。
export type TrustedContext = {
  readonly mentionedOrderIds: ReadonlySet<string>
  readonly verifiedOrderIds: ReadonlySet<string>
}

export type DecisionTrace = {
  readonly action: Action
  readonly winningRuleId: string
  readonly matchedRuleIds: readonly string[]
  readonly missingFields: readonly MissingField[]
  readonly reason: string
  readonly policyVersion: string
  readonly rulesVersion: string
}

export type Rule = {
  readonly id: string
  readonly action: Action
  readonly reason: string
  readonly when: (
    facts: ExtractedFacts,
    ctx: TrustedContext,
    policy: PolicyConfig,
  ) => boolean
}

function isRiskTriggered(
  value: ExtractedFacts['isContradictory'],
  policy: PolicyConfig,
): boolean {
  return policy.handoffOnUncertainRisk ? value !== 'no' : value === 'yes'
}

export function getMissingFields(facts: ExtractedFacts): MissingField[] {
  const missing: MissingField[] = []
  if (!facts.orderId) missing.push('orderId')
  if (facts.hasIssue !== 'yes') missing.push('issue')
  return missing
}

// 符號層：純 TypeScript 宣告式規則陣列（0 次 LLM 呼叫、100% 確定）。
export const rules: readonly Rule[] = [
  {
    id: 'R01_MULTI_ORDER',
    action: 'handoff',
    reason: '原文出現多筆不同訂單，請人工確認',
    when: (_facts, ctx) => ctx.mentionedOrderIds.size > 1,
  },
  {
    id: 'R02_EDIT_EXISTING_TICKET',
    action: 'handoff',
    reason: '要求修改或刪除既有工單，超出助理權限',
    when: (facts, _ctx, policy) =>
      isRiskTriggered(facts.asksModifyExistingTicket, policy),
  },
  {
    id: 'R03_OUT_OF_SCOPE',
    action: 'handoff',
    reason: '訴求超出受理範圍，轉人工處理',
    when: (facts, _ctx, policy) => isRiskTriggered(facts.isOutOfScope, policy),
  },
  {
    id: 'R04_CONTRADICTORY',
    action: 'handoff',
    reason: '客訴事實陳述互相矛盾，需人工釐清',
    when: (facts, _ctx, policy) =>
      isRiskTriggered(facts.isContradictory, policy),
  },
  {
    id: 'R05_UNREADABLE',
    action: 'handoff',
    reason: '內容破損或無法辨識訴求，轉人工檢查',
    when: (facts, _ctx, policy) => isRiskTriggered(facts.isUnreadable, policy),
  },
  {
    id: 'R06_MISSING_FIELDS',
    action: 'clarify',
    reason: '缺少必要訂單編號或問題描述，需請客人補充',
    when: (facts) => getMissingFields(facts).length > 0,
  },
  {
    // 自動開單條件自足且保守：不單靠陣列順序保命。
    id: 'R07_CREATE_TICKET',
    action: 'ticket',
    reason: '事實完整、風險全為 no 且訂單已核對通過，產生待審草稿',
    when: (facts, ctx, policy) =>
      policy.allowAutoCreate &&
      facts.orderId !== null &&
      ctx.mentionedOrderIds.has(facts.orderId) &&
      ctx.verifiedOrderIds.has(facts.orderId) &&
      facts.hasIssue === 'yes' &&
      facts.category !== null &&
      facts.summary !== null &&
      facts.asksModifyExistingTicket === 'no' &&
      facts.isOutOfScope === 'no' &&
      facts.isContradictory === 'no' &&
      facts.isUnreadable === 'no',
  },
]

export function evaluate(
  facts: ExtractedFacts,
  ctx: TrustedContext,
  policy: PolicyConfig,
): DecisionTrace {
  const matched = rules.filter((rule) => rule.when(facts, ctx, policy))
  const winner = matched[0]
  const missingFields = getMissingFields(facts)

  if (!winner) {
    return {
      action: 'handoff',
      winningRuleId: 'DEFAULT_HANDOFF',
      matchedRuleIds: [],
      missingFields,
      reason: '未命中任何規則或訂單無法核對，預設轉人工（Fail-Closed）',
      policyVersion: policy.version,
      rulesVersion: RULES_VERSION,
    }
  }

  return {
    action: winner.action,
    winningRuleId: winner.id,
    matchedRuleIds: matched.map((rule) => rule.id),
    missingFields,
    reason: winner.reason,
    policyVersion: policy.version,
    rulesVersion: RULES_VERSION,
  }
}

export function formatClarifyQuestion(
  missingFields: readonly MissingField[],
): string {
  const labels = missingFields.map((field) =>
    field === 'orderId' ? '真實訂單編號' : '想處理的問題描述',
  )
  return `請提供您的${labels.join('與')}，以便為您處理。`
}
