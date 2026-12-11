import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { Category, Product } from "../models/schemas.js";

const CSV_DATA = `name,brand,sku,barcode,category,subcategory,mrp,price,expectedWeightGrams,weightToleranceGrams,stock,reorderPoint,description
Tata Sampann Besan (1 kg),Tata Sampann,RM-GRN-005,8904043902050,Rice & Grains,Atta & Flours,120,105,1015,20,40,20,100% pure chana dal besan
Amul Kool Cafe (200 ml),Amul,RM-BEV-003,8901262040112,Beverages,Health Drinks,30,28,225,10,55,25,Ready to drink chilled coffee milk
India Gate Basmati Rice (1 kg),India Gate,RM-GRN-101,2000000000015,Rice & Grains,Rice,180,155,1015,20,47,15,Premium long grain basmati rice
Aashirvaad Whole Wheat Atta (5 kg),Aashirvaad,RM-GRN-102,2000000000022,Rice & Grains,Atta & Flours,310,285,5040,60,64,20,Whole wheat flour
Fortune Sona Masoori Rice (1 kg),Fortune,RM-GRN-103,2000000000039,Rice & Grains,Rice,85,75,1015,20,81,25,Everyday cooking rice
Tata Sampann Toor Dal (1 kg),Tata Sampann,RM-GRN-104,2000000000046,Rice & Grains,Pulses,190,170,1015,20,98,10,Split pigeon peas
Tata Sampann Moong Dal (500 g),Tata Sampann,RM-GRN-105,2000000000053,Rice & Grains,Pulses,95,85,510,15,115,15,Split green gram
Quaker Oats (1 kg),Quaker,RM-GRN-106,2000000000060,Rice & Grains,Oats & Cereals,210,185,1020,25,41,20,Rolled oats
Double Horse Matta Rice (5 kg),Double Horse,RM-GRN-107,2000000000077,Rice & Grains,Rice,390,350,5040,60,58,25,Kerala matta rice
Eastern Rice Powder (1 kg),Eastern,RM-GRN-108,2000000000084,Rice & Grains,Atta & Flours,95,85,1015,20,75,10,Rice flour
Amul Taaza Milk (1 L),Amul,RM-DAI-109,2000000000091,Dairy & Eggs,Milk,76,74,1050,25,92,15,Toned milk
Amul Butter (100 g),Amul,RM-DAI-110,2000000000107,Dairy & Eggs,Butter,62,60,110,8,109,20,Salted butter
Amul Cheese Slices (200 g),Amul,RM-DAI-111,2000000000114,Dairy & Eggs,Cheese,155,145,220,12,35,25,Processed cheese slices
Milma Curd (500 g),Milma,RM-DAI-112,2000000000121,Dairy & Eggs,Curd,48,45,520,15,52,10,Plain curd
Amul Paneer (200 g),Amul,RM-DAI-113,2000000000138,Dairy & Eggs,Paneer,100,95,215,12,69,15,Fresh paneer
Coca-Cola (750 ml),Coca-Cola,RM-BEV-114,2000000000145,Beverages,Soft Drinks,45,42,810,20,86,20,Carbonated cola drink
Sprite (750 ml),Sprite,RM-BEV-115,2000000000152,Beverages,Soft Drinks,45,42,810,20,103,25,Lemon lime soft drink
Real Mixed Fruit Juice (1 L),Dabur Real,RM-BEV-116,2000000000169,Beverages,Juices,125,110,1080,30,120,10,Mixed fruit beverage
Tropicana Orange Juice (1 L),Tropicana,RM-BEV-117,2000000000176,Beverages,Juices,130,115,1080,30,46,15,Orange juice beverage
Bisleri Water (1 L),Bisleri,RM-BEV-118,2000000000183,Beverages,Water,20,20,1030,20,63,20,Packaged drinking water
Bru Instant Coffee (50 g),Bru,RM-BEV-119,2000000000190,Beverages,Tea & Coffee,180,165,65,8,80,25,Instant coffee powder
Tata Tea Gold (250 g),Tata Tea,RM-BEV-120,2000000000206,Beverages,Tea & Coffee,150,135,265,12,97,10,Black tea blend
Parle-G Biscuits (250 g),Parle,RM-SNK-121,2000000000213,Snacks & Biscuits,Biscuits,30,28,260,10,114,15,Glucose biscuits
Britannia Good Day Cashew (200 g),Britannia,RM-SNK-122,2000000000220,Snacks & Biscuits,Biscuits,50,45,210,10,40,20,Cashew cookies
Oreo Vanilla (120 g),Cadbury Oreo,RM-SNK-123,2000000000237,Snacks & Biscuits,Biscuits,35,32,130,8,57,25,Vanilla cream biscuits
Lays Classic Salted (52 g),Lays,RM-SNK-124,2000000000244,Snacks & Biscuits,Chips,20,20,58,5,74,10,Salted potato chips
Kurkure Masala Munch (90 g),Kurkure,RM-SNK-125,2000000000251,Snacks & Biscuits,Chips,20,20,97,6,91,15,Crunchy masala snack
Haldirams Aloo Bhujia (200 g),Haldirams,RM-SNK-126,2000000000268,Snacks & Biscuits,Namkeen,65,60,212,10,108,20,Spiced potato snack
Cadbury Dairy Milk (50 g),Cadbury,RM-SNK-127,2000000000275,Snacks & Biscuits,Chocolates,50,48,55,5,34,25,Milk chocolate bar
Nestle KitKat (38 g),Nestle,RM-SNK-128,2000000000282,Snacks & Biscuits,Chocolates,30,28,43,5,51,10,Chocolate wafer bar
Maggi Masala Noodles (70 g),Maggi,RM-PKG-129,2000000000299,Packaged Foods,Noodles,15,14,75,5,68,15,Instant masala noodles
Yippee Magic Masala (70 g),Sunfeast,RM-PKG-130,2000000000305,Packaged Foods,Noodles,15,14,75,5,85,20,Instant noodles
Kissan Mixed Fruit Jam (500 g),Kissan,RM-PKG-131,2000000000312,Packaged Foods,Spreads,180,165,740,30,102,25,Mixed fruit jam in jar
Kissan Tomato Ketchup (500 g),Kissan,RM-PKG-132,2000000000329,Packaged Foods,Sauces,125,110,525,20,119,10,Tomato ketchup pouch
MTR Rava Idli Mix (500 g),MTR,RM-PKG-133,2000000000336,Packaged Foods,Ready Mixes,145,130,515,15,45,15,Instant rava idli mix
Double Horse Puttu Podi (1 kg),Double Horse,RM-GRN-134,2000000000343,Rice & Grains,Atta & Flours,110,99,1015,20,62,20,Roasted rice flour
Fortune Sunflower Oil (1 L),Fortune,RM-OIL-135,2000000000350,Oils & Ghee,Cooking Oil,165,145,940,25,79,25,Refined sunflower oil
Kera Coconut Oil (1 L),Kera,RM-OIL-136,2000000000367,Oils & Ghee,Cooking Oil,290,265,950,25,96,10,Coconut cooking oil
Amul Pure Ghee (500 ml),Amul,RM-OIL-137,2000000000374,Oils & Ghee,Ghee,340,320,490,20,113,15,Pure milk ghee
Eastern Chilli Powder (100 g),Eastern,RM-SPC-138,2000000000381,Spices & Condiments,Spices,55,49,110,8,39,20,Ground red chilli
Eastern Turmeric Powder (100 g),Eastern,RM-SPC-139,2000000000398,Spices & Condiments,Spices,40,35,110,8,56,25,Ground turmeric
Everest Garam Masala (100 g),Everest,RM-SPC-140,2000000000404,Spices & Condiments,Spices,95,85,115,10,73,10,Blended aromatic spices
Tata Salt (1 kg),Tata,RM-SPC-141,2000000000411,Spices & Condiments,Salt,30,28,1010,15,90,15,Iodized salt
Surf Excel Easy Wash (1 kg),Surf Excel,RM-HOM-142,2000000000428,Household,Laundry,155,140,1020,20,107,20,Laundry detergent powder
Vim Dishwash Bar (200 g),Vim,RM-HOM-143,2000000000435,Household,Dishwashing,25,23,210,10,33,25,Dishwashing bar
Harpic Toilet Cleaner (500 ml),Harpic,RM-HOM-144,2000000000442,Household,Cleaning,110,99,570,25,50,10,Toilet cleaning liquid
Colgate Strong Teeth (100 g),Colgate,RM-PER-145,2000000000459,Personal Care,Oral Care,75,68,120,10,67,15,Fluoride toothpaste
Lux Soap (100 g),Lux,RM-PER-146,2000000000466,Personal Care,Bath & Body,40,36,108,8,84,20,Fragrant bathing soap
Dove Shampoo (180 ml),Dove,RM-PER-147,2000000000473,Personal Care,Hair Care,175,155,210,15,101,25,Daily care shampoo
Dettol Handwash (200 ml),Dettol,RM-PER-148,2000000000480,Personal Care,Hand Wash,99,89,245,15,118,10,Liquid hand wash`;

function makeProductThumbnail(brand, category) {
  const label = (brand || category || "RM").slice(0, 6).replace(/[<>&"']/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80" viewBox="0 0 80 80"><rect width="80" height="80" rx="8" fill="#EAF2EC"/><rect x="4" y="4" width="72" height="72" rx="6" fill="none" stroke="#174D36" stroke-opacity="0.2" stroke-width="1.5"/><text x="40" y="44" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="13" font-weight="700" fill="#174D36">${label}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);

  const lines = CSV_DATA.trim().split(/\r?\n/);
  const headers = lines[0].split(",").map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const cols = line.split(",").map((c) => c.trim());
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ?? "";
    });
    return obj;
  });

  // Replace dummy seeded products with exact 50 CSV products
  await Product.deleteMany({});
  const productDocs = rows.map((r, idx) => ({
    id: `PRD-${1001 + idx}`,
    name: r.name,
    brand: r.brand,
    sku: r.sku,
    barcode: r.barcode,
    category: r.category,
    subcategory: r.subcategory,
    description: r.description,
    mrp: Number(r.mrp),
    price: Number(r.price),
    expectedWeightGrams: Number(r.expectedWeightGrams),
    weightToleranceGrams: Number(r.weightToleranceGrams),
    stock: Number(r.stock),
    reservedStock: 0,
    reorderPoint: Number(r.reorderPoint),
    visible: true,
    status: "Active",
    image: makeProductThumbnail(r.brand, r.category),
  }));
  await Product.insertMany(productDocs);

  // Sync categories strictly to the 9 categories in the CSV
  const subcatsByCat = {};
  rows.forEach((r) => {
    if (!subcatsByCat[r.category]) subcatsByCat[r.category] = new Set();
    if (r.subcategory) subcatsByCat[r.category].add(r.subcategory);
  });
  await Category.deleteMany({});
  const categoryDocs = Object.entries(subcatsByCat).map(([name, subs], idx) => ({
    id: `CAT-${String(idx + 1).padStart(2, "0")}`,
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    image: "",
    subcategories: Array.from(subs),
    displayOrder: idx + 1,
    visible: true,
    status: "Active",
  }));
  await Category.insertMany(categoryDocs);

  // Write complete CSV file with all product fields to workspace root
  const fullHeaders = [
    "id",
    ...headers,
    "reservedStock",
    "visible",
    "status",
    "image",
  ];
  const csvOut = [
    fullHeaders.join(","),
    ...productDocs.map((p) =>
      fullHeaders.map((h) => String(p[h] ?? "")).join(",")
    ),
  ].join("\n");
  fs.writeFileSync(
    path.resolve(process.cwd(), "..", "retailminer-products-50.csv"),
    csvOut,
    "utf8"
  );

  const totalProducts = await Product.countDocuments();
  const totalCategories = await Category.countDocuments();
  console.log(`TOTAL_PRODUCTS=${totalProducts} TOTAL_CATEGORIES=${totalCategories}`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
