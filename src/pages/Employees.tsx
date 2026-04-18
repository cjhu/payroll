import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { defaultFields } from '../data/fields'
import { seedEmployees as SEED_DATA } from '../data/seed'
import type { CompensationType, Employee, FieldDefinition, LineItem } from '../types'

// ─── helpers ─────────────────────────────────────────────────────────────────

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
    defaultValue: row.default_value as number | undefined,
  }
}

// ─── form row type ────────────────────────────────────────────────────────────

type FormItem = { label: string; amount: string }

type FormFieldRow = {
  def: FieldDefinition
  checked: boolean
  defaultValue: string
  defaultItems: FormItem[]
  isSalaryStructure: boolean
}

function buildFormRows(
  defs: FieldDefinition[],
  existing: Employee['standardFields'],
  isNew: boolean
): FormFieldRow[] {
  // Exclude attendance and 勞保費/健保費 (handled separately)
  return defs
    .filter(d => d.type !== 'attendance' && d.name !== '勞保費' && d.name !== '健保費')
    .map(def => {
      const assigned = existing.find(sf => sf.fieldDefinitionId === def.id)
      return {
        def,
        checked: !!assigned || (isNew && def.isDefault),
        defaultValue: assigned?.defaultValue?.toString() ?? '',
        defaultItems: (assigned?.defaultItems ?? []).map(item => ({
          label: item.label ?? '',
          amount: item.amount?.toString() ?? '',
        })),
        isSalaryStructure: assigned?.isSalaryStructure ?? false,
      }
    })
}

// ─── main component ───────────────────────────────────────────────────────────

export default function Employees() {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [fieldDefs, setFieldDefs] = useState<FieldDefinition[]>([])
  const [loading, setLoading] = useState(true)

  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null)

  // Form
  const [formName, setFormName] = useState('')
  const [formLabor, setFormLabor] = useState('')
  const [formHealth, setFormHealth] = useState('')
  const [formCompType, setFormCompType] = useState<CompensationType>('standard')
  const [formTermDate, setFormTermDate] = useState('')
  const [formDailyBase, setFormDailyBase] = useState('')
  const [formDailySubsidy, setFormDailySubsidy] = useState('')
  const [formRows, setFormRows] = useState<FormFieldRow[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => { loadData() }, [])

  async function loadData() {
    setLoading(true)

    const { data: fdData } = await supabase.from('field_definitions').select('*').order('type')
    const defs = (fdData ?? []).map(toFieldDef)
    setFieldDefs(defs)

    const { data: empData } = await supabase.from('employees').select('*').order('name')

    if (!empData || empData.length === 0) {
      const seeded = await doSeedEmployees(defs)
      setEmployees(seeded)
    } else {
      const loaded = empData.map(toEmployee)
      const patched = await backfillDefaults(loaded, defs)
      setEmployees(patched)
    }

    setLoading(false)
  }

  async function backfillDefaults(emps: Employee[], defs: FieldDefinition[]): Promise<Employee[]> {
    // Find non-attendance default fields (excluding 勞保費/健保費 which are always added on save)
    const defaultDefs = defs.filter(d =>
      d.isDefault && d.type !== 'attendance' && d.name !== '勞保費' && d.name !== '健保費'
    )
    if (defaultDefs.length === 0) return emps

    const updated: Employee[] = []
    let anyChanged = false

    for (const emp of emps) {
      const existingIds = new Set(emp.standardFields.map(sf => sf.fieldDefinitionId))
      const missing = defaultDefs.filter(d => !existingIds.has(d.id))

      if (missing.length === 0) {
        updated.push(emp)
        continue
      }

      const newFields = [
        ...emp.standardFields,
        ...missing.map(d => ({ fieldDefinitionId: d.id })),
      ]
      const patched = { ...emp, standardFields: newFields }
      updated.push(patched)
      anyChanged = true

      await supabase
        .from('employees')
        .update({ standard_fields: newFields })
        .eq('id', emp.id)
    }

    return updated
  }

  async function doSeedEmployees(defs: FieldDefinition[]): Promise<Employee[]> {
    const nameToId = new Map(defs.map(f => [f.name, f.id]))
    const localIdToName = new Map(defaultFields.map(f => [f.id, f.name]))

    const rows = SEED_DATA.map(emp => ({
      name: emp.name,
      is_active: emp.isActive,
      labor_insurance: emp.laborInsurance,
      health_insurance: emp.healthInsurance,
      standard_fields: emp.standardFields.map(sf => {
        const name = localIdToName.get(sf.fieldDefinitionId)
        const resolvedId = name ? (nameToId.get(name) ?? sf.fieldDefinitionId) : sf.fieldDefinitionId
        return {
          fieldDefinitionId: resolvedId,
          defaultValue: sf.defaultValue,
          defaultItems: sf.defaultItems,
        }
      }),
    }))

    const { data } = await supabase.from('employees').insert(rows).select()
    return (data ?? []).map(toEmployee)
  }

  // ─── drawer open helpers ─────────────────────────────────────────────────

  function openNew() {
    setEditingEmployee(null)
    setFormName('')
    setFormLabor('')
    setFormHealth('')
    setFormCompType('standard')
    setFormTermDate('')
    setFormDailyBase('')
    setFormDailySubsidy('')
    setFormRows(buildFormRows(fieldDefs, [], true))
    setDrawerOpen(true)
  }

  function openEdit(emp: Employee) {
    setEditingEmployee(emp)
    setFormName(emp.name)
    setFormLabor(emp.laborInsurance.toString())
    setFormHealth(emp.healthInsurance.toString())
    setFormCompType(emp.compensationType)
    setFormTermDate(emp.terminationDate ?? '')
    setFormDailyBase(emp.dailyBasePay?.toString() ?? '')
    setFormDailySubsidy(emp.dailyWorkSubsidy?.toString() ?? '')
    setFormRows(buildFormRows(fieldDefs, emp.standardFields, false))
    setDrawerOpen(true)
  }

  // ─── mutations ────────────────────────────────────────────────────────────

  async function toggleActive(emp: Employee) {
    const next = { ...emp, isActive: !emp.isActive }
    setEmployees(prev => prev.map(e => e.id === emp.id ? next : e))
    await supabase.from('employees').update({ is_active: next.isActive }).eq('id', emp.id)
  }

  async function handleSave() {
    if (!formName.trim()) return
    setSaving(true)

    const labor = parseFloat(formLabor) || 0
    const health = parseFloat(formHealth) || 0

    // Always include 勞保費 and 健保費
    const laborDef = fieldDefs.find(f => f.name === '勞保費')
    const healthDef = fieldDefs.find(f => f.name === '健保費')

    const checkedFields = formRows
      .filter(r => r.checked)
      .map(r => {
        const base = {
          fieldDefinitionId: r.def.id,
          isSalaryStructure: r.isSalaryStructure || undefined,
        }
        if (r.def.isItemizable && r.defaultItems.length > 0) {
          const items: LineItem[] = r.defaultItems.map(i => ({
            label: i.label || undefined,
            amount: parseFloat(i.amount) || 0,
          }))
          return { ...base, defaultValue: items.reduce((s, i) => s + i.amount, 0), defaultItems: items }
        }
        return { ...base, defaultValue: parseFloat(r.defaultValue) || undefined }
      })

    const insuranceFields = [
      ...(laborDef ? [{ fieldDefinitionId: laborDef.id }] : []),
      ...(healthDef ? [{ fieldDefinitionId: healthDef.id }] : []),
    ]

    const row = {
      name: formName.trim(),
      is_active: formTermDate ? false : (editingEmployee?.isActive ?? true),
      termination_date: formTermDate || null,
      labor_insurance: labor,
      health_insurance: health,
      compensation_type: formCompType,
      daily_base_pay: formCompType === 'daily' ? (parseFloat(formDailyBase) || null) : null,
      daily_work_subsidy: formCompType === 'daily' ? (parseFloat(formDailySubsidy) || null) : null,
      standard_fields: [...checkedFields, ...insuranceFields],
    }

    // Check for duplicate active employee with same name
    const duplicate = employees.find(e =>
      e.name === formName.trim() &&
      e.isActive &&
      e.id !== editingEmployee?.id
    )
    if (duplicate) {
      alert(`已有在職員工「${formName.trim()}」，無法重複建立。`)
      setSaving(false)
      return
    }

    if (editingEmployee) {
      const { data, error } = await supabase.from('employees').update(row).eq('id', editingEmployee.id).select().single()
      if (error) { alert('儲存失敗：' + error.message); setSaving(false); return }
      if (data) setEmployees(prev => prev.map(e => e.id === editingEmployee.id ? toEmployee(data) : e))
    } else {
      const { data, error } = await supabase.from('employees').insert(row).select().single()
      if (error) { alert('新增失敗：' + error.message); setSaving(false); return }
      if (data) setEmployees(prev => [...prev, toEmployee(data)])
    }

    setSaving(false)
    setDrawerOpen(false)
  }

  // ─── form row state helpers ───────────────────────────────────────────────

  function updateRow(defId: string, patch: Partial<FormFieldRow>) {
    setFormRows(prev => prev.map(r => r.def.id === defId ? { ...r, ...patch } : r))
  }

  function addItem(defId: string) {
    setFormRows(prev => prev.map(r =>
      r.def.id === defId ? { ...r, defaultItems: [...r.defaultItems, { label: '', amount: '' }] } : r
    ))
  }

  function removeItem(defId: string, idx: number) {
    setFormRows(prev => prev.map(r =>
      r.def.id === defId ? { ...r, defaultItems: r.defaultItems.filter((_, i) => i !== idx) } : r
    ))
  }

  function updateItem(defId: string, idx: number, patch: Partial<FormItem>) {
    setFormRows(prev => prev.map(r =>
      r.def.id === defId
        ? { ...r, defaultItems: r.defaultItems.map((item, i) => i === idx ? { ...item, ...patch } : item) }
        : r
    ))
  }

  const earningRows = formRows.filter(r => r.def.type === 'earning')
  const deductionRows = formRows.filter(r => r.def.type === 'deduction')
  const laborDef = fieldDefs.find(f => f.name === '勞保費')
  const healthDef = fieldDefs.find(f => f.name === '健保費')

  // ─── render ───────────────────────────────────────────────────────────────

  return (
    <div className="p-[32px]">
      <div className="flex items-center justify-between mb-[24px]">
        <h1 className="text-[22px] font-semibold text-gray-900">員工管理</h1>
        <button
          onClick={openNew}
          className="bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium px-[16px] py-[8px] rounded-[6px] transition-colors"
        >
          ＋ 新增員工
        </button>
      </div>

      {loading ? (
        <p className="text-[14px] text-gray-400">載入中…</p>
      ) : (
        <div className="bg-white border border-gray-200 rounded-[8px] overflow-hidden max-w-[640px]">
          {employees.length === 0 && (
            <p className="px-[20px] py-[16px] text-[14px] text-gray-400">尚無員工資料</p>
          )}
          {employees.map((emp, i) => (
            <div
              key={emp.id}
              className={`flex items-center justify-between px-[20px] py-[14px] ${i < employees.length - 1 ? 'border-b border-gray-100' : ''}`}
            >
              <div className="flex items-center gap-[12px]">
                <span className="text-[15px] font-medium text-gray-800">{emp.name}</span>
                <span className={`text-[11px] font-medium px-[7px] py-[2px] rounded-full ${emp.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                  {emp.isActive ? '在職' : '離職'}
                </span>
                {!emp.isActive && emp.terminationDate && (
                  <span className="text-[11px] text-gray-400">{emp.terminationDate}</span>
                )}
              </div>
              <div className="flex items-center gap-[14px]">
                <button
                  onClick={() => toggleActive(emp)}
                  title={emp.isActive ? '設為離職' : '設為在職'}
                  className={`w-[36px] h-[20px] rounded-full transition-colors relative inline-flex items-center flex-shrink-0 ${emp.isActive ? 'bg-green-500' : 'bg-gray-200'}`}
                >
                  <span className={`absolute w-[14px] h-[14px] bg-white rounded-full shadow transition-transform ${emp.isActive ? 'translate-x-[19px]' : 'translate-x-[3px]'}`} />
                </button>
                <button
                  onClick={() => openEdit(emp)}
                  className="text-[13px] text-blue-600 hover:text-blue-800"
                >
                  編輯
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Drawer ── */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex">
          <div className="absolute inset-0 bg-black/30" onClick={() => setDrawerOpen(false)} />
          <div className="absolute right-0 top-0 h-full w-[560px] bg-white shadow-2xl flex flex-col">

            {/* Header */}
            <div className="flex items-center justify-between px-[24px] py-[16px] border-b border-gray-200 flex-shrink-0">
              <h2 className="text-[16px] font-semibold text-gray-900">
                {editingEmployee ? '編輯員工' : '新增員工'}
              </h2>
              <div className="flex items-center gap-[8px]">
                <button
                  onClick={() => setDrawerOpen(false)}
                  className="text-[14px] text-gray-600 hover:text-gray-800 px-[12px] py-[6px] rounded-[6px] hover:bg-gray-100"
                >
                  取消
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving || !formName.trim()}
                  className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-[14px] font-medium px-[16px] py-[6px] rounded-[6px] transition-colors"
                >
                  {saving ? '儲存中…' : '儲存'}
                </button>
              </div>
            </div>

            {/* Scrollable body */}
            <div className="flex-1 overflow-y-auto px-[24px] py-[24px] flex flex-col gap-[32px]">

              {/* Basic info */}
              <section>
                <SectionLabel>基本資料</SectionLabel>
                <div className="flex flex-col gap-[14px]">
                  <Field label="姓名">
                    <input
                      type="text"
                      value={formName}
                      onChange={e => setFormName(e.target.value)}
                      autoFocus
                      className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-[220px]"
                    />
                  </Field>
                  <Field label="離職日期（留空為在職）">
                    <input
                      type="date"
                      value={formTermDate}
                      onChange={e => setFormTermDate(e.target.value)}
                      className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-[180px]"
                    />
                  </Field>
                  <Field label="計薪方式">
                    <div className="flex gap-[8px]">
                      {([['standard', '標準月薪'], ['daily', '日薪制']] as const).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setFormCompType(val)}
                          className={`px-[14px] py-[6px] text-[13px] rounded-[6px] border transition-colors ${
                            formCompType === val
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </Field>
                  {formCompType === 'daily' && (
                    <div className="flex gap-[16px]">
                      <Field label="底薪（每日）">
                        <input
                          type="number"
                          value={formDailyBase}
                          onChange={e => setFormDailyBase(e.target.value)}
                          className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-[140px]"
                        />
                      </Field>
                      <Field label="工作補助（每日）">
                        <input
                          type="number"
                          value={formDailySubsidy}
                          onChange={e => setFormDailySubsidy(e.target.value)}
                          className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-[140px]"
                        />
                      </Field>
                    </div>
                  )}
                  <div className="flex gap-[16px]">
                    <Field label="勞保費">
                      <input
                        type="number"
                        value={formLabor}
                        onChange={e => setFormLabor(e.target.value)}
                        className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-[140px]"
                      />
                    </Field>
                    <Field label="健保費">
                      <input
                        type="number"
                        value={formHealth}
                        onChange={e => setFormHealth(e.target.value)}
                        className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 w-[140px]"
                      />
                    </Field>
                  </div>
                </div>
              </section>

              {/* Earnings */}
              <section>
                <SectionLabel>應領 — 標準欄位</SectionLabel>
                <div className="flex flex-col gap-[10px]">
                  {earningRows.map(row => (
                    <FieldCheckRow
                      key={row.def.id}
                      row={row}
                      onToggle={() => {
                        const nextChecked = !row.checked
                        const nextItems = nextChecked && row.def.isItemizable && row.defaultItems.length === 0
                          ? [{ label: '', amount: '' }]
                          : row.defaultItems
                        updateRow(row.def.id, { checked: nextChecked, defaultItems: nextItems })
                      }}
                      onValueChange={val => updateRow(row.def.id, { defaultValue: val })}
                      onAddItem={() => addItem(row.def.id)}
                      onRemoveItem={idx => removeItem(row.def.id, idx)}
                      onItemChange={(idx, patch) => updateItem(row.def.id, idx, patch)}
                      onSalaryStructureToggle={() => updateRow(row.def.id, { isSalaryStructure: !row.isSalaryStructure })}
                      salaryStructureLabel={formCompType === 'daily' ? '按日計薪' : '薪資結構'}
                    />
                  ))}
                </div>
              </section>

              {/* Deductions */}
              <section>
                <SectionLabel>應扣 — 標準欄位</SectionLabel>
                <div className="flex flex-col gap-[10px]">
                  {/* 勞保費 and 健保費: always-on, locked */}
                  {[laborDef, healthDef].filter(Boolean).map(def => (
                    <div key={def!.id} className="flex items-center gap-[10px]">
                      <div className="w-[16px] h-[16px] rounded-[3px] bg-blue-500 flex-shrink-0 flex items-center justify-center">
                        <svg width="10" height="8" viewBox="0 0 10 8" fill="none"><path d="M1.5 4l2.5 2.5L8.5 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                      </div>
                      <span className="text-[14px] text-gray-700 w-[120px]">{def!.name}</span>
                      <span className="text-[12px] text-gray-400">由上方欄位決定</span>
                    </div>
                  ))}

                  {/* Other deductions */}
                  {deductionRows.map(row => (
                    <FieldCheckRow
                      key={row.def.id}
                      row={row}
                      onToggle={() => updateRow(row.def.id, { checked: !row.checked })}
                      onValueChange={val => updateRow(row.def.id, { defaultValue: val })}
                      onAddItem={() => addItem(row.def.id)}
                      onRemoveItem={idx => removeItem(row.def.id, idx)}
                      onItemChange={(idx, patch) => updateItem(row.def.id, idx, patch)}
                    />
                  ))}
                </div>
              </section>

            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── sub-components ───────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-[12px] font-semibold text-gray-400 uppercase tracking-widest mb-[14px]">
      {children}
    </h3>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[6px]">
      <label className="text-[13px] font-medium text-gray-700">{label}</label>
      {children}
    </div>
  )
}

function FieldCheckRow({
  row,
  onToggle,
  onValueChange,
  onAddItem,
  onRemoveItem,
  onItemChange,
  onSalaryStructureToggle,
  salaryStructureLabel,
}: {
  row: FormFieldRow
  onToggle: () => void
  onValueChange: (val: string) => void
  onAddItem: () => void
  onRemoveItem: (idx: number) => void
  onItemChange: (idx: number, patch: Partial<FormItem>) => void
  onSalaryStructureToggle?: () => void
  salaryStructureLabel?: string
}) {
  const subtotal = row.defaultItems.reduce((s, i) => s + (parseFloat(i.amount) || 0), 0)

  return (
    <div>
      <div className="flex items-center gap-[10px]">
        {/* Checkbox */}
        <button
          onClick={onToggle}
          className={`w-[16px] h-[16px] rounded-[3px] border flex-shrink-0 flex items-center justify-center transition-colors ${
            row.checked ? 'bg-blue-500 border-blue-500' : 'border-gray-300 hover:border-gray-400'
          }`}
        >
          {row.checked && (
            <svg width="10" height="8" viewBox="0 0 10 8" fill="none">
              <path d="M1.5 4l2.5 2.5L8.5 1" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          )}
        </button>

        <span className={`text-[14px] w-[130px] flex-shrink-0 ${row.checked ? 'text-gray-800' : 'text-gray-400'}`}>
          {row.def.name}
        </span>

        {/* Salary structure badge */}
        {row.checked && onSalaryStructureToggle && (
          <button
            onClick={onSalaryStructureToggle}
            className={`text-[10px] px-[6px] py-[2px] rounded-full border transition-colors flex-shrink-0 ${
              row.isSalaryStructure
                ? 'bg-blue-100 text-blue-700 border-blue-200'
                : 'bg-white text-gray-400 border-gray-200 hover:border-gray-300'
            }`}
          >
            {salaryStructureLabel ?? '薪資結構'}
          </button>
        )}

        {row.checked && !row.def.isItemizable && (
          <input
            type="number"
            value={row.defaultValue}
            onChange={e => onValueChange(e.target.value)}
            placeholder="預設金額"
            className="border border-gray-200 rounded-[4px] px-[8px] py-[4px] text-[13px] text-right w-[120px] outline-none focus:border-blue-400"
          />
        )}

        {row.checked && row.def.isItemizable && (
          <span className="text-[13px] text-gray-400">
            小計 {subtotal > 0 ? subtotal.toLocaleString() : '—'}
          </span>
        )}
      </div>

      {/* Itemized lines */}
      {row.checked && row.def.isItemizable && (
        <div className="ml-[26px] mt-[8px] flex flex-col gap-[6px]">
          {row.defaultItems.map((item, i) => (
            <div key={i} className="flex items-center gap-[6px]">
              <input
                type="text"
                value={item.label}
                onChange={e => onItemChange(i, { label: e.target.value })}
                placeholder="說明（可空白）"
                className="border border-gray-200 rounded-[4px] px-[8px] py-[4px] text-[13px] w-[160px] outline-none focus:border-blue-400"
              />
              <input
                type="number"
                value={item.amount}
                onChange={e => onItemChange(i, { amount: e.target.value })}
                placeholder="金額"
                className="border border-gray-200 rounded-[4px] px-[8px] py-[4px] text-[13px] text-right w-[100px] outline-none focus:border-blue-400"
              />
              <button
                onClick={() => onRemoveItem(i)}
                className="text-gray-300 hover:text-red-400 text-[18px] leading-none"
              >
                ×
              </button>
            </div>
          ))}
          <button
            onClick={onAddItem}
            className="text-[13px] text-blue-500 hover:text-blue-700 text-left w-fit"
          >
            ＋ 新增明細
          </button>
        </div>
      )}
    </div>
  )
}
