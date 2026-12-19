export const DEFAULT_SUPER_BOT_MODEL = "gpt-6.3-astra";

export function liveSuperBotModel(override?: string | null) {
  return override?.trim() || process.env.SUPER_BOT_LIVE_MODEL?.trim() || DEFAULT_SUPER_BOT_MODEL;
}

export function simulatorSuperBotModel(override?: string | null) {
  return override?.trim() || process.env.SUPER_BOT_MODEL?.trim() || DEFAULT_SUPER_BOT_MODEL;
}

// Responses counts reasoning tokens and visible JSON against the same limit.
// Each task still enforces its own short, structured reply schema.
export const superBotResponseOptions = {
  store: false,
  reasoning: { effort: "medium" },
  max_output_tokens: 1_536,
} as const;
