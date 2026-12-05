import { and, asc, desc, eq, lt, lte, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, people, accounts, transactions, services, monthlyItems } from "@/db";
import { serviceAppliesToPeriod } from "@/lib/service-schedule";
import { shiftPeriod } from "@/lib/format";

export interface AccountSummary {
  id: number;
  personId: number;
  name: string;
  currency: string;
  initialBalance: number;
  balance: number;
  txCount: number;
  isActive: boolean;
  isDefault: boolean;
}

export interface PersonCardSummary {
  id: number;
  name: string;
  slug: string;
  defaultCurrency: string;
  isOwn: boolean;
  hasManagedAccount: boolean;
  shareToken: string | null;
  sharePin: string | null;
  shareEnabled: boolean;
  notes: string | null;
  totalBalance: number;
  accounts: AccountSummary[];
}

export function computeSignedDelta(type: string, amount: number): number {
  if (type === "IN" || type === "YIELD" || type === "TRANSFER_IN") {
    return amount;
  }
  return -amount;
}

export async function getPeopleWithBalances(): Promise<PersonCardSummary[]> {
  const allPeople = await db.query.people.findMany({
    orderBy: [asc(people.sortOrder), asc(people.id)],
    with: {
      accounts: {
        orderBy: [desc(accounts.isDefault), asc(accounts.sortOrder), asc(accounts.id)],
        with: {
          transactions: true,
        },
      },
    },
  });

  return allPeople.map((p) => {
    const accSummaries: AccountSummary[] = p.accounts.map((a) => {
      let bal = Number(a.initialBalance);
      for (const tx of a.transactions) {
        bal += computeSignedDelta(tx.type, Number(tx.amount));
      }
      return {
        id: a.id,
        personId: a.personId,
        name: a.name,
        currency: a.currency,
        initialBalance: Number(a.initialBalance),
        balance: Math.round(bal * 100) / 100,
        txCount: a.transactions.length,
        isActive: a.isActive,
        // Sin ninguna marcada, la primera (por orden) hace de predeterminada.
        isDefault: a.isDefault || (!p.accounts.some((x) => x.isDefault) && a.id === p.accounts[0]?.id),
      };
    });

    const totalBalance =
      Math.round(
        accSummaries
          .filter((a) => a.currency === p.defaultCurrency)
          .reduce((acc, a) => acc + a.balance, 0) * 100
      ) / 100;

    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      defaultCurrency: p.defaultCurrency,
      isOwn: p.isOwn,
      hasManagedAccount: p.hasManagedAccount,
      shareToken: p.shareToken,
      sharePin: p.sharePin,
      shareEnabled: p.shareEnabled,
      notes: p.notes,
      totalBalance,
      accounts: accSummaries,
    };
  });
}

export interface LedgerRow {
  id: number;
  accountId: number;
  accountName: string;
  currency: string;
  date: string;
  dateUnknown: boolean;
  type: string;
  amount: number;
  signedAmount: number;
  runningBalance: number;
  concept: string;
  notes: string | null;
  refAmount: number | null;
  refCurrency: string | null;
  transferGroupId: string | null;
  settlementPeriod: string | null;
  affectsDebt: boolean;
}

export async function getPersonDetailBySlug(slug: string) {
  const person = await db.query.people.findFirst({
    where: eq(people.slug, slug),
    with: {
      accounts: {
        orderBy: [desc(accounts.isDefault), asc(accounts.sortOrder), asc(accounts.id)],
        with: {
          transactions: {
            orderBy: [asc(transactions.date), asc(transactions.sortOrder), asc(transactions.id)],
          },
        },
      },
      monthlyItems: {
        where: ne(monthlyItems.status, "SKIPPED"),
        orderBy: [desc(monthlyItems.period), asc(monthlyItems.sortOrder), asc(monthlyItems.id)],
      },
    },
  });

  if (!person) return null;

  return buildPersonDetail(person);
}

export async function getPersonDetailByShareToken(token: string) {
  const person = await db.query.people.findFirst({
    where: eq(people.shareToken, token),
    with: {
      accounts: {
        orderBy: [desc(accounts.isDefault), asc(accounts.sortOrder), asc(accounts.id)],
        with: {
          transactions: {
            orderBy: [asc(transactions.date), asc(transactions.sortOrder), asc(transactions.id)],
          },
        },
      },
      monthlyItems: {
        where: ne(monthlyItems.status, "SKIPPED"),
        orderBy: [desc(monthlyItems.period), asc(monthlyItems.sortOrder), asc(monthlyItems.id)],
      },
    },
  });

  if (!person || !person.shareEnabled) return null;

  return buildPersonDetail(person);
}

function buildPersonDetail(
  person: NonNullable<Awaited<ReturnType<typeof db.query.people.findFirst>>> & {
    accounts: Array<
      typeof accounts.$inferSelect & {
        transactions: Array<typeof transactions.$inferSelect>;
      }
    >;
    monthlyItems: Array<typeof monthlyItems.$inferSelect>;
  }
) {
  const accountMap = new Map(person.accounts.map((a) => [a.id, a]));

  // Saldo por subcuenta y movimientos con saldo corrido por subcuenta y global
  const accountSummaries: AccountSummary[] = [];
  const ledgerByAccount = new Map<number, LedgerRow[]>();

  for (const acc of person.accounts) {
    let running = Number(acc.initialBalance);
    const rows: LedgerRow[] = [];
    for (const tx of acc.transactions) {
      const amt = Number(tx.amount);
      const signed = computeSignedDelta(tx.type, amt);
      running = Math.round((running + signed) * 100) / 100;
      rows.push({
        id: tx.id,
        accountId: acc.id,
        accountName: acc.name,
        currency: acc.currency,
        date: tx.date,
        dateUnknown: tx.dateUnknown,
        type: tx.type,
        amount: amt,
        signedAmount: signed,
        runningBalance: running,
        concept: tx.concept,
        notes: tx.notes,
        refAmount: tx.refAmount ? Number(tx.refAmount) : null,
        refCurrency: tx.refCurrency,
        transferGroupId: tx.transferGroupId,
        settlementPeriod: tx.settlementPeriod,
        affectsDebt: tx.affectsDebt,
      });
    }
    ledgerByAccount.set(acc.id, rows);
    accountSummaries.push({
      id: acc.id,
      personId: person.id,
      name: acc.name,
      currency: acc.currency,
      initialBalance: Number(acc.initialBalance),
      balance: running,
      txCount: acc.transactions.length,
      isActive: acc.isActive,
      isDefault:
        acc.isDefault ||
        (!person.accounts.some((x) => x.isDefault) && acc.id === person.accounts[0]?.id),
    });
  }

  // Vista consolidada (todas las cuentas de la moneda principal ordenadas cronológicamente)
  const combinedInitial = person.accounts
    .filter((a) => a.currency === person.defaultCurrency)
    .reduce((acc, a) => acc + Number(a.initialBalance), 0);

  const allRawTx = person.accounts
    .flatMap((a) => a.transactions.map((t) => ({ tx: t, acc: a })))
    .sort((a, b) => {
      if (a.tx.date !== b.tx.date) return a.tx.date.localeCompare(b.tx.date);
      if (a.tx.sortOrder !== b.tx.sortOrder) return a.tx.sortOrder - b.tx.sortOrder;
      return a.tx.id - b.tx.id;
    });

  let runningCombined = combinedInitial;
  const combinedLedger: LedgerRow[] = allRawTx.map(({ tx, acc }) => {
    const amt = Number(tx.amount);
    const signed = computeSignedDelta(tx.type, amt);
    if (acc.currency === person.defaultCurrency) {
      runningCombined = Math.round((runningCombined + signed) * 100) / 100;
    }
    return {
      id: tx.id,
      accountId: acc.id,
      accountName: acc.name,
      currency: acc.currency,
      date: tx.date,
      dateUnknown: tx.dateUnknown,
      type: tx.type,
      amount: amt,
      signedAmount: signed,
      runningBalance:
        acc.currency === person.defaultCurrency
          ? runningCombined
          : (ledgerByAccount.get(acc.id)?.find((r) => r.id === tx.id)?.runningBalance ?? 0),
      concept: tx.concept,
      notes: tx.notes,
      refAmount: tx.refAmount ? Number(tx.refAmount) : null,
      refCurrency: tx.refCurrency,
      transferGroupId: tx.transferGroupId,
      settlementPeriod: tx.settlementPeriod,
      affectsDebt: tx.affectsDebt,
    };
  });

  // Agrupar resúmenes mensuales si tiene servicios/extras
  const periodsMap = new Map<
    string,
    {
      period: string;
      total: number;
      settledTotal: number;
      unsettledTotal: number;
      items: Array<typeof monthlyItems.$inferSelect>;
    }
  >();

  for (const item of person.monthlyItems) {
    let grp = periodsMap.get(item.period);
    if (!grp) {
      grp = { period: item.period, total: 0, settledTotal: 0, unsettledTotal: 0, items: [] };
      periodsMap.set(item.period, grp);
    }
    const amt = Number(item.amount ?? 0);
    grp.total = Math.round((grp.total + amt) * 100) / 100;
    if (item.settledTransactionId) {
      grp.settledTotal = Math.round((grp.settledTotal + amt) * 100) / 100;
    } else {
      grp.unsettledTotal = Math.round((grp.unsettledTotal + amt) * 100) / 100;
    }
    grp.items.push(item);
  }

  return {
    person: {
      id: person.id,
      name: person.name,
      slug: person.slug,
      defaultCurrency: person.defaultCurrency,
      isOwn: person.isOwn,
      hasManagedAccount: person.hasManagedAccount,
      shareToken: person.shareToken,
      sharePin: person.sharePin,
      shareEnabled: person.shareEnabled,
      notes: person.notes,
    },
    totalBalance:
      Math.round(
        accountSummaries
          .filter((a) => a.currency === person.defaultCurrency)
          .reduce((acc, a) => acc + a.balance, 0) * 100
      ) / 100,
    accounts: accountSummaries,
    combinedLedger: combinedLedger.reverse(), // más recientes arriba para comodidad diaria
    ledgerByAccount: Object.fromEntries(
      Array.from(ledgerByAccount.entries()).map(([k, v]) => [k, [...v].reverse()])
    ),
    monthlySummaries: Array.from(periodsMap.values()),
    accountMap: Object.fromEntries(accountMap.entries()),
  };
}

export async function getMonthlyPaymentsData(period: string) {
  const [allPeople, allServices, items, carryOverItems, existingPeriodsRows] =
    await Promise.all([
      getPeopleWithBalances(),
      db.query.services.findMany({
        orderBy: [asc(services.sortOrder), asc(services.id)],
        with: { person: true },
      }),
      db.query.monthlyItems.findMany({
        where: and(
          eq(monthlyItems.period, period),
          ne(monthlyItems.status, "SKIPPED")
        ),
        orderBy: [
          asc(monthlyItems.dueDate),
          asc(monthlyItems.sortOrder),
          asc(monthlyItems.id),
        ],
        with: {
          person: true,
          service: true,
          settledTransaction: {
            with: { account: true },
          },
        },
      }),
      db.query.monthlyItems.findMany({
        where: and(
          lt(monthlyItems.period, period),
          eq(monthlyItems.status, "PENDING")
        ),
        orderBy: [
          desc(monthlyItems.period),
          asc(monthlyItems.dueDate),
          asc(monthlyItems.sortOrder),
        ],
        with: {
          person: true,
          service: true,
          settledTransaction: {
            with: { account: true },
          },
        },
      }),
      db
        .selectDistinct({ period: monthlyItems.period })
        .from(monthlyItems)
        .where(ne(monthlyItems.status, "SKIPPED"))
        .orderBy(desc(monthlyItems.period)),
    ]);

  const activeServicesCount = allServices.filter((s) => s.isActive).length;
  const existingServiceIds = new Set(items.map((i) => i.serviceId).filter(Boolean));
  const missingServicesCount = allServices.filter(
    (s) =>
      s.isActive && serviceAppliesToPeriod(s, period) && !existingServiceIds.has(s.id)
  ).length;

  return {
    period,
    people: allPeople,
    services: allServices,
    items,
    carryOverItems,
    activeServicesCount,
    missingServicesCount,
    availablePeriods: existingPeriodsRows.map((r) => r.period),
  };
}

// ==========================================
// DEUDAS ENTRE PERSONAS
// ==========================================

export interface DebtPersonRef {
  id: number;
  name: string;
}

export interface DebtMovement {
  id: number;
  transferGroupId: string;
  date: string;
  amount: number;
  concept: string;
  currency: string;
  /** Quien pone la plata (acreedor de este movimiento). */
  fromPerson: DebtPersonRef;
  /** Quien la recibe (deudor de este movimiento). */
  toPerson: DebtPersonRef;
}

export interface DebtBalance {
  debtor: DebtPersonRef;
  creditor: DebtPersonRef;
  currency: string;
  amount: number;
}

/**
 * Movimientos que afectan deuda: cada TRANSFER_OUT marcado con `affectsDebt` desde una
 * cuenta de X hacia una cuenta de Y (Y ≠ X) significa que Y le debe a X ese monto.
 * Las devoluciones son transferencias marcadas en sentido inverso.
 */
export async function getDebtMovements(personId?: number): Promise<DebtMovement[]> {
  const outTx = alias(transactions, "debt_out_tx");
  const inTx = alias(transactions, "debt_in_tx");
  const fromAcc = alias(accounts, "debt_from_acc");
  const toAcc = alias(accounts, "debt_to_acc");
  const fromPerson = alias(people, "debt_from_person");
  const toPerson = alias(people, "debt_to_person");

  const rows = await db
    .select({
      id: outTx.id,
      transferGroupId: outTx.transferGroupId,
      date: outTx.date,
      amount: outTx.amount,
      concept: outTx.concept,
      currency: fromAcc.currency,
      fromPersonId: fromPerson.id,
      fromPersonName: fromPerson.name,
      toPersonId: toPerson.id,
      toPersonName: toPerson.name,
    })
    .from(outTx)
    .innerJoin(
      inTx,
      and(eq(inTx.transferGroupId, outTx.transferGroupId), eq(inTx.type, "TRANSFER_IN"))
    )
    .innerJoin(fromAcc, eq(fromAcc.id, outTx.accountId))
    .innerJoin(toAcc, eq(toAcc.id, inTx.accountId))
    .innerJoin(fromPerson, eq(fromPerson.id, fromAcc.personId))
    .innerJoin(toPerson, eq(toPerson.id, toAcc.personId))
    .where(
      and(
        eq(outTx.type, "TRANSFER_OUT"),
        eq(outTx.affectsDebt, true),
        ne(fromAcc.personId, toAcc.personId)
      )
    )
    .orderBy(desc(outTx.date), desc(outTx.id));

  return rows
    .filter(
      (r) => personId === undefined || r.fromPersonId === personId || r.toPersonId === personId
    )
    .map((r) => ({
      id: r.id,
      transferGroupId: r.transferGroupId ?? "",
      date: r.date,
      amount: Number(r.amount),
      concept: r.concept,
      currency: r.currency,
      fromPerson: { id: r.fromPersonId, name: r.fromPersonName },
      toPerson: { id: r.toPersonId, name: r.toPersonName },
    }));
}

/** Saldo neto de deuda por par de personas y moneda (solo pares con saldo ≠ 0). */
export async function getDebtBalances(personId?: number): Promise<DebtBalance[]> {
  const movements = await getDebtMovements(personId);
  const map = new Map<string, { a: DebtPersonRef; b: DebtPersonRef; currency: string; bOwesA: number }>();

  for (const mv of movements) {
    // Clave canónica: persona de menor id = "a"
    const [a, b] =
      mv.fromPerson.id < mv.toPerson.id ? [mv.fromPerson, mv.toPerson] : [mv.toPerson, mv.fromPerson];
    const key = `${a.id}-${b.id}-${mv.currency}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { a, b, currency: mv.currency, bOwesA: 0 };
      map.set(key, entry);
    }
    // from → to: "to" le debe a "from"
    const delta = mv.fromPerson.id === a.id ? mv.amount : -mv.amount;
    entry.bOwesA = Math.round((entry.bOwesA + delta) * 100) / 100;
  }

  const balances: DebtBalance[] = [];
  for (const e of map.values()) {
    if (Math.abs(e.bOwesA) < 0.005) continue;
    balances.push(
      e.bOwesA > 0
        ? { debtor: e.b, creditor: e.a, currency: e.currency, amount: e.bOwesA }
        : { debtor: e.a, creditor: e.b, currency: e.currency, amount: -e.bOwesA }
    );
  }
  return balances.sort((x, y) => y.amount - x.amount);
}

// ==========================================
// GRÁFICOS (evolución de pagos mensuales)
// ==========================================

export interface ChartPerson {
  id: number;
  name: string;
  /** Posición fija (0..7) en la paleta categórica: sigue a la persona, no al filtro. */
  slot: number;
}

export interface ChartServiceSeries {
  serviceId: number;
  name: string;
  personId: number;
  isActive: boolean;
  frequencyMonths: number;
  /** Importe por período (alineado con `periods`); null = ese mes no hubo cargo con importe. */
  values: (number | null)[];
}

export interface ChartMonth {
  period: string;
  /** Total por persona (servicios + extras con importe). */
  byPerson: Record<number, number>;
  /** Parte ya pagada (status PAID) por persona. */
  paidByPerson: Record<number, number>;
  total: number;
  paid: number;
  pending: number;
  /** Conceptos del mes que todavía no tienen importe cargado. */
  withoutAmount: number;
}

export interface ChartsData {
  periods: string[];
  currentPeriod: string;
  people: ChartPerson[];
  months: ChartMonth[];
  services: ChartServiceSeries[];
}

/**
 * Serie mensual de pagos para /graficos. Agrupa por `period` (mes en que se paga),
 * excluye tombstones SKIPPED y corta en el mes actual: los meses futuros
 * pre-inicializados con importes por defecto no son pagos reales todavía.
 */
export async function getChartsData(currentPeriod: string): Promise<ChartsData> {
  const [allPeople, allServices, items] = await Promise.all([
    db.query.people.findMany({ orderBy: [asc(people.sortOrder), asc(people.id)] }),
    db.query.services.findMany({ orderBy: [asc(services.sortOrder), asc(services.id)] }),
    db.query.monthlyItems.findMany({
      where: and(
        ne(monthlyItems.status, "SKIPPED"),
        lte(monthlyItems.period, currentPeriod)
      ),
      columns: {
        period: true,
        personId: true,
        serviceId: true,
        amount: true,
        status: true,
      },
    }),
  ]);

  const firstPeriod = items.reduce<string | null>(
    (min, i) => (min === null || i.period < min ? i.period : min),
    null
  );
  const periods: string[] = [];
  if (firstPeriod) {
    for (let p = firstPeriod; p <= currentPeriod; p = shiftPeriod(p, 1)) periods.push(p);
  }
  const periodIndex = new Map(periods.map((p, i) => [p, i]));

  const months: ChartMonth[] = periods.map((period) => ({
    period,
    byPerson: {},
    paidByPerson: {},
    total: 0,
    paid: 0,
    pending: 0,
    withoutAmount: 0,
  }));
  const serviceValues = new Map<number, (number | null)[]>();
  const peopleWithData = new Set<number>();

  for (const item of items) {
    const idx = periodIndex.get(item.period);
    if (idx === undefined) continue;
    const month = months[idx];
    if (item.amount === null) {
      month.withoutAmount += 1;
      continue;
    }
    const amount = Number(item.amount);
    peopleWithData.add(item.personId);
    month.byPerson[item.personId] = (month.byPerson[item.personId] ?? 0) + amount;
    month.total += amount;
    if (item.status === "PAID") {
      month.paid += amount;
      month.paidByPerson[item.personId] = (month.paidByPerson[item.personId] ?? 0) + amount;
    } else {
      month.pending += amount;
    }

    if (item.serviceId !== null) {
      let values = serviceValues.get(item.serviceId);
      if (!values) {
        values = periods.map(() => null);
        serviceValues.set(item.serviceId, values);
      }
      values[idx] = (values[idx] ?? 0) + amount;
    }
  }

  const round2 = (n: number) => Math.round(n * 100) / 100;
  for (const m of months) {
    m.total = round2(m.total);
    m.paid = round2(m.paid);
    m.pending = round2(m.pending);
    for (const rec of [m.byPerson, m.paidByPerson]) {
      for (const k of Object.keys(rec)) rec[Number(k)] = round2(rec[Number(k)]);
    }
  }

  return {
    periods,
    currentPeriod,
    people: allPeople
      .filter((p) => peopleWithData.has(p.id))
      .map((p, i) => ({ id: p.id, name: p.name, slot: i })),
    months,
    services: allServices
      .filter((s) => serviceValues.has(s.id))
      .map((s) => ({
        serviceId: s.id,
        name: s.name,
        personId: s.personId,
        isActive: s.isActive,
        frequencyMonths: s.frequencyMonths,
        values: serviceValues.get(s.id)!.map((v) => (v === null ? null : round2(v))),
      })),
  };
}
