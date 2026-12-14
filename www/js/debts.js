/* Endividamento: cadastro de dívidas, indicadores, plano de quitação e leitura do relatório do Registrato (SCR/Banco Central) */
'use strict';

const Debts = (() => {
  const KINDS = {
    cartao_rotativo: 'Cartão de crédito (rotativo/atraso)', cartao_parcelado: 'Cartão de crédito (fatura parcelada)', cheque_especial: 'Cheque especial',
    credito_pessoal: 'Empréstimo pessoal', consignado: 'Empréstimo consignado', financiamento_veiculo: 'Financiamento de veículo',
    financiamento_imovel: 'Financiamento imobiliário', estudantil: 'Crédito estudantil (FIES etc.)', acordo: 'Acordo / renegociação',
    conta_atrasada: 'Conta em atraso (luz, telefone, loja…)', imposto: 'Impostos / tributos', outro: 'Outra dívida',
  };
  const STATUS = { em_dia: 'Em dia', atrasada: 'Em atraso', negociando: 'Negociando', quitada: 'Quitada' };
  const SOURCES = { manual: 'Cadastro manual', registrato: 'Registrato (Banco Central)', serasa: 'Serasa', spc: 'SPC Brasil', boavista: 'Boa Vista (SCPC)', protesto: 'Protesto em cartório', openfinance: 'Open Finance (banco)' };
  const CAT = 'cat-dividas';

  // Fontes oficiais de consulta gratuita do próprio CPF
  const OFFICIAL = [
    { id: 'registrato', name: 'Registrato — Banco Central', url: 'https://www.bcb.gov.br/cidadaniafinanceira/registrato',
      what: 'Todos os empréstimos, financiamentos, cartões e cheque especial que os bancos informam ao Banco Central (SCR), inclusive valores vencidos.',
      how: 'Entre com a conta gov.br (nível prata ou ouro), escolha "Empréstimos e Financiamentos (SCR)" e baixe o PDF. Depois importe o arquivo aqui.', importable: true },
    { id: 'serasa', name: 'Serasa', url: 'https://www.serasa.com.br',
      what: 'Dívidas negativadas no seu CPF (nome sujo), score e ofertas de acordo do Serasa Limpa Nome.', how: 'Consulta grátis do CPF pelo site ou aplicativo. Cadastre aqui as dívidas encontradas, com a origem "Serasa".' },
    { id: 'spc', name: 'SPC Brasil', url: 'https://www.spcbrasil.org.br',
      what: 'Registros de inadimplência informados pelo comércio (lojistas e CDLs).', how: 'Consulta do consumidor pelo site. Cadastre as pendências com a origem "SPC Brasil".' },
    { id: 'boavista', name: 'Boa Vista (SCPC) — Consumidor Positivo', url: 'https://www.consumidorpositivo.com.br',
      what: 'Pendências registradas no SCPC/Boa Vista e score.', how: 'Consulta grátis do CPF. Cadastre as pendências com a origem "Boa Vista".' },
    { id: 'protesto', name: 'Protestos em cartório (CENPROT)', url: 'https://www.protestodetitulos.org.br',
      what: 'Títulos protestados em cartório no seu CPF em todo o Brasil.', how: 'Consulta grátis por CPF. Cadastre os protestos com a origem "Protesto".' },
  ];

  async function ensureCategory() {
    if (Store.all('categories', true).some((c) => c.id === CAT)) return;
    await Store.upsertMany('categories', [{ id: CAT, name: 'Empréstimos e dívidas', type: 'despesa', color: '#be123c' }], { seed: true, silent: true });
  }

  const list = (incPaid = true) => Store.all('debts').filter((d) => incPaid || d.status !== 'quitada')
    .sort((a, b) => (a.status === 'quitada') - (b.status === 'quitada') || (b.balance || 0) - (a.balance || 0));

  /** Cartões de crédito com saldo devedor (vêm das contas, não precisam ser cadastrados) */
  function cardDebts() {
    return F.accounts().filter((a) => a.type === 'cartao' && a.include_total !== false).map((a) => {
      const owed = Math.max(0, -F.balance(a.id, { mode: 'previsto', until: '9999-12-31' }));
      return { id: 'acc:' + a.id, account_id: a.id, name: a.name, creditor: a.bank || '', kind: 'cartao_parcelado', balance: owed, rate: 0, installment: 0, status: 'em_dia', auto: true };
    }).filter((d) => d.balance > 0);
  }

  /** Renda mensal média dos últimos 3 meses fechados (se não houver, usa o mês atual) */
  function avgIncome(ym = U.monthOf(U.today())) {
    const ms = F.monthly(U.addMonthYM(ym, -3), U.addMonthYM(ym, -1)).filter((m) => m.receitas > 0);
    if (ms.length) return Math.round(ms.reduce((a, m) => a + m.receitas, 0) / ms.length);
    return F.summary(U.monthStart(ym), U.monthEnd(ym)).receitas;
  }

  /** Pagamento mensal mínimo considerado no plano */
  function minPayment(d) {
    if (d.installment > 0) return d.installment;
    const r = (d.rate || 0) / 100;
    return Math.max(Math.round(d.balance * r) + Math.round(d.balance * 0.03), Math.min(d.balance, 5000));
  }

  function overview({ includeCards = true } = {}) {
    const ds = list(false); const cards = includeCards ? cardDebts() : [];
    const all = ds.concat(cards);
    const total = all.reduce((a, d) => a + (d.balance || 0), 0);
    const overdue = ds.reduce((a, d) => a + (d.status === 'atrasada' ? (d.overdue || d.balance || 0) : (d.overdue || 0)), 0);
    const monthly = ds.reduce((a, d) => a + (d.installment || 0), 0);
    const withRate = ds.filter((d) => d.rate > 0 && d.balance > 0);
    const wRate = withRate.length ? withRate.reduce((a, d) => a + d.rate * d.balance, 0) / withRate.reduce((a, d) => a + d.balance, 0) : 0;
    const income = avgIncome();
    const ratio = income ? monthly / income : null;
    const level = ratio === null ? 'sem_renda' : ratio <= 0.3 ? 'saudavel' : ratio <= 0.5 ? 'atencao' : 'critico';
    const byKind = {};
    all.forEach((d) => { byKind[d.kind] = (byKind[d.kind] || 0) + (d.balance || 0); });
    return { debts: ds, cards, all, total, overdue, monthly, wRate, income, ratio, level, count: all.length, byKind,
      lateCount: ds.filter((d) => d.status === 'atrasada').length };
  }

  /**
   * Simula a quitação. strategy: 'avalanche' (maiores juros primeiro), 'bolaneve' (menores saldos primeiro) ou 'minimo' (só as parcelas).
   * extra: valor mensal adicional (centavos). Retorna meses, juros totais e mês de quitação de cada dívida.
   */
  function simulate(debts, { strategy = 'avalanche', extra = 0, maxMonths = 600 } = {}) {
    const ds = debts.filter((d) => d.balance > 0).map((d) => ({ id: d.id, name: d.name, bal: d.balance, r: (d.rate || 0) / 100, min: minPayment(d), rate: d.rate || 0, paidAt: null, interest: 0 }));
    if (!ds.length) return { months: 0, interest: 0, total: 0, order: [], feasible: true, budget: 0 };
    const budget = ds.reduce((a, d) => a + d.min, 0) + (strategy === 'minimo' ? 0 : Math.max(0, extra));
    const prio = (a, b) => (strategy === 'bolaneve' ? a.bal - b.bal || b.rate - a.rate : b.rate - a.rate || a.bal - b.bal);
    let month = 0, interest = 0, paid = 0;
    while (ds.some((d) => d.bal > 0) && month < maxMonths) {
      month++;
      ds.forEach((d) => { if (d.bal > 0) { const j = Math.round(d.bal * d.r); d.bal += j; d.interest += j; interest += j; } });
      let avail = budget;
      ds.forEach((d) => { if (d.bal > 0) { const p = Math.min(d.bal, d.min, avail); d.bal -= p; avail -= p; paid += p; } });
      if (strategy !== 'minimo') {
        ds.filter((d) => d.bal > 0).sort(prio).forEach((d) => { if (avail <= 0) return; const p = Math.min(d.bal, avail); d.bal -= p; avail -= p; paid += p; });
      }
      ds.forEach((d) => { if (d.bal <= 0 && !d.paidAt) d.paidAt = month; });
    }
    const feasible = ds.every((d) => d.bal <= 0);
    return { months: feasible ? month : null, interest, total: paid, budget, feasible,
      order: ds.slice().sort((a, b) => (a.paidAt || 1e9) - (b.paidAt || 1e9)).map((d) => ({ id: d.id, name: d.name, month: d.paidAt, interest: d.interest, rate: d.rate, min: d.min })) };
  }

  const LOAN_KINDS = ['credito_pessoal', 'consignado', 'financiamento_veiculo', 'financiamento_imovel', 'estudantil', 'acordo', 'cartao_parcelado'];
  const isLoan = (d) => !!(d && LOAN_KINDS.includes(d.kind));
  const MAX_PARC = 420;

  function dateForYM(ym, day) {
    const [y, m] = ym.split('-').map(Number);
    const d = Math.min(Math.max(1, day | 0), U.daysInMonth(y, m));
    return `${ym}-${U.pad(d)}`;
  }

  /**
   * Calcula todas as parcelas (1..N) do contrato desde a data de contratação.
   * Quando há data de contratação, a 1ª parcela vence no mês seguinte à contratação
   * (no dia de vencimento informado, ou no mesmo dia da contratação).
   * Com paid_until_next ativo, as parcelas anteriores ao próximo vencimento (date < today)
   * ficam quitadas (efetivadas) e as demais ficam em aberto (pendentes).
   */
  function calcSchedule(debt, { today = U.today() } = {}) {
    if (!debt) return { items: [], total: 0, remaining: 0, paidCount: 0, firstDate: null, lastDate: null, nextDate: null, nextNumber: null, endDate: null };
    const totalInput = debt.total_installments > 0 ? Math.min(MAX_PARC, parseInt(debt.total_installments, 10)) : 0;
    const hasRem = debt.remaining !== null && debt.remaining !== undefined && debt.remaining !== '';
    const remInput = hasRem ? Math.max(0, Math.min(MAX_PARC, parseInt(debt.remaining, 10))) : null;
    const N = totalInput || (remInput || 0);
    if (N <= 0) return { items: [], total: 0, remaining: 0, paidCount: 0, firstDate: null, lastDate: null, nextDate: null, nextNumber: null, endDate: null };

    const hasContract = /^\d{4}-\d{2}-\d{2}$/.test(debt.contract_date || '');
    let firstYM, day;
    if (hasContract) {
      day = debt.due_day || +debt.contract_date.slice(8, 10);
      firstYM = U.addMonthYM(U.monthOf(debt.contract_date), 1);
    } else {
      day = debt.due_day || (debt.balance_date ? +debt.balance_date.slice(8, 10) : +today.slice(8, 10));
      const curYM = U.monthOf(today);
      const thisMonthDate = dateForYM(curYM, day);
      const nextYM = debt.status === 'atrasada' || thisMonthDate >= today ? curYM : U.addMonthYM(curYM, 1);
      const rem = remInput !== null ? Math.min(N, remInput) : N;
      const paidBefore = Math.max(0, N - rem);
      firstYM = U.addMonthYM(nextYM, -paidBefore);
    }

    const paidUntilNext = !!debt.paid_until_next;
    const isQuitada = debt.status === 'quitada';
    const fixedPaidCount = !isQuitada && !paidUntilNext && remInput !== null ? Math.max(0, N - Math.min(N, remInput)) : 0;

    const items = Array.from({ length: N }, (_, idx) => {
      const number = idx + 1;
      const date = dateForYM(U.addMonthYM(firstYM, idx), day);
      let status = 'pendente';
      if (isQuitada) status = 'efetivada';
      else if (paidUntilNext && date < today) status = 'efetivada';
      else if (!paidUntilNext && number <= fixedPaidCount) status = 'efetivada';
      return { number, total: N, date, status };
    });

    const openItems = items.filter((x) => x.status === 'pendente');
    const nextItem = openItems.find((x) => x.date >= today) || openItems[0] || null;
    const firstDate = items[0].date;
    const endDate = items[items.length - 1].date;
    return {
      items,
      total: N,
      remaining: openItems.length,
      paidCount: items.length - openItems.length,
      firstDate,
      lastDate: endDate,
      nextDate: nextItem ? nextItem.date : null,
      nextNumber: nextItem ? nextItem.number : null,
      endDate,
    };
  }

  /** Data prevista da última parcela do contrato */
  function endDate(debt, today = U.today()) {
    if (!debt) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(debt.contract_date || '') && debt.total_installments > 0) {
      const n = Math.min(MAX_PARC, parseInt(debt.total_installments, 10));
      const day = debt.due_day || +debt.contract_date.slice(8, 10);
      return dateForYM(U.addMonthYM(U.monthOf(debt.contract_date), n), day);
    }
    const all = installmentsOf(debt.id);
    if (all.length) return all[all.length - 1].date;
    if (debt.remaining > 0) return dateForYM(U.addMonthYM(U.monthOf(today), debt.remaining), debt.due_day || 1);
    return null;
  }

  const installmentsOf = (id) => F.txs().filter((t) => t.debt_id === id)
    .sort((a, b) => (a.debt_installment || 1e9) - (b.debt_installment || 1e9) || a.date.localeCompare(b.date));
  const payments = (id) => F.txs().filter((t) => t.debt_id === id).sort((a, b) => b.date.localeCompare(a.date));
  const paidPayments = (id) => F.txs().filter((t) => t.debt_id === id && t.status !== 'pendente')
    .sort((a, b) => (a.debt_installment || 0) - (b.debt_installment || 0) || a.date.localeCompare(b.date));
  const pendingInstallments = (id) => F.txs().filter((t) => t.debt_id === id && t.status === 'pendente')
    .sort((a, b) => a.date.localeCompare(b.date) || (a.debt_installment || 0) - (b.debt_installment || 0));

  /**
   * Gera ou atualiza em Despesas todas as parcelas (1..N) do empréstimo/financiamento desde a contratação.
   * Usa IDs determinísticos (debt:<id>:p<n>) para evitar duplicidade entre aparelhos sincronizados,
   * preserva pagamentos já realizados e, quando paid_until_next está ativo, quita parcelas anteriores ao próximo vencimento.
   */
  async function syncExpenses(debt, { today = U.today(), forceSettleUntilNext = false, preserveDeleted = false } = {}) {
    if (!debt || !debt.id) return { created: 0, updated: 0, removed: 0, total: 0, open: 0, paid: 0 };
    await ensureCategory();
    const allInclDeleted = Store.all('transactions', true).filter((t) => t.debt_id === debt.id && t.debt_installment > 0);
    const deletedIds = new Set(allInclDeleted.filter((t) => t._deleted).map((t) => t.id));
    const existingActive = allInclDeleted.filter((t) => !t._deleted);
    const byNum = new Map(existingActive.map((t) => [t.debt_installment, t]));
    const prevOpenTxs = existingActive.filter((t) => t.status === 'pendente');

    if (debt.sync_expenses === false || !(debt.installment > 0)) {
      const toRemove = prevOpenTxs.map((t) => t.id);
      if (toRemove.length) await Store.removeMany('transactions', toRemove);
      const paidLeft = existingActive.length - toRemove.length;
      return { created: 0, updated: 0, removed: toRemove.length, total: paidLeft, open: 0, paid: paidLeft };
    }

    const sched = calcSchedule(debt, { today });
    if (!sched.items.length) {
      const toRemove = prevOpenTxs.map((t) => t.id);
      if (toRemove.length) await Store.removeMany('transactions', toRemove);
      return { created: 0, updated: 0, removed: toRemove.length, total: 0, open: 0, paid: 0 };
    }

    const desiredNums = new Set();
    const toUpsert = [];
    let created = 0, updated = 0, settledExistingCount = 0, settledExistingSum = 0;

    for (const it of sched.items) {
      desiredNums.add(it.number);
      const id = `debt:${debt.id}:p${it.number}`;
      const cur = byNum.get(it.number);
      if (!cur && preserveDeleted && deletedIds.has(id)) continue;
      const description = it.total > 1 ? `${debt.name} (${it.number}/${it.total})` : debt.name;
      const accId = debt.account_id || null;

      if (cur && cur.status !== 'pendente') {
        if (cur.installments !== it.total || cur.installment !== it.number) {
          updated++;
          toUpsert.push({ ...cur, description, installment: it.number, installments: it.total });
        }
        continue;
      }

      if (cur) {
        let nextStatus = 'pendente';
        if (debt.status === 'quitada') nextStatus = 'efetivada';
        else if (forceSettleUntilNext && it.date < today) nextStatus = 'efetivada';
        else if (debt.paid_until_next && it.date < today && !cur.manual_open) nextStatus = 'efetivada';

        const expectedAmt = cur.partial_paid_total > 0 ? Math.max(1, debt.installment - cur.partial_paid_total) : debt.installment;
        if (nextStatus !== 'pendente') {
          settledExistingCount++;
          settledExistingSum += expectedAmt;
        }
        if (cur.id === id && cur.date === it.date && cur.amount === expectedAmt && cur.description === description
          && (cur.account_id || null) === accId && cur.category_id === CAT && cur.status === nextStatus
          && cur.installment === it.number && cur.installments === it.total) {
          continue;
        }
        updated++;
        const nextRec = {
          ...cur,
          id,
          type: 'despesa',
          account_id: accId,
          to_account_id: null,
          category_id: CAT,
          date: it.date,
          amount: expectedAmt,
          description,
          status: nextStatus,
          debt_id: debt.id,
          debt_installment: it.number,
          group_id: 'debt:' + debt.id,
          installment: it.number,
          installments: it.total,
          repeat: 'parcelas',
        };
        if (nextStatus !== 'pendente') delete nextRec.manual_open;
        toUpsert.push(nextRec);
        continue;
      }

      created++;
      const initStatus = (forceSettleUntilNext && it.date < today) ? 'efetivada' : it.status;
      toUpsert.push({
        id,
        type: 'despesa',
        account_id: accId,
        to_account_id: null,
        category_id: CAT,
        date: it.date,
        amount: debt.installment,
        description,
        status: initStatus,
        debt_id: debt.id,
        debt_installment: it.number,
        group_id: 'debt:' + debt.id,
        installment: it.number,
        installments: it.total,
        repeat: 'parcelas',
        ...(debt.sample ? { sample: true } : {}),
      });
    }

    const toRemove = [...byNum.entries()].filter(([num, t]) => !desiredNums.has(num) && t.status === 'pendente').map(([, t]) => t.id);
    if (toRemove.length) await Store.removeMany('transactions', toRemove);
    if (toUpsert.length) await Store.upsertMany('transactions', toUpsert);

    const finalOpen = pendingInstallments(debt.id).filter((t) => t.debt_installment > 0);
    const finalPaid = paidPayments(debt.id).filter((t) => t.debt_installment > 0);
    const nextRem = finalOpen.length;
    let nextBal = debt.balance || 0;
    let nextStatus = debt.status;
    let nextOverdue = debt.overdue || 0;

    if (settledExistingCount > 0 && prevOpenTxs.length > 0) {
      if (nextRem === 0) {
        nextBal = 0; nextStatus = 'quitada'; nextOverdue = 0;
      } else if (nextBal <= debt.installment * prevOpenTxs.length) {
        nextBal = Math.max(0, Math.round(nextBal * (nextRem / prevOpenTxs.length)));
      } else {
        nextBal = Math.max(0, nextBal - settledExistingSum);
      }
    }
    if (debt.paid_until_next || forceSettleUntilNext) {
      if (!finalOpen.some((t) => t.date < today)) {
        nextOverdue = 0;
        if (nextStatus === 'atrasada') nextStatus = nextRem === 0 ? 'quitada' : 'em_dia';
      }
    }
    if (nextRem === 0 && finalPaid.length > 0) {
      nextBal = 0; nextStatus = 'quitada'; nextOverdue = 0;
    } else if (nextRem > 0 && nextStatus === 'quitada') {
      nextStatus = 'em_dia';
    }
    if (nextRem !== debt.remaining || nextBal !== debt.balance || nextStatus !== debt.status || nextOverdue !== (debt.overdue || 0)) {
      await Store.upsert('debts', { ...debt, remaining: nextRem, balance: nextBal, status: nextStatus, overdue: nextOverdue });
    }
    return { created, updated, removed: toRemove.length, total: finalOpen.length + finalPaid.length, open: finalOpen.length, paid: finalPaid.length };
  }

  /** Ativa a opção de deixar a dívida quitada até o movimento da próxima parcela e quita as anteriores */
  async function settleUntilNext(debt, { today = U.today() } = {}) {
    if (!debt || !debt.id) return null;
    const saved = await Store.upsert('debts', { ...debt, paid_until_next: true, overdue: 0, status: debt.status === 'atrasada' ? 'em_dia' : debt.status });
    await syncExpenses(saved, { today, forceSettleUntilNext: true });
    return Store.get('debts', saved.id);
  }

  /** Alterna uma parcela específica entre paga (efetivada) e em aberto (pendente) */
  async function toggleInstallment(txId) {
    const t = Store.get('transactions', txId);
    if (!t) return null;
    const toPaid = t.status === 'pendente';
    const next = { ...t, status: toPaid ? 'efetivada' : 'pendente' };
    if (toPaid) delete next.manual_open; else next.manual_open = true;
    const saved = await Store.upsert('transactions', next);
    if (t.debt_id) await onTxStatusChange(t, saved);
    return saved;
  }

  /** Ao abrir o app, gera todas as parcelas desde a contratação e quita vencimentos já passados quando configurado */
  async function syncExistingLoans({ today = U.today() } = {}) {
    const allTxInclDeleted = Store.all('transactions', true);
    for (const d of Store.all('debts')) {
      if (d.sync_expenses === false) continue;
      if (!(d.installment > 0) || !(d.total_installments > 0 || d.remaining > 0)) continue;
      const myTxs = allTxInclDeleted.filter((t) => t.debt_id === d.id && t.debt_installment > 0);
      const activeTxs = myTxs.filter((t) => !t._deleted);
      const expectedTotal = d.total_installments > 0 ? parseInt(d.total_installments, 10) : 0;
      const needsBackfill = myTxs.length === 0 || (expectedTotal > 0 && myTxs.length < expectedTotal);
      const needsAutoSettle = !!d.paid_until_next && activeTxs.some((t) => t.status === 'pendente' && !t.manual_open && t.date < today);
      if (d.status === 'quitada' && !needsBackfill) continue;
      if (needsBackfill || needsAutoSettle) {
        await syncExpenses(d, { today, preserveDeleted: true });
      }
    }
  }

  /** Mantém o saldo e as parcelas restantes da dívida em dia quando uma parcela é paga/reaberta em Despesas */
  async function onTxStatusChange(beforeTx, afterTx) {
    if (!afterTx || !afterTx.debt_id || !beforeTx || beforeTx.status === afterTx.status) return null;
    const debt = Store.get('debts', afterTx.debt_id);
    if (!debt) return null;
    const hasSched = F.txs().some((t) => t.debt_id === debt.id && t.debt_installment > 0);
    const pend = pendingInstallments(debt.id).filter((t) => !hasSched || t.debt_installment > 0);
    if (beforeTx.status === 'pendente' && afterTx.status !== 'pendente') {
      if (afterTx.manual_open) { const clean = { ...afterTx }; delete clean.manual_open; await Store.upsert('transactions', clean); }
      const nextRem = hasSched ? pend.length : (debt.remaining > 0 ? debt.remaining - 1 : debt.remaining);
      const prevOpen = pend.length + 1;
      const finished = hasSched ? pend.length === 0 : false;
      let bal;
      if (finished) bal = 0;
      else if (hasSched && (debt.balance || 0) < (debt.installment || afterTx.amount) * prevOpen) bal = Math.max(0, Math.round((debt.balance || 0) * (pend.length / prevOpen)));
      else bal = Math.max(0, (debt.balance || 0) - afterTx.amount);
      const upd = { ...debt, balance: bal, balance_date: afterTx.date, remaining: nextRem };
      if (finished || (!hasSched && bal === 0)) upd.status = 'quitada';
      else if (upd.status === 'atrasada' && (debt.overdue || 0) <= afterTx.amount) { upd.status = 'em_dia'; upd.overdue = 0; }
      else if (debt.overdue) upd.overdue = Math.max(0, debt.overdue - afterTx.amount);
      return Store.upsert('debts', upd);
    }
    if (beforeTx.status !== 'pendente' && afterTx.status === 'pendente') {
      if (!afterTx.manual_open && afterTx.date < U.today()) await Store.upsert('transactions', { ...afterTx, manual_open: true });
      const nextRem = hasSched ? pend.length : ((debt.remaining || 0) + 1);
      const prevOpen = Math.max(0, pend.length - 1);
      let bal;
      if (hasSched && prevOpen > 0 && (debt.balance || 0) < (debt.installment || afterTx.amount) * prevOpen) bal = Math.round((debt.balance || 0) * (pend.length / prevOpen));
      else bal = (debt.balance || 0) + afterTx.amount;
      const upd = { ...debt, balance: bal, remaining: nextRem };
      if (upd.status === 'quitada') upd.status = 'em_dia';
      return Store.upsert('debts', upd);
    }
    return null;
  }

  /** Reduz o saldo devedor quando há baixa parcial de uma parcela sem quitar a parcela inteira */
  async function onPartialPay(tx, paidAmount, payDate) {
    if (!tx || !tx.debt_id || !(paidAmount > 0)) return null;
    const debt = Store.get('debts', tx.debt_id);
    if (!debt) return null;
    const bal = Math.max(0, (debt.balance || 0) - paidAmount);
    const upd = { ...debt, balance: bal, balance_date: payDate || U.today() };
    if (debt.overdue > 0) {
      upd.overdue = Math.max(0, debt.overdue - paidAmount);
      if (upd.overdue === 0 && upd.status === 'atrasada') upd.status = 'em_dia';
    }
    return Store.upsert('debts', upd);
  }

  /** Atualiza parcelas restantes caso parcelas pendentes sejam excluídas diretamente em Despesas */
  async function reconcileAfterTxRemove(debtId) {
    if (!debtId) return;
    const debt = Store.get('debts', debtId);
    if (!debt || debt.status === 'quitada') return;
    const sched = F.txs().filter((t) => t.debt_id === debtId && t.debt_installment > 0);
    const pend = sched.filter((t) => t.status === 'pendente');
    if (sched.length && debt.remaining !== pend.length) {
      await Store.upsert('debts', { ...debt, remaining: pend.length });
    }
  }

  /** Exclui a dívida e seus vencimentos pendentes em Despesas (pagamentos já efetuados são mantidos) */
  async function remove(debtId) {
    const pendIds = F.txs().filter((t) => t.debt_id === debtId && t.debt_installment > 0 && t.status === 'pendente').map((t) => t.id);
    if (pendIds.length) await Store.removeMany('transactions', pendIds);
    await Store.remove('debts', debtId);
  }

  /** Registra um pagamento: efetiva a próxima parcela em Despesas (ou cria a despesa) e abate do saldo devedor */
  async function pay(debt, { amount, principal, date, account_id, status = 'efetivada' }) {
    if (!(amount > 0)) throw new Error('Informe o valor pago.');
    if (!account_id) throw new Error('Escolha a conta de onde saiu o pagamento.');
    await ensureCategory();
    const nextPend = pendingInstallments(debt.id).find((t) => t.debt_installment > 0);
    if (nextPend) {
      const clean = { ...nextPend, account_id, date, amount, status, category_id: CAT };
      delete clean.manual_open;
      await Store.upsert('transactions', clean);
    } else {
      await Store.upsert('transactions', { id: U.uuid(), account_id, date, type: 'despesa', amount, category_id: CAT, description: 'Pagamento: ' + debt.name, status, debt_id: debt.id });
    }
    if (status === 'pendente') return debt;
    const remainingPend = pendingInstallments(debt.id).filter((t) => t.debt_installment > 0);
    const prevOpen = remainingPend.length + 1;
    const finished = !!nextPend && remainingPend.length === 0;
    let bal;
    if (finished) bal = 0;
    else if (principal !== undefined && principal !== null) bal = Math.max(0, (debt.balance || 0) - principal);
    else if (nextPend && (debt.balance || 0) < (debt.installment || amount) * prevOpen) bal = Math.max(0, Math.round((debt.balance || 0) * (remainingPend.length / prevOpen)));
    else bal = Math.max(0, (debt.balance || 0) - amount);
    const upd = { ...debt, balance: bal, balance_date: date };
    if (nextPend) upd.remaining = remainingPend.length;
    else if (debt.remaining > 0) upd.remaining = debt.remaining - 1;
    if (finished || (!nextPend && bal === 0)) upd.status = 'quitada';
    else if (upd.status === 'atrasada' && (debt.overdue || 0) <= amount) { upd.status = 'em_dia'; upd.overdue = 0; }
    else if (debt.overdue) upd.overdue = Math.max(0, debt.overdue - amount);
    return Store.upsert('debts', upd);
  }

  // ---------- leitura do relatório do Registrato (SCR) ----------
  const KIND_RULES = [
    [/cheque especial|conta garantida/, 'cheque_especial'],
    [/consignad/, 'consignado'],
    [/rotativo|cartao.*(atraso|vencid)/, 'cartao_rotativo'],
    [/cartao|fatura/, 'cartao_parcelado'],
    [/imobiliari|habitac|imovel|sfh|sfi/, 'financiamento_imovel'],
    [/veicul|automovel|aquisicao de bens/, 'financiamento_veiculo'],
    [/estudantil|fies/, 'estudantil'],
    [/renegocia|composicao de divida|acordo/, 'acordo'],
    [/emprestimo|credito pessoal|capital de giro|adiantamento|financiamento|desconto de|arrendamento|outros creditos|repasse/, 'credito_pessoal'],
  ];
  const MONEY = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g;
  const INST_RE = /(banco|caixa|bradesco|itau|santander|nubank|nu pagamentos|inter\b|c6|sicoob|sicredi|btg|original|pan\b|bmg|safra|mercado pago|picpay|neon|agibank|daycoval|votorantim|cooperativa|financeira|credito,? financiamento|s\.?\/?a\.?$|scfi|ltda|instituicao de pagamento|pagamentos s)/;

  function kindOf(text) { const n = U.norm(text); const r = KIND_RULES.find(([re]) => re.test(n)); return r ? r[1] : null; }

  /**
   * Lê as linhas de texto do PDF do Registrato e devolve as dívidas por instituição e modalidade.
   * É uma leitura aproximada: o usuário sempre revisa antes de salvar.
   */
  function parseSCR(lines) {
    const out = new Map(); let inst = '', sit = 'a_vencer', refDate = null;
    const clean = (s) => s.replace(/\s{2,}/g, ' ').trim();
    for (const raw of lines) {
      const line = clean(String(raw || '')); if (!line) continue;
      const n = U.norm(line);
      const dm = n.match(/(data[- ]base|referencia|mes)\D{0,20}(\d{2})\/(\d{4})/); if (dm && !refDate) refDate = `${dm[3]}-${dm[2]}`;
      // instituição
      const im = line.match(/^(?:institui[cç][aã]o(?: financeira)?|credor|IF)\s*[:\-–]\s*(.+)$/i);
      if (im) { inst = clean(im[1].replace(MONEY, '')); sit = 'a_vencer'; continue; }
      const money = line.match(MONEY) || [];
      if (!money.length && INST_RE.test(n) && line.length <= 90 && !kindOf(line)) { inst = line; sit = 'a_vencer'; continue; }
      // situação (blocos)
      if (/^(total )?(a vencer|em dia)\b/.test(n)) sit = 'a_vencer';
      else if (/^(total )?vencid/.test(n)) sit = 'vencido';
      else if (/^(total )?(prejuizo|baixad)/.test(n)) sit = 'prejuizo';
      else if (/^(total )?(limite|credito a liberar|coobriga|garantia)/.test(n)) sit = 'ignorar';
      if (/^total\b|^subtotal\b|responsabilidade total/.test(n)) continue;
      const kind = kindOf(line);
      if (!kind || !money.length) continue;
      let s = sit;
      if (/vencid|atraso/.test(n)) s = 'vencido'; else if (/prejuizo/.test(n)) s = 'prejuizo'; else if (/a vencer|em dia/.test(n)) s = 'a_vencer'; else if (/limite|a liberar|coobriga/.test(n)) s = 'ignorar';
      if (s === 'ignorar') continue;
      const v = U.parseMoney(money[money.length - 1]); if (!v || v <= 0) continue;
      const modal = clean(line.replace(MONEY, '').replace(/R\$/g, '')).replace(/[\s\-–|]+$/, '').slice(0, 120);
      const key = U.norm(inst || 'instituicao nao identificada') + '|' + kind;
      const cur = out.get(key) || { key, creditor: inst || 'Instituição não identificada', kind, modalidade: modal, a_vencer: 0, vencido: 0, prejuizo: 0 };
      cur[s] += v; out.set(key, cur);
    }
    return { refDate, items: [...out.values()].map((r) => ({ ...r, balance: r.a_vencer + r.vencido + r.prejuizo, overdue: r.vencido + r.prejuizo })) };
  }

  /** Grava itens revisados do Registrato: atualiza a dívida já importada da mesma instituição/modalidade */
  async function saveSCR(items, refDate) {
    const existing = Store.all('debts').filter((d) => d.source === 'registrato');
    const recs = items.map((it) => {
      const old = existing.find((d) => d.src_key === it.key);
      return { ...(old || { id: U.uuid(), rate: 0, installment: 0, color: '#be123c' }), name: it.name || `${KINDS[it.kind]} — ${it.creditor}`, creditor: it.creditor, kind: it.kind,
        balance: it.balance, overdue: it.overdue, status: it.overdue > 0 ? 'atrasada' : (old && old.status === 'negociando' ? 'negociando' : 'em_dia'),
        source: 'registrato', src_key: it.key, balance_date: refDate ? refDate + '-01' : U.today(), notes: (old && old.notes) || (it.modalidade ? 'SCR: ' + it.modalidade : '') };
    });
    if (recs.length) await Store.upsertMany('debts', recs);
    return recs.length;
  }

  return {
    KINDS, LOAN_KINDS, isLoan, STATUS, SOURCES, OFFICIAL, CAT, ensureCategory, list, cardDebts, overview, avgIncome, minPayment, simulate,
    dateForYM, calcSchedule, endDate, syncExpenses, settleUntilNext, toggleInstallment, syncExistingLoans, onTxStatusChange, onPartialPay, reconcileAfterTxRemove, remove,
    pay, installmentsOf, payments, paidPayments, pendingInstallments, parseSCR, saveSCR, kindOf,
  };
})();
if (typeof module !== 'undefined') module.exports = Debts;
