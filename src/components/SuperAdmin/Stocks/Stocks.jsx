import React, { useEffect, useState, useCallback } from 'react';
import { ensureDefaultParameters, listParameters, listCompanies } from 'src/services/stocks/stocks';
import CompanyAnalysis from './CompanyAnalysis';
import ParameterManager from './ParameterManager';
import SectorDashboard from './SectorDashboard';
import TradeJournal from './TradeJournal';
import PerformanceTable from './PerformanceTable';
import './Stocks.css';

const TABS = [
  { id: 'journal', label: 'Trade Journal', icon: 'bi-journal-text' },
  { id: 'performance', label: 'Performance', icon: 'bi-graph-up' },
  { id: 'sectors', label: 'Sectors', icon: 'bi-grid-3x3-gap' },
  { id: 'params', label: 'Parameters', icon: 'bi-sliders' },
];

const Stocks = () => {
  const [tab, setTab] = useState('journal');
  // Company Analysis opens as a pop-up from a Performance or Sectors row.
  const [companyTarget, setCompanyTarget] = useState(null);
  const [parameters, setParameters] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const refreshParameters = useCallback(async () => {
    setParameters(await listParameters());
  }, []);
  const refreshCompanies = useCallback(async () => {
    setCompanies(await listCompanies());
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setError(null);
      try {
        await ensureDefaultParameters();
        await Promise.all([refreshParameters(), refreshCompanies()]);
      } catch (e) {
        setError(
          'Could not load stock data from Firestore. Make sure you are signed in as an admin and Firestore is enabled. ' +
            (e.message || '')
        );
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshParameters, refreshCompanies]);

  return (
    <div className="stk-wrap container-fluid px-3 px-md-4">
      <header className="stk-header">
        <span className="stk-header-icon">
          <i className="bi bi-bar-chart-line" />
        </span>
        <div className="flex-grow-1">
          <h1 className="stk-title">Stocks</h1>
          <p className="stk-subtitle">
            Log trades, track live prices and score companies on your own parameters.
          </p>
        </div>
        {!loading && (
          <div className="stk-kpis">
            <span className="stk-kpi">
              <strong>{companies.length}</strong> companies
            </span>
            <span className="stk-kpi">
              <strong>{parameters.length}</strong> parameters
            </span>
          </div>
        )}
      </header>

      <nav className="stk-tabs" role="tablist">
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`stk-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            <i className={`bi ${t.icon}`} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {error && tab !== 'journal' && <div className="alert alert-warning">{error}</div>}

      {/* The journal has its own data and access rules; it never waits on the
          fundamentals data below. */}
      {tab === 'journal' ? (
        <TradeJournal />
      ) : loading ? (
        <div className="stk-card text-muted">Loading…</div>
      ) : (
        <>
          {tab === 'performance' && (
            <PerformanceTable companies={companies} onOpenCompany={setCompanyTarget} />
          )}
          {tab === 'sectors' && (
            <SectorDashboard
              companies={companies}
              parameters={parameters}
              onCompaniesChange={refreshCompanies}
              onOpenCompany={setCompanyTarget}
            />
          )}
          {tab === 'params' && (
            <ParameterManager parameters={parameters} onChange={refreshParameters} />
          )}
        </>
      )}
      <CompanyAnalysis
        target={companyTarget}
        onHide={() => setCompanyTarget(null)}
        companies={companies}
        onCompaniesChange={refreshCompanies}
      />
    </div>
  );
};

export default Stocks;
