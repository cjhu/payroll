import type { FieldDefinition } from '../types'

export const defaultFields: FieldDefinition[] = [
  // Attendance
  { id: 'att-days',      name: '日數',   type: 'attendance', isDefault: true,  isItemizable: false },
  { id: 'att-leave',     name: '休假',   type: 'attendance', isDefault: true,  isItemizable: false },
  { id: 'att-annual',    name: '特休',   type: 'attendance', isDefault: true,  isItemizable: false },
  { id: 'att-personal',  name: '事假',   type: 'attendance', isDefault: true,  isItemizable: false },
  { id: 'att-sick',      name: '病假',   type: 'attendance', isDefault: true,  isItemizable: false },
  { id: 'att-nopay',     name: '無薪假', type: 'attendance', isDefault: true,  isItemizable: false },
  { id: 'att-late',      name: '遲到',   type: 'attendance', isDefault: false, isItemizable: false },

  // Earnings
  { id: 'earn-salary',      name: '薪資',         type: 'earning', isDefault: true,  isItemizable: false },
  { id: 'earn-base',        name: '底薪',         type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-work-subsidy',name: '工作補助',     type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-attendance',  name: '全勤獎金',     type: 'earning', isDefault: true,  isItemizable: false },
  { id: 'earn-overtime',    name: '加班費',       type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-meal',        name: '伙食津貼',     type: 'earning', isDefault: false, isItemizable: true  },
  { id: 'earn-travel',      name: '出差',         type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-job-pay',     name: '工作職務給付', type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-raise',       name: '加薪',         type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-project',     name: '專案津貼',     type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-mgr',         name: '主管職務津貼', type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-position',    name: '職務津貼',     type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-multi',       name: '多勞多得津貼', type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-supervisor',  name: '督導獎金',     type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-shipping',    name: '出貨獎金',     type: 'earning', isDefault: false, isItemizable: false },
  { id: 'earn-aidc',        name: 'AIDC',         type: 'earning', isDefault: false, isItemizable: false },

  // Deductions
  { id: 'ded-labor',  name: '勞保費', type: 'deduction', isDefault: true, isItemizable: false },
  { id: 'ded-health', name: '健保費', type: 'deduction', isDefault: true, isItemizable: false },
  { id: 'ded-advance',name: '預支借款', type: 'deduction', isDefault: false, isItemizable: false },
]
