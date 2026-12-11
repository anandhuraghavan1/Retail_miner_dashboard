import { useState } from "react";
import * as XLSX from "xlsx";
import { Download, Upload } from "lucide-react";
import { apiService } from "../services/api";
import { CATEGORIES } from "../mock/indianSupermarketData";

const VALID_CATEGORIES = new Set(CATEGORIES.map((c) => c.name));

const EXCEL_COLUMNS = [
  "id",
  "name",
  "brand",
  "sku",
  "barcode",
  "category",
  "subcategory",
  "mrp",
  "price",
  "expectedWeightGrams",
  "weightToleranceGrams",
  "stock",
  "reservedStock",
  "reorderPoint",
  "description",
  "visible",
  "status",
  "image",
];

function parseValidRows(rawRows) {
  return rawRows
    .map((rowObj) => {
      const name = String(rowObj.name || "").trim();
      const sku = String(rowObj.sku || "").trim();
      const barcode = String(rowObj.barcode || "").trim();
      const category = String(rowObj.category || "").trim();
      const price = Number(rowObj.price || 0);
      const expectedWeightGrams = Number(rowObj.expectedWeightGrams || 0);

      if (
        !name ||
        !sku ||
        !/^\d{8,14}$/.test(barcode) ||
        !VALID_CATEGORIES.has(category) ||
        !(price > 0) ||
        !(expectedWeightGrams > 0)
      ) {
        return null;
      }

      return {
        name,
        brand: String(rowObj.brand || "Generic").trim(),
        sku,
        barcode,
        category,
        subcategory: String(rowObj.subcategory || "Daily Essentials").trim(),
        description: String(rowObj.description || "").trim(),
        mrp: Number(rowObj.mrp || price || 0),
        price,
        expectedWeightGrams,
        weightToleranceGrams: Number(rowObj.weightToleranceGrams || 15),
        stock: Number(rowObj.stock || 0),
        reorderPoint: Number(rowObj.reorderPoint || 25),
        visible: rowObj.visible === "" ? true : rowObj.visible !== false && String(rowObj.visible).toLowerCase() !== "false",
        status: rowObj.status === "Inactive" ? "Inactive" : "Active",
        image: String(rowObj.image || "").trim(),
      };
    })
    .filter(Boolean);
}

export default function BulkProductUpload({ onUploaded }) {
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [isError, setIsError] = useState(false);

  const handleExportToExcel = async () => {
    setBusy(true);
    setStatusMsg("");
    setIsError(false);
    try {
      const products = await apiService.getProducts();
      const exportData =
        products.length > 0
          ? products.map((p) => {
              const row = {};
              EXCEL_COLUMNS.forEach((col) => {
                row[col] = p[col] ?? "";
              });
              return row;
            })
          : [Object.fromEntries(EXCEL_COLUMNS.map((c) => [c, ""]))];

      const worksheet = XLSX.utils.json_to_sheet(exportData, {
        header: EXCEL_COLUMNS,
      });
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Products");
      XLSX.writeFile(workbook, "retailminer-products.xlsx");
    } catch (err) {
      setIsError(true);
      setStatusMsg(err instanceof Error ? err.message : "Export failed");
    } finally {
      setBusy(false);
    }
  };

  const handleUploadExcel = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setBusy(true);
    setStatusMsg("");
    setIsError(false);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
      const validRows = parseValidRows(rawRows);

      if (validRows.length === 0) {
        throw new Error("No valid rows in file");
      }

      const res = await apiService.bulkUploadProducts(validRows);
      setStatusMsg(`Saved ${res.savedCount ?? validRows.length} to DB`);
      if (onUploaded) await onUploaded();
    } catch (err) {
      setIsError(true);
      setStatusMsg(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={handleExportToExcel}
        className="inline-flex items-center gap-1.5 rounded border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8] disabled:opacity-60"
      >
        <Download className="h-3.5 w-3.5 text-[#174D36]" />
        Export to Excel
      </button>

      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#EAF2EC]">
        <Upload className="h-3.5 w-3.5 text-[#174D36]" />
        {busy ? "Saving..." : "Upload using Excel"}
        <input
          type="file"
          accept=".xlsx,.xls,.csv"
          disabled={busy}
          onChange={handleUploadExcel}
          className="hidden"
        />
      </label>

      {statusMsg && (
        <span
          className={`text-xs font-medium ${
            isError ? "text-[#DC2626]" : "text-[#174D36]"
          }`}
        >
          {statusMsg}
        </span>
      )}
    </div>
  );
}
