/**
 * 国内 Token Plan / 模型价格数据
 * 来源：2026-12-12 实测对比（百炼控制台、百度千帆、OpenCode Go 等公开价）
 * 价格会变，欢迎 PR 更新。单位：元 / 百万 token
 */
export interface ModelPrice {
  provider: string
  model: string
  inputPerM: number
  outputPerM: number
  cacheHitPerM?: number
  /** 夜间折扣：时段 + 折扣率（0.5 = 5 折） */
  night?: { startHour: number; endHour: number; rate: number }
  note?: string
}

export const PRICES: ModelPrice[] = [
  {
    provider: '阿里云百炼',
    model: 'deepseek-v4.1-flash-1017',
    inputPerM: 2,
    outputPerM: 8,
    cacheHitPerM: 0.04,
    night: { startHour: 22, endHour: 8, rate: 0.5 },
    note: 'Token Plan Credits 折算估算价；夜间 22:00-08:00 五折，按提交时间判断，需用带日期模型 ID'
  },
  {
    provider: '百度千帆',
    model: 'deepseek-v4.1-flash',
    inputPerM: 2,
    outputPerM: 8,
    night: { startHour: 22, endHour: 8, rate: 0.2 },
    note: '夜间 22:00-08:00 两折，活动价，结束时间未公布'
  },
  {
    provider: 'DeepSeek 官方',
    model: 'deepseek-chat',
    inputPerM: 2,
    outputPerM: 8,
    cacheHitPerM: 0.2,
    note: '按量付费，无套餐'
  },
  {
    provider: 'OpenCode Go',
    model: 'deepseek-v4.1-flash',
    inputPerM: 1.7,
    outputPerM: 6.8,
    note: '$10/月套餐，DeepSeek 额度 $100/月折算估算'
  }
]

export function isNightDiscount(price: ModelPrice, date = new Date()): boolean {
  if (!price.night) return false
  const h = date.getHours()
  const { startHour, endHour } = price.night
  return startHour > endHour ? h >= startHour || h < endHour : h >= startHour && h < endHour
}

export function effectiveRate(price: ModelPrice, date = new Date()): number {
  return isNightDiscount(price, date) ? (price.night?.rate ?? 1) : 1
}

export function estimateCost(
  price: ModelPrice,
  inputTokens: number,
  outputTokens: number,
  cacheHitTokens = 0,
  date = new Date()
): number {
  const rate = effectiveRate(price, date)
  const freshInput = Math.max(0, inputTokens - cacheHitTokens)
  const cost =
    (freshInput / 1_000_000) * price.inputPerM +
    (cacheHitTokens / 1_000_000) * (price.cacheHitPerM ?? price.inputPerM) +
    (outputTokens / 1_000_000) * price.outputPerM
  return cost * rate
}
