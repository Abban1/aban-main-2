import { compareText, ensure, requiredText } from './policy.js'
import { audit, clockMillis, operationsOf, roundFraction, systemActor } from './operations.js'

const referenceKey = value => value.trim().toLowerCase()
const findInvoice = (program, id) => operationsOf(program).invoices.find(invoice => invoice.entryId === id)

export function ensureInvoice(program, entry, event) {
  const existing = findInvoice(program, entry.id)
  if (existing) return existing
  const fee = event.fee ?? 0
  const early = 2 * clockMillis(entry.confirmedAt) < clockMillis(event.opening) + clockMillis(event.closing)
  const charge = early ? roundFraction(fee * 9, 10) : fee
  const invoice = {
    entryId: entry.id, code: entry.code, payerId: (entry.captain ?? entry.members[0]).id,
    confirmedAt: entry.confirmedAt, fee, discountPercent: early ? 10 : 0, discount: fee - charge, charge,
    verified: 0, balance: charge, entitlement: 0, payments: [], refunds: [], voided: false,
    settledAt: charge === 0 ? entry.confirmedAt : null,
  }
  operationsOf(program).invoices.push(invoice)
  audit(program, systemActor, entry.code, 'Invoice issued', null, summaryOf(invoice))
  return invoice
}

export function backfillInvoices(program) {
  let changed = false
  for (const entry of program.registration?.entries ?? []) {
    if (!entry.confirmedAt || findInvoice(program, entry.id)) continue
    const event = program.events.find(item => item.code === entry.code)
    const invoice = ensureInvoice(program, entry, event)
    if (entry.status === 'Withdrawn') {
      invoice.voided = true
      invoice.balance = 0
    }
    changed = true
  }
  return changed
}

export function summaryOf(invoice) {
  const refundPaid = invoice.refunds.reduce((total, payment) => total + payment.amount, 0)
  return {
    entryId: invoice.entryId, code: invoice.code, fee: invoice.fee, charge: invoice.charge,
    discount: invoice.discount, discountPercent: invoice.discountPercent, verified: invoice.verified,
    balance: invoice.balance, entitlement: invoice.entitlement, refundPaid,
    refundDue: invoice.entitlement - refundPaid, pending: invoice.payments.some(payment => payment.status === 'Pending'),
    settled: Boolean(invoice.settledAt) && !invoice.voided, voided: invoice.voided,
  }
}

function invoiceFor(program, id) {
  const invoice = findInvoice(program, id)
  ensure(invoice, 'Invoice not found.', 404)
  return invoice
}

export function isSettled(program, id) {
  const invoice = findInvoice(program, id)
  return Boolean(invoice?.settledAt) && !invoice.voided
}

export function statement(program, id, actor) {
  const invoice = invoiceFor(program, id)
  const entry = program.registration?.entries.find(item => item.id === id)
  ensure(actor.role === 'admin' || entry?.members.some(member => member.id === actor.id),
    'Only members of this entry may view its statement.', 403)
  return { ...summaryOf(invoice), payments: invoice.payments, refunds: invoice.refunds,
    confirmedAt: invoice.confirmedAt, settledAt: invoice.settledAt, entryStatus: entry?.status,
    canPay: actor.role === 'participant' && actor.id === invoice.payerId && invoice.balance > 0
      && !invoice.payments.some(payment => payment.status === 'Pending') }
}

export function submitPayment(program, actor, id, input) {
  const invoice = invoiceFor(program, id)
  const reference = requiredText(input.reference, 'Payment reference')
  const key = referenceKey(reference)
  ensure(actor.id === invoice.payerId, 'Only the recorded payer may submit payment.', 403)
  ensure(invoice.balance > 0 && !invoice.voided, 'There is no outstanding balance.', 409)
  ensure(!invoice.payments.some(payment => payment.status === 'Pending'), 'A payment is already pending.', 409)
  ensure(!operationsOf(program).invoices.some(item => item.payments.some(payment => payment.key === key)),
    'That payment reference has already been used.', 409)
  ensure(input.amount === invoice.balance, 'Payment must cover the entire outstanding balance.')
  const payment = { reference, key, amount: invoice.balance, status: 'Pending', submittedAt: program.festival.clock }
  invoice.payments.push(payment)
  audit(program, actor, invoice.code, 'Payment submitted', null, { entryId: id, ...payment })
  return statement(program, id, actor)
}

export function decidePayment(program, actor, id, input) {
  const invoice = invoiceFor(program, id)
  const key = referenceKey(requiredText(input.reference, 'Payment reference'))
  const payment = invoice.payments.find(item => item.key === key)
  ensure(payment?.status === 'Pending', 'That payment no longer awaits a decision.', 409)
  ensure(['Verified', 'Rejected'].includes(input.decision), 'Choose Verify or Reject.')
  const reason = input.decision === 'Rejected' ? requiredText(input.reason, 'Rejection reason', 1000) : null
  const before = { ...payment }
  Object.assign(payment, { status: input.decision, reason, decidedAt: program.festival.clock, decidedBy: actor })
  if (input.decision === 'Verified') {
    invoice.verified += payment.amount
    invoice.balance -= payment.amount
    invoice.settledAt = program.festival.clock
  }
  audit(program, actor, invoice.code, `Payment ${input.decision.toLowerCase()}`, { entryId: id, ...before }, { entryId: id, ...payment })
  return statement(program, id, actor)
}

export function voidInvoice(program, entry, actor, full, reason) {
  const invoice = findInvoice(program, entry.id)
  if (!invoice) return false
  const before = summaryOf(invoice)
  const voided = invoice.payments.filter(payment => payment.status === 'Pending')
  for (const payment of voided) {
    const previous = { ...payment }
    Object.assign(payment, { status: 'Voided', reason, decidedAt: program.festival.clock, decidedBy: actor })
    audit(program, actor, invoice.code, 'Payment voided', { entryId: entry.id, ...previous }, { entryId: entry.id, ...payment })
  }
  invoice.voided = true
  invoice.balance = 0
  invoice.entitlement = full ? invoice.verified : roundFraction(invoice.verified * 7, 10)
  const after = summaryOf(invoice)
  if (!before.voided || before.entitlement !== after.entitlement) {
    audit(program, actor, invoice.code, 'Invoice voided', before, { ...after, reason })
  }
  return before.entitlement !== after.entitlement
}

export function payRefund(program, actor, id, input) {
  const invoice = invoiceFor(program, id)
  const transactionId = requiredText(input.transactionId, 'Refund transaction ID')
  const key = referenceKey(transactionId)
  const existing = operationsOf(program).invoices.flatMap(item =>
    item.refunds.map(refund => ({ entryId: item.entryId, ...refund }))).find(refund => refund.key === key)
  if (existing) {
    ensure(existing.entryId === id && existing.amount === input.amount && existing.actor.id === actor.id,
      'This transaction ID is already in use for a different refund.', 409)
    return statement(program, id, actor)
  }
  const before = summaryOf(invoice)
  ensure(Number.isInteger(input.amount) && input.amount > 0 && input.amount <= before.refundDue,
    'A refund installment must be a positive whole amount within the unpaid entitlement.')
  invoice.refunds.push({ transactionId, key, amount: input.amount, actor, at: program.festival.clock })
  audit(program, actor, invoice.code, 'Refund paid', before, { ...summaryOf(invoice), transactionId, amount: input.amount })
  return statement(program, id, actor)
}

export function financeReport(program, actor, query) {
  const events = program.events.filter(event => event.published)
  const codes = new Set(events.filter(event =>
    (!query.organizer || event.ownerId === query.organizer) && (!query.code || event.code === query.code))
    .map(event => event.code))
  const entries = (program.registration?.entries ?? []).filter(entry => codes.has(entry.code))
  const invoices = operationsOf(program).invoices.filter(invoice => codes.has(invoice.code))
  const totals = { entries: { Confirmed: 0, Waiting: 0, Withdrawn: 0, Expired: 0 },
    receipts: 0, refundsPaid: 0, refundsOutstanding: 0, net: 0 }
  for (const entry of entries) totals.entries[entry.status]++
  for (const invoice of invoices) {
    const value = summaryOf(invoice)
    totals.receipts += value.verified
    totals.refundsPaid += value.refundPaid
    totals.refundsOutstanding += value.refundDue
  }
  totals.net = totals.receipts - totals.refundsPaid
  const search = typeof query.search === 'string' ? referenceKey(query.search) : ''
  return {
    totals,
    events: events.map(event => ({ code: event.code, title: event.title, ownerId: event.ownerId })).sort((a, b) => compareText(a.code, b.code)),
    statements: invoices.filter(invoice => !search || invoice.entryId.toLowerCase() === search
      || invoice.payments.some(payment => payment.key === search)).map(invoice => statement(program, invoice.entryId, actor)),
  }
}
