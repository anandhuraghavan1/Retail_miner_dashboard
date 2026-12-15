import mongoose from "mongoose";

export const MODULE_KEYS = ["retailIntelligence", "retailOperations", "smartShopping"];

const OrganizationSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    businessType: { type: String, default: "Supermarket" },
    ownerName: String,
    email: { type: String, lowercase: true, trim: true },
    phone: String,
    address: {
      line1: String,
      line2: String,
      city: String,
      state: String,
      postalCode: String,
      country: { type: String, default: "India" },
    },
    gstin: String,
    currency: { type: String, default: "INR" },
    timezone: { type: String, default: "Asia/Kolkata" },
    // Month (1-12) the financial year starts in. India: April.
    financialYearStartMonth: { type: Number, default: 4, min: 1, max: 12 },
    plannedBranchCount: { type: Number, default: 1 },
    modules: {
      retailIntelligence: { type: Boolean, default: true },
      retailOperations: { type: Boolean, default: true },
      smartShopping: { type: Boolean, default: false },
    },
    onboarding: {
      status: { type: String, enum: ["in_progress", "completed"], default: "in_progress" },
      step: { type: Number, default: 1 },
      dataImportChoice: { type: String, enum: ["import", "skip", null], default: null },
      completedAt: Date,
    },
    // Hashed device key that lets smart basket hardware call device endpoints.
    deviceKeyHash: { type: String, default: null, select: false },
    deviceKeyPrefix: { type: String, default: null },
    isDemo: { type: Boolean, default: false },
    // Set on the workspace created from RetailMiner 1.x data, which was mostly seeded samples.
    containsSampleData: { type: Boolean, default: false },
    dataStatus: {
      lastSyncAt: { type: Date, default: null },
      lastImportJobId: { type: String, default: null },
    },
    createdBy: String,
    status: { type: String, enum: ["active", "suspended"], default: "active" },
  },
  { timestamps: true }
);

const BranchSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, trim: true },
    address: String,
    city: String,
    phone: String,
    isPrimary: { type: Boolean, default: false },
    status: { type: String, enum: ["active", "inactive"], default: "active" },
  },
  { timestamps: true }
);
BranchSchema.index({ organizationId: 1, name: 1 }, { unique: true });

const OrganizationMemberSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    organizationId: { type: String, required: true, index: true },
    // Null while the invitation is pending (user has not registered yet).
    userId: { type: String, default: null, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ["owner", "manager", "staff"], required: true },
    // Extra permissions granted / revoked on top of the role defaults.
    grantedPermissions: { type: [String], default: [] },
    revokedPermissions: { type: [String], default: [] },
    // Empty = access to every branch.
    branchIds: { type: [String], default: [] },
    status: { type: String, enum: ["active", "invited", "disabled"], default: "active" },
    invitedBy: String,
  },
  { timestamps: true }
);
OrganizationMemberSchema.index({ organizationId: 1, email: 1 }, { unique: true });

const AuditLogSchema = new mongoose.Schema(
  {
    organizationId: { type: String, index: true },
    branchId: String,
    actorId: String,
    actorEmail: String,
    action: { type: String, required: true },
    entityType: String,
    entityId: String,
    details: mongoose.Schema.Types.Mixed,
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
AuditLogSchema.index({ organizationId: 1, createdAt: -1 });

const MigrationSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    status: { type: String, enum: ["running", "completed", "failed"], default: "running" },
    startedAt: Date,
    completedAt: Date,
    details: mongoose.Schema.Types.Mixed,
  },
  { timestamps: true }
);

export const Organization = mongoose.model("Organization", OrganizationSchema);
export const Branch = mongoose.model("Branch", BranchSchema);
export const OrganizationMember = mongoose.model(
  "OrganizationMember",
  OrganizationMemberSchema,
  "organization_members"
);
export const AuditLog = mongoose.model("AuditLog", AuditLogSchema, "audit_logs");
export const Migration = mongoose.model("Migration", MigrationSchema);
