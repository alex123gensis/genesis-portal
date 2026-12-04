import { useCallback, useEffect, useState } from "react";
import { fetchMe, fetchEmployees, fetchDocuments, fetchSettings, myApprovals, fetchBirthdays } from "./lib/hrApi.js";
import MyProfile from "./components/MyProfile.jsx";
import PeopleView from "./components/PeopleView.jsx";
import HrSettings from "./components/HrSettings.jsx";
import AttendanceView from "./components/AttendanceView.jsx";
import TeamAttendanceView from "./components/TeamAttendanceView.jsx";
import LeaveView from "./components/LeaveView.jsx";
import ApprovalsView from "./components/ApprovalsView.jsx";
import LoansView from "./components/LoansView.jsx";
import UpdatesView from "./components/UpdatesView.jsx";
import HrDashboard from "./components/HrDashboard.jsx";

// HR section (Inventory 078 + 080). Nav keys "h:<view>". The menu depends on the signed-in person's HR level:
// everyone gets Me (attendance, leave, profile, updates, loans); reporting managers get Team (approvals, attendance);
// HR / Management get the administration pages. Directors see no attendance / leave.
export const HR_ALL_ITEMS = [
  { key: "h:attendance", label: "My Attendance", icon: "⏱" },
  { key: "h:leave", label: "My Leave", icon: "✈" },
  { key: "h:me", label: "My Profile", icon: "☺" },
  { key: "h:updates", label: "Updates & Appreciation", icon: "★" },
  { key: "h:loans", label: "Loans & Advances", icon: "¤" },
  { key: "h:dashboard", label: "HR Dashboard", icon: "▦", title: "HR / Management / managers" },
  { key: "h:approvals", label: "Approvals & Leave", icon: "✓", title: "Managers / HR / Management" },
  { key: "h:team", label: "Attendance & Reports", icon: "☰", title: "Managers / HR / Management" },
  { key: "h:people", label: "People & Documents", icon: "☰", title: "HR / Management" },
  { key: "h:settings", label: "Policy & Settings", icon: "⚙", title: "HR / Management" },
];
const item = (k) => HR_ALL_ITEMS.find((i) => i.key === k);
export const hrNavGroups = (level, me) => {
  const director = me && me.is_director;
  const isHr = level === "HR" || level === "MANAGEMENT";
  const manager = level === "MANAGER" || isHr || (me && me.manages_someone);
  const groups = [{ title: "Me", items: [...(director ? [] : [item("h:attendance"), item("h:leave")]), item("h:me"), item("h:updates"), ...(isHr || (me && me.accounts_access) ? [] : [item("h:loans")])] }];
  if (manager) groups.push({ title: isHr ? "HR administration" : "My team", items: [item("h:dashboard"), item("h:approvals"), item("h:team"), ...(isHr ? [item("h:people"), item("h:loans"), item("h:settings")] : [])] });
  else if (me && me.accounts_access) groups.push({ title: "Accounts", items: [item("h:loans")] });
  return groups;
};
export const isHrKey = (k) => typeof k === "string" && k.startsWith("h:");

export default function HrApp({ user, navKey, onStatus, onNav }) {
  const view = String(navKey || "h:attendance").slice(2);
  const [me, setMe] = useState(null);
  const [level, setLevel] = useState("NONE");
  const [employees, setEmployees] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      const { me: m, level: l } = await fetchMe();
      const [emps, docs, st, appr, bd] = await Promise.all([fetchEmployees(), fetchDocuments().catch(() => []), fetchSettings().catch(() => ({})), myApprovals().catch(() => []), fetchBirthdays(0).catch(() => [])]);
      const mine = m ? { ...m, manages_someone: emps.some((e) => e.active && e.reporting_manager_id === m.id) } : null;
      setMe(mine); setLevel(l); setEmployees(emps); setDocuments(docs); setSettings(st); setError(null);
      if (onStatus) onStatus({ level: l, me: mine, active: emps.filter((e) => e.active && !e.is_director).length, expiring: docs.filter((d) => d.expiry_date && (new Date(d.expiry_date) - Date.now()) / 86400000 <= 90).length, approvals: (appr || []).length, birthdays: (bd || []).filter((b) => b.can_wish && !b.wished_by_me) });
    } catch (e) { setError(e.message || String(e)); }
    finally { setLoading(false); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (user) load(); }, [user, load]);

  const isHr = level === "HR" || level === "MANAGEMENT";
  const manager = level === "MANAGER" || isHr || (me && me.manages_someone);
  const go = (k) => { if (onNav) onNav(k); };
  const deny = (t) => <div style={{ color: "#C53030" }}>{t}</div>;
  if (loading) return <div>Loading HR{"…"}</div>;
  if (error) return <div style={{ background: "#FBEAE7", border: "1px solid #C53030", borderRadius: 6, padding: 12, color: "#C53030" }}>HR error: {error}{/does not exist|schema|function/i.test(error) ? " - have Inventory migrations 078, 079 and 080 been run?" : ""}</div>;
  return (
    <>
      {view === "attendance" && <AttendanceView me={me} settings={settings} onChanged={load} />}
      {view === "leave" && <LeaveView me={me} settings={settings} employees={employees} onChanged={load} />}
      {view === "me" && <MyProfile me={me} level={level} employees={employees} actorEmail={user.email} onChanged={load} />}
      {view === "updates" && <UpdatesView me={me} level={level} employees={employees} />}
      {view === "loans" && <LoansView me={me} level={level} employees={employees} onChanged={load} />}
      {view === "dashboard" && (manager ? <HrDashboard level={level} onGo={go} documents={documents} employees={employees} /> : deny("Managers, HR and Management only."))}
      {view === "approvals" && (manager ? <ApprovalsView me={me} level={level} employees={employees} onChanged={load} /> : deny("Managers, HR and Management only."))}
      {view === "team" && (manager ? <TeamAttendanceView me={me} level={level} employees={employees} settings={settings} /> : deny("Managers, HR and Management only."))}
      {view === "people" && (isHr ? <PeopleView employees={employees} documents={documents} level={level} me={me} actorEmail={user.email} onChanged={load} /> : deny("HR and Management only."))}
      {view === "settings" && (isHr ? <HrSettings settings={settings} onChanged={load} /> : deny("HR and Management only."))}
    </>
  );
}
