import React, { useEffect, useState, useCallback } from 'react';
import PropTypes from 'prop-types';
import { useRole } from 'src/services/roles/RoleContext';
import { useLivePrices } from 'src/services/stocks/livePrices';
import LtpBar from './LtpBar';
import { ensureDefaultParameters, listParameters, listCompanies } from 'src/services/stocks/stocks';
import CompanyAnalysis from './CompanyAnalysis';
import ParameterManager from './ParameterManager';
import SectorDashboard from './SectorDashboard';
import PerformanceTable from './PerformanceTable';
import './Stocks.css';

const TABS = [
  { id: 'performance', label: 'Performance', icon: 'bi-graph-up' },
  { id: 'sectors', label: 'Sectors', icon: 'bi-grid-3x3-gap' },
  { id: 'params', label: 'Parameters', icon: 'bi-sliders' },
];

/**
 * Stocks: Performance (all stocks / my investments, where trades are logged)
 * and Sectors, with Company Analysis as a pop-up. Used in the dashboard and on the public /ati/stocks page; anyone can
 * read, signed-in users post trades and logs, and only admins edit companies,
 * sectors and Parameters.
 */
const Stocks = ({ isPublic = false }) => {
  const role = useRole();
  const canEdit = !!role && !role.loading && role.isAtLeast('admin');
  const tabs = TABS.filter(t => t.id !== 'params' || canEdit);
  const [tab, setTab] = useState('performance');
  // One LTP strip in the header, shared by every tab.
  const live = useLivePrices();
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
        if (canEdit) await ensureDefaultParameters();
        await Promise.all([refreshParameters(), refreshCompanies()]);
      } catch (e) {
        setError(`Could not load stock data right now. ${e.message || ''}`);
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshParameters, refreshCompanies, canEdit]);

  return (
    <div className={`stk-wrap ${isPublic ? 'stk-public' : 'container-fluid px-3 px-md-4'}`}>
      <header className="stk-header">
        <span className="stk-header-icon">
          <i className="bi bi-bar-chart-line" />
        </span>
        <div className="flex-grow-1">
          <h1 className="stk-title">Stocks</h1>
          <p className="stk-subtitle">
            {isPublic
              ? 'Real trades and the reasoning behind them, live prices, performance and sector views. Traders appear only by alias.'
              : 'Log trades, track live prices and score companies on your own parameters.'}
          </p>
          <LtpBar live={live} canRefresh />
        </div>
        {!loading && (
          <div className="stk-kpis">
            <span className="stk-kpi">
              <strong>{companies.length}</strong> companies
            </span>
            {canEdit && (
              <span className="stk-kpi">
                <strong>{parameters.length}</strong> parameters
              </span>
            )}
          </div>
        )}
      </header>

      <nav className="stk-tabs" role="tablist">
        {tabs.map(t => (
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

      {error && <div className="alert alert-warning">{error}</div>}

      {loading ? (
        <div className="stk-card text-muted">Loading…</div>
      ) : (
        <>
          {tab === 'performance' && (
            <PerformanceTable
              companies={companies}
              parameters={parameters}
              onOpenCompany={setCompanyTarget}
              canEdit={canEdit}
            />
          )}
          {tab === 'sectors' && (
            <SectorDashboard
              companies={companies}
              parameters={parameters}
              onCompaniesChange={refreshCompanies}
              onOpenCompany={setCompanyTarget}
              canEdit={canEdit}
            />
          )}
          {tab === 'params' && canEdit && (
            <ParameterManager parameters={parameters} onChange={refreshParameters} />
          )}
        </>
      )}
      <CompanyAnalysis
        target={companyTarget}
        onHide={() => setCompanyTarget(null)}
        companies={companies}
        parameters={parameters}
        onCompaniesChange={refreshCompanies}
        canEdit={canEdit}
      />
    </div>
  );
};

Stocks.propTypes = {
  isPublic: PropTypes.bool,
};

export default Stocks;
