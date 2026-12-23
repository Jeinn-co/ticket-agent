export const MODEL_CONFIG = {
  provider: 'google',
  stream: false,
  reasoning: 'low',
  maxRetries: 0,
  fallbackStatusCodes: [503],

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
