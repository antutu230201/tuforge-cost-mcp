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
    provider: '讯飞星辰',
    model: 'spark-x2.6',
    inputPerM: 0,
    outputPerM: 0,
    note: '免费额度 10 亿 tokens，有效期至 2027-01-12，过期作废；额度用完自动停、不扣钱'
  },
  {
    provider: 'TokenRhythm',
    model: 'xing4.1-preview',
    inputPerM: 0,
    outputPerM: 0,
    note: '活动价输入/输出均为 0（2026-12-13 核实），活动随时可能结束，标价输入 ¥1.5/M、输出 ¥6/M'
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
  // 负数按 0 算；缓存命中不可能超过输入总量，超出部分截断，避免多算钱
  const input = Math.max(0, inputTokens)
  const output = Math.max(0, outputTokens)
  const cacheHit = Math.min(Math.max(0, cacheHitTokens), input)
  const freshInput = input - cacheHit
  const cost =
    (freshInput / 1_000_000) * price.inputPerM +
    (cacheHit / 1_000_000) * (price.cacheHitPerM ?? price.inputPerM) +
    (output / 1_000_000) * price.outputPerM
  return cost * rate
}

/** 假设在夜间折扣时段提交的费用（无夜间折扣时等于当前价） */
export function estimateNightCost(
  price: ModelPrice,
  inputTokens: number,
  outputTokens: number,
  cacheHitTokens = 0
): number {
  if (!price.night) return estimateCost(price, inputTokens, outputTokens, cacheHitTokens)
  const night = new Date()
  night.setHours(price.night.startHour, 0, 0, 0)
  return estimateCost(price, inputTokens, outputTokens, cacheHitTokens, night)
}

export interface DiscountChange {
  /** 当前是否在折扣时段 */
  active: boolean
  /** 距离折扣开始（未生效时）或结束（生效中时）的分钟数 */
  minutesUntilChange: number
  /** 变化发生的整点小时 */
  changeHour: number
}

/** 下一次折扣状态变化还有多久，方便决定现在跑还是等夜间 */
export function nextDiscountChange(price: ModelPrice, date = new Date()): DiscountChange | null {
  if (!price.night) return null
  const { startHour, endHour } = price.night
  const nowMin = date.getHours() * 60 + date.getMinutes()
  const active = isNightDiscount(price, date)
  const changeHour = active ? endHour : startHour
  let diff = changeHour * 60 - nowMin
  if (diff <= 0) diff += 24 * 60
  return { active, minutesUntilChange: diff, changeHour }
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`
}
