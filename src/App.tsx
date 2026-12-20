import { useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import AppShell from './components/AppShell';
import { Loader } from './components/Loader';
import { loadTenant, reloadTenant, type Tenant } from './lib/tenant';
import Callback from './pages/Callback';
import Dashboard from './pages/Dashboard';
import Forge from './pages/Forge';
import Landing from './pages/Landing';
import Login from './pages/Login';
import MyWebsites from './pages/sites/MyWebsites';
import SiteWizard from './pages/sites/SiteWizard';
import PreviewSite from './pages/sites/PreviewSite';
import Fees from './pages/Fees';
import TraderApp from './trader/TraderApp';
import SiteLanding from './trader/SiteLanding';
import Network from './pages/Network';
import Billing from './pages/Billing';
import Commissions from './pages/Commissions';
import XmlBots from './pages/XmlBots';
import Support from './pages/Support';
import Announcements from './pages/Announcements';
import Settings from './pages/Settings';

/**
 * One build, two apps:
 * - mwasya.site            → operator studio
 * - <sub>.mwasya.site      → that operator's trader site
 */
export default function App() {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  useEffect(() => { loadTenant().then(setTenant); }, []);
  // A held site (owner suspended / unpaid) keeps loading. Check again every 30 s so it opens by itself once reactivated.
  // EDIT HERE: how often a held site checks whether it has been reactivated.
  useEffect(() => {
    if (tenant?.kind !== 'held') return;
    const t = setInterval(() => { reloadTenant().then((n) => { if (n.kind !== 'held') setTenant(n); }).catch(() => undefined); }, 30_000);
    return () => clearInterval(t);
  }, [tenant?.kind]);

  // Only mwasya.site itself shows the Mwasya "M"; mentor sites load with a plain ring.
  const onPlatform = /^(www\.)?mwasya\.site$/.test(window.location.hostname);
  if (!tenant || tenant.kind === 'held') return <Loader label="Loading" mark={onPlatform ? undefined : ''} />;

  // Own-domain-only client reached on its old .mwasya.site address: go to its own domain (same page).
  if (tenant.kind === 'unknown' && tenant.redirect) {
    window.location.replace(tenant.redirect + window.location.pathname + window.location.search);
    return <Loader label="Loading" mark="" />;
  }
  if (tenant.kind === 'unknown') {
    return (
      <main className="login-bg">
        <div className="login-card" style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 24, fontWeight: 700 }}>No site here yet</h1>
          <p className="muted">There is no live trading site at this address.</p>
          {window.location.hostname.endsWith('mwasya.site') && <a className="btn btn-primary" href="https://mwasya.site">Go to Mwasya</a>}
        </div>
      </main>
    );
  }

  // A mentor's own domain opened on www.: go to the plain domain first. Deriv only accepts the exact callback the mentor
  // saved (https://theirdomain.com/callback); a login started on www. would come back to www.…/callback and be refused,
  // even with DNS connected. Vercel's www → domain redirect is best effort, so the site makes sure itself.
  // EDIT HERE: remove this if a mentor saves the www. callback on Deriv instead.
  if (tenant.kind === 'site' && window.location.hostname.startsWith('www.') && !window.location.hostname.endsWith('.mwasya.site')) {
    window.location.replace(`https://${window.location.hostname.slice(4)}${window.location.pathname}${window.location.search}${window.location.hash}`);
    return <Loader label="Loading" mark="" />;
  }

  if (tenant.kind === 'site') {
    document.title = `${tenant.site.name} · Trading bots`;
    return (
      <Routes>
        <Route path="/" element={<SiteLanding site={tenant.site} />} />
        <Route path="/callback" element={<Callback site={tenant.site} />} />
        <Route path="/app/*" element={<TraderApp site={tenant.site} bots={tenant.bots} xmlBots={tenant.xmlBots ?? []} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  return (
    <Routes>
      <Route path="/" element={<Login />} />
      <Route path="/about" element={<Landing />} />
      <Route path="/callback" element={<Callback />} />
      <Route path="/preview/:id/*" element={<PreviewSite />} />
      {/* Logged-in area: sidebar + auth guard */}
      <Route element={<AppShell />}>
        <Route path="/app" element={<Dashboard />} />
        <Route path="/forge" element={<Forge />} />
        <Route path="/sites" element={<MyWebsites />} />
        <Route path="/sites/new" element={<SiteWizard />} />
        <Route path="/sites/:id" element={<SiteWizard />} />
        <Route path="/setup" element={<Navigate to="/sites" replace />} />
        <Route path="/network" element={<Network />} />
        <Route path="/billing" element={<Billing />} />
        <Route path="/fees" element={<Fees />} />
        <Route path="/commissions" element={<Commissions />} />
        <Route path="/xml-bots" element={<XmlBots />} />
        <Route path="/support" element={<Support />} />
        <Route path="/announcements" element={<Announcements />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
