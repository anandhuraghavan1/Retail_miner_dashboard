import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { Product } from "../models/schemas.js";

const IMAGE_BY_SUBCATEGORY = {
  "Atta & Flours": "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=200&q=80",
  "Rice": "https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=200&q=80",
  "Pulses": "https://images.unsplash.com/photo-1515543904379-3d757afe72e4?auto=format&fit=crop&w=200&q=80",
  "Oats & Cereals": "https://images.unsplash.com/photo-1517673132405-a56a62b18caf?auto=format&fit=crop&w=200&q=80",
  "Milk": "https://images.unsplash.com/photo-1550583724-b2692b85b150?auto=format&fit=crop&w=200&q=80",
  "Butter": "https://images.unsplash.com/photo-1589985270826-4b7bb135bc9d?auto=format&fit=crop&w=200&q=80",
  "Cheese": "https://images.unsplash.com/photo-1486297678162-eb2a19b0a32d?auto=format&fit=crop&w=200&q=80",
  "Curd": "https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=200&q=80",
  "Paneer": "https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=200&q=80",
  "Health Drinks": "https://images.unsplash.com/photo-1461023058943-07fcbe16d735?auto=format&fit=crop&w=200&q=80",
  "Soft Drinks": "https://images.unsplash.com/photo-1622483767028-3f66f32aef97?auto=format&fit=crop&w=200&q=80",
  "Juices": "https://images.unsplash.com/photo-1600271886742-f049cd451bba?auto=format&fit=crop&w=200&q=80",
  "Water": "https://images.unsplash.com/photo-1548839140-29a749e1cf4d?auto=format&fit=crop&w=200&q=80",
  "Tea & Coffee": "https://images.unsplash.com/photo-1544787219-7f47ccb76574?auto=format&fit=crop&w=200&q=80",
  "Biscuits": "https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=200&q=80",
  "Chips": "https://images.unsplash.com/photo-1566478989037-eec170784d0b?auto=format&fit=crop&w=200&q=80",
  "Namkeen": "https://images.unsplash.com/photo-1604908176997-125f25cc6f3d?auto=format&fit=crop&w=200&q=80",
  "Chocolates": "https://images.unsplash.com/photo-1549007994-cb92caebd54b?auto=format&fit=crop&w=200&q=80",
  "Noodles": "https://images.unsplash.com/photo-1612929633738-8fe44f7ec841?auto=format&fit=crop&w=200&q=80",
  "Spreads": "https://images.unsplash.com/photo-1563805042-7684c019e1cb?auto=format&fit=crop&w=200&q=80",
  "Sauces": "https://images.unsplash.com/photo-1472476443507-c7a5948772fc?auto=format&fit=crop&w=200&q=80",
  "Ready Mixes": "https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=200&q=80",
  "Cooking Oil": "https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=200&q=80",
  "Ghee": "https://images.unsplash.com/photo-1631452180775-7c5d27a78e84?auto=format&fit=crop&w=200&q=80",
  "Spices": "https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=200&q=80",
  "Salt": "https://images.unsplash.com/photo-1518110925495-5fe2fda0442c?auto=format&fit=crop&w=200&q=80",
  "Laundry": "https://images.unsplash.com/photo-1582735689369-4fe89db7114c?auto=format&fit=crop&w=200&q=80",
  "Dishwashing": "https://images.unsplash.com/photo-1585421514284-efb74c2b69ba?auto=format&fit=crop&w=200&q=80",
  "Cleaning": "https://images.unsplash.com/photo-1563453392212-326f5e854473?auto=format&fit=crop&w=200&q=80",
  "Oral Care": "https://images.unsplash.com/photo-1559591937-abc5d7f4b28e?auto=format&fit=crop&w=200&q=80",
  "Bath & Body": "https://images.unsplash.com/photo-1600857544200-b2f666a9a2ec?auto=format&fit=crop&w=200&q=80",
  "Hair Care": "https://images.unsplash.com/photo-1535585209827-a15fcdbc4c2d?auto=format&fit=crop&w=200&q=80",
  "Hand Wash": "https://images.unsplash.com/photo-1584308666744-24d5c474f2ae?auto=format&fit=crop&w=200&q=80",
};

const DEFAULT_IMG =
  "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=200&q=80";

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const products = await Product.find().lean();

  const ops = products.map((p) => {
    const img = IMAGE_BY_SUBCATEGORY[p.subcategory] || DEFAULT_IMG;
    return {
      updateOne: {
        filter: { id: p.id },
        update: { $set: { image: img } },
      },
    };
  });

  if (ops.length > 0) {
    await Product.bulkWrite(ops);
  }

  // Update retailminer-products-50.csv with the new image URLs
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

  console.log(`UPDATED_IMAGES=${ops.length}`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
