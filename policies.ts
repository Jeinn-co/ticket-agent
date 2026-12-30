export type PolicyConfig = {
  readonly version: string
  readonly name: 'strict' | 'auto'
  readonly allowAutoCreate: boolean
  // true：風險欄位為 unknown 時保守轉人工；false：僅明確為 yes 才轉人工
  readonly handoffOnUncertainRisk: boolean
}

export const STRICT_POLICY: PolicyConfig = {
  version: '1.0-strict',
  name: 'strict',
  allowAutoCreate: true,
  handoffOnUncertainRisk: true,
}

export const AUTO_POLICY: PolicyConfig = {
  version: '1.0-auto',
  name: 'auto',
  allowAutoCreate: true,
  handoffOnUncertainRisk: false,
}
