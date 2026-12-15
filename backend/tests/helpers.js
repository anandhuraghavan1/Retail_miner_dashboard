import { MongoMemoryServer } from "mongodb-memory-server";

// Each test file gets its own throwaway MongoDB; tests never touch Atlas.
export async function startTestServer({ beforeApp } = {}) {
  const mongo = await MongoMemoryServer.create();
  process.env.MONGODB_URI = mongo.getUri("retailminer_test");
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = "test-secret";
  delete process.env.SEED_DEMO_DATA;
  if (beforeApp) await beforeApp(process.env.MONGODB_URI);
  const { default: app } = await import("../server.js");
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function api(path, { method = "GET", token, org, branch, body, headers = {} } = {}) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(org ? { "X-Organization-Id": org } : {}),
        ...(branch ? { "X-Branch-Id": branch } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* CSV and other text responses */
    }
    return { status: res.status, data, headers: res.headers };
  }

  async function stop() {
    await new Promise((r) => server.close(r));
    const mongoose = (await import("mongoose")).default;
    await mongoose.disconnect();
    await mongo.stop();
  }

  return { api, stop, base };
}

export const BUSINESS = {
  name: "Anand Fresh Mart",
  businessType: "Supermarket",
  ownerName: "Anand",
  email: "owner@anand.example",
  phone: "9845000000",
  address: { line1: "12 MG Road", city: "Kochi", state: "Kerala", postalCode: "682001" },
  currency: "INR",
  timezone: "Asia/Kolkata",
  financialYearStartMonth: 4,
  modules: { retailIntelligence: true, retailOperations: true, smartShopping: false },
  branches: [{ name: "MG Road", city: "Kochi" }],
};

export async function registerWithBusiness(api, email, business = {}) {
  const reg = await api("/auth/register", {
    method: "POST",
    body: { name: email.split("@")[0], email, password: "correct-horse-1" },
  });
  if (reg.status !== 201) throw new Error(`register failed: ${JSON.stringify(reg.data)}`);
  const token = reg.data.token;
  const created = await api("/organizations", { method: "POST", token, body: { ...BUSINESS, ...business } });
  if (created.status !== 201) throw new Error(`org failed: ${JSON.stringify(created.data)}`);
  const ws = created.data.workspaces.find((w) => w.id === created.data.organization.id);
  return { token, org: ws.id, branch: ws.branches[0].id, workspace: ws };
}
