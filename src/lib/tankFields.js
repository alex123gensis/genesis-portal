// Maps between the app's camelCase field names (matching the original
// Claude-artifact app, so logic ported from there needs no changes) and the
// database's snake_case column names.
export const TANK_FIELD_MAP = {
  id: "id", tankNumber: "tank_number", depot: "depot", depotOperator: "depot_operator", returnDepot: "return_depot", returnDepotOperator: "return_depot_operator", cleaningCertUrl: "cleaning_cert_url", pickupDate: "pickup_date", transporter: "transporter", transporterContact: "transporter_contact", truckPlate: "truck_plate", truckDriver: "truck_driver", ownership: "ownership", thirdPartyBasis: "third_party_basis", thirdPartyReturnBy: "third_party_return_by", thirdPartyCompanyId: "third_party_company_id", removedAt: "removed_at", removedReason: "removed_reason",
  capacity: "capacity", minLoad: "min_load", maxLoad: "max_load", status: "status", previousStatus: "previous_status",
  pol: "pol", pod: "pod", country: "country", customer: "customer", blNo: "bl_no",
  carrier: "carrier", mtInDate: "mt_in_date", remarks: "remarks",
  tankOwner: "tank_owner", tankType: "tank_type", lastTestDate: "last_test_date", testType: "test_type",
  testedBy: "tested_by", nextTestDate: "next_test_date",
  leaseStartDate: "lease_start_date", leaseEndDate: "lease_end_date",
  localLeaseRateMonthly: "local_lease_rate_monthly", localLeaseRateDaily: "local_lease_rate_daily", localLeaseRateSlabs: "local_lease_rate_slabs",
  leaseDepotOutDate: "lease_depot_out_date", leaseDepotInDate: "lease_depot_in_date",
  lastStatusChangeDate: "last_status_change_date", vesselArrival: "vessel_arrival",
  consigneeOut: "consignee_out", emptyInDepotDate: "empty_in_depot_date",
  cleanStartDate: "clean_start_date", cleanEndDate: "clean_end_date", cleanDate: "clean_date",
  repairStartDate: "repair_start_date", repairCompleteDate: "repair_complete_date",
  emptyOutForExport: "empty_out_for_export", manualJobNumber: "manual_job_number",
  fclGateInExport: "fcl_gate_in_export", vesselSailingDate: "vessel_sailing_date",
  depotOutLifecycleDate: "depot_out_lifecycle_date", plannedVesselETA: "planned_vessel_eta",
  depotOutDate: "depot_out_date", etdPol: "etd_pol", atdPol: "atd_pol", etaPod: "eta_pod",
  ataPod: "ata_pod", allocationMonth: "allocation_month", polAgent: "pol_agent", podAgent: "pod_agent",
  freeTimeOrigin: "free_time_origin", demurrageRateOrigin: "demurrage_rate_origin",
  freeTimeDestination: "free_time_destination", demurrageRateDestination: "demurrage_rate_destination",
  repoDepotOutDate: "repo_depot_out_date", repoDepotInDate: "repo_depot_in_date",
  tpRateDaily: "tp_rate_daily", tpLumpsum: "tp_lumpsum", tpOnHireDate: "tp_on_hire_date", tpOnHirePlace: "tp_on_hire_place",
  tpOffHirePlace: "tp_off_hire_place", tpOffHireDate: "tp_off_hire_date", tpCurrency: "tp_currency",
  surveyOfferedDate: "survey_offered_date", surveyResult: "survey_result", surveyResultDate: "survey_result_date", surveyRejectReason: "survey_reject_reason",
  releaseOrderNo: "release_order_no", releaseOrderDate: "release_order_date",   /* pre-loading survey + release order (Inventory 123) */
  createdAt: "created_at",
};

const REVERSE_MAP = Object.fromEntries(Object.entries(TANK_FIELD_MAP).map(([k, v]) => [v, k]));

// DB row (snake_case) -> app object (camelCase), with product history and
// maintenance log attached separately since they come from their own tables.
export function rowToTank(row, productHistory = [], maintenanceLog = []) {
  const tank = {};
  for (const [dbCol, val] of Object.entries(row)) {
    const camelKey = REVERSE_MAP[dbCol];
    if (camelKey) tank[camelKey] = val === null ? (camelKey === "localLeaseRateSlabs" ? null : "") : val;
  }
  tank.productHistory = productHistory.map((p) => ({ product: p.product || "", date: p.entry_date || "" }));
  tank.maintenanceLog = maintenanceLog.map((m) => ({
    id: m.id, date: m.entry_date || "", location: m.location || "",
    cost: m.cost ?? "", description: m.description || "", photoRef: m.photo_ref || "",
  }));
  return tank;
}

// app object (camelCase) -> DB row (snake_case), for a single-field update.
// Converts "" to null for date/numeric columns so Postgres doesn't reject it.
const DATE_FIELDS = new Set([
  "mtInDate","lastTestDate","nextTestDate","leaseStartDate","leaseEndDate",
  "lastStatusChangeDate","vesselArrival","consigneeOut","emptyInDepotDate",
  "cleanStartDate","cleanEndDate","cleanDate","repairStartDate","repairCompleteDate",
  "emptyOutForExport","fclGateInExport","vesselSailingDate","depotOutLifecycleDate",
  "plannedVesselETA","depotOutDate","etdPol","atdPol","etaPod","ataPod","allocationMonth",
  "repoDepotOutDate","repoDepotInDate","leaseDepotOutDate","leaseDepotInDate","tpOnHireDate","tpOffHireDate","surveyOfferedDate","surveyResultDate","releaseOrderDate",
]);
const NUMERIC_FIELDS = new Set([
  "capacity","minLoad","maxLoad","localLeaseRateMonthly","localLeaseRateDaily","tpRateDaily","tpLumpsum",
  "freeTimeOrigin","demurrageRateOrigin","freeTimeDestination","demurrageRateDestination",
]);

export function tankFieldToDbValue(camelField, value) {
  // Slab list (jsonb): null = flat pricing at localLeaseRateDaily.
  if (camelField === "localLeaseRateSlabs") return Array.isArray(value) && value.length ? value : null;
  if (DATE_FIELDS.has(camelField) || NUMERIC_FIELDS.has(camelField)) {
    return value === "" || value === null || value === undefined ? null : value;
  }
  return value ?? "";
}

export function dbColumnFor(camelField) {
  return TANK_FIELD_MAP[camelField];
}
