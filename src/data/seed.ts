import type { Employee } from '../types'

export const seedEmployees: Employee[] = [
  {
    id: 'emp-1',
    name: '王英福',
    isActive: true,
    laborInsurance: 795,
    healthInsurance: 1479,
    compensationType: 'standard',
    standardFields: [
      { fieldDefinitionId: 'earn-salary',     defaultValue: 27450 },
      { fieldDefinitionId: 'earn-attendance', defaultValue: 3000  },
      { fieldDefinitionId: 'earn-meal', defaultValue: 2000, defaultItems: [{ amount: 600 }, { amount: 1400 }] },
      { fieldDefinitionId: 'ded-labor'                            },
      { fieldDefinitionId: 'ded-health'                           },
    ],
  },
  {
    id: 'emp-2',
    name: '洪唯玲',
    isActive: true,
    laborInsurance: 870,
    healthInsurance: 1620,
    compensationType: 'standard',
    standardFields: [
      { fieldDefinitionId: 'earn-salary',     defaultValue: 30000 },
      { fieldDefinitionId: 'earn-attendance', defaultValue: 2000  },
      { fieldDefinitionId: 'earn-project',    defaultValue: 1500  },
      { fieldDefinitionId: 'ded-labor'                            },
      { fieldDefinitionId: 'ded-health'                           },
    ],
  },
  {
    id: 'emp-3',
    name: '廖顯鈞',
    isActive: true,
    laborInsurance: 1145,
    healthInsurance: 1420,
    compensationType: 'standard',
    standardFields: [
      { fieldDefinitionId: 'earn-salary',     defaultValue: 45000 },
      { fieldDefinitionId: 'earn-attendance', defaultValue: 2000  },
      { fieldDefinitionId: 'ded-labor'                            },
      { fieldDefinitionId: 'ded-health'                           },
    ],
  },
]
