// 车费结算领域类型。金额一律以整数“分”存储与运算，避免浮点误差。

export type FareMethod = 'equalRate' | 'equalSaving'

export type ZoneKey = 'east' | 'west'

/** 一趟合车的输入：两区单叫价（分）、合车实付（分），以及签发时实装信件的归属。 */
export type FareInput = {
  /** 东巷单独叫车价（分） */
  soloEast: number
  /** 西院单独叫车价（分） */
  soloWest: number
  /** 合车实付车票（分） */
  sharedTotal: number
  /** 按签发时实装信的原目的区统计：东巷实装封数（借位照算、留桌免摊） */
  lettersEast: number
  /** 西院实装封数（借位照算、留桌免摊） */
  lettersWest: number
  /** 留桌（未实装）封数，免摊，仅作展示核对 */
  lettersHeld: number
}

/** 单个目的区的一行结算结果。 */
export type ZoneShare = {
  zone: ZoneKey
  label: string
  /** 单叫价（分） */
  solo: number
  /** 实装信封数（借位照算，留桌不计） */
  letters: number
  /** 应付（分），已到分且参与对账 */
  pay: number
  /** 省下的钱（分）= 单叫价 - 应付 */
  saving: number
  /** 省下比例，0~1（等额方案下两区不相等，仅展示） */
  savingRate: number
}

export type FareResult = {
  method: FareMethod
  methodLabel: string
  /** 合车实付（分） */
  sharedTotal: number
  /** 单叫合计（分） */
  soloTotal: number
  /** 合计省下（分） */
  totalSaving: number
  zones: Record<ZoneKey, ZoneShare>
  /** 两区应付之和（分），恒等于 sharedTotal */
  payTotal: number
  /** 是否对上车票 */
  reconciled: boolean
}

/** 已提交的一笔分法（只认一笔）。 */
export type FareSettlement = {
  id: string
  tripId: string
  at: string
  method: FareMethod
  /** 提交时的输入快照 */
  input: FareInput
  result: FareResult
}

/** 车行改价单：按原分法只补退差额。 */
export type FareRevision = {
  id: string
  /** 幂等键：同张改价单重试不重复收退 */
  ticketId: string
  at: string
  /** 改价后的合车实付（分） */
  newTotal: number
  /** 沿用原分法重算后的结果 */
  result: FareResult
}

export type FareTrip = {
  id: string
  name: string
  input: FareInput
  /** 同一趟同时提交不同分法只认一笔；为空表示尚未定分法 */
  settlement?: FareSettlement
  /** 历次改价，按时间排列；同一 ticketId 只落一笔 */
  revisions: FareRevision[]
}
