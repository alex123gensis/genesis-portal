import { hr } from "../hrClient.js";

// HR section, slice 1 (Inventory 078): employees, documents, salary history, bank details, settings.
export const LEVELS = ["STAFF", "MANAGER", "HR", "MANAGEMENT"];
export const LEVEL_LABEL = { STAFF: "Staff", MANAGER: "Reporting manager", HR: "HR", MANAGEMENT: "Management", NONE: "No HR record" };
export const DOC_TYPES = [["PASSPORT", "Passport"], ["VISA", "Visa"], ["EMIRATES_ID", "Emirates ID"], ["LABOUR_CARD", "Labour card"], ["CONTRACT", "Contract"], ["CERTIFICATE", "Certificate"], ["OTHER", "Other"]];
export const CHECKIN_METHODS = [["GPS", "GPS office swipe"], ["QR", "QR at entrance"], ["REMOTE", "Remote swipe"]];
export const DOCS_BUCKET = "hr-docs", PHOTOS_BUCKET = "hr-photos";

const die = (r) => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };

// who am I (links the auth user to the staff record on first call) + my level
export async function fetchMe() {
  const [me, lvl] = await Promise.all([hr.rpc("link_me"), hr.rpc("my_level")]);
  return { me: me.data && me.data.id ? me.data : null, level: lvl.data || "NONE" };
}

export async function fetchEmployees() { return die(await hr.from("employees").select("*").order("active", { ascending: false }).order("full_name")); }
export async function saveEmployee(row) {
  const clean = { ...row }; delete clean.created_at; delete clean.updated_at;
  Object.keys(clean).forEach((k) => { if (clean[k] === "") clean[k] = null; });
  if (clean.id) { const id = clean.id; delete clean.id; return die(await hr.from("employees").update(clean).eq("id", id).select("*").single()); }
  delete clean.id; return die(await hr.from("employees").insert(clean).select("*").single());
}
export async function deleteEmployee(id) { die(await hr.from("employees").delete().eq("id", id)); }

export async function fetchDocuments(employeeId) {
  let q = hr.from("documents").select("*").order("expiry_date", { ascending: true, nullsFirst: false });
  if (employeeId) q = q.eq("employee_id", employeeId);
  return die(await q);
}
export async function saveDocument(row) {
  const clean = { ...row }; Object.keys(clean).forEach((k) => { if (clean[k] === "") clean[k] = null; });
  if (clean.id) { const id = clean.id; delete clean.id; return die(await hr.from("documents").update(clean).eq("id", id).select("*").single()); }
  delete clean.id; return die(await hr.from("documents").insert(clean).select("*").single());
}
export async function deleteDocument(id) { die(await hr.from("documents").delete().eq("id", id)); }
export async function uploadDocumentFile(employeeId, file) {
  const path = `${employeeId}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
  die(await hr.storage.from(DOCS_BUCKET).upload(path, file, { upsert: true }));
  return path;
}
// private bucket: links expire after 5 minutes
export async function documentUrl(path) { const r = await hr.storage.from(DOCS_BUCKET).createSignedUrl(path, 300); return die(r).signedUrl; }
export async function uploadPhoto(employeeId, file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${employeeId}/photo_${Date.now()}.${ext}`;
  die(await hr.storage.from(PHOTOS_BUCKET).upload(path, file, { upsert: true }));
  return hr.storage.from(PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function fetchSalary(employeeId) { return die(await hr.from("salary_history").select("*").eq("employee_id", employeeId).order("effective_from", { ascending: false })); }
export async function addSalary(row) { return die(await hr.from("salary_history").insert(row).select("*").single()); }
export async function deleteSalary(id) { die(await hr.from("salary_history").delete().eq("id", id)); }

export async function fetchBank(employeeId) { return die(await hr.from("bank_details").select("*").eq("employee_id", employeeId).maybeSingle()); }
export async function saveBank(row, actorEmail) {
  const clean = { ...row, updated_by: actorEmail || null, updated_at: new Date().toISOString() };
  return die(await hr.from("bank_details").upsert(clean, { onConflict: "employee_id" }).select("*").single());
}

export async function fetchSettings() { const rows = die(await hr.from("settings").select("*")); return Object.fromEntries(rows.map((r) => [r.key, r.value])); }
export async function saveSetting(key, value) { return die(await hr.from("settings").upsert({ key, value, updated_at: new Date().toISOString() }).select("*").single()); }

// IBAN check digits (mod 97) - the Staffdesk rule
export function ibanValid(iban) {
  const s = String(iban || "").replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const r = s.slice(4) + s.slice(0, 4);
  let n = "";
  for (const ch of r) n += /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
  let rem = 0; for (const d of n) rem = (rem * 10 + Number(d)) % 97;
  return rem === 1;
}
export const daysUntil = (iso) => (iso ? Math.round((new Date(iso + "T00:00:00") - new Date(new Date().toISOString().slice(0, 10) + "T00:00:00")) / 86400000) : null);
export const expiryTone = (iso) => { const d = daysUntil(iso); if (d === null) return "#8a8578"; if (d < 0) return "#C53030"; if (d <= 90) return "#B7791F"; return "#2E7D5B"; };

// ---------------------------------------------------------------- slice 2 (Inventory 080): attendance, WFH, leave, holidays, loans, posts
export const LEAVE_TYPES = [["ANNUAL", "Annual leave"], ["EMERGENCY", "Emergency leave (from annual)"], ["SICK", "Sick leave"], ["UNPAID", "Unpaid leave"]];
export const LEAVE_STATUS = { PENDING_MANAGER: ["Waiting for manager", "#B7791F"], PENDING_MANAGEMENT: ["Waiting for Management", "#B7791F"], PENDING_HR: ["Waiting for HR consent", "#B7791F"], APPROVED: ["Approved", "#2E7D5B"], REJECTED: ["Rejected", "#C53030"], CANCELLED: ["Cancelled", "#8a8578"], PENDING: ["Pending", "#B7791F"], CLOSED: ["Closed", "#8a8578"] };
export const OFFICES = [["DUBAI", "Dubai"], ["COCHIN", "Cochin"]];
const rpc = async (fn, args) => die(await hr.rpc(fn, args || {}));

// phone / browser position (promise); null when refused
export function getPosition(timeoutMs = 12000) {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(7), lng: +p.coords.longitude.toFixed(7), accuracy: Math.round(p.coords.accuracy || 0) }),
      () => resolve(null), { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 });
  });
}
export const distanceM = (lat1, lng1, lat2, lng2) => {
  if ([lat1, lng1, lat2, lng2].some((v) => v === null || v === undefined || v === "")) return null;
  const r = (d) => (d * Math.PI) / 180, a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.sqrt(a)));
};

// attendance
export const checkIn = (method, pos) => rpc("check_in", { p_method: method, p_lat: pos ? pos.lat : null, p_lng: pos ? pos.lng : null, p_client_time: new Date().toISOString(), p_accuracy: pos ? pos.accuracy : null });
export const checkOut = (pos) => rpc("check_out", { p_lat: pos ? pos.lat : null, p_lng: pos ? pos.lng : null, p_client_time: new Date().toISOString() });
export const autoCheckout = () => rpc("auto_checkout");
export const attendanceFor = (employeeId, from, to) => rpc("attendance_for", { p_employee: employeeId, p_from: from, p_to: to });
export const attendanceSummary = (from, to) => rpc("attendance_summary", { p_from: from, p_to: to });
export const todayBoard = () => rpc("today_board");
export const correctAttendance = (employeeId, date, inIso, outIso, note) => rpc("correct_attendance", { p_employee: employeeId, p_date: date, p_in: inIso, p_out: outIso || null, p_note: note || null });
export const deleteAttendance = (id) => rpc("delete_attendance", { p_id: id });
// home + WFH
export const registerHome = (pos) => rpc("register_home", { p_lat: pos.lat, p_lng: pos.lng });
export const verifyHome = (employeeId, verified = true) => rpc("verify_home", { p_employee: employeeId, p_verified: verified });
export const requestWfh = (from, to, reason) => rpc("request_wfh", { p_from: from, p_to: to, p_reason: reason || null });
export const decideWfh = (id, approve, note) => rpc("decide_wfh", { p_id: id, p_approve: approve, p_note: note || null });
export const cancelWfh = (id) => rpc("cancel_wfh", { p_id: id });
export async function fetchWfh(employeeId) { let q = hr.from("wfh_requests").select("*").order("from_date", { ascending: false }).limit(200); if (employeeId) q = q.eq("employee_id", employeeId); return die(await q); }
// leave
export const leaveBalance = (employeeId, asOf) => rpc("leave_balance", { p_employee: employeeId, p_as_of: asOf || new Date().toISOString().slice(0, 10) });
export const applyLeave = (type, from, to, reason, employeeId, half) => rpc("apply_leave", { p_type: type, p_from: from, p_to: to, p_reason: reason || null, p_employee: employeeId || null, p_half: half || null });
// Half-day leave (HR 119): "" = full day(s), AM = morning off, PM = afternoon off. Counts 0.5 day.
export const HALF_OPTIONS = [["", "Full day(s)"], ["AM", "Half day - morning off"], ["PM", "Half day - afternoon off"]];
export const halfLabel = (h) => (h === "AM" ? "morning off" : h === "PM" ? "afternoon off" : "");
export const daysText = (l) => (l.half_day ? `\u00bd (${halfLabel(l.half_day)})` : String(Number(l.days)));
export const leaveAction = (id, action, note) => rpc("leave_action", { p_id: id, p_action: action, p_note: note || null });
export const withdrawLeave = (id) => rpc("withdraw_leave", { p_id: id });
export const requestLeaveChange = (leaveId, kind, newTo, reason) => rpc("request_leave_change", { p_leave_id: leaveId, p_kind: kind, p_new_to: newTo || null, p_reason: reason });
export const leaveChangeAction = (id, action, note) => rpc("leave_change_action", { p_id: id, p_action: action, p_note: note || null });
export const myApprovals = () => rpc("my_approvals");
export async function fetchLeaves(employeeId, from) {
  let q = hr.from("leave_requests").select("*").order("from_date", { ascending: false }).limit(500);
  if (employeeId) q = q.eq("employee_id", employeeId);
  if (from) q = q.gte("to_date", from);
  return die(await q);
}
export async function fetchLeaveChanges(leaveIds) { if (!leaveIds || !leaveIds.length) return []; return die(await hr.from("leave_change_requests").select("*").in("leave_id", leaveIds).order("created_at", { ascending: false })); }
// holidays
export async function fetchHolidays() { return die(await hr.from("holidays").select("*").order("holiday_date")); }
export async function saveHoliday(row) { const clean = { ...row }; if (clean.office === "") clean.office = null; if (clean.id) { const id = clean.id; delete clean.id; return die(await hr.from("holidays").update(clean).eq("id", id).select("*").single()); } delete clean.id; return die(await hr.from("holidays").insert(clean).select("*").single()); }
export async function deleteHoliday(id) { die(await hr.from("holidays").delete().eq("id", id)); }
// loans
export async function fetchLoans(employeeId) { let q = hr.from("loans").select("*").order("created_at", { ascending: false }); if (employeeId) q = q.eq("employee_id", employeeId); return die(await q); }
export const recordLoan = (f) => rpc("record_loan", { p_employee: f.employee_id, p_kind: f.kind, p_currency: f.currency, p_original: Number(f.original_amount), p_start: f.start_date, p_opening: Number(f.opening_balance || f.original_amount), p_opening_as_of: f.opening_as_of || null, p_monthly: Number(f.monthly_repayment), p_first_month: f.first_repayment_month, p_notes: f.notes || null });
export const decideLoan = (id, approve, note) => rpc("decide_loan", { p_id: id, p_approve: approve, p_note: note || null });
export const confirmRepayment = (loanId, month, paid, paidDate, note) => rpc("confirm_repayment", { p_loan: loanId, p_month: month, p_paid: Number(paid) || 0, p_paid_date: paidDate || null, p_note: note || null });
export const loanStatement = (loanId) => rpc("loan_statement", { p_loan: loanId });
export const monthlyRepayments = (month) => rpc("monthly_repayments", { p_month: month });
// posts + dashboard
// birthdays (HR 120): day + month only; can_wish on the day and the two after; wishes are BIRTHDAY posts
export const fetchBirthdays = (days = 30) => rpc("birthdays", { p_days: days });
export async function fetchPosts(limit = 100) { return die(await hr.from("posts").select("*").order("pinned", { ascending: false }).order("created_at", { ascending: false }).limit(limit)); }
export async function addPost(row) { return die(await hr.from("posts").insert(row).select("*").single()); }
export async function deletePost(id) { die(await hr.from("posts").delete().eq("id", id)); }
export async function pinPost(id, pinned) { return die(await hr.from("posts").update({ pinned }).eq("id", id).select("*").single()); }
export const hrDashboard = () => rpc("dashboard");

export const today = () => new Date().toISOString().slice(0, 10);
export const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
export const fmtTime = (iso, tz) => { if (!iso) return "-"; try { return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz || "Asia/Dubai" }); } catch { return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); } };
export const fmtDate = (iso) => { if (!iso) return "-"; const d = new Date(iso.length > 10 ? iso : iso + "T00:00:00"); return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }); };
export const fmtNum = (n, d = 2) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
