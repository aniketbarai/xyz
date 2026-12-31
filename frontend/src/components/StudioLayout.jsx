import { NavLink, useNavigate } from 'react-router-dom';
import { LayoutDashboard, Users, ContactRound, HardDrive, LogOut, Camera, Menu } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext.jsx';

const links = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/clients', label: 'Clients', icon: Users },
  { to: '/leads', label: 'Leads', icon: ContactRound },
  { to: '/settings/google-drive', label: 'Google Drive Settings', icon: HardDrive },
];

export default function StudioLayout({ title, subtitle, action, children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const signOut = async () => { await logout(); navigate('/login'); };
  const nav = (
    <>
      <div className="flex items-center gap-3 px-4 py-7 border-b border-white/10">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#b99252] text-[#171614]"><Camera size={18} /></span>
        <div className="leading-tight"><div className="font-semibold text-sm tracking-tight">Wedding Studio</div><div className="text-[11px] text-[#b99252]">CRM workspace</div></div>
      </div>
      <div className="px-3 pt-7 pb-2 text-[10px] font-semibold uppercase tracking-[.14em] text-[#b99252]">Workspace</div>
      <nav className="space-y-1 px-2" aria-label="Main navigation">
        {links.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} onClick={() => setOpen(false)} className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${isActive ? 'bg-[#b99252] text-[#171614] font-semibold' : 'text-stone-300 hover:bg-white/10 hover:text-white'}`}><Icon size={17} strokeWidth={1.8} />{label}</NavLink>)}
      </nav>
      <div className="mt-auto border-t border-white/10 p-3">
        <div className="flex items-center gap-3 px-2 py-2 min-w-0">{user?.picture ? <img src={user.picture} alt="" className="h-8 w-8 rounded-full" referrerPolicy="no-referrer" /> : <div className="h-8 w-8 rounded-full bg-stone-200" />}<div className="min-w-0"><div className="truncate text-xs font-semibold">{user?.name || 'Studio owner'}</div><div className="truncate text-[11px] text-stone-400">{user?.email}</div></div></div>
        <button onClick={signOut} className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-stone-300 hover:bg-white/10 hover:text-white"><LogOut size={16} /> Log out</button>
      </div>
    </>
  );
  return <div className="min-h-screen bg-[#f8f7f4] text-stone-900 md:flex">
    <aside className="hidden md:flex w-60 shrink-0 flex-col border-r border-[#302a22] bg-[#171614] text-white min-h-screen sticky top-0 h-screen">{nav}</aside>
    {open && <div className="fixed inset-0 z-40 md:hidden"><div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} /><aside className="relative flex h-full w-64 flex-col bg-[#171614] text-white shadow-xl">{nav}</aside></div>}
    <main className="min-w-0 flex-1"><header className="border-b border-[#e8e2d7] bg-white px-5 py-4 md:px-10"><div className="mx-auto flex max-w-6xl items-center justify-between gap-3"><button aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)} className="md:hidden"><Menu size={22}/></button><span className="text-xs font-medium text-stone-500">WORKSPACE <span className="mx-2 text-stone-300">/</span> <span className="text-[#8a621e]">{title}</span></span><span className="ml-auto text-xs text-stone-400">Wedding Studio CRM</span></div></header>
      <div className="mx-auto max-w-6xl px-5 py-9 md:px-10 md:py-12"><div className="mb-8 flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight text-[#171614]">{title}</h1>{subtitle && <p className="mt-2 text-sm text-stone-500">{subtitle}</p>}</div>{action}</div>{children}</div>
    </main>
  </div>;
}
