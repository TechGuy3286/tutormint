import { z } from '@/lib/validate'
import { LEDGER_KINDS, PARTIES, type LedgerKind, type Party } from '@/lib/ledgerCore'

// The request bodies of the Partners' ledger routes (PR-32). The rules
// themselves are lib/ledgerCore entryProblem; this only shapes the input.

const party = z.enum(PARTIES as unknown as [Party, ...Party[]], { message: 'Choose who paid.' })

export const EntryBody = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.'),
  amount: z.number({ message: 'Enter the amount in whole rupees.' }).int('Enter the amount in whole rupees.'),
  kind: z.enum(LEDGER_KINDS as unknown as [LedgerKind, ...LedgerKind[]], { message: 'Choose the type of entry.' }),
  category: z.string().max(40).nullable(),
  paidBy: party,
  forParty: party.nullable(),
  detail: z.string().max(200, 'Keep the detail under 200 characters.'),
  note: z.string().max(600, 'Keep the note under 600 characters.').nullable(),
})

export const VoidBody = z.object({ reason: z.string().min(3, 'Write why this entry is voided.').max(600) })
export const CategoryBody = z.object({ name: z.string().min(1, 'Write the category name.').max(40, 'A category name is up to 40 characters.') })
export const SettingsBody = z.object({
  splitOn: z.boolean(),
  aleePct: z.number().int(),
  mohsinPct: z.number().int(),
  deductDue: z.boolean(),
})
/** PR-34: tick or untick "Counts as infrastructure" on one category. */
export const CategoryInfraBody = z.object({
  name: z.string().min(1, 'Choose a category.').max(40, 'Choose a category.'),
  infrastructure: z.boolean({ message: 'Tick or untick the box.' }),
})
export const CloseYearBody =z.object({ year: z.number({ message: 'Choose the year to close.' }).int('Choose the year to close.') })
