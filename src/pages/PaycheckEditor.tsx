import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabase'
import type { Employee, FieldDefinition, FieldEntry, LineItem, Paycheck, PayrollCycle } from '../types'
import { getAttDays, recalculatePaycheck } from '../utils'

// ─── helpers ─────────────────────────────────────────────────────────────────

function toCycle(row: Record<string, unknown>): PayrollCycle {
  return {
    id: row.id as string,
    label: row.label as string,
    year: row.year as number,
    month: row.month as number,
    status: row.status as PayrollCycle['status'],
    defaultDays: (row.default_days as string) ?? undefined,
    defaultLeave: (row.default_leave as string) ?? undefined,
    paychecks: (row.paychecks as PayrollCycle['paychecks']) ?? [],
  }
}

function toEmployee(row: Record<string, unknown>): Employee {
  return {
    id: row.id as string,
    name: row.name as string,
    isActive: row.is_active as boolean,
    terminationDate: (row.termination_date as string) ?? undefined,
    laborInsurance: Number(row.labor_insurance),
    healthInsurance: Number(row.health_insurance),
    compensationType: (row.compensation_type as Employee['compensationType']) ?? 'standard',
    dailyBasePay: row.daily_base_pay != null ? Number(row.daily_base_pay) : undefined,
    dailyWorkSubsidy: row.daily_work_subsidy != null ? Number(row.daily_work_subsidy) : undefined,
    standardFields: (row.standard_fields as Employee['standardFields']) ?? [],
  }
}

function toFieldDef(row: Record<string, unknown>): FieldDefinition {
  return {
    id: row.id as string,
    name: row.name as string,
    type: row.type as FieldDefinition['type'],
    isDefault: row.is_default as boolean,
    isItemizable: row.is_itemizable as boolean,
  }
}

// ─── main component ───────────────────────────────────────────────────────────

export default function PaycheckEditor() {
  const { cycleId, employeeId } = useParams<{ cycleId: string; employeeId: string }>()
  const navigate = useNavigate()

  const [cycle, setCycle] = useState<PayrollCycle | null>(null)
  const [paycheck, setPaycheck] = useState<Paycheck | null>(null)
  const [employee, setEmployee] = useState<Employee | null>(null)
  const [fieldDefs, setFieldDefs] = useState<FieldDefinition[]>([])
  const [loading, setLoading] = useState(true)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [printMode, setPrintMode] = useState(false)

  // Keep latest refs for async save
  const latestPc = useRef<Paycheck | null>(null)
  const latestCycle = useRef<PayrollCycle | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => { latestCycle.current = cycle }, [cycle])

  useEffect(() => {
    if (!printMode) return
    const t = setTimeout(() => { window.print(); setPrintMode(false) }, 100)
    return () => clearTimeout(t)
  }, [printMode])

  useEffect(() => { loadData() }, [cycleId, employeeId])

  async function loadData() {
    const [{ data: cycleData }, { data: empData }, { data: fdData }] = await Promise.all([
      supabase.from('payroll_cycles').select('*').eq('id', cycleId).single(),
      supabase.from('employees').select('*').eq('id', employeeId).single(),
      supabase.from('field_definitions').select('*'),
    ])

    if (cycleData) {
      const cy = toCycle(cycleData)
      setCycle(cy)
      latestCycle.current = cy
      const pc = cy.paychecks.find(p => p.employeeId === employeeId) ?? null
      setPaycheck(pc)
      latestPc.current = pc
    }
    if (empData) setEmployee(toEmployee(empData))
    setFieldDefs((fdData ?? []).map(toFieldDef))
    setLoading(false)
  }

  // ─── save logic ──────────────────────────────────────────────────────────

  async function doSave() {
    const pc = latestPc.current
    const cy = latestCycle.current
    if (!pc || !cy) return

    setSaveStatus('saving')
    const gross = pc.earnings.reduce((s, e) => s + e.value, 0)
    const ded = pc.deductions.reduce((s, d) => s + d.value, 0)
    const updatedPc = { ...pc, computed: { grossEarnings: gross, totalDeductions: ded, netPay: gross - ded } }
    const updatedPaychecks = cy.paychecks.map(p => p.employeeId === pc.employeeId ? updatedPc : p)

    await supabase.from('payroll_cycles').update({ paychecks: updatedPaychecks }).eq('id', cy.id)

    // Update cycle ref for future saves, but DON'T overwrite paycheck state —
    // the user may have made changes during the async save
    const updatedCycle = { ...cy, paychecks: updatedPaychecks }
    setCycle(updatedCycle)
    latestCycle.current = updatedCycle

    setSaveStatus('saved')
    setTimeout(() => setSaveStatus(s => s === 'saved' ? 'idle' : s), 2000)
  }

  function schedSave() {
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(doSave, 600)
  }

  // Mutate paycheck state and schedule save
  function mutate(fn: (pc: Paycheck) => Paycheck) {
    setPaycheck(prev => {
      if (!prev) return prev
      const next = fn(prev)
      latestPc.current = next
      return next
    })
    schedSave()
  }

  // Mutate + recalculate (for attendance numeric changes)
  function mutateWithRecalc(fn: (pc: Paycheck) => Paycheck) {
    setPaycheck(prev => {
      if (!prev || !employee) return prev
      const updated = fn(prev)
      const recalced = recalculatePaycheck(updated, employee)
      latestPc.current = recalced
      return recalced
    })
    schedSave()
  }

  // ─── derived values ───────────────────────────────────────────────────────

  const gross = paycheck?.earnings.reduce((s, e) => s + e.value, 0) ?? 0
  const ded = paycheck?.deductions.reduce((s, d) => s + d.value, 0) ?? 0
  const net = gross - ded
  const isApproved = cycle?.status === 'approved'
  // All attendance fields get numeric inputs

  const usedEarningIds = new Set(paycheck?.earnings.map(e => e.fieldDefinitionId) ?? [])
  const usedDedIds = new Set(paycheck?.deductions.map(d => d.fieldDefinitionId) ?? [])
  const availableEarnings = fieldDefs.filter(f => f.type === 'earning' && !usedEarningIds.has(f.id))
  const availableDeductions = fieldDefs.filter(f => f.type === 'deduction' && !usedDedIds.has(f.id))

  // ─── earning/deduction mutators ───────────────────────────────────────────

  function updateEarning(ei: number, patch: Partial<FieldEntry>) {
    if (paycheck?.earnings[ei]?.isAutoCalculated) return
    mutateWithRecalc(pc => ({ ...pc, earnings: pc.earnings.map((e, i) => i === ei ? { ...e, ...patch } : e) }))
  }

  function updateEarningItem(ei: number, ii: number, patch: Partial<LineItem>) {
    mutateWithRecalc(pc => ({
      ...pc,
      earnings: pc.earnings.map((e, i) => {
        if (i !== ei) return e
        const items = e.items.map((item, j) => j === ii ? { ...item, ...patch } : item)
        return { ...e, items, value: items.reduce((s, it) => s + it.amount, 0) }
      }),
    }))
  }

  function addEarningItem(ei: number) {
    mutateWithRecalc(pc => ({
      ...pc,
      earnings: pc.earnings.map((e, i) => {
        if (i !== ei) return e
        const items = [...e.items, { label: undefined, amount: 0 }]
        return { ...e, items, value: items.reduce((s, it) => s + it.amount, 0) }
      }),
    }))
  }

  function removeEarningItem(ei: number, ii: number) {
    mutateWithRecalc(pc => ({
      ...pc,
      earnings: pc.earnings.map((e, i) => {
        if (i !== ei) return e
        const items = e.items.filter((_, j) => j !== ii)
        return { ...e, items, value: items.reduce((s, it) => s + it.amount, 0) }
      }),
    }))
  }

  function removeEarning(ei: number) {
    if (paycheck?.earnings[ei]?.isAutoCalculated) return
    mutateWithRecalc(pc => ({ ...pc, earnings: pc.earnings.filter((_, i) => i !== ei) }))
  }

  function addEarningField(field: FieldDefinition) {
    const entry: FieldEntry = {
      fieldDefinitionId: field.id,
      label: field.name,
      isItemized: field.isItemizable,
      items: field.isItemizable ? [{ label: undefined, amount: 0 }] : [],
      value: 0,
    }
    mutateWithRecalc(pc => ({ ...pc, earnings: [...pc.earnings, entry] }))
  }

  function addCustomEarning(label: string) {
    const entry: FieldEntry = { fieldDefinitionId: 'adhoc', label, isItemized: false, items: [], value: 0 }
    mutateWithRecalc(pc => ({ ...pc, earnings: [...pc.earnings, entry] }))
  }

  function updateDeduction(di: number, patch: Partial<FieldEntry>) {
    mutateWithRecalc(pc => ({ ...pc, deductions: pc.deductions.map((d, i) => i === di ? { ...d, ...patch } : d) }))
  }

  function removeDeduction(di: number) {
    mutateWithRecalc(pc => ({ ...pc, deductions: pc.deductions.filter((_, i) => i !== di) }))
  }

  function addDeductionField(field: FieldDefinition) {
    const entry: FieldEntry = { fieldDefinitionId: field.id, label: field.name, isItemized: false, items: [], value: 0 }
    mutateWithRecalc(pc => ({ ...pc, deductions: [...pc.deductions, entry] }))
  }

  function addCustomDeduction(label: string) {
    const entry: FieldEntry = { fieldDefinitionId: 'adhoc', label, isItemized: false, items: [], value: 0 }
    mutateWithRecalc(pc => ({ ...pc, deductions: [...pc.deductions, entry] }))
  }

  // ─── render ───────────────────────────────────────────────────────────────

  if (loading) return <div className="p-[32px] text-[14px] text-gray-400">載入中…</div>
  if (!cycle || !paycheck) return <div className="p-[32px] text-[14px] text-gray-500">找不到薪資單</div>

  return (
    <>
      {/* ── Screen ── */}
      <div className="no-print flex flex-col min-h-full">

        {/* Top bar */}
        <div className="sticky top-0 z-20 bg-white border-b border-gray-200 px-[28px] py-[12px] flex items-center justify-between">
          <div className="flex items-center gap-[16px]">
            <button
              onClick={() => navigate(`/payroll/${cycle.id}`)}
              className="text-[13px] text-gray-400 hover:text-gray-600"
            >
              ← {cycle.label}
            </button>
            <span className="text-[16px] font-semibold text-gray-900">{employee?.name}</span>
            {isApproved && (
              <span className="text-[11px] bg-green-100 text-green-700 px-[7px] py-[2px] rounded-full font-medium">已核准</span>
            )}
          </div>
          <div className="flex items-center gap-[20px]">
            <div className="text-right">
              <div className="text-[11px] text-gray-400 leading-none mb-[2px]">實領金額</div>
              <div className="text-[24px] font-bold text-gray-900 leading-none tabular-nums">{net.toLocaleString()}</div>
            </div>
            <div className="w-[60px] text-right">
              {saveStatus === 'saving' && <span className="text-[12px] text-gray-400">儲存中…</span>}
              {saveStatus === 'saved' && <span className="text-[12px] text-green-600">已儲存</span>}
            </div>
            <button
              onClick={() => setPrintMode(true)}
              className="text-[13px] border border-gray-300 hover:border-gray-400 text-gray-700 px-[14px] py-[7px] rounded-[6px] transition-colors"
            >
              列印
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="px-[32px] py-[28px] max-w-[720px] flex flex-col gap-[20px]">
          {isApproved && (
            <div className="bg-amber-50 border border-amber-200 rounded-[6px] px-[14px] py-[10px] text-[13px] text-amber-700">
              此週期已核准，薪資單為唯讀。如需修改，請先在週期頁面點擊「解鎖」。
            </div>
          )}

          {/* Attendance */}
          <FormSection title="出勤紀錄">
            {(() => {
              // Standard fields in display order; everything else is optional
              const STANDARD_ORDER = ['日數', '休假', '事假', '無薪假', '特休', '病假']
              const standardFields: typeof paycheck.attendanceFields = []
              const optionalFields: typeof paycheck.attendanceFields = []

              for (const name of STANDARD_ORDER) {
                const f = paycheck.attendanceFields.find(a => a.label === name)
                if (f) standardFields.push(f)
              }
              for (const f of paycheck.attendanceFields) {
                if (!STANDARD_ORDER.includes(f.label)) optionalFields.push(f)
              }

              const allShown = [...standardFields, ...optionalFields]
              const availableToAdd = fieldDefs
                .filter(d => d.type === 'attendance' && !paycheck.attendanceFields.some(a => a.fieldDefinitionId === d.id))

              const pc = paycheck!
              function renderAttInput(f: (typeof pc.attendanceFields)[0], isOptional: boolean) {
                const idx = pc.attendanceFields.findIndex(a => a.fieldDefinitionId === f.fieldDefinitionId)
                return (
                  <div key={f.fieldDefinitionId} className="flex flex-col gap-[4px]">
                    <div className="flex items-center gap-[4px]">
                      <span className="text-[11px] font-medium text-gray-400 uppercase tracking-wide">{f.label}</span>
                      {isOptional && !isApproved && (
                        <button
                          onClick={() => mutateWithRecalc(pc => ({
                            ...pc,
                            attendanceFields: pc.attendanceFields.filter(a => a.fieldDefinitionId !== f.fieldDefinitionId),
                          }))}
                          className="text-[11px] text-gray-300 hover:text-red-400 leading-none"
                        >×</button>
                      )}
                    </div>
                    <div className="flex items-center gap-[4px]">
                      <input
                        type="number"
                        value={f.numericDays ?? ''}
                        disabled={isApproved}
                        onChange={e => {
                          const val = parseFloat(e.target.value) || 0
                          mutateWithRecalc(pc => ({
                            ...pc,
                            attendanceFields: pc.attendanceFields.map((a, j) =>
                              j === idx ? { ...a, numericDays: val } : a
                            ),
                          }))
                        }}
                        onBlur={schedSave}
                        placeholder="0"
                        className="border border-gray-200 rounded-[4px] px-[6px] py-[5px] text-[13px] w-[52px] outline-none focus:border-blue-400 disabled:bg-gray-50 disabled:text-gray-400 text-center"
                      />
                      <span className="text-[11px] text-gray-400">日</span>
                      <input
                        type="number"
                        value={f.numericHours ?? ''}
                        disabled={isApproved}
                        onChange={e => {
                          const val = parseFloat(e.target.value) || 0
                          mutateWithRecalc(pc => ({
                            ...pc,
                            attendanceFields: pc.attendanceFields.map((a, j) =>
                              j === idx ? { ...a, numericHours: val } : a
                            ),
                          }))
                        }}
                        onBlur={schedSave}
                        placeholder="0"
                        className="border border-gray-200 rounded-[4px] px-[6px] py-[5px] text-[13px] w-[44px] outline-none focus:border-blue-400 disabled:bg-gray-50 disabled:text-gray-400 text-center"
                      />
                      <span className="text-[11px] text-gray-400">時</span>
                    </div>
                  </div>
                )
              }

              return (
                <>
                  <div className="flex flex-wrap gap-x-[20px] gap-y-[12px]">
                    {standardFields.map(f => renderAttInput(f, false))}
                    {optionalFields.map(f => renderAttInput(f, true))}
                    {!isApproved && availableToAdd.length > 0 && (
                      <AttendanceAddDropdown
                        fields={availableToAdd}
                        onAdd={def => mutateWithRecalc(pc => ({
                          ...pc,
                          attendanceFields: [...pc.attendanceFields, {
                            fieldDefinitionId: def.id,
                            label: def.name,
                            isItemized: false,
                            items: [],
                            value: 0,
                            numericDays: 0,
                            numericHours: 0,
                          }],
                        }))}
                      />
                    )}
                  </div>
                </>
              )
            })()}

            {/* Day totals validation */}
            {(() => {
              const fields = paycheck.attendanceFields
                .map(f => ({ label: f.label, days: getAttDays(paycheck.attendanceFields, f.label) }))
                .filter(f => f.days > 0)

              const totalDays = fields.reduce((s, f) => s + f.days, 0)

              const adYear = cycle.year + 1911
              const daysInMonth = new Date(adYear, cycle.month, 0).getDate()
              const isMatch = Math.abs(totalDays - daysInMonth) < 0.01

              return totalDays > 0 ? (
                <div className={`mt-[12px] pt-[10px] border-t border-gray-100 text-[12px] flex items-center gap-[16px] ${isMatch ? 'text-gray-500' : 'text-amber-600'}`}>
                  <span>{fields.map((f, i) => `${i > 0 ? ' + ' : ''}${f.label} ${f.days % 1 === 0 ? f.days : f.days.toFixed(1)}`).join('')}</span>
                  <span className="font-medium">= {totalDays % 1 === 0 ? totalDays : totalDays.toFixed(1)} 日</span>
                  <span className={isMatch ? 'text-green-600' : 'text-amber-600'}>
                    {isMatch ? `✓ 符合${cycle.month}月天數 (${daysInMonth})` : `≠ ${cycle.month}月天數 ${daysInMonth}`}
                  </span>
                </div>
              ) : null
            })()}
          </FormSection>

          {/* Earnings */}
          <FormSection title="應領">
            <div className="flex flex-col divide-y divide-gray-100">
              {paycheck.earnings.map((entry, ei) => (
                <EntryRow
                  key={`${entry.fieldDefinitionId}-${ei}`}
                  entry={entry}
                  disabled={isApproved}
                  onValueChange={val => updateEarning(ei, { value: val })}
                  onItemChange={(ii, patch) => updateEarningItem(ei, ii, patch)}
                  onAddItem={() => addEarningItem(ei)}
                  onRemoveItem={ii => removeEarningItem(ei, ii)}
                  onRemove={() => removeEarning(ei)}
                  onBlur={schedSave}
                />
              ))}
            </div>

            {!isApproved && (
              <div className="mt-[10px]">
                <AddFieldDropdown
                  fields={availableEarnings}
                  onAdd={addEarningField}
                  onAddCustom={addCustomEarning}
                />
              </div>
            )}

            <div className="flex justify-between items-center mt-[14px] pt-[12px] border-t border-gray-200">
              <span className="text-[13px] font-medium text-gray-600">應領合計</span>
              <span className="text-[16px] font-semibold text-gray-900 tabular-nums">{gross.toLocaleString()}</span>
            </div>
          </FormSection>

          {/* Deductions */}
          <FormSection title="應扣">
            <div className="flex flex-col divide-y divide-gray-100">
              {paycheck.deductions.map((entry, di) => (
                <EntryRow
                  key={`${entry.fieldDefinitionId}-${di}`}
                  entry={entry}
                  disabled={isApproved}
                  onValueChange={val => updateDeduction(di, { value: val })}
                  onItemChange={() => {}} // deductions not itemized
                  onAddItem={() => {}}
                  onRemoveItem={() => {}}
                  onRemove={() => removeDeduction(di)}
                  onBlur={schedSave}
                />
              ))}
            </div>

            {!isApproved && (
              <div className="mt-[10px]">
                <AddFieldDropdown
                  fields={availableDeductions}
                  onAdd={addDeductionField}
                  onAddCustom={addCustomDeduction}
                />
              </div>
            )}

            <div className="flex justify-between items-center mt-[14px] pt-[12px] border-t border-gray-200">
              <span className="text-[13px] font-medium text-gray-600">應扣合計</span>
              <span className="text-[16px] font-semibold text-gray-900 tabular-nums">{ded.toLocaleString()}</span>
            </div>
          </FormSection>

          {/* Adjustment notes */}
          {paycheck.adjustmentNotes && paycheck.adjustmentNotes.length > 0 && (
            <div className="bg-blue-50 border border-blue-200 rounded-[8px] px-[20px] py-[14px]">
              <h3 className="text-[11px] font-semibold text-blue-500 uppercase tracking-widest mb-[8px]">系統自動調整說明</h3>
              <ul className="flex flex-col gap-[4px]">
                {paycheck.adjustmentNotes.map((note, i) => (
                  <li key={i} className="text-[12px] text-blue-800 leading-relaxed">• {note}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Summary footer */}
          <div className="bg-gray-50 border border-gray-200 rounded-[8px] px-[28px] py-[20px] flex items-center justify-between">
            <div className="text-center">
              <div className="text-[11px] text-gray-400 mb-[4px]">應領合計</div>
              <div className="text-[20px] font-semibold text-gray-700 tabular-nums">{gross.toLocaleString()}</div>
            </div>
            <span className="text-[20px] text-gray-300">−</span>
            <div className="text-center">
              <div className="text-[11px] text-gray-400 mb-[4px]">應扣合計</div>
              <div className="text-[20px] font-semibold text-gray-700 tabular-nums">{ded.toLocaleString()}</div>
            </div>
            <span className="text-[20px] text-gray-300">=</span>
            <div className="text-center">
              <div className="text-[11px] text-gray-400 mb-[4px]">實領金額</div>
              <div className="text-[28px] font-bold text-gray-900 tabular-nums">{net.toLocaleString()}</div>
            </div>
          </div>
        </div>
      </div>

      {/* ── Print: single payslip ── */}
      {printMode && (
        <div className="print-only" style={{ fontFamily: 'sans-serif', padding: '24px' }}>
          <div style={{ textAlign: 'center', marginBottom: '12px' }}>
            <div style={{ fontSize: '22px', fontWeight: 800, letterSpacing: '6px' }}>詠昱</div>
            <div style={{ fontSize: '13px', color: '#444', marginTop: '4px' }}>
              {cycle.label}薪資單　　{employee?.name}
            </div>
          </div>

          {/* Attendance */}
          {paycheck.attendanceFields.some(f => f.textValue) && (
            <div style={{ fontSize: '11px', color: '#555', borderTop: '1px solid #ddd', borderBottom: '1px solid #ddd', padding: '4px 0', marginBottom: '10px' }}>
              出勤紀錄：{paycheck.attendanceFields.filter(f => f.textValue).map(f => `${f.label}：${f.textValue}`).join('　　')}
            </div>
          )}

          {/* Two-column body */}
          <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse', marginBottom: '12px' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', borderBottom: '1px solid #333', padding: '3px 0', width: '28%' }}>應領項目</th>
                <th style={{ textAlign: 'right', borderBottom: '1px solid #333', padding: '3px 0', width: '22%' }}>金額</th>
                <th style={{ width: '6%' }} />
                <th style={{ textAlign: 'left', borderBottom: '1px solid #333', padding: '3px 0', width: '28%' }}>應扣項目</th>
                <th style={{ textAlign: 'right', borderBottom: '1px solid #333', padding: '3px 0', width: '16%' }}>金額</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                const earnRows: { label: string; amount: number; sub?: boolean }[] = []
                paycheck.earnings.forEach(e => {
                  earnRows.push({ label: e.label, amount: e.value })
                  if (e.isItemized) e.items.forEach((it, j) => earnRows.push({ label: `└ ${it.label || `項目${j + 1}`}`, amount: it.amount, sub: true }))
                })
                const dedRows = paycheck.deductions.map(d => ({ label: d.label, amount: d.value }))
                const rows = Math.max(earnRows.length, dedRows.length)
                return Array.from({ length: rows }, (_, i) => (
                  <tr key={i}>
                    <td style={{ padding: '3px 0', color: earnRows[i]?.sub ? '#777' : '#111', fontSize: earnRows[i]?.sub ? '11px' : '12px' }}>{earnRows[i]?.label ?? ''}</td>
                    <td style={{ textAlign: 'right', padding: '3px 0', color: earnRows[i]?.sub ? '#777' : '#111' }}>{earnRows[i] !== undefined ? earnRows[i].amount.toLocaleString() : ''}</td>
                    <td />
                    <td style={{ padding: '3px 0' }}>{dedRows[i]?.label ?? ''}</td>
                    <td style={{ textAlign: 'right', padding: '3px 0' }}>{dedRows[i] !== undefined ? dedRows[i].amount.toLocaleString() : ''}</td>
                  </tr>
                ))
              })()}
            </tbody>
          </table>

          {/* Totals */}
          <div style={{ borderTop: '1px solid #333', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
            <span>應領合計：<strong>{gross.toLocaleString()}</strong></span>
            <span>應扣合計：<strong>{ded.toLocaleString()}</strong></span>
            <span style={{ fontSize: '15px' }}>實領金額：<strong style={{ fontSize: '18px' }}>{net.toLocaleString()}</strong></span>
          </div>
        </div>
      )}
    </>
  )
}

// ─── sub-components ───────────────────────────────────────────────────────────

function FormSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-[8px]">
      <div className="px-[20px] py-[10px] bg-gray-50 border-b border-gray-100 rounded-t-[8px]">
        <h2 className="text-[11px] font-semibold text-gray-400 uppercase tracking-widest">{title}</h2>
      </div>
      <div className="px-[20px] py-[16px]">{children}</div>
    </div>
  )
}

function EntryRow({
  entry,
  disabled,
  onValueChange,
  onItemChange,
  onAddItem,
  onRemoveItem,
  onRemove,
  onBlur,
}: {
  entry: FieldEntry
  disabled: boolean
  onValueChange: (val: number) => void
  onItemChange: (ii: number, patch: Partial<LineItem>) => void
  onAddItem: () => void
  onRemoveItem: (ii: number) => void
  onRemove: () => void
  onBlur: () => void
}) {
  if (entry.isAutoCalculated) {
    return (
      <div className="py-[8px] first:pt-0 last:pb-0">
        <div className="flex items-center">
          <div className="flex-1 flex items-center gap-[8px]">
            <span className="text-[14px] font-medium text-gray-700">{entry.label}</span>
            <span className="text-[10px] bg-blue-100 text-blue-600 px-[5px] py-[1px] rounded font-medium">自動</span>
          </div>
          <span className="text-[14px] tabular-nums font-medium text-gray-800">{entry.value.toLocaleString()}</span>
          <span className="w-[26px]" />
        </div>
        {entry.formulaDisplay && (
          <div className="text-[11px] text-gray-400 mt-[2px]">{entry.formulaDisplay}</div>
        )}
      </div>
    )
  }

  return (
    <div className="py-[8px] first:pt-0 last:pb-0">
      {/* Main row */}
      <div className="flex items-center group">
        <span className="flex-1 text-[14px] font-medium text-gray-700">{entry.label}</span>

        {entry.isItemized ? (
          <span className="text-[14px] text-gray-500 tabular-nums pr-[4px]">
            {entry.value > 0 ? entry.value.toLocaleString() : <span className="text-gray-300">—</span>}
          </span>
        ) : (
          <input
            type="number"
            value={entry.value || ''}
            disabled={disabled}
            onChange={e => onValueChange(parseFloat(e.target.value) || 0)}
            onBlur={onBlur}
            placeholder="0"
            className="text-right text-[14px] tabular-nums w-[130px] border border-transparent hover:border-gray-200 focus:border-blue-400 rounded-[4px] px-[8px] py-[3px] outline-none transition-colors disabled:bg-transparent disabled:text-gray-500"
          />
        )}

        {!disabled && (
          <button
            onClick={onRemove}
            className="opacity-0 group-hover:opacity-100 ml-[8px] text-gray-300 hover:text-red-400 text-[18px] leading-none w-[18px] flex-shrink-0 transition-opacity"
          >
            ×
          </button>
        )}
      </div>

      {/* Itemized sub-lines */}
      {entry.isItemized && (
        <div className="ml-[12px] mt-[6px] flex flex-col gap-[5px]">
          {entry.items.map((item, ii) => (
            <div key={ii} className="flex items-center gap-[8px]">
              <span className="text-[11px] text-gray-300">└</span>
              <input
                type="text"
                value={item.label ?? ''}
                disabled={disabled}
                onChange={e => onItemChange(ii, { label: e.target.value || undefined })}
                onBlur={onBlur}
                placeholder="說明（可空白）"
                className="border border-gray-200 rounded-[4px] px-[8px] py-[3px] text-[13px] w-[180px] outline-none focus:border-blue-400 disabled:bg-gray-50"
              />
              <input
                type="number"
                value={item.amount || ''}
                disabled={disabled}
                onChange={e => onItemChange(ii, { amount: parseFloat(e.target.value) || 0 })}
                onBlur={onBlur}
                placeholder="0"
                className="border border-gray-200 rounded-[4px] px-[8px] py-[3px] text-[13px] text-right w-[110px] tabular-nums outline-none focus:border-blue-400 disabled:bg-gray-50"
              />
              {!disabled && (
                <button onClick={() => onRemoveItem(ii)} className="text-gray-300 hover:text-red-400 text-[16px] leading-none">×</button>
              )}
            </div>
          ))}
          {!disabled && (
            <button
              onClick={onAddItem}
              className="text-[12px] text-blue-500 hover:text-blue-700 ml-[14px] text-left"
            >
              ＋ 新增明細
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function AttendanceAddDropdown({ fields, onAdd }: { fields: FieldDefinition[]; onAdd: (f: FieldDefinition) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div ref={ref} className="relative flex flex-col justify-end">
      <button
        onClick={() => setOpen(!open)}
        className="text-[12px] text-blue-500 hover:text-blue-700 mb-[6px]"
      >
        ＋ 出勤欄位
      </button>
      {open && (
        <div className="absolute left-0 top-[24px] z-30 bg-white border border-gray-200 rounded-[6px] shadow-lg w-[140px] overflow-hidden">
          {fields.map(f => (
            <button
              key={f.id}
              onClick={() => { onAdd(f); setOpen(false) }}
              className="w-full text-left px-[10px] py-[6px] text-[13px] hover:bg-gray-50 text-gray-700"
            >
              {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function AddFieldDropdown({
  fields,
  onAdd,
  onAddCustom,
}: {
  fields: FieldDefinition[]
  onAdd: (field: FieldDefinition) => void
  onAddCustom: (label: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [customLabel, setCustomLabel] = useState('')
  const [showCustom, setShowCustom] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    function handler(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setShowCustom(false)
        setSearch('')
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const filtered = fields.filter(f => f.name.includes(search))

  function close() {
    setOpen(false)
    setShowCustom(false)
    setSearch('')
    setCustomLabel('')
  }

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        onClick={() => setOpen(!open)}
        className="text-[13px] text-blue-600 hover:text-blue-800 flex items-center gap-[4px]"
      >
        ＋ 新增項目
      </button>

      {open && (
        <div className="absolute left-0 top-[28px] z-30 bg-white border border-gray-200 rounded-[8px] shadow-lg w-[220px] overflow-hidden">
          <div className="p-[8px] border-b border-gray-100">
            <input
              autoFocus
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="搜尋欄位…"
              className="w-full text-[13px] px-[8px] py-[5px] border border-gray-200 rounded-[4px] outline-none focus:border-blue-400"
            />
          </div>

          <div className="max-h-[200px] overflow-y-auto">
            {filtered.map(f => (
              <button
                key={f.id}
                onClick={() => { onAdd(f); close() }}
                className="w-full text-left px-[12px] py-[8px] text-[13px] hover:bg-gray-50 text-gray-700"
              >
                {f.name}
              </button>
            ))}
            {filtered.length === 0 && (
              <div className="px-[12px] py-[8px] text-[12px] text-gray-400">無匹配欄位</div>
            )}
          </div>

          <div className="border-t border-gray-100">
            {!showCustom ? (
              <button
                onClick={() => setShowCustom(true)}
                className="w-full text-left px-[12px] py-[8px] text-[13px] hover:bg-gray-50 text-blue-600"
              >
                自訂項目…
              </button>
            ) : (
              <div className="p-[8px] flex gap-[6px]">
                <input
                  autoFocus
                  type="text"
                  value={customLabel}
                  onChange={e => setCustomLabel(e.target.value)}
                  placeholder="項目名稱"
                  onKeyDown={e => {
                    if (e.key === 'Enter' && customLabel.trim()) {
                      onAddCustom(customLabel.trim())
                      close()
                    }
                  }}
                  className="flex-1 text-[13px] px-[8px] py-[5px] border border-gray-200 rounded-[4px] outline-none focus:border-blue-400"
                />
                <button
                  onClick={() => { if (customLabel.trim()) { onAddCustom(customLabel.trim()); close() } }}
                  className="text-[13px] bg-blue-600 text-white px-[10px] rounded-[4px] hover:bg-blue-700"
                >
                  新增
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
