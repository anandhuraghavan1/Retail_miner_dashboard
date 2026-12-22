import { useState } from "react";
import * as XLSX from "xlsx";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { apiService } from "../services/api";
import { useAuth } from "../hooks/useAuth";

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

// Columns a user fills in for a new upload (id and reservedStock are export-only).
const TEMPLATE_COLUMNS = EXCEL_COLUMNS.filter((c) => c !== "id" && c !== "reservedStock");

const TEMPLATE_SAMPLE = {
  name: "Basmati Rice 1kg",
  brand: "Sample Brand",
  sku: "RICE-BAS-1KG",
  barcode: "8901234567890",
  category: "Grocery",
  subcategory: "Rice",
  mrp: 150,
  price: 135,
  expectedWeightGrams: 1000,
  weightToleranceGrams: 15,
  stock: 50,
  reorderPoint: 25,
  description: "Long grain basmati rice",
  visible: true,
  status: "Active",
  image: "",
};

function downloadExcelTemplate() {
  const worksheet = XLSX.utils.json_to_sheet([TEMPLATE_SAMPLE], { header: TEMPLATE_COLUMNS });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Products");
  XLSX.writeFile(workbook, "retailminer-products-template.xlsx");
}

// Barcode and weight are required only when smart baskets need them for scanning and weighing.
function parseValidRows(rawRows, smart) {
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
        (smart && !/^\d{8,14}$/.test(barcode)) ||
        !category ||
        !(price > 0) ||
        (smart && !(expectedWeightGrams > 0))
      ) {
        return null;
      }

      return {
        name,
        brand: String(rowObj.brand || "").trim(),
        sku,
        barcode: barcode || undefined,
        category,
        subcategory: String(rowObj.subcategory || "").trim(),
        description: String(rowObj.description || "").trim(),
        mrp: Number(rowObj.mrp || price || 0),
        price,
        expectedWeightGrams: expectedWeightGrams || undefined,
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
  const { hasModule } = useAuth();
  const smart = hasModule("smartShopping");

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
      const validRows = parseValidRows(rawRows, smart);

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

      <button
        type="button"
        onClick={downloadExcelTemplate}
        title="Excel file with the columns to fill in and one example row"
        className="inline-flex items-center gap-1.5 rounded border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#18221D] hover:bg-[#F5F6F8]"
      >
        <FileSpreadsheet className="h-3.5 w-3.5 text-[#174D36]" />
        Download template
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
