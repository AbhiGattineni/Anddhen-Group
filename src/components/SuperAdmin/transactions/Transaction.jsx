import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from 'react-query';
import { TransactionModal } from 'src/components/organisms/Modal/TransactionModal';
import { ManageSubsidiariesModal } from 'src/components/organisms/Modal/ManageSubsidiariesModal';
import ConfirmationDialog from 'src/components/organisms/Modal/ConfirmationDialog';
import { useUpdateData } from 'src/react-query/useFetchApis';
import { fetchData } from 'src/react-query/useApis';
import { listAllStatuses } from 'src/services/timesheet/teamStatus';
import { getPayoutRatesConfig } from 'src/services/timesheet/payoutRates';
import { computeEmployeeBalances } from 'src/services/transactions/payoutBalances';
import { generateTransactionPDF } from './TransactionPDFGenerator';
import BalancesToClear from './BalancesToClear';
import './Transaction.css';

const EMPTY_TRANSACTIONS = [];
const SYM = { INR: '₹', USD: '$' };

function fmtMoney(val, cur = 'INR') {
  const n = Number(val) || 0;
  const code = String(cur || 'INR').toUpperCase();
  const sym = SYM[code] || `${code} `;
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return n < 0 ? `−${sym}${abs}` : `${sym}${abs}`;
}

function fmtDateTime(raw) {
  if (!raw) return { day: '—', time: '' };
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return { day: String(raw).slice(0, 10), time: '' };
  return {
    day: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
  };
}

function partyInitials(name) {
  return (
    String(name || '?')
      .trim()
      .split(/\s+/)
      .map(w => w[0] || '')
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?'
  );
}

/**
 * Redesigned Transactions & Payouts workspace:
 *   - 4-card KPI strip (Net Balance, Inflow, Outflow, Balances to Clear)
 *   - Fluid, responsive 7-column Transactions ledger with inline search,
 *     subsidiary pills, credit/debit filter, Cozy/Compact density, PDF export,
 *     and edit/void actions
 *   - Balances to Clear section directly below (summary rows per person,
 *     slide-over Pending & Paid detail drawer, and one-click Pay Now clearing)
 */
export const Transaction = () => {
  const queryClient = useQueryClient();
  const balancesRef = useRef(null);

  // Filters & table state
  const [search, setSearch] = useState('');
  const [selectedSubsidiary, setSelectedSubsidiary] = useState('');
  const [selectedType, setSelectedType] = useState('');
  const [selectedPaymentType, setSelectedPaymentType] = useState('');
  const [selectedCurrency, setSelectedCurrency] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [density, setDensity] = useState('cozy'); // 'cozy' | 'compact'
  const [sortBy, setSortBy] = useState({ field: 'transaction_datetime', dir: 'desc' });
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(10);

  // Modals
  const [showModal, setShowModal] = useState(false);
  const [editTransaction, setEditTransaction] = useState(null);
  const [payPrefill, setPayPrefill] = useState(null);
  const [showSubsidiaryModal, setShowSubsidiaryModal] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [deleteTransactionId, setDeleteTransactionId] = useState(null);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  // Timesheet statuses & payout rates for Balances to Clear
  const [statuses, setStatuses] = useState([]);
  const [rateConfig, setRateConfig] = useState(null);
  const [balancesLoading, setBalancesLoading] = useState(true);
  const [balancesError, setBalancesError] = useState('');

  const { data, isLoading } = useQuery('transactions', () => fetchData('/transactions/'), {
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const transactions = Array.isArray(data) ? data : EMPTY_TRANSACTIONS;

  useEffect(() => {
    let alive = true;
    setBalancesLoading(true);
    setBalancesError('');
    Promise.all([listAllStatuses(), getPayoutRatesConfig().catch(() => null)])
      .then(([allStatuses, cfg]) => {
        if (!alive) return;
        setStatuses(allStatuses);
        setRateConfig(cfg);
      })
      .catch(err => {
        if (!alive) return;
        setBalancesError(
          err?.code === 'permission-denied'
            ? 'Timesheet read access is required to calculate automatic payout balances.'
            : err?.message || 'Could not load timesheet balances.'
        );
      })
      .finally(() => {
        if (alive) setBalancesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const { mutate: voidTransaction, isLoading: isDeleting } = useUpdateData(
    'transactions',
    `/transactions/${deleteTransactionId}/update/`
  );

  const handleConfirmVoid = useCallback(
    e => {
      if (e) e.preventDefault();
      voidTransaction(
        { deleted: true },
        {
          onSuccess: () => {
            setShowConfirmation(false);
            queryClient.invalidateQueries('transactions');
            setDeleteTransactionId(null);
          },
          onError: err => console.error('Void transaction failed:', err),
        }
      );
    },
    [voidTransaction, queryClient]
  );

  const { paymentTypes, subsidiaries, currencies } = useMemo(() => {
    const uniq = key => [...new Set(transactions.map(tx => tx && tx[key]).filter(Boolean))].sort();
    return {
      paymentTypes: uniq('payment_type'),
      subsidiaries: uniq('subsidiary'),
      currencies: uniq('currency'),
    };
  }, [transactions]);

  // Overall ledger KPIs across all active (non-voided) transactions
  const ledgerKpis = useMemo(() => {
    let credits = 0;
    let debits = 0;
    let creditCount = 0;
    let debitCount = 0;
    transactions.forEach(tx => {
      if (!tx || tx.deleted) return;
      if (tx.transaction_type === 'credit') {
        credits += parseFloat(tx.credited_amount || 0);
        creditCount += 1;
      } else if (tx.transaction_type === 'debit') {
        debits += parseFloat(tx.debited_amount || 0);
        debitCount += 1;
      }
    });
    return {
      credits,
      debits,
      net: credits - debits,
      creditCount,
      debitCount,
    };
  }, [transactions]);

  // Live all-time pending balance totals for KPI card
  const pendingKpis = useMemo(() => {
    const { totalsByCurrency } = computeEmployeeBalances({
      statuses,
      transactions,
      rateConfig,
    });
    const list = Object.values(totalsByCurrency);
    const totalPendingPeople = list.reduce((s, x) => s + x.pendingCount, 0);
    const inr = totalsByCurrency.INR?.balanceDue || 0;
    const usd = totalsByCurrency.USD?.balanceDue || 0;
    return { inr, usd, totalPendingPeople, currencies: list };
  }, [statuses, transactions, rateConfig]);

  // Filtered + sorted transactions
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const startTs = startDate ? new Date(`${startDate}T00:00:00`).getTime() : null;
    const endTs = endDate ? new Date(`${endDate}T23:59:59.999`).getTime() : null;

    const list = transactions.filter(tx => {
      if (!tx) return false;
      if (selectedSubsidiary && tx.subsidiary !== selectedSubsidiary) return false;
      if (selectedType && tx.transaction_type !== selectedType) return false;
      if (selectedPaymentType && tx.payment_type !== selectedPaymentType) return false;
      if (selectedCurrency && tx.currency !== selectedCurrency) return false;
      if (startTs || endTs) {
        const ts = new Date(tx.transaction_datetime).getTime();
        if (startTs && ts < startTs) return false;
        if (endTs && ts > endTs) return false;
      }
      if (q) {
        const hay =
          `${tx.sender_name || ''} ${tx.receiver_name || ''} ${tx.accountant_name || ''} ${
            tx.subsidiary || ''
          } ${tx.payment_type || ''} ${tx.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const getAmt = tx =>
      tx.transaction_type === 'credit'
        ? parseFloat(tx.credited_amount || 0)
        : -parseFloat(tx.debited_amount || 0);

    const dir = sortBy.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy.field === 'amount') return (getAmt(a) - getAmt(b)) * dir;
      if (sortBy.field === 'sender_name') {
        return String(a.sender_name || '').localeCompare(String(b.sender_name || '')) * dir;
      }
      if (sortBy.field === 'subsidiary') {
        return String(a.subsidiary || '').localeCompare(String(b.subsidiary || '')) * dir;
      }
      return (new Date(a.transaction_datetime) - new Date(b.transaction_datetime)) * dir;
    });
  }, [
    transactions,
    search,
    selectedSubsidiary,
    selectedType,
    selectedPaymentType,
    selectedCurrency,
    startDate,
    endDate,
    sortBy,
  ]);

  // Running balance per visible row (accumulated from oldest to newest)
  const runningBalances = useMemo(() => {
    const out = new Array(filteredRows.length).fill(0);
    let acc = 0;
    if (sortBy.field === 'transaction_datetime' && sortBy.dir === 'asc') {
      for (let i = 0; i < filteredRows.length; i += 1) {
        const tx = filteredRows[i];
        if (!tx.deleted) {
          acc +=
            tx.transaction_type === 'credit'
              ? parseFloat(tx.credited_amount || 0)
              : -parseFloat(tx.debited_amount || 0);
        }
        out[i] = acc;
      }
    } else {
      for (let i = filteredRows.length - 1; i >= 0; i -= 1) {
        const tx = filteredRows[i];
        if (!tx.deleted) {
          acc +=
            tx.transaction_type === 'credit'
              ? parseFloat(tx.credited_amount || 0)
              : -parseFloat(tx.debited_amount || 0);
        }
        out[i] = acc;
      }
    }
    return out;
  }, [filteredRows, sortBy]);

  // Clamp pageIndex whenever filters shrink results
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePageIndex = Math.min(pageIndex, pageCount - 1);
  const pageStart = safePageIndex * pageSize;
  const pageRows = filteredRows.slice(pageStart, pageStart + pageSize);

  const toggleSort = field => {
    setSortBy(prev =>
      prev.field === field
        ? { field, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
        : { field, dir: 'desc' }
    );
  };

  const sortArrow = field => {
    if (sortBy.field !== field) return null;
    return <span className="ms-1">{sortBy.dir === 'desc' ? '↓' : '↑'}</span>;
  };

  const hasActiveFilters = Boolean(
    search ||
    selectedSubsidiary ||
    selectedType ||
    selectedPaymentType ||
    selectedCurrency ||
    startDate ||
    endDate
  );

  const resetFilters = () => {
    setSearch('');
    setSelectedSubsidiary('');
    setSelectedType('');
    setSelectedPaymentType('');
    setSelectedCurrency('');
    setStartDate('');
    setEndDate('');
    setPageIndex(0);
  };

  const handleExportPDF = async () => {
    setIsGeneratingPDF(true);
    try {
      const exportRows = filteredRows.filter(tx => !tx.deleted);
      if (!exportRows.length) return;
      await generateTransactionPDF(exportRows, {
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
        selectedName: search,
        selectedColumn: 'sender_name',
        selectedPaymentType,
        selectedSubsidiary,
        selectedCurrency,
      });
    } catch (error) {
      console.error('Error generating PDF:', error);
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const openAddModal = () => {
    setEditTransaction(null);
    setPayPrefill(null);
    setShowModal(true);
  };

  const openEditModal = tx => {
    setPayPrefill(null);
    setEditTransaction(tx);
    setShowModal(true);
  };

  const handlePayNow = prefill => {
    setEditTransaction(null);
    setPayPrefill(prefill);
    setShowModal(true);
  };

  return (
    <div className="tx-wrap">
      {/* Header */}
      <header className="tx-header">
        <div className="tx-header-left">
          <span className="tx-header-icon">
            <i className="bi bi-cash-coin" />
          </span>
          <div>
            <h1 className="tx-title">Transactions &amp; Payouts</h1>
            <p className="tx-subtitle">
              Track company credits &amp; debits and clear part-timer balances calculated from
              Timesheets.
            </p>
          </div>
        </div>
        <div className="tx-header-actions">
          <button
            type="button"
            className="tx-btn tx-btn-ghost"
            onClick={() => setShowSubsidiaryModal(true)}
          >
            <i className="bi bi-diagram-3" />
            Manage Subsidiaries
          </button>
          <button
            type="button"
            className="tx-btn tx-btn-ghost"
            onClick={handleExportPDF}
            disabled={isGeneratingPDF || isLoading || filteredRows.length === 0}
          >
            <i className="bi bi-file-earmark-pdf" />
            {isGeneratingPDF ? 'Exporting…' : 'Export PDF'}
          </button>
          <button
            type="button"
            className="tx-btn tx-btn-primary"
            onClick={openAddModal}
            disabled={isLoading}
          >
            <i className="bi bi-plus-lg" />
            Add Transaction
          </button>
        </div>
      </header>

      {/* 4-Card KPI Strip */}
      <section className="tx-kpi-grid" aria-label="Financial overview">
        <div className="tx-kpi-card">
          <div className="tx-kpi-label">Net Balance</div>
          <div className={`tx-kpi-value tabular-nums ${ledgerKpis.net >= 0 ? 'pos' : 'neg'}`}>
            {fmtMoney(ledgerKpis.net, selectedCurrency || 'INR')}
          </div>
          <div className="tx-kpi-sub">Active credits minus debits</div>
        </div>

        <div className="tx-kpi-card">
          <div className="tx-kpi-label">Total Inflow</div>
          <div className="tx-kpi-value tabular-nums">
            {fmtMoney(ledgerKpis.credits, selectedCurrency || 'INR')}
          </div>
          <div className="tx-kpi-sub">
            {ledgerKpis.creditCount} credit{ledgerKpis.creditCount === 1 ? '' : 's'}
          </div>
        </div>

        <div className="tx-kpi-card">
          <div className="tx-kpi-label">Total Outflow</div>
          <div className="tx-kpi-value tabular-nums">
            {fmtMoney(ledgerKpis.debits, selectedCurrency || 'INR')}
          </div>
          <div className="tx-kpi-sub">
            {ledgerKpis.debitCount} debit{ledgerKpis.debitCount === 1 ? '' : 's'}
          </div>
        </div>

        <button
          type="button"
          className="tx-kpi-card highlight"
          onClick={() =>
            balancesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        >
          <div className="tx-kpi-label">Balances to Clear</div>
          <div className="tx-kpi-value tabular-nums">
            {balancesLoading
              ? '…'
              : pendingKpis.inr > 0 || pendingKpis.usd === 0
                ? fmtMoney(pendingKpis.inr, 'INR')
                : fmtMoney(pendingKpis.usd, 'USD')}
          </div>
          <div className="tx-kpi-sub">
            {balancesLoading
              ? 'Loading timesheets…'
              : pendingKpis.totalPendingPeople === 0
                ? 'All balances cleared'
                : `${pendingKpis.totalPendingPeople} ${
                    pendingKpis.totalPendingPeople === 1 ? 'person' : 'people'
                  } pending${
                    pendingKpis.inr > 0 && pendingKpis.usd > 0
                      ? ` · + ${fmtMoney(pendingKpis.usd, 'USD')}`
                      : ' · View below ↓'
                  }`}
          </div>
        </button>
      </section>

      {/* Redesigned Fluid Transactions Table */}
      <section className="tx-card" aria-label="Transactions ledger">
        <div className="tx-toolbar">
          <div className="tx-toolbar-left">
            <div className="tx-search">
              <i className="bi bi-search" />
              <input
                type="search"
                className="form-control form-control-sm"
                placeholder="Search sender, receiver, note…"
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  setPageIndex(0);
                }}
                aria-label="Search transactions"
              />
            </div>

            <div className="tx-pills" role="group" aria-label="Subsidiary quick filter">
              <button
                type="button"
                className={`tx-pill ${selectedSubsidiary === '' ? 'active' : ''}`}
                onClick={() => {
                  setSelectedSubsidiary('');
                  setPageIndex(0);
                }}
              >
                All
              </button>
              {subsidiaries.map(sub => (
                <button
                  key={sub}
                  type="button"
                  className={`tx-pill ${selectedSubsidiary === sub ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedSubsidiary(selectedSubsidiary === sub ? '' : sub);
                    setPageIndex(0);
                  }}
                >
                  {sub}
                </button>
              ))}
            </div>
          </div>

          <div className="tx-toolbar-right">
            <select
              className="form-select form-select-sm tx-select"
              value={selectedType}
              onChange={e => {
                setSelectedType(e.target.value);
                setPageIndex(0);
              }}
              aria-label="Transaction type"
            >
              <option value="">All types</option>
              <option value="credit">Credits only</option>
              <option value="debit">Debits only</option>
            </select>

            <div className="tx-seg" role="group" aria-label="Table row density">
              <button
                type="button"
                className={`tx-seg-btn ${density === 'cozy' ? 'active' : ''}`}
                onClick={() => setDensity('cozy')}
              >
                Cozy
              </button>
              <button
                type="button"
                className={`tx-seg-btn ${density === 'compact' ? 'active' : ''}`}
                onClick={() => setDensity('compact')}
              >
                Compact
              </button>
            </div>

            <button
              type="button"
              className={`tx-btn tx-btn-ghost btn-xs ${showMoreFilters ? 'active' : ''}`}
              onClick={() => setShowMoreFilters(v => !v)}
            >
              <i className="bi bi-funnel" />
              Filters
            </button>
          </div>
        </div>

        {showMoreFilters && (
          <div className="tx-subfilters">
            <label className="tx-inline-field">
              From Date
              <input
                type="date"
                className="form-control form-control-sm"
                value={startDate}
                onChange={e => {
                  setStartDate(e.target.value);
                  setPageIndex(0);
                }}
              />
            </label>
            <label className="tx-inline-field">
              To Date
              <input
                type="date"
                className="form-control form-control-sm"
                value={endDate}
                onChange={e => {
                  setEndDate(e.target.value);
                  setPageIndex(0);
                }}
              />
            </label>
            <label className="tx-inline-field">
              Payment Mode
              <select
                className="form-select form-select-sm"
                value={selectedPaymentType}
                onChange={e => {
                  setSelectedPaymentType(e.target.value);
                  setPageIndex(0);
                }}
              >
                <option value="">All modes</option>
                {paymentTypes.map(pt => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>
            </label>
            <label className="tx-inline-field">
              Currency
              <select
                className="form-select form-select-sm"
                value={selectedCurrency}
                onChange={e => {
                  setSelectedCurrency(e.target.value);
                  setPageIndex(0);
                }}
              >
                <option value="">All currencies</option>
                {currencies.map(cur => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </select>
            </label>
            {hasActiveFilters && (
              <button type="button" className="tx-btn tx-btn-ghost btn-xs" onClick={resetFilters}>
                Reset All
              </button>
            )}
          </div>
        )}

        <div className="table-responsive">
          <table
            className={`table align-middle mb-0 tx-table ${density === 'compact' ? 'compact' : ''}`}
          >
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('transaction_datetime')}>
                  Date{sortArrow('transaction_datetime')}
                </th>
                <th className="sortable" onClick={() => toggleSort('sender_name')}>
                  Parties (Sender → Receiver){sortArrow('sender_name')}
                </th>
                <th className="sortable" onClick={() => toggleSort('subsidiary')}>
                  Subsidiary &amp; Mode{sortArrow('subsidiary')}
                </th>
                <th>Notes</th>
                <th className="text-end sortable" onClick={() => toggleSort('amount')}>
                  Amount{sortArrow('amount')}
                </th>
                <th className="text-end">Running Bal</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="text-center text-muted py-5">
                    Loading transactions…
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center text-muted py-5">
                    No transactions match the current filters.
                  </td>
                </tr>
              ) : (
                pageRows.map((tx, idx) => {
                  const globalIdx = pageStart + idx;
                  const dt = fmtDateTime(tx.transaction_datetime);
                  const isCredit = tx.transaction_type === 'credit';
                  const amount = isCredit ? tx.credited_amount : tx.debited_amount;
                  const cur = tx.currency || 'INR';
                  const primaryParty = isCredit ? tx.sender_name : tx.receiver_name;

                  return (
                    <tr key={tx.id || globalIdx} className={tx.deleted ? 'voided' : ''}>
                      <td className="text-nowrap">
                        <div className="fw-medium">{dt.day}</div>
                        <div className="tx-meta">
                          {dt.time}
                          {tx.accountant_name ? ` · ${tx.accountant_name}` : ''}
                        </div>
                      </td>
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <span className="tx-avatar">{partyInitials(primaryParty)}</span>
                          <div className="min-w-0">
                            <div className="fw-semibold text-truncate" style={{ maxWidth: 280 }}>
                              {tx.sender_name || '—'}{' '}
                              <span className="text-muted fw-normal">→</span>{' '}
                              {tx.receiver_name || '—'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="text-nowrap">
                        {tx.subsidiary && (
                          <span className="tx-chip accent me-1">{tx.subsidiary}</span>
                        )}
                        <span className="tx-meta">{tx.payment_type || '—'}</span>
                      </td>
                      <td>
                        <div className="tx-note" title={tx.description || ''}>
                          {tx.description || '—'}
                        </div>
                      </td>
                      <td className="text-end text-nowrap tabular-nums">
                        <span className={`tx-amount-pill ${isCredit ? 'credit' : 'debit'}`}>
                          {isCredit ? '+' : '−'}
                          {fmtMoney(amount, cur)}
                        </span>
                      </td>
                      <td className="text-end text-nowrap tabular-nums fw-semibold">
                        {tx.deleted ? '—' : fmtMoney(runningBalances[globalIdx], cur)}
                      </td>
                      <td className="text-end text-nowrap">
                        {tx.deleted ? (
                          <span className="tx-meta">Voided</span>
                        ) : (
                          <div className="d-inline-flex gap-1">
                            <button
                              type="button"
                              className="tx-icon-btn"
                              onClick={() => openEditModal(tx)}
                              title="Edit transaction"
                              aria-label="Edit transaction"
                            >
                              <i className="bi bi-pencil" />
                            </button>
                            <button
                              type="button"
                              className="tx-icon-btn danger"
                              onClick={() => {
                                setDeleteTransactionId(tx.id);
                                setShowConfirmation(true);
                              }}
                              title="Void transaction"
                              aria-label="Void transaction"
                            >
                              <i className="bi bi-trash" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="tx-footer">
          <span>
            Showing <strong>{pageRows.length}</strong> of <strong>{filteredRows.length}</strong>{' '}
            transactions
          </span>

          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="tx-btn tx-btn-ghost btn-xs"
              disabled={safePageIndex === 0}
              onClick={() => setPageIndex(p => Math.max(0, p - 1))}
            >
              Prev
            </button>
            <span>
              Page <strong>{safePageIndex + 1}</strong> of <strong>{pageCount}</strong>
            </span>
            <button
              type="button"
              className="tx-btn tx-btn-ghost btn-xs"
              disabled={safePageIndex >= pageCount - 1}
              onClick={() => setPageIndex(p => Math.min(pageCount - 1, p + 1))}
            >
              Next
            </button>
            <select
              className="form-select form-select-sm"
              style={{ width: 'auto' }}
              value={pageSize}
              onChange={e => {
                setPageSize(Number(e.target.value));
                setPageIndex(0);
              }}
              aria-label="Rows per page"
            >
              {[10, 20, 30, 50].map(size => (
                <option key={size} value={size}>
                  {size} rows
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Balances to Clear (Directly After Transactions Table) */}
      <div ref={balancesRef}>
        <BalancesToClear
          statuses={statuses}
          transactions={transactions}
          rateConfig={rateConfig}
          loading={balancesLoading}
          error={balancesError}
          onPayNow={handlePayNow}
        />
      </div>

      {showModal && (
        <TransactionModal
          editTransaction={editTransaction}
          setEditTransaction={setEditTransaction}
          prefill={payPrefill}
          setPrefill={setPayPrefill}
          showModal={showModal}
          setShowModal={setShowModal}
        />
      )}

      <ManageSubsidiariesModal
        show={showSubsidiaryModal}
        onHide={() => setShowSubsidiaryModal(false)}
      />

      {showConfirmation && (
        <ConfirmationDialog
          title="Void Transaction"
          show={showConfirmation}
          isLoading={isDeleting}
          message="Are you sure you want to void this transaction? It will stay visible in the table, struck through, and will no longer count toward any balance."
          onConfirm={handleConfirmVoid}
          onCancel={() => setShowConfirmation(false)}
        />
      )}
    </div>
  );
};
