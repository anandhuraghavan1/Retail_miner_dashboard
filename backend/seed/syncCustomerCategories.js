import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { Category, Product } from "../models/schemas.js";

const CATEGORY_MAP = {
  "Dairy & Eggs": "Dairy & Bakery",
  "Beverages": "Beverages",
  "Rice & Grains": "Pantry & Grains",
  "Oils & Ghee": "Pantry & Grains",
  "Spices & Condiments": "Pantry & Grains",
  "Packaged Foods": "Pantry & Grains",
  "Snacks & Biscuits": "Snacks & Confectionery",
  "Household": "Household & Care",
  "Personal Care": "Household & Care",
};

const CUSTOMER_CATEGORIES = [
  {
    id: "CAT-01",
    name: "Fresh Produce",
    slug: "fresh-produce",
    subcategories: ["Fresh Fruits", "Daily Vegetables", "Organic Greens"],
    displayOrder: 1,
    visible: true,
    status: "Active",
    image: "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=200&q=80",
  },
  {
    id: "CAT-02",
    name: "Dairy & Bakery",
    slug: "dairy-bakery",
    subcategories: ["Milk", "Butter", "Cheese", "Curd", "Paneer", "Bread & Bakery"],
    displayOrder: 2,
    visible: true,
    status: "Active",
    image: "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=200&q=80",
  },
  {
    id: "CAT-03",
    name: "Beverages",
    slug: "beverages",
    subcategories: ["Health Drinks", "Soft Drinks", "Juices", "Water", "Tea & Coffee"],
    displayOrder: 3,
    visible: true,
    status: "Active",
    image: "https://images.unsplash.com/photo-1544787219-7f47ccb76574?auto=format&fit=crop&w=200&q=80",
  },
  {
    id: "CAT-04",
    name: "Pantry & Grains",
    slug: "pantry-grains",
    subcategories: ["Atta & Flours", "Rice", "Pulses", "Oats & Cereals", "Cooking Oil", "Ghee", "Spices", "Salt", "Noodles", "Spreads", "Sauces", "Ready Mixes"],
    displayOrder: 4,
    visible: true,
    status: "Active",
    image: "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=200&q=80",
  },
  {
    id: "CAT-05",
    name: "Snacks & Confectionery",
    slug: "snacks-confectionery",
    subcategories: ["Biscuits", "Chips", "Namkeen", "Chocolates"],
    displayOrder: 5,
    visible: true,
    status: "Active",
    image: "https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=200&q=80",
  },
  {
    id: "CAT-06",
    name: "Household & Care",
    slug: "household-care",
    subcategories: ["Laundry", "Dishwashing", "Cleaning", "Oral Care", "Bath & Body", "Hair Care", "Hand Wash"],
    displayOrder: 6,
    visible: true,
    status: "Active",
    image: "https://images.unsplash.com/photo-1582735689369-4fe89db7114c?auto=format&fit=crop&w=200&q=80",
  },
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);

  const products = await Product.find().lean();
  const ops = products.map((p) => {
    const mapped = CATEGORY_MAP[p.category] || p.category;
    return {
      updateOne: {
        filter: { id: p.id },
        update: { $set: { category: mapped } },
      },
    };
  });
  if (ops.length > 0) {
    await Product.bulkWrite(ops);
  }

  await Category.deleteMany({});
  await Category.insertMany(CUSTOMER_CATEGORIES);

  const updated = await Product.find().sort({ id: 1 }).lean();
  const headers = [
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
    "reorderPoint",
    "description",
    "reservedStock",
    "visible",
    "status",
    "image",
  ];
  const csvOut = [
    headers.join(","),
    ...updated.map((p) => headers.map((h) => String(p[h] ?? "")).join(",")),
  ].join("\n");
  fs.writeFileSync(
    path.resolve(process.cwd(), "..", "retailminer-products-50.csv"),
    csvOut,
    "utf8"
  );

  const counts = {};
  updated.forEach((p) => {
    counts[p.category] = (counts[p.category] || 0) + 1;
  });
  console.log("CATEGORY_COUNTS:", JSON.stringify(counts));
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
