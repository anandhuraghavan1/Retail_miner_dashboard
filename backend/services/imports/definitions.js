// Field definitions for the eight import types: labels, requirements, header synonyms used for
// automatic mapping, value kinds, and sample rows for downloadable templates.

const f = (key, label, kind, opts = {}) => ({ key, label, kind, required: false, synonyms: [], ...opts });

const PRODUCT_REF = [
  f("sku", "SKU / Item Code", "text", {
    synonyms: ["sku", "item code", "product code", "itemcode", "code", "item no", "article code", "article no", "plu", "stock code", "item id", "product id"],
    description: "Your product code. Either SKU or product name is required.",
  }),
  f("productName", "Product Name", "text", {
    synonyms: ["item name", "product name", "item description", "product", "item", "description", "particulars", "product description", "article name", "name of item", "itemname"],
    description: "Used to match products when there is no SKU.",
  }),
  f("barcode", "Barcode", "text", { synonyms: ["barcode", "ean", "upc", "ean code", "bar code"] }),
];

export const DEFINITIONS = {
  sales: {
    label: "Historical sales",
    description: "Invoice line items exported from your billing software or POS. Rows that share a bill number become one transaction.",
    groupBy: "transactionId",
    fields: [
      f("transactionId", "Invoice / Bill No.", "text", {
        required: true,
        synonyms: ["bill no", "invoice no", "order id", "bill number", "invoice number", "invoice id", "voucher no", "receipt no", "bill id", "txn id", "transaction id", "order no", "billno", "invoiceno", "vch no"],
        description: "Rows with the same number are grouped into one transaction.",
      }),
      f("transactionDate", "Bill Date", "date", {
        required: true,
        synonyms: ["bill date", "invoice date", "sales date", "date", "order date", "transaction date", "voucher date", "txn date", "sale date", "billdate", "date time", "datetime"],
        description: "DD/MM/YYYY by default. Times are kept when present.",
      }),
      ...PRODUCT_REF,
      f("quantity", "Quantity", "quantity", {
        required: true,
        synonyms: ["qty", "quantity", "units", "qty sold", "sold qty", "quantity sold", "no of units", "pcs", "nos"],
        description: "Decimals allowed (1.5 kg). Negative quantities are treated as returns.",
      }),
      f("unit", "Unit", "unit", { synonyms: ["unit", "uom", "units of measure", "unit of measure", "measure"] }),
      f("unitPrice", "Selling Price", "money", {
        synonyms: ["rate", "price", "selling price", "unit price", "mrp rate", "sale price", "sp", "rate per unit", "unit rate", "sales rate"],
        description: "Price per unit. Either selling price or line total is required.",
      }),
      f("lineTotal", "Line Total", "money", {
        synonyms: ["total", "net amount", "sales amount", "amount", "line total", "net total", "value", "net value", "item total", "line amount", "total amount"],
      }),
      f("discount", "Discount", "money", { synonyms: ["discount", "disc", "discount amount", "disc amt", "discount amt"] }),
      f("tax", "Tax", "money", { synonyms: ["tax", "gst", "tax amount", "gst amount", "vat", "total tax", "igst", "cgst+sgst"] }),
      f("costPrice", "Cost Price", "money", {
        synonyms: ["purchase rate", "cost", "cost price", "purchase price", "landing cost", "cp", "buying price"],
        description: "Historical unit cost. Leave unmapped if unknown; it is never estimated.",
      }),
      f("transactionType", "Type (Sale/Return)", "transactionType", {
        synonyms: ["type", "transaction type", "voucher type", "bill type", "sale type", "invoice type"],
      }),
      f("customerCode", "Customer ID", "text", { synonyms: ["customer id", "customer code", "cust id", "cust code", "member id", "loyalty id", "customer no"] }),
      f("customerName", "Customer Name", "text", { synonyms: ["customer name", "customer", "party name", "party", "buyer", "client name", "cust name"] }),
      f("customerPhone", "Customer Phone", "phone", { synonyms: ["customer phone", "mobile", "phone", "mobile no", "contact no", "customer mobile", "phone no"] }),
      f("paymentMethod", "Payment Method", "paymentMethod", { synonyms: ["payment mode", "payment method", "mode of payment", "pay mode", "payment type", "tender", "paymode"] }),
      f("paymentStatus", "Payment Status", "paymentStatus", { synonyms: ["payment status", "status", "paid status"] }),
      f("category", "Category", "text", { synonyms: ["category", "group", "item group", "department", "product category", "category name"] }),
    ],
    sample: [
      ["Bill No", "Bill Date", "Item Code", "Item Name", "Qty", "Unit", "Rate", "Discount", "GST", "Net Amount", "Payment Mode"],
      ["INV-1001", "05/01/2024 10:32", "RICE-SM-5", "Sona Masoori Rice 5 kg", "2", "pcs", "385.00", "0", "38.50", "808.50", "UPI"],
      ["INV-1001", "05/01/2024 10:32", "TOOR-1", "Toor Dal", "1.5", "kg", "160", "10", "0", "230.00", "UPI"],
      ["INV-1002", "05/01/2024 11:05", "MILK-1L", "Toned Milk 1 L", "4", "pcs", "54", "0", "0", "216.00", "Cash"],
    ],
  },

  products: {
    label: "Product catalogue",
    description: "Your item master: codes, names, categories and prices. Existing products are updated by SKU. Stock is not changed.",
    fields: [
      f("sku", "SKU / Item Code", "text", { required: true, synonyms: PRODUCT_REF[0].synonyms }),
      f("productName", "Product Name", "text", { required: true, synonyms: PRODUCT_REF[1].synonyms }),
      f("category", "Category", "text", { synonyms: ["category", "group", "item group", "department", "product category"] }),
      f("subcategory", "Subcategory", "text", { synonyms: ["subcategory", "sub category", "sub group", "subgroup"] }),
      f("brand", "Brand", "text", { synonyms: ["brand", "manufacturer", "company", "make"] }),
      PRODUCT_REF[2],
      f("unit", "Unit", "unit", { synonyms: ["unit", "uom", "unit of measure"] }),
      f("price", "Selling Price", "money", { required: true, synonyms: ["selling price", "price", "rate", "sale price", "sp", "retail price"] }),
      f("mrp", "MRP", "money", { synonyms: ["mrp", "max retail price", "list price"] }),
      f("costPrice", "Cost Price", "money", { synonyms: ["cost price", "purchase rate", "cost", "purchase price", "landing cost"] }),
      f("taxRate", "GST %", "percent", { synonyms: ["gst %", "gst rate", "tax rate", "tax %", "gst", "vat %"] }),
      f("hsnCode", "HSN Code", "text", { synonyms: ["hsn", "hsn code", "hsn/sac", "sac"] }),
      f("reorderPoint", "Reorder Level", "quantity0", { synonyms: ["reorder level", "reorder point", "min stock", "minimum stock", "rol"] }),
      f("description", "Description", "text", { synonyms: ["long description", "details", "notes"] }),
    ],
    sample: [
      ["Item Code", "Item Name", "Category", "Brand", "Unit", "Selling Price", "MRP", "Cost Price", "GST %", "HSN"],
      ["RICE-SM-5", "Sona Masoori Rice 5 kg", "Rice & Grains", "Fortune", "pcs", "385", "420", "340", "5", "1006"],
      ["TOOR-1", "Toor Dal (loose)", "Pulses", "", "kg", "160", "", "142.50", "0", "0713"],
    ],
  },

  opening_inventory: {
    label: "Opening inventory",
    description: "Stock on hand on a given date. Sets the current stock of each product to the quantity in the file.",
    fields: [
      ...PRODUCT_REF.slice(0, 2),
      f("quantity", "Quantity on Hand", "quantity0", {
        required: true,
        synonyms: ["qty", "quantity", "stock", "closing stock", "opening stock", "on hand", "qty on hand", "balance", "stock qty", "current stock"],
      }),
      f("unit", "Unit", "unit", { synonyms: ["unit", "uom"] }),
      f("unitCost", "Unit Cost", "money", { synonyms: ["cost", "unit cost", "purchase rate", "avg cost", "average cost", "rate", "cost price"] }),
      f("asOfDate", "Stock Date", "date", { synonyms: ["date", "as of date", "stock date", "as on"] }),
      f("reorderPoint", "Minimum Stock Level", "quantity0", { synonyms: ["reorder level", "reorder point", "min stock", "minimum stock", "min qty", "minimum level"] }),
      f("sellingPrice", "Selling Price", "money", {
        synonyms: ["selling price", "sale rate", "mrp rate", "sp", "sales price", "retail price"],
        description: "Only fills in products that have no price yet. Existing prices are never changed here.",
      }),
      f("batchNo", "Batch Number", "text", { synonyms: ["batch", "batch no", "batch number", "lot", "lot no"] }),
      f("expiryDate", "Expiry Date", "futureDate", { synonyms: ["expiry", "expiry date", "exp date", "best before", "use by"] }),
      f("supplierName", "Supplier", "text", { synonyms: ["supplier", "supplier name", "vendor", "party name", "distributor"] }),
    ],
    sample: [
      ["Item Code", "Item Name", "Closing Stock", "Unit", "Avg Cost", "Sale Rate", "Min Stock", "Batch", "Expiry", "Supplier", "As On"],
      ["RICE-SM-5", "Sona Masoori Rice 5 kg", "133", "pcs", "340", "420", "40", "", "", "Sri Lakshmi Traders", "31/03/2024"],
      ["TOOR-1", "Toor Dal (loose)", "48.5", "kg", "142.50", "165", "20", "", "", "Sri Lakshmi Traders", "31/03/2024"],
      ["MILK-500", "Toned Milk 500 ml", "40", "pcs", "24", "28", "30", "B2403A", "05/04/2024", "Dairy Co-op", "31/03/2024"],
      ["MILK-500", "Toned Milk 500 ml", "25", "pcs", "24", "28", "30", "B2403B", "07/04/2024", "Dairy Co-op", "31/03/2024"],
    ],
  },

  purchases: {
    label: "Purchase history",
    description: "Past supplier invoices. Stored as received historical purchases; current stock is not changed.",
    groupBy: "purchaseInvoiceNo",
    fields: [
      f("purchaseInvoiceNo", "Purchase Invoice No.", "text", {
        required: true,
        synonyms: ["purchase invoice no", "invoice no", "bill no", "grn no", "supplier invoice", "purchase bill no", "voucher no", "po no", "inv no"],
      }),
      f("purchaseDate", "Purchase Date", "date", { required: true, synonyms: ["purchase date", "invoice date", "bill date", "date", "grn date", "received date"] }),
      f("supplierName", "Supplier Name", "text", { synonyms: ["supplier", "supplier name", "vendor", "vendor name", "party", "party name", "distributor"] }),
      f("supplierCode", "Supplier Code", "text", { synonyms: ["supplier code", "vendor code", "supplier id", "vendor id", "party code"] }),
      ...PRODUCT_REF.slice(0, 2),
      f("quantity", "Quantity", "quantity", { required: true, synonyms: ["qty", "quantity", "received qty", "units", "purchase qty"] }),
      f("unit", "Unit", "unit", { synonyms: ["unit", "uom"] }),
      f("unitCost", "Purchase Rate", "money", { required: true, synonyms: ["purchase rate", "rate", "cost", "unit cost", "price", "cost price", "landing cost"] }),
      f("discount", "Discount", "money", { synonyms: ["discount", "disc"] }),
      f("tax", "Tax", "money", { synonyms: ["tax", "gst", "gst amount", "tax amount"] }),
      f("lineTotal", "Line Total", "money", { synonyms: ["total", "amount", "net amount", "line total", "value"] }),
    ],
    sample: [
      ["Invoice No", "Invoice Date", "Supplier", "Item Code", "Item Name", "Qty", "Unit", "Purchase Rate", "GST", "Amount"],
      ["SUP-7781", "28/03/2024", "Sri Balaji Traders", "TOOR-1", "Toor Dal (loose)", "2000", "kg", "52", "0", "104000"],
    ],
  },

  customers: {
    label: "Customer records",
    description: "Customer master. Matched by customer ID, then phone, then email. At least one of these is required.",
    fields: [
      f("customerCode", "Customer ID", "text", { synonyms: ["customer id", "customer code", "cust id", "member id", "loyalty id", "customer no", "id", "code"] }),
      f("name", "Customer Name", "text", { required: true, synonyms: ["customer name", "name", "full name", "customer", "party name"] }),
      f("phone", "Phone", "phone", { synonyms: ["phone", "mobile", "mobile no", "contact", "contact no", "phone number", "whatsapp"] }),
      f("email", "Email", "email", { synonyms: ["email", "email id", "e-mail", "mail"] }),
      f("address", "Address", "text", { synonyms: ["address", "addr", "street"] }),
      f("city", "City", "text", { synonyms: ["city", "town", "location"] }),
      f("gender", "Gender", "text", { synonyms: ["gender", "sex"] }),
      f("dateOfBirth", "Date of Birth", "dateAny", { synonyms: ["dob", "date of birth", "birthday", "birth date"] }),
      f("registeredAt", "Registered On", "date", { synonyms: ["registered on", "joining date", "created on", "member since", "registration date"] }),
    ],
    sample: [
      ["Customer ID", "Name", "Mobile", "Email", "City"],
      ["C-0001", "Anitha R", "98450 11234", "anitha@example.com", "Bengaluru"],
    ],
  },

  suppliers: {
    label: "Supplier records",
    description: "Supplier master. Matched by supplier code, or by name when there is no code.",
    fields: [
      f("supplierCode", "Supplier Code", "text", { synonyms: ["supplier code", "vendor code", "code", "supplier id", "vendor id", "party code"] }),
      f("name", "Supplier Name", "text", { required: true, synonyms: ["supplier name", "vendor name", "name", "supplier", "vendor", "party name", "company"] }),
      f("contactPerson", "Contact Person", "text", { synonyms: ["contact person", "contact name", "salesman", "representative"] }),
      f("phone", "Phone", "phone", { synonyms: ["phone", "mobile", "contact no", "phone number"] }),
      f("email", "Email", "email", { synonyms: ["email", "email id", "e-mail"] }),
      f("address", "Address", "text", { synonyms: ["address", "addr"] }),
      f("city", "City", "text", { synonyms: ["city", "town"] }),
      f("gstin", "GSTIN", "text", { synonyms: ["gstin", "gst no", "gst number", "gstin no", "tax id"] }),
      f("paymentTerms", "Payment Terms", "text", { synonyms: ["payment terms", "credit terms", "terms", "credit days"] }),
      f("leadTimeDays", "Lead Time (days)", "integer", { synonyms: ["lead time", "lead time days", "delivery days", "delivery time"] }),
      f("minimumOrderValue", "Minimum Order Value", "money", { synonyms: ["minimum order", "moq value", "min order value", "minimum order value"] }),
    ],
    sample: [
      ["Supplier Code", "Supplier Name", "Contact Person", "Phone", "GSTIN", "Payment Terms", "Lead Time"],
      ["S-001", "Sri Balaji Traders", "Ravi Kumar", "9845011111", "29ABCDE1234F1Z5", "15 days credit", "3"],
    ],
  },

  categories: {
    label: "Category records",
    description: "Product categories and their subcategories (comma-separated).",
    fields: [
      f("name", "Category Name", "text", { required: true, synonyms: ["category", "category name", "name", "group", "department", "item group"] }),
      f("subcategories", "Subcategories", "text", { synonyms: ["subcategories", "sub categories", "subgroups", "sub category"] }),
      f("displayOrder", "Display Order", "integer", { synonyms: ["display order", "order", "sort order", "sequence"] }),
    ],
    sample: [
      ["Category", "Subcategories", "Display Order"],
      ["Rice & Grains", "Rice, Atta & Flours, Pulses", "1"],
    ],
  },

  stock_movements: {
    label: "Historical stock movements",
    description: "Past stock ledger entries. Kept for history and analysis; current stock is not changed.",
    fields: [
      f("movementDate", "Date", "date", { required: true, synonyms: ["date", "movement date", "txn date", "voucher date", "entry date"] }),
      ...PRODUCT_REF.slice(0, 2),
      f("movementType", "Movement Type", "movementType", { required: true, synonyms: ["type", "movement type", "transaction type", "voucher type", "in/out", "entry type"] }),
      f("quantity", "Quantity", "quantity", { required: true, synonyms: ["qty", "quantity", "units", "qty in/out"] }),
      f("unit", "Unit", "unit", { synonyms: ["unit", "uom"] }),
      f("unitCost", "Unit Cost", "money", { synonyms: ["rate", "cost", "unit cost", "value per unit"] }),
      f("reference", "Reference", "text", { synonyms: ["reference", "ref", "voucher no", "remarks", "narration", "note", "doc no"] }),
    ],
    sample: [
      ["Date", "Item Code", "Item Name", "Type", "Qty", "Unit", "Reference"],
      ["02/04/2024", "TOOR-1", "Toor Dal (loose)", "Damage", "2.5", "kg", "Rat damage - store room"],
    ],
  },
};

// Requirements that involve more than one field.
export const EITHER_REQUIRED = {
  sales: [["sku", "productName"], ["unitPrice", "lineTotal"]],
  opening_inventory: [["sku", "productName"]],
  purchases: [["sku", "productName"], ["supplierName", "supplierCode"]],
  stock_movements: [["sku", "productName"]],
};

export function publicDefinitions() {
  return Object.fromEntries(
    Object.entries(DEFINITIONS).map(([type, def]) => [
      type,
      {
        type,
        label: def.label,
        description: def.description,
        groupBy: def.groupBy || null,
        eitherRequired: EITHER_REQUIRED[type] || [],
        fields: def.fields.map(({ key, label, kind, required, description }) => ({
          key,
          label,
          kind,
          required,
          description: description || null,
        })),
        sample: def.sample,
      },
    ])
  );
}
