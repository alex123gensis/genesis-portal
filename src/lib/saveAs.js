// Save a workbook where the user wants it (Alex, 27 Nov: "Excel goes straight to Downloads - let the user choose the folder").
// Chrome / Edge show a Save-as dialog (File System Access API); other browsers fall back to the normal download.
import * as XLSX from "xlsx";

export async function saveBlobAs(blob, filename, mime = "application/octet-stream") {
  if (typeof window !== "undefined" && typeof window.showSaveFilePicker === "function") {
    try {
      const ext = (filename.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
      const handle = await window.showSaveFilePicker({ suggestedName: filename, types: ext ? [{ description: ext.slice(1).toUpperCase() + " file", accept: { [mime]: [ext] } }] : undefined });
      const w = await handle.createWritable(); await w.write(blob); await w.close();
      return true;
    } catch (e) {
      if (e && (e.name === "AbortError" || /abort/i.test(e.message || ""))) return false;   // user pressed Cancel - nothing saved
      /* any other problem (e.g. an iframe, a blocked picker): fall through to the plain download */
    }
  }
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

export function saveWorkbook(wb, filename) {
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  return saveBlobAs(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}
