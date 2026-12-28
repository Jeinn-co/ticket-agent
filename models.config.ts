export const MODEL_CONFIG = {
  provider: 'google',
  stream: false,
  reasoning: 'low',
  maxRetries: 5,
  fallbackStatusCodes: [429, 503],

  models: {
    google: [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3-flash-preview',
    ],
    anthropic: [
      'claude-sonnet-5-6',
      'claude-haiku-5-5',
    ],
    openai: [
      'gpt-6.1-terra',
      'gpt-6-luna',
    ],
  },
} as const

// 標準短文字請求的付費牌價，單位為 USD / 100 萬 tokens（2026-12-24）。
// https://ai.google.dev/gemini-api/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
// https://developers.openai.com/api/docs/pricing
export const MODEL_PRICING = {
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-3.1-flash-lite': { input: 0.25, output: 1.5 },
  'gemini-3-flash-preview': { input: 0.5, output: 3 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'gpt-6.1-terra': { input: 1, output: 5 },
  'gpt-6-luna': { input: 0.1, output: 0.5 },
} as const
