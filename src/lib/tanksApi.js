import { supabase } from "../supabaseClient.js";
import { SCOPE_DENIED } from "./scopeStore.js";
import { quotesClient } from "../quotesClient.js";
import { rowToTank, tankFieldToDbValue, dbColumnFor } from "./tankFields.js";
import { EVENT_DATE_FIELDS } from "./updateLag.js";
export { EVENT_DATE_FIELDS };
import { lifecycleSideEffects } from "./tankLogic.js";

// Fetches every tank plus its product history and maintenance log, and
// assembles them into the same shape the app's logic expects (one flat
// tank object per tank, with productHistory/maintenanceLog arrays attached).
// Supabase returns at most 1000 rows per request; the fleet plus its
// history tables will pass that, so every full read pages in 1000s (ordered
// by id, unique, so pages never skip or repeat).
const PAGE = 1000;
async function fetchEveryRow(build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}
const byDateDesc = (k) => (a, b) => ((a[k] || "") < (b[k] || "") ? 1 : (a[k] || "") > (b[k] || "") ? -1 : 0);

export async function fetchAllTanks() {
  const [tankRows, phRows, mlRows] = await Promise.all([
    fetchEveryRow(() => supabase.from("tanks").select("*").is("removed_at", null)),
    fetchEveryRow(() => supabase.from("tank_product_history").select("*")),
    fetchEveryRow(() => supabase.from("tank_maintenance_log").select("*")),
  ]);
  const tanksRes = { data: tankRows.sort((a, b) => (a.tank_number || "").localeCompare(b.tank_number || "")) };
  const phRes = { data: phRows.sort(byDateDesc("entry_date")) };
  const mlRes = { data: mlRows.sort(byDateDesc("entry_date")) };

  const phByTank = {};
  (phRes.data || []).forEach((p) => {
    (phByTank[p.tank_id] ||= []).push(p);
  });
  const mlByTank = {};
  (mlRes.data || []).forEach((m) => {
    (mlByTank[m.tank_id] ||= []).push(m);
  });

  return (tanksRes.data || []).map((row) =>
    rowToTank(row, phByTank[row.id] || [], mlByTank[row.id] || [])
  );
}

// Updates one field on one tank. Used for every single-field edit in the
// UI (typing in a date, changing a status dropdown, etc.) — mirrors the
// original app's updateTankFieldFor, one Supabase call per change.
// Pre-loading survey + release order (Inventory 123): OFFER / APPROVE / REJECT (reason) / RELEASE (order no) / CLEAR.
// A REJECT releases the tank from the job (back to Empty Available) - a replacement is allocated.
export async function tankSurvey(tankId, action, date, note) {
  const { data, error } = await supabase.rpc("tank_survey", { p_tank_id: tankId, p_action: action, p_date: date || new Date().toISOString().slice(0, 10), p_note: note || null });
  if (error) throw new Error(error.message); return data;
}
// customers whose jobs need the survey + release order before depot out (UPPER names)
// countries (ISO2) whose movements always need the survey + release order - India today (table survey_countries)
export async function fetchSurveyCountries() { const { data, error } = await supabase.rpc("survey_countries"); if (error) return ["IN"]; return data && data.length ? data : ["IN"]; }
export async function fetchSurveyCustomers() { const { data, error } = await supabase.rpc("survey_customers"); if (error) return []; return data || []; }
export async function updateTankField(tankId, camelField, value) {
  const dbCol = dbColumnFor(camelField);
  if (!dbCol) throw new Error(`Unknown tank field: ${camelField}`);
  const dbValue = tankFieldToDbValue(camelField, value);
  const { data, error } = await supabase.from("tanks").update({ [dbCol]: dbValue }).eq("id", tankId).select("id");
  if (error) throw scopeAware(error);
  if (!data || data.length === 0) throw new Error(SCOPE_DENIED);   /* RLS filtered the row out (Inventory 074) */
}

// Row-level-security refusals read as plain English.
function scopeAware(error) {
  const m = String((error && error.message) || "");
  if (/row-level security/i.test(m)) return new Error(SCOPE_DENIED);
  return error;
}

// Updates several fields on one tank in a single request — used when one
// user action needs to change more than one column at once (e.g. an
// allocation sets status, manual_job_number, customer, pol, pod all together).
export async function updateTankFields(tankId, camelFieldValues) {
  const patch = {};
  for (const [field, value] of Object.entries(camelFieldValues)) {
    const dbCol = dbColumnFor(field);
    if (!dbCol) throw new Error(`Unknown tank field: ${field}`);
    patch[dbCol] = tankFieldToDbValue(field, value);
  }
  const { data, error } = await supabase.from("tanks").update(patch).eq("id", tankId).select("id");
  if (error) throw scopeAware(error);
  if (!data || data.length === 0) throw new Error(SCOPE_DENIED);
}

export async function addProductHistoryEntry(tankId, product, date) {
  const { error } = await supabase.from("tank_product_history").insert({ tank_id: tankId, product, entry_date: date || null });
  if (error) throw error;
}

export async function addMaintenanceEntry(tankId, entry) {
  const { error } = await supabase.from("tank_maintenance_log").insert({
    tank_id: tankId, entry_date: entry.date || null, location: entry.location || "",
    cost: entry.cost === "" ? null : entry.cost, description: entry.description || "", photo_ref: entry.photoRef || "",
  });
  if (error) throw error;
}

export async function removeMaintenanceEntry(entryId) {
  const { error } = await supabase.from("tank_maintenance_log").delete().eq("id", entryId);
  if (error) throw error;
}

export async function fetchVessels() {
  const { data, error } = await supabase.from("vessels").select("name").order("name");
  if (error) throw error;
  return (data || []).map((r) => r.name);
}
export async function addVessel(name) {
  const { error } = await supabase.from("vessels").insert({ name }).select();
  if (error && error.code !== "23505") throw error; // 23505 = unique violation, i.e. already exists — fine to ignore
}

export async function fetchCarriers() {
  const { data, error } = await supabase.from("carriers").select("name").order("name");
  if (error) throw error;
  return (data || []).map((r) => r.name);
}
export async function addCarrier(name) {
  const { error } = await supabase.from("carriers").insert({ name }).select();
  if (error && error.code !== "23505") throw error;
}

// Combines a field update with whatever lifecycle side-effects it triggers
// (e.g. entering Vessel Arrival while In Transit also flips status to FCL)
// in a single Supabase call, then reloads. Used by every lifecycle stage tab.
export async function updateTankFieldWithLifecycle(tank, field, value) {
  const sideEffects = lifecycleSideEffects(tank, field, value);
  if (Object.keys(sideEffects).length > 0) {
    await updateTankFields(tank.id, { [field]: value, ...sideEffects });
  } else {
    await updateTankField(tank.id, field, value);
  }
}

// port_name -> ISO2 source for the region scope (lib/scope.js buildPortMap)
export async function fetchPortCountries() {
  const { data, error } = await supabase.from("port_codes").select("port_name, code, country");
  if (error) return [];
  return data || [];
}

export async function fetchPortNames() {
  const { data, error } = await supabase.from("port_codes").select("port_name").order("port_name");
  if (error) throw error;
  return (data || []).map((r) => r.port_name);
}

// Sends an allocated tank back to Empty Available — for tanks that turn out
// not to be needed for the job they were allocated to. Clears the job-
// specific fields (job number, demurrage terms) since those belonged to
// that allocation, not the tank itself.
// Accepts the tank object (or, for older callers, just its id). For a tank on
// a lease or repo that never left the depot, the lease / repo dates and rate
// are cleared too, so it does not come back as "on lease" with a stale cycle.
export async function deallocateTank(tankOrId) {
  const tank = typeof tankOrId === "object" && tankOrId ? tankOrId : { id: tankOrId };
  const fields = {
    status: "MT AVAILABLE",
    lastStatusChangeDate: new Date().toISOString().slice(0, 10),
    manualJobNumber: "", pickupDate: "", transporter: "", transporterContact: "", truckPlate: "", truckDriver: "",
    freeTimeOrigin: "", demurrageRateOrigin: "", freeTimeDestination: "", demurrageRateDestination: "",
    previousStatus: "",
  };
  if (tank.status === "ON LEASE") {
    Object.assign(fields, { leaseDepotOutDate: "", leaseDepotInDate: "", leaseStartDate: "", leaseEndDate: "", localLeaseRateDaily: "", localLeaseRateSlabs: null });
  }
  if (tank.status === "MT REPO") {
    Object.assign(fields, { repoDepotOutDate: "", repoDepotInDate: "" });
  }
  await updateTankFields(tank.id, fields);
}

// Undoes the last automatic lifecycle transition — puts status back to
// whatever it was before, for when a date got entered by mistake. One-shot:
// clears previousStatus afterward, so it can't be reverted twice.
export async function revertToPreviousStatus(tank) {
  if (!tank.previousStatus) return;
  await updateTankFields(tank.id, {
    status: tank.previousStatus,
    lastStatusChangeDate: new Date().toISOString().slice(0, 10),
    previousStatus: "",
  });
}

export async function fetchCustomers() {
  const { data, error } = await supabase.from("customers").select("name").order("name");
  if (error) throw error;
  return (data || []).map((r) => r.name);
}
export async function addCustomer(name) {
  const { error } = await supabase.from("customers").insert({ name });
  if (error && error.code !== "23505") throw error;
}

// ---- Tank Test Certificates (Supabase Storage) ----
// Files are stored as tank-certificates/{tankNumber}/{originalFilename} —
// the folder structure IS the link to the tank, no separate database table
// needed to track the association.
const CERT_BUCKET = "tank-certificates";

export async function uploadCertificate(tankNumber, file) {
  const path = `${tankNumber}/${file.name}`;
  const { error } = await supabase.storage.from(CERT_BUCKET).upload(path, file, { upsert: true });
  if (error) throw error;
}

export async function fetchCertificatesForTank(tankNumber) {
  const { data, error } = await supabase.storage.from(CERT_BUCKET).list(tankNumber);
  if (error) throw error;
  return (data || []).filter((f) => f.name !== ".emptyFolderPlaceholder").map((f) => ({
    name: f.name,
    path: `${tankNumber}/${f.name}`,
    url: supabase.storage.from(CERT_BUCKET).getPublicUrl(`${tankNumber}/${f.name}`).data.publicUrl,
  }));
}

export async function deleteCertificate(path) {
  const { error } = await supabase.storage.from(CERT_BUCKET).remove([path]);
  if (error) throw error;
}

// Applies the same demurrage terms and movement dates to every tank under
// one job number at once — for retroactively entering data on jobs that
// existed before the app's Allocate flow made these mandatory going forward.
export async function bulkUpdateDemurrageForJob(tankIds, fields) {
  const patch = {};
  for (const [field, value] of Object.entries(fields)) {
    const dbCol = dbColumnFor(field);
    if (!dbCol) throw new Error(`Unknown tank field: ${field}`);
    patch[dbCol] = tankFieldToDbValue(field, value);
  }
  const { error } = await supabase.from("tanks").update(patch).in("id", tankIds);
  if (error) throw error;
}

// Fetches recent audit log entries, optionally filtered to one tank number.
// limit defaults to 100 for the global feed; pass a higher limit (or none)
// when looking at a single tank's full history.
export async function fetchAuditLog({ tankNumber, limit = 100 } = {}) {
  let query = supabase.from("tank_audit_log").select("*").order("changed_at", { ascending: false }).limit(limit);
  if (tankNumber) query = query.eq("tank_number", tankNumber);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

// Every logged change for one tank, OLDEST FIRST, for the Tank Life Cycle
// tab. The log is capped per query; 5000 rows is years of activity for one
// tank.
export async function fetchTankTimeline(tankNumber) {
  const { data, error } = await supabase.from("tank_audit_log").select("*")
    .eq("tank_number", String(tankNumber || "").trim().toUpperCase())
    .order("changed_at", { ascending: true }).limit(5000);
  if (error) throw error;
  return data || [];
}

// Applies a computed daily-import diff — each tank's changed fields only,
// never a blanket overwrite. Runs one update per tank (not a single bulk
// statement), since each tank can have a different set of changed fields.
export async function applyImportChanges(changes) {
  for (const { tankId, fieldChanges } of changes) {
    const patch = {};
    for (const { field, newVal } of fieldChanges) patch[field] = newVal;
    await updateTankFields(tankId, patch);
  }
}


// Addresses and contacts live in the Quotes app's Data Master (Quotes
// migration 032, Alex 12 Oct); Inventory reads them through list_master().
// Tolerant: an older Quotes build or a network blip just means no details.
export async function fetchMasterContacts(kind) {
  try {
    const { data, error } = await quotesClient.rpc("list_master", { p_kind: kind });
    if (error) return [];
    return Array.isArray(data) ? data : [];
  } catch { return []; }
}
const up_ = (s) => String(s || "").trim().toUpperCase();
export async function fetchDepots() {
  const { data, error } = await supabase.from("depots").select("*").order("location").order("depot_name");
  if (error) throw error;
  // fill address / contact from the Data Master where Inventory's own are blank
  const master = await fetchMasterContacts("DEPOT");
  if (!master.length) return data || [];
  return (data || []).map((d) => {
    const m = master.find((x) => up_(x.location) === up_(d.location) && up_(x.depot_name) === up_(d.depot_name));
    if (!m) return d;
    const contact = [m.contact_name, m.phone, m.email].filter(Boolean).join(" / ");
    return { ...d, address: d.address || m.address || null, contact: d.contact || contact || null, master_notes: m.notes || null };
  });
}

// Product / cargo details for a job, from the Quotes app (read-only
// bridge). Returns null if no quote carries that job number yet.
export async function fetchQuoteForJob(jobNumber) {
  if (!jobNumber || !jobNumber.trim()) return null;
  const { data, error } = await quotesClient.rpc("get_quote_for_job", { p_job_number: jobNumber.trim() });
  if (error) throw error;
  return data && data.length ? data[0] : null;
}

// Cleaning certificate lives in the same bucket as test certificates, under
// its own prefix so the existing per-tank test-cert listing never sees it.
export async function uploadCleaningCertificate(tankId, tankNumber, file) {
  const path = `cleaning-certs/${tankNumber}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
  const { error } = await supabase.storage.from(CERT_BUCKET).upload(path, file, { upsert: true });
  if (error) throw error;
  const url = supabase.storage.from(CERT_BUCKET).getPublicUrl(path).data.publicUrl;
  await updateTankFields(tankId, { cleaningCertUrl: url });
  return url;
}

// ---- Third-party tanks ----
export async function fetchThirdPartyCompanies() {
  const { data, error } = await supabase.from("third_party_companies").select("*").order("name");
  if (error) throw error;
  return data || [];
}
export async function addThirdPartyCompany(fields) {
  const { data, error } = await supabase.from("third_party_companies").insert(fields).select().single();
  if (error) throw error;
  return data;
}
// Adds a third-party tank to the active fleet. Starts as MT AVAILABLE at the
// depot given, so it flows through the normal lifecycle like any other tank.
export async function addThirdPartyTank({ tankNumber, companyId, basis, returnBy, capacity, nextTestDate, depot, depotOperator, rateDaily, lumpsum, onHireDate, onHirePlace, offHirePlace, ownership = "THIRD_PARTY", tankOwner = null, tankType = null }) {
  const row = {
    id: `${ownership === "CUSTOMER_OWNED" ? "co" : "tp"}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, tank_number: tankNumber.trim().toUpperCase(),
    ownership, third_party_company_id: companyId || null, tank_owner: tankOwner, tank_type: tankType,
    third_party_basis: basis || null, third_party_return_by: returnBy || null,
    capacity: capacity || null, next_test_date: nextTestDate || null,
    depot: depot || onHirePlace || null, depot_operator: depotOperator || null,
    tp_rate_daily: basis === "PER_DAY" && rateDaily !== "" ? rateDaily : null,
    tp_lumpsum: basis === "LUMPSUM" && lumpsum !== "" ? lumpsum : null,
    tp_on_hire_date: onHireDate || new Date().toISOString().slice(0, 10),
    tp_on_hire_place: onHirePlace || depot || null,
    tp_off_hire_place: offHirePlace || null,
    status: "MT AVAILABLE", last_status_change_date: new Date().toISOString().slice(0, 10),
  };
  const { error } = await supabase.from("tanks").insert(row);
  if (error) throw error;
}
// Off-hire ends a third-party hire: off-hire date and place are stamped,
// status becomes OFF HIRE and the tank leaves the active fleet (soft removal
// - history, audit log and life cycle stay). The job is kept for the record.
export async function offHireTank(tankId, { date, place, reason }) {
  const { error } = await supabase.from("tanks").update({
    tp_off_hire_date: date || new Date().toISOString().slice(0, 10),
    tp_off_hire_place: place || null,
        status: "OFF HIRE", last_status_change_date: date || new Date().toISOString().slice(0, 10),
    removed_at: new Date().toISOString(), removed_reason: reason || "Off-hired",
  }).eq("id", tankId);
  if (error) throw error;
}
export async function removeTankFromFleet(tankId, reason) {
  const { error } = await supabase.from("tanks").update({ removed_at: new Date().toISOString(), removed_reason: reason || null }).eq("id", tankId);
  if (error) throw error;
}
export async function restoreTankToFleet(tankId) {
  const { error } = await supabase.from("tanks").update({ removed_at: null, removed_reason: null }).eq("id", tankId);
  if (error) throw error;
}
export async function fetchRemovedThirdPartyTanks(ownership = "THIRD_PARTY") {
  const { data, error } = await supabase.from("tanks").select("*")
    .eq("ownership", ownership).not("removed_at", "is", null).order("removed_at", { ascending: false });
  if (error) throw error;
  return (data || []).map((r) => rowToTank(r, [], []));
}

// ---- Detention Project (own table, migration 064) ----
export async function fetchDetentionTanks() {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("detention_tanks").select("*").order("id").range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows.sort((a, b) => (a.job_number || "").localeCompare(b.job_number || "") || (a.tank_number || "").localeCompare(b.tank_number || ""));
}
export async function updateDetentionTank(id, patch) {
  const clean = {};
  for (const [k, v] of Object.entries(patch)) clean[k] = v === "" ? null : v;
  const { error } = await supabase.from("detention_tanks").update(clean).eq("id", id);
  if (error) throw error;
}
export async function addDetentionTank(row) {
  const clean = {};
  for (const [k, v] of Object.entries(row)) clean[k] = v === "" ? null : v;
  clean.tank_number = String(clean.tank_number || "").trim().toUpperCase();
  const { error } = await supabase.from("detention_tanks").insert(clean);
  if (error) throw error;
}
export async function deleteDetentionTank(id) {
  const { error } = await supabase.from("detention_tanks").delete().eq("id", id);
  if (error) throw error;
}

// ---- Depot storage terms (migration 065) ----
export async function updateDepotStorageTerms(depotId, { freeDays, rateDaily, currency, notes }) {
  const { error } = await supabase.from("depots").update({
    storage_free_days: freeDays === "" || freeDays == null ? 0 : Number(freeDays),
    storage_rate_daily: rateDaily === "" || rateDaily == null ? 0 : Number(rateDaily),
    storage_currency: currency || "USD",
    storage_notes: notes || null,
    storage_rate_slabs: null, // the tab edits a flat rate; stepped tariffs are loaded by SQL (066)
  }).eq("id", depotId);
  if (error) throw error;
}

// Past depot stays rebuilt from the audit log by storage_stays() (migration
// 068). Each row: one gate-in to gate-out at one depot; gateOut null = still
// there (the app uses its own live clock for those).
export async function fetchStorageStays() {
  const { data, error } = await supabase.rpc("storage_stays");
  if (error) throw error;
  return (data || []).map((r) => ({
    tankNumber: r.tank_number, tankId: r.tank_id, location: r.location || "", depotOperator: r.depot_operator || "",
    gateIn: r.gate_in, gateOut: r.gate_out, days: r.days, inSource: r.in_source, outSource: r.out_source,
  }));
}

// ---- Update discipline (Alex, 13 Oct): "flag when the actual update is
// made 2 days after the event". Every change to an EVENT DATE field from
// the audit log in a window - the app compares when it was entered
// (changed_at) with the date entered (new_value). Paged, oldest first.
export async function fetchEventDateChanges(fromIso, toIso) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase.from("tank_audit_log").select("*")
      .in("field_name", Object.keys(EVENT_DATE_FIELDS))
      .gte("changed_at", fromIso + "T00:00:00Z").order("changed_at", { ascending: true }).range(from, from + 999);
    if (toIso) q = q.lte("changed_at", toIso + "T23:59:59Z");
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}


// ---- Sailings tab (Alex, 14 Oct): vessel tracking + slot rates, migration 071 ----
export async function fetchSailings() {
  const { data, error } = await supabase.from("sailings").select("*").order("etd", { ascending: true, nullsFirst: false }).order("last_update", { ascending: false });
  if (error) throw error;
  return data || [];
}
export async function upsertSailing(row) {
  const { id, ...rest } = row;
  const clean = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v === "" ? null : v]));
  const q = id ? supabase.from("sailings").update(clean).eq("id", id) : supabase.from("sailings").insert(clean);
  const { error } = await q;
  if (error) throw error;
}
export async function deleteSailing(id) {
  const { error } = await supabase.from("sailings").delete().eq("id", id);
  if (error) throw error;
}
export async function fetchSlotRates() {
  const { data, error } = await supabase.from("slot_rates").select("*").order("quoted_on", { ascending: false, nullsFirst: false });
  if (error) throw error;
  return data || [];
}
export async function upsertSlotRate(row) {
  const { id, ...rest } = row;
  const clean = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v === "" ? null : v]));
  const q = id ? supabase.from("slot_rates").update(clean).eq("id", id) : supabase.from("slot_rates").insert(clean);
  const { error } = await q;
  if (error) throw error;
}
export async function deleteSlotRate(id) {
  const { error } = await supabase.from("slot_rates").delete().eq("id", id);
  if (error) throw error;
}


// ---- Utilisation report (3 Nov) ----
// Lifecycle rows since `fromIso` for every tank (paged; the month view asks
// for the month start minus a few months so cycles that began earlier and
// ended inside the month are rebuilt too).
export async function fetchUtilisationLog(fromIso, fields) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("tank_audit_log")
      .select("tank_number, field_name, old_value, new_value, changed_at")
      .in("field_name", fields)
      .gte("changed_at", fromIso + "T00:00:00Z")
      .order("changed_at", { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

// PLY days per job from the Quotes bridge (Quotes migration 043). Tolerant:
// an older Quotes project without the function returns {}.
export async function fetchQuotePly(jobNumbers) {
  const jobs = [...new Set(jobNumbers.map((j) => String(j || "").trim().toUpperCase()).filter(Boolean))];
  const out = {};
  for (let i = 0; i < jobs.length; i += 200) {
    try {
      const { data, error } = await quotesClient.rpc("get_quote_ply_for_jobs", { p_jobs: jobs.slice(i, i + 200) });
      if (error) throw error;
      (data || []).forEach((r) => {
        out[String(r.job_number).toUpperCase()] = {
          quoteNumber: r.quote_number, quoteType: r.quote_type, customer: r.customer, pol: r.pol, pod: r.pod,
          freeTimePol: Number(r.free_time_pol) || 0, transitTime: Number(r.transit_time) || 0, freeTimePod: Number(r.free_time_pod) || 0,
          plyDays: Number(r.ply_days) || 0,
        };
      });
    } catch (e) {
      if (i === 0) return { __error: e.message || String(e) };
    }
  }
  return out;
}


// ---- Invoice control (6 Nov): invoice recorded in Quotes for a job (Quotes 044) ----
export const QUOTES_APP_URL = "https://genesis-quotes.vercel.app";
export async function fetchJobInvoices(jobNumbers) {
  const jobs = [...new Set(jobNumbers.map((j) => String(j || "").trim().toUpperCase()).filter(Boolean))];
  if (!jobs.length) return {};
  const { data, error } = await quotesClient.rpc("get_job_invoices", { p_jobs: jobs });
  if (error) throw error;
  const out = {};
  (data || []).forEach((r) => { out[String(r.job_number).toUpperCase()] = r; });
  return out;
}
