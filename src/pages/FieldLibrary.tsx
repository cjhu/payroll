import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { defaultFields } from '../data/fields'
import type { FieldDefinition } from '../types'

const TYPE_LABELS: Record<FieldDefinition['type'], string> = {
  attendance: '出勤',
  earning: '應領',
  deduction: '應扣',
}

const TYPE_COLORS: Record<FieldDefinition['type'], string> = {
  attendance: 'bg-purple-100 text-purple-700',
  earning: 'bg-green-100 text-green-700',
  deduction: 'bg-red-100 text-red-700',
}

const TYPE_ORDER: FieldDefinition['type'][] = ['attendance', 'earning', 'deduction']

const EMPTY_FORM: Omit<FieldDefinition, 'id'> = {
  name: '',
  type: 'earning',
  isDefault: false,
  isItemizable: false,
  defaultValue: undefined,
}

export default function FieldLibrary() {
  const [fields, setFields] = useState<FieldDefinition[]>([])
  const [loading, setLoading] = useState(true)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [showAddModal, setShowAddModal] = useState(false)
  const [form, setForm] = useState<Omit<FieldDefinition, 'id'>>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    loadFields()
  }, [])

  async function loadFields() {
    setLoading(true)
    const { data, error } = await supabase
      .from('field_definitions')
      .select('*')
      .order('type')

    if (error) { setLoading(false); return }

    if (!data || data.length === 0) {
      // Seed default fields
      const toInsert = defaultFields.map(f => ({
        name: f.name,
        type: f.type,
        is_default: f.isDefault,
        is_itemizable: f.isItemizable,
        default_value: f.defaultValue ?? null,
      }))
      const { data: seeded } = await supabase
        .from('field_definitions')
        .insert(toInsert)
        .select()
      setFields((seeded ?? []).map(toField))
    } else {
      setFields(data.map(toField))
    }
    setLoading(false)
  }

  function toField(row: Record<string, unknown>): FieldDefinition {
    return {
      id: row.id as string,
      name: row.name as string,
      type: row.type as FieldDefinition['type'],
      isDefault: row.is_default as boolean,
      isItemizable: row.is_itemizable as boolean,
      defaultValue: row.default_value as number | undefined,
    }
  }

  async function toggleDefault(field: FieldDefinition) {
    const updated = { ...field, isDefault: !field.isDefault }
    await supabase.from('field_definitions').update({ is_default: updated.isDefault }).eq('id', field.id)
    setFields(fields.map(f => f.id === field.id ? updated : f))
  }

  async function toggleItemizable(field: FieldDefinition) {
    const updated = { ...field, isItemizable: !field.isItemizable }
    await supabase.from('field_definitions').update({ is_itemizable: updated.isItemizable }).eq('id', field.id)
    setFields(fields.map(f => f.id === field.id ? updated : f))
  }

  async function deleteField(field: FieldDefinition) {
    await supabase.from('field_definitions').delete().eq('id', field.id)
    setFields(fields.filter(f => f.id !== field.id))
  }

  function openEdit(field: FieldDefinition) {
    setEditingId(field.id)
    setForm({ name: field.name, type: field.type, isDefault: field.isDefault, isItemizable: field.isItemizable, defaultValue: field.defaultValue })
    setError('')
  }

  function openAdd() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setError('')
    setShowAddModal(true)
  }

  async function handleSave() {
    if (!form.name.trim()) { setError('請填寫欄位名稱'); return }
    setSaving(true)
    setError('')

    if (editingId) {
      const { error: err } = await supabase.from('field_definitions').update({
        name: form.name.trim(),
        type: form.type,
        is_default: form.isDefault,
        is_itemizable: form.isItemizable,
        default_value: form.defaultValue ?? null,
      }).eq('id', editingId)
      if (err) { setError('儲存失敗'); setSaving(false); return }
      setFields(fields.map(f => f.id === editingId ? { ...f, ...form, name: form.name.trim() } : f))
      setEditingId(null)
    } else {
      const { data, error: err } = await supabase.from('field_definitions').insert({
        name: form.name.trim(),
        type: form.type,
        is_default: false,
        is_itemizable: form.isItemizable,
        default_value: form.defaultValue ?? null,
      }).select().single()
      if (err || !data) { setError('新增失敗'); setSaving(false); return }
      setFields([...fields, toField(data)])
      setShowAddModal(false)
    }
    setSaving(false)
  }

  const grouped = TYPE_ORDER.reduce<Record<string, FieldDefinition[]>>((acc, type) => {
    acc[type] = fields.filter(f => f.type === type)
    return acc
  }, {} as Record<string, FieldDefinition[]>)

  const isModalOpen = showAddModal || editingId !== null

  return (
    <div className="p-[32px] max-w-[860px]">
      <div className="flex items-center justify-between mb-[28px]">
        <h1 className="text-[22px] font-semibold text-gray-900">欄位庫</h1>
        <button
          onClick={openAdd}
          className="bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium px-[16px] py-[8px] rounded-[6px] transition-colors"
        >
          ＋ 新增欄位
        </button>
      </div>

      {loading ? (
        <p className="text-[14px] text-gray-400">載入中…</p>
      ) : (
        <div className="flex flex-col gap-[32px]">
          {TYPE_ORDER.map(type => (
            <section key={type}>
              <h2 className="text-[13px] font-semibold text-gray-500 uppercase tracking-wide mb-[10px]">
                {TYPE_LABELS[type]}
              </h2>
              <div className="bg-white border border-gray-200 rounded-[8px] overflow-hidden">
                <table className="w-full text-[14px]">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200">
                      <th className="text-left px-[16px] py-[10px] text-[12px] font-medium text-gray-500 w-[200px]">欄位名稱</th>
                      <th className="text-left px-[16px] py-[10px] text-[12px] font-medium text-gray-500 w-[80px]">類型</th>
                      <th className="text-center px-[16px] py-[10px] text-[12px] font-medium text-gray-500 w-[80px]">預設顯示</th>
                      {type !== 'attendance' && (
                        <th className="text-center px-[16px] py-[10px] text-[12px] font-medium text-gray-500 w-[80px]">可明細</th>
                      )}
                      <th className="px-[16px] py-[10px] w-[80px]" />
                    </tr>
                  </thead>
                  <tbody>
                    {grouped[type].length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-[16px] py-[12px] text-[14px] text-gray-400">無欄位</td>
                      </tr>
                    )}
                    {grouped[type].map((field, i) => (
                      <tr key={field.id} className={i < grouped[type].length - 1 ? 'border-b border-gray-100' : ''}>
                        <td className="px-[16px] py-[12px] font-medium text-gray-800">{field.name}</td>
                        <td className="px-[16px] py-[12px]">
                          <span className={`text-[11px] font-medium px-[6px] py-[2px] rounded-full ${TYPE_COLORS[field.type]}`}>
                            {TYPE_LABELS[field.type]}
                          </span>
                        </td>
                        <td className="px-[16px] py-[12px] text-center">
                          <button
                            onClick={() => toggleDefault(field)}
                            title={field.isDefault ? '預設欄位，無法關閉' : '設為預設'}
                            className={`w-[36px] h-[20px] rounded-full transition-colors relative inline-flex items-center ${
                              field.isDefault ? 'bg-blue-500' : 'bg-gray-200 hover:bg-gray-300'
                            }`}
                          >
                            <span className={`absolute w-[14px] h-[14px] bg-white rounded-full shadow transition-transform ${
                              field.isDefault ? 'translate-x-[19px]' : 'translate-x-[3px]'
                            }`} />
                          </button>
                        </td>
                        {type !== 'attendance' && (
                          <td className="px-[16px] py-[12px] text-center">
                            <button
                              onClick={() => toggleItemizable(field)}
                              className={`w-[36px] h-[20px] rounded-full transition-colors relative inline-flex items-center ${
                                field.isItemizable ? 'bg-blue-500' : 'bg-gray-200 hover:bg-gray-300'
                              }`}
                            >
                              <span className={`absolute w-[14px] h-[14px] bg-white rounded-full shadow transition-transform ${
                                field.isItemizable ? 'translate-x-[19px]' : 'translate-x-[3px]'
                              }`} />
                            </button>
                          </td>
                        )}
                        <td className="px-[16px] py-[12px]">
                          <div className="flex items-center gap-[8px] justify-end">
                            <button
                              onClick={() => openEdit(field)}
                              className="text-[13px] text-blue-600 hover:text-blue-800"
                            >
                              編輯
                            </button>
                            <button
                              onClick={() => deleteField(field)}
                              className="text-[13px] text-red-500 hover:text-red-700"
                            >
                              刪除
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
          <div className="bg-white rounded-[10px] shadow-xl w-[400px] p-[28px]">
            <h2 className="text-[16px] font-semibold text-gray-900 mb-[20px]">
              {editingId ? '編輯欄位' : '新增欄位'}
            </h2>

            <div className="flex flex-col gap-[16px]">
              <div className="flex flex-col gap-[6px]">
                <label className="text-[13px] font-medium text-gray-700">欄位名稱</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  placeholder="例：加班費"
                  autoFocus
                />
              </div>

              <div className="flex flex-col gap-[6px]">
                <label className="text-[13px] font-medium text-gray-700">類型</label>
                <select
                  value={form.type}
                  onChange={e => setForm({ ...form, type: e.target.value as FieldDefinition['type'] })}
                  className="border border-gray-300 rounded-[6px] px-[12px] py-[8px] text-[14px] outline-none focus:border-blue-500"
                >
                  <option value="attendance">出勤</option>
                  <option value="earning">應領</option>
                  <option value="deduction">應扣</option>
                </select>
              </div>

              {form.type !== 'attendance' && (
                <label className="flex items-center gap-[10px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isItemizable}
                    onChange={e => setForm({ ...form, isItemizable: e.target.checked })}
                    className="w-[16px] h-[16px] rounded accent-blue-600"
                  />
                  <span className="text-[14px] text-gray-700">可明細（允許拆行輸入）</span>
                </label>
              )}
            </div>

            {error && <p className="text-[13px] text-red-600 mt-[12px]">{error}</p>}

            <div className="flex justify-end gap-[10px] mt-[24px]">
              <button
                onClick={() => { setShowAddModal(false); setEditingId(null) }}
                className="text-[14px] text-gray-600 hover:text-gray-800 px-[14px] py-[8px] rounded-[6px] hover:bg-gray-100"
              >
                取消
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-[14px] font-medium px-[16px] py-[8px] rounded-[6px] transition-colors"
              >
                {saving ? '儲存中…' : '儲存'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
