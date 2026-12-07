<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useWorkspace, workspace } from '../store'
import { exportFareTrip } from '../core/exports'
import { navLabels } from '../core/workspace'
import { scenarios } from '../domain/controls'
import {
  METHOD_LABEL, METHOD_RULE, ZONE_LABEL, ZONE_ORDER,
  buildLetterCounts, centsToYuan, computeFare, formatCents, yuanToCents,
} from '../domain/fare'
import type { FareMethod, FareResult, ZoneKey } from '../domain/fareTypes'
import SectionHead from '../components/SectionHead.vue'

const navLabel = navLabels[4]

const app = useWorkspace()
const trip = computed(() => app.state.fareTrips[0])
const locked = computed(() => Boolean(trip.value?.settlement))
const isReader = computed(() => app.state.role === 'reader')

const form = reactive({
  soloEast: 8,
  soloWest: 4,
  sharedTotal: 9,
  lettersEast: 9,
  lettersWest: 9,
  lettersHeld: 0,
})
const error = ref('')
const revisionTicket = ref('')
const revisionPrice = ref(10)
const revisionError = ref('')

function syncForm() {
  const input = trip.value?.input
  if (!input) return
  form.soloEast = centsToYuan(input.soloEast)
  form.soloWest = centsToYuan(input.soloWest)
  form.sharedTotal = centsToYuan(input.sharedTotal)
  form.lettersEast = input.lettersEast
  form.lettersWest = input.lettersWest
  form.lettersHeld = input.lettersHeld
}
watch(trip, syncForm, { immediate: true })

const draftInput = computed(() => ({
  soloEast: yuanToCents(form.soloEast || 0),
  soloWest: yuanToCents(form.soloWest || 0),
  sharedTotal: yuanToCents(form.sharedTotal || 0),
  lettersEast: Math.trunc(form.lettersEast || 0),
  lettersWest: Math.trunc(form.lettersWest || 0),
  lettersHeld: Math.trunc(form.lettersHeld || 0),
}))

function safe(method: FareMethod): { result?: FareResult; error?: string } {
  try {
    return { result: computeFare(draftInput.value, method) }
  } catch (err) {
    return { error: err instanceof Error ? err.message : '无法计算' }
  }
}
const previewRate = computed(() => safe('equalRate'))
const previewSaving = computed(() => safe('equalSaving'))

function saveInput() {
  error.value = workspace.updateFareTrip(trip.value.id, draftInput.value)
}
function settle(method: FareMethod) {
  error.value = workspace.updateFareTrip(trip.value.id, draftInput.value)
  if (error.value) return
  error.value = workspace.settleFare(trip.value.id, method)
}
function importLetters() {
  const counts = buildLetterCounts(app.state.items, scenarios[0].values)
  form.lettersEast = counts.east
  form.lettersWest = counts.west
  form.lettersHeld = counts.held
  error.value = ''
}
function submitRevision() {
  revisionError.value = workspace.reviseFare(
    trip.value.id,
    revisionTicket.value,
    yuanToCents(revisionPrice.value || 0),
  )
  if (!revisionError.value) {
    revisionTicket.value = ''
  }
}
function resetDemo() {
  error.value = workspace.resetFareTrips()
  revisionError.value = ''
  revisionTicket.value = ''
}

const activeResult = computed<FareResult | undefined>(() => {
  const revisions = trip.value?.revisions ?? []
  return revisions.length ? revisions[revisions.length - 1].result : trip.value?.settlement?.result
})
const originalResult = computed(() => trip.value?.settlement?.result)

function delta(zone: ZoneKey): number | null {
  if (!activeResult.value || !originalResult.value) return null
  return activeResult.value.zones[zone].pay - originalResult.value.zones[zone].pay
}
const activeRevision = computed(() => {
  const revisions = trip.value?.revisions ?? []
  return revisions.length ? revisions[revisions.length - 1] : undefined
})
function signedDelta(zone: ZoneKey) {
  const value = delta(zone)
  if (value === null || value === 0) return '—'
  return (value > 0 ? '补 ' : '退 ') + formatCents(Math.abs(value)) + ' 元'
}
function pct(rate: number) {
  return (rate * 100).toFixed(2) + '%'
}
const methods: { key: FareMethod }[] = [{ key: 'equalRate' }, { key: 'equalSaving' }]
</script>

<template>
  <main>
    <SectionHead :title="navLabel" hint="按签发时实装信的原目的区摊费：借位照算，留桌免摊。金额算到分，两区之和对上车票。" />

    <div v-if="trip" class="work-grid fare-grid">
      <!-- 左：输入与定分法 -->
      <form class="panel fare-form" novalidate @submit.prevent>
        <div class="actions"><h2>合车输入</h2>
          <StatusPill :tone="locked ? 'good' : 'neutral'">{{ locked ? '已定分法（只认一笔）' : '待定分法' }}</StatusPill>
        </div>

        <fieldset class="fare-fieldset" :disabled="locked || isReader">
          <legend>单叫与合车（元）</legend>
          <div class="form-grid compact">
            <label class="field"><span>东巷单独叫车<small>元</small></span>
              <input v-model.number="form.soloEast" type="number" min="0" step="0.01" /></label>
            <label class="field"><span>西院单独叫车<small>元</small></span>
              <input v-model.number="form.soloWest" type="number" min="0" step="0.01" /></label>
            <label class="field form-wide"><span>合车实付车票<small>元</small></span>
              <input v-model.number="form.sharedTotal" type="number" min="0" step="0.01" /></label>
          </div>
        </fieldset>

        <fieldset class="fare-fieldset" :disabled="locked || isReader">
          <legend>实装信件（按原目的区，借位照算、留桌免摊）</legend>
          <div class="form-grid compact">
            <label class="field"><span>东巷实装<small>封</small></span>
              <input v-model.number="form.lettersEast" type="number" min="0" step="1" /></label>
            <label class="field"><span>西院实装<small>封</small></span>
              <input v-model.number="form.lettersWest" type="number" min="0" step="1" /></label>
            <label class="field"><span>留桌免摊<small>封</small></span>
              <input v-model.number="form.lettersHeld" type="number" min="0" step="1" /></label>
          </div>
          <AppButton class="fare-import" :disabled="locked || isReader" @click="importLetters">从信件记录回填实装/留桌</AppButton>
        </fieldset>

        <div class="actions action-row">
          <AppButton primary :disabled="locked || isReader" @click="saveInput">保存输入</AppButton>
          <AppButton :disabled="isReader" @click="resetDemo">重置演示</AppButton>
        </div>
        <p v-if="error" class="feedback" role="alert">{{ error }}</p>

        <section class="method-block">
          <h2>两人各自主张的分法</h2>
          <div v-for="m in methods" :key="m.key" class="method-card">
            <div class="actions">
              <h3>{{ METHOD_LABEL[m.key] }}</h3>
              <StatusPill :tone="locked && trip.settlement?.method === m.key ? 'good' : 'neutral'">
                {{ locked && trip.settlement?.method === m.key ? '已认这笔' : locked ? '未采用' : '可提交' }}
              </StatusPill>
            </div>
            <p>{{ METHOD_RULE[m.key] }}</p>
            <template v-if="(m.key === 'equalRate' ? previewRate : previewSaving).result">
              <div class="preview-row">
                <span v-for="zone in ZONE_ORDER" :key="zone" class="preview-pill">
                  {{ ZONE_LABEL[zone] }} 付
                  <strong>{{ formatCents((m.key === 'equalRate' ? previewRate : previewSaving).result!.zones[zone].pay) }} 元</strong>
                </span>
              </div>
            </template>
            <p v-else class="feedback">{{ (m.key === 'equalRate' ? previewRate : previewSaving).error }}</p>
            <AppButton primary :disabled="locked || isReader || !((m.key === 'equalRate' ? previewRate : previewSaving).result)"
              @click="settle(m.key)">按此分法定一笔</AppButton>
          </div>
          <p v-if="locked" class="muted">两人同时提交不同分法只认一笔；本趟已定分法，改价请用右侧改价单。</p>
        </section>
      </form>

      <!-- 右：结算结果与改价 -->
      <div class="result-stack">
        <section class="panel">
          <div class="actions"><h2>结算结果</h2>
            <StatusPill v-if="activeResult" :tone="activeResult.reconciled ? 'good' : 'warn'">
              {{ activeResult.reconciled ? '已对上车票' : '对账不符' }}
            </StatusPill>
          </div>
          <p v-if="activeRevision" class="muted">当前为改价单 {{ activeRevision.ticketId }} 后的结果，沿用原分法仅补退差额。</p>
          <p v-else-if="locked" class="muted">当前为最初定分法的结果。</p>
          <p v-else>先在左侧选择一种分法定一笔，再查看正式结算。下方为输入对应的实时测算。</p>

          <div class="table-scroll fare-table">
            <table>
              <thead><tr>
                <th>目的区</th><th>实装(封)</th><th>单叫(元)</th><th>应付(元)</th><th>省下(元)</th><th>省率</th><th v-if="activeRevision">相对原分法</th>
              </tr></thead>
              <tbody>
                <tr v-for="zone in ZONE_ORDER" :key="zone">
                  <td>{{ ZONE_LABEL[zone] }}</td>
                  <td>{{ activeResult ? activeResult.zones[zone].letters : draftInput[zone === 'east' ? 'lettersEast' : 'lettersWest'] }}</td>
                  <td>{{ formatCents(activeResult ? activeResult.zones[zone].solo : draftInput[zone === 'east' ? 'soloEast' : 'soloWest']) }}</td>
                  <td><strong>{{ activeResult ? formatCents(activeResult.zones[zone].pay) : '—' }}</strong></td>
                  <td>{{ activeResult ? formatCents(activeResult.zones[zone].saving) : '—' }}</td>
                  <td>{{ activeResult ? pct(activeResult.zones[zone].savingRate) : '—' }}</td>
                  <td v-if="activeRevision">{{ signedDelta(zone) }}</td>
                </tr>
              </tbody>
              <tfoot>
                <tr>
                  <td>合计</td>
                  <td>{{ activeResult ? (activeResult.zones.east.letters + activeResult.zones.west.letters) : '—' }}</td>
                  <td>{{ activeResult ? formatCents(activeResult.soloTotal) : '—' }}</td>
                  <td><strong>{{ activeResult ? formatCents(activeResult.payTotal) : '—' }}</strong></td>
                  <td>{{ activeResult ? formatCents(activeResult.totalSaving) : '—' }}</td>
                  <td colspan="2">
                    车票 {{ activeResult ? formatCents(activeResult.sharedTotal) : '—' }} 元
                    <span :class="activeResult && activeResult.reconciled ? 'ok-text' : 'warn-text'">
                      {{ activeResult ? (activeResult.reconciled ? '· 平账' : '· 不平') : '' }}
                    </span>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <section class="panel">
          <h2>车行改价单</h2>
          <p v-if="!locked" class="muted">先定一种分法，改价后才能按原分法补退差额。</p>
          <fieldset class="fare-fieldset" :disabled="!locked || isReader">
            <legend>改价登记（同单号重试不重复收退）</legend>
            <div class="form-grid compact">
              <label class="field"><span>改价单号</span><input v-model="revisionTicket" type="text" placeholder="如 G-001" /></label>
              <label class="field"><span>改后合车价<small>元</small></span>
                <input v-model.number="revisionPrice" type="number" min="0" step="0.01" /></label>
            </div>
            <AppButton class="action-row" primary :disabled="!locked || isReader" @click="submitRevision">按原分法补退差额</AppButton>
          </fieldset>
          <p v-if="revisionError" class="feedback" role="alert">{{ revisionError }}</p>
          <ul v-if="trip.revisions.length" class="revision-list">
            <li v-for="rev in trip.revisions" :key="rev.id">
              <strong>{{ rev.ticketId }}</strong>
              <span>新车票 {{ formatCents(rev.newTotal) }} 元 · 东巷 {{ formatCents(rev.result.zones.east.pay) }} / 西院 {{ formatCents(rev.result.zones.west.pay) }}</span>
            </li>
          </ul>
        </section>

        <section class="panel">
          <div class="actions"><h2>凭证</h2>
            <AppButton :disabled="isReader" @click="exportFareTrip(trip)">导出车费 JSON</AppButton>
          </div>
          <p class="muted">导出含输入快照、定分法结果与历次改价单，便于复核留档。</p>
        </section>
      </div>
    </div>

    <section v-else class="empty">暂无合车记录。</section>
  </main>
</template>

<style scoped>
.fare-grid { align-items: start; }
.fare-form { display: grid; gap: 18px; }
.fare-fieldset { border: 1px solid var(--line); padding: 14px; margin: 0; display: grid; gap: 12px; }
.fare-fieldset legend { padding: 0 6px; font-weight: 600; font-size: 13px; color: var(--muted); }
.fare-fieldset:disabled { opacity: .6; }
.fare-import { justify-self: start; }
.method-block { border-top: 1px solid var(--line); padding-top: 16px; display: grid; gap: 12px; }
.method-card { border: 1px solid var(--line); padding: 14px; display: grid; gap: 10px; background: var(--bg); }
.preview-row { display: flex; flex-wrap: wrap; gap: 10px; }
.preview-pill { font-size: 13px; color: var(--muted); background: var(--panel); border: 1px solid var(--line); padding: 6px 10px; border-radius: 2px; }
.preview-pill strong { color: var(--fg); font-family: var(--code); }
.fare-table tfoot td { font-weight: 600; background: var(--panel-strong); }
.ok-text { color: var(--good); }
.warn-text { color: var(--warn); }
.revision-list { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 8px; }
.revision-list li { display: grid; gap: 2px; padding: 9px 11px; background: var(--bg); border: 1px solid var(--line); font-size: 13px; }
.revision-list span { color: var(--muted); font-variant-numeric: tabular-nums; }
</style>
