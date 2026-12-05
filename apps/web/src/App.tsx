import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { WakeGate } from './components/WakeGate.js';
import { RiderPage } from './routes/RiderPage.js';
import { LabPage } from './routes/LabPage.js';
import { RecordPage } from './routes/RecordPage.js';
import { AboutPage } from './routes/AboutPage.js';

const tabs = [
  { to: '/', label: 'Rider', end: true },
  { to: '/lab', label: 'Lab' },
  { to: '/record', label: 'Record' },
  { to: '/about', label: 'About' },
];

export function App() {
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-full flex-col bg-ink font-sans text-paper">
      <header className="flex items-center gap-4 border-b border-ink-600 px-4 py-2">
        <span className="font-display text-lg font-bold tracking-tight">Tunnelvision</span>
        <nav className="flex gap-1 text-sm">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                `flex min-h-11 items-center rounded-full px-3 ${isActive ? 'bg-ink-600 text-paper' : 'text-paper/70 hover:text-paper'}`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="flex-1 p-4">
        <WakeGate skip={pathname === '/about'}>
          <Routes>
            <Route path="/" element={<RiderPage />} />
            <Route path="/lab" element={<LabPage />} />
            <Route path="/record" element={<RecordPage />} />
            <Route path="/about" element={<AboutPage />} />
          </Routes>
        </WakeGate>
      </main>
    </div>
  );
}
