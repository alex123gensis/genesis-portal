import { supabase } from "../supabaseClient.js";

const BL_FIELD_MAP = {
  blNumber: "bl_number", mblNo: "mbl_no", shipperText: "shipper_text", consignee: "consignee",
  notifyParty: "notify_party", pol: "pol", pod: "pod", vesselVoyage: "vessel_voyage",
  productDG: "product_dg", forwardingAgent: "forwarding_agent", placeOfReceipt: "place_of_receipt",
  placeOfDelivery: "place_of_delivery", termsCode: "terms_code", placeOfIssue: "place_of_issue",
  dateOfIssue: "date_of_issue", numberOfOriginals: "number_of_originals", blType: "bl_type",
  freightPrepaidCollect: "freight_prepaid_collect", specialRemarks: "special_remarks",
  excessValueDeclaration: "excess_value_declaration", cargoDescription: "cargo_description",
  deliveryContactName: "delivery_contact_name", deliveryContactAddress: "delivery_contact_address",
  blStatus: "bl_status", finalizedAt: "finalized_at", finalizedBy: "finalized_by",
  jobNumber: "job_number",
  vesselName: "vessel_name", voyageNo: "voyage_no", carrier: "carrier", routing: "routing",
  transhipmentPort: "transhipment_port", transhipmentVesselName: "transhipment_vessel_name",
  transhipmentVoyageNo: "transhipment_voyage_no", transhipmentCarrier: "transhipment_carrier",
  issuedBy: "issued_by", agentBlUrl: "agent_bl_url", agentBlFileName: "agent_bl_file_name", sailingDate: "sailing_date",
  portalStage: "portal_stage", portalSubmittedBy: "portal_submitted_by", customerDecisionBy: "customer_decision_by", customerComment: "customer_comment",
};
const REVERSE_BL_MAP = Object.fromEntries(Object.entries(BL_FIELD_MAP).map(([k, v]) => [v, k]));

function rowToBL(row) {
  const bl = {};
  for (const [dbCol, val] of Object.entries(row)) {
    const camel = REVERSE_BL_MAP[dbCol];
    if (camel) bl[camel] = val === null ? "" : val;
  }
  bl.id = row.id;
  return bl;
}
function rowToContainer(row) {
  return { id: row.id, containerNo: row.container_no || "", sealNo: row.seal_no || "", netWeight: row.net_weight ?? "", grossWeight: row.gross_weight ?? "" };
}

// One BL per (quote, job) since migration 026. A quote with no job linked
// yet still gets one BL with job_number null, so the tab works before the
// job is raised; once a job is linked, that BL is adopted by the first job
// (see adoptUnassignedBL) rather than left orphaned.
export async function fetchBLs(quoteId) {
  const { data, error } = await supabase.from("quote_bl").select("*").eq("quote_id", quoteId).order("created_at");
  if (error) throw error;
  return (data || []).map(rowToBL);
}

// Gets the BL for one job of the quote, creating it on first open. New BLs
// are seeded from the quote (BL Number = the job number, shipper, POL/POD,
// product, and the quote-level vessel details as the default) - once only,
// so the operator's own edits are never overwritten later.
export async function ensureBLForJob(quote, jobNumber) {
  const job = jobNumber || null;
  let q = supabase.from("quote_bl").select("*").eq("quote_id", quote.id);
  q = job ? q.eq("job_number", job) : q.is("job_number", null);
  const { data: existing, error: fetchErr } = await q.maybeSingle();
  if (fetchErr) throw fetchErr;
  if (existing) return rowToBL(existing);

  // A BL made before the job was linked (job_number null) is adopted by the
  // first job instead of creating a second, empty one beside it.
  if (job) {
    const { data: orphan } = await supabase.from("quote_bl").select("*").eq("quote_id", quote.id).is("job_number", null).maybeSingle();
    if (orphan) {
      const { data: adopted, error: adoptErr } = await supabase.from("quote_bl").update({ job_number: job }).eq("id", orphan.id).select().single();
      if (adoptErr) throw adoptErr;
      return rowToBL(adopted);
    }
  }

  const seeded = {
    quote_id: quote.id,
    job_number: job,
    bl_number: job || quote.quoteNumber || "",
    shipper_text: quote.shipper || "",
    pol: quote.pol || "",
    pod: quote.pod || "",
    vessel_name: quote.vesselName || null,
    voyage_no: quote.voyageNo || null,
    carrier: quote.carrier || null,
    routing: quote.routing || "Direct",
    transhipment_port: quote.transhipmentPort || null,
    transhipment_vessel_name: quote.transhipmentVesselName || null,
    transhipment_voyage_no: quote.transhipmentVoyageNo || null,
    transhipment_carrier: quote.transhipmentCarrier || null,
    product_dg: [quote.product, quote.unNo, quote.imoClass].filter(Boolean).join(" \u00b7 "),
  };
  const { data: created, error: insertErr } = await insertTolerant(seeded);
  if (insertErr) throw insertErr;
  return rowToBL(created);
}

// Before migration 026 quote_bl has no job / vessel columns: drop what the
// DB rejects and retry, so an un-migrated database still gets its one BL.
async function insertTolerant(row) {
  let attempt = { ...row };
  for (let i = 0; i < 12; i++) {
    const res = await supabase.from("quote_bl").insert(attempt).select().single();
    if (!res.error) return res;
    const m = /column "?([a-z_]+)"? of relation/i.exec(res.error.message || "") || /'([a-z_]+)' column/i.exec(res.error.message || "");
    if (!m || !(m[1] in attempt)) return res;
    delete attempt[m[1]];
  }
  return supabase.from("quote_bl").insert(attempt).select().single();
}

// Kept for older callers: the quote's first BL, or a new unassigned one.
export async function ensureBL(quoteId, quote) {
  const all = await fetchBLs(quoteId);
  if (all.length) return all[0];
  return ensureBLForJob({ ...quote, id: quoteId }, (quote.jobNumbers && quote.jobNumbers[0]) || null);
}

export async function updateBLField(blId, camelField, value) {
  const dbCol = BL_FIELD_MAP[camelField];
  if (!dbCol) throw new Error(`Unknown BL field: ${camelField}`);
  const { error } = await supabase.from("quote_bl").update({ [dbCol]: value === "" ? null : value }).eq("id", blId);
  if (error) throw error;
}

export async function fetchContainers(blId) {
  const { data, error } = await supabase.from("quote_bl_containers").select("*").eq("bl_id", blId).order("sort_order");
  if (error) throw error;
  return (data || []).map(rowToContainer);
}

export async function addContainer(blId, sortOrder, containerNo = "") {
  const { error } = await supabase.from("quote_bl_containers").insert({ bl_id: blId, container_no: containerNo, sort_order: sortOrder });
  if (error) throw error;
}

// Weights are typed the way people read them - "18,320 KGS", "18 320", "21.920 kg"
// - but net_weight / gross_weight are numeric columns, and Postgres refused
// "18,320 KGS" outright (26 Oct: 32 of 33 tanks on GCTKLFMUN2604415 never
// saved; the draft looked right because the page kept the typed text).
// parseWeight turns any of those into a number, or null when nothing numeric
// is there. A European "18.320" (dot as thousands) is read as 18320 when the
// part after the dot is exactly three digits and there is no other separator.
export function parseWeight(value) {
  if (value === null || value === undefined) return null;
  let s = String(value).trim().toUpperCase().replace(/KGS?|KILOS?|MT|TONS?/g, "").trim();
  if (!s) return null;
  s = s.replace(/\s+/g, "");
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");       // 18.320 -> 18320
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, ""); // 18,320.5 -> 18320.5
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(",", ".");            // 18320,5 -> 18320.5
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export async function updateContainerField(containerId, field, value) {
  const colMap = { containerNo: "container_no", sealNo: "seal_no", netWeight: "net_weight", grossWeight: "gross_weight" };
  const col = colMap[field];
  if (!col) throw new Error(`Unknown container field: ${field}`);
  const isNumeric = col === "net_weight" || col === "gross_weight";
  let dbValue;
  if (isNumeric) {
    dbValue = parseWeight(value);
    if (dbValue === null && String(value ?? "").trim() !== "") throw new Error(`"${value}" is not a weight - type numbers only, e.g. 18320`);
  } else {
    dbValue = value === "" ? null : value;
  }
  const { error } = await supabase.from("quote_bl_containers").update({ [col]: dbValue }).eq("id", containerId);
  if (error) throw error;
  return dbValue;
}

// Bulk weights: one call per container, sequential so a refused row is reported.
// rows = [{ id, netWeight, grossWeight }]; returns the ids that failed.
export async function updateContainerWeights(rows) {
  const failed = [];
  for (const r of rows) {
    try {
      if (r.netWeight !== undefined) await updateContainerField(r.id, "netWeight", r.netWeight);
      if (r.grossWeight !== undefined) await updateContainerField(r.id, "grossWeight", r.grossWeight);
    } catch (e) { failed.push({ id: r.id, error: e.message || String(e) }); }
  }
  return failed;
}

export async function removeContainer(containerId) {
  const { error } = await supabase.from("quote_bl_containers").delete().eq("id", containerId);
  if (error) throw error;
}

// Fills the container list from a set of tank numbers (e.g. from the
// linked Inventory job) — only adds tanks not already listed, so it's
// safe to call more than once without creating duplicates.
export async function autoPopulateContainers(blId, tankNumbers) {
  const existing = await fetchContainers(blId);
  const existingNumbers = new Set(existing.map((c) => c.containerNo));
  const toAdd = tankNumbers.filter((tn) => !existingNumbers.has(tn));
  if (toAdd.length === 0) return;
  const rows = toAdd.map((tn, i) => ({ bl_id: blId, container_no: tn, sort_order: existing.length + i }));
  const { error } = await supabase.from("quote_bl_containers").insert(rows);
  if (error) throw error;
}

// Excel / CSV import of the container list (Alex, 27 Oct): one row per tank
// with container number, seal number, net and gross weight. Existing rows
// are matched by container number and updated (only the columns the sheet
// has); unknown numbers are appended. Returns a summary.
// rows = [{ containerNo, sealNo?, netWeight?, grossWeight? }]
export async function importContainers(blId, rows) {
  const existing = await fetchContainers(blId);
  const norm = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const byNo = new Map(existing.map((c) => [norm(c.containerNo), c]));
  let updated = 0, added = 0; const failed = [];
  let nextOrder = existing.length;
  for (const r of rows) {
    const key = norm(r.containerNo);
    if (!key) continue;
    const patch = {};
    if (r.sealNo !== undefined && r.sealNo !== null && String(r.sealNo).trim() !== "") patch.seal_no = String(r.sealNo).trim();
    if (r.netWeight !== undefined && r.netWeight !== null && String(r.netWeight).trim() !== "") patch.net_weight = parseWeight(r.netWeight);
    if (r.grossWeight !== undefined && r.grossWeight !== null && String(r.grossWeight).trim() !== "") patch.gross_weight = parseWeight(r.grossWeight);
    try {
      const found = byNo.get(key);
      if (found) {
        if (Object.keys(patch).length) {
          const { error } = await supabase.from("quote_bl_containers").update(patch).eq("id", found.id);
          if (error) throw error;
        }
        updated += 1;
      } else {
        const { error } = await supabase.from("quote_bl_containers").insert({ bl_id: blId, container_no: String(r.containerNo).trim().toUpperCase(), sort_order: nextOrder++, ...patch });
        if (error) throw error;
        added += 1;
      }
    } catch (e) { failed.push({ containerNo: r.containerNo, error: e.message || String(e) }); }
  }
  return { updated, added, failed };
}

// ---- Reopening a FINAL BL: manager password gate (migration 029) ----
export async function fetchBlManagers() {
  const { data, error } = await supabase.rpc("list_bl_managers");
  if (error) throw error;
  return data || [];
}
// The database checks the password and does the reopen itself; the app
// never sees a hash. A wrong name or password comes back as one error.
export async function reopenBL(blId, manager, password) {
  const { data, error } = await supabase.rpc("reopen_bl", { p_bl_id: blId, p_manager: manager, p_password: password });
  if (error) throw new Error(error.message || "Could not reopen the Bill of Lading");
  return data;
}


// Agent-issued BL (Quotes 045): the agent's document is stored in bucket job-bls.
export async function uploadAgentBlFile(blId, file) {
  const path = `${blId}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, "_")}`;
  const { error } = await supabase.storage.from("job-bls").upload(path, file, { upsert: true });
  if (error) throw error;
  return supabase.storage.from("job-bls").getPublicUrl(path).data.publicUrl;
}
