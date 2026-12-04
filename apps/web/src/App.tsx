import { NavLink, Route, Routes } from 'react-router-dom';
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
  return (
    <div className="flex min-h-full flex-col bg-slate-900 text-slate-100">
      <header className="flex items-center gap-4 border-b border-slate-700 px-4 py-3">
        <span className="font-semibold tracking-tight">Tunnelvision</span>
        <nav className="flex gap-1 text-sm">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                `rounded px-2 py-1 ${isActive ? 'bg-slate-700 text-white' : 'text-slate-300 hover:text-white'}`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="flex-1 p-4">
        <Routes>
          <Route path="/" element={<RiderPage />} />
          <Route path="/lab" element={<LabPage />} />
          <Route path="/record" element={<RecordPage />} />
          <Route path="/about" element={<AboutPage />} />
        </Routes>
      </main>
    </div>
  );
}
