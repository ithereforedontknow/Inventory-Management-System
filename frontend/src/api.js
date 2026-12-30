const BASE_URL = "/api";

async function request(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...options.headers,
  };

  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: "include",
    headers,
  });

  // Session expired or invalid token
  if (res.status === 401) {
    const isAuthProbe = path === "/auth/login" || path === "/auth/me" || path === "/auth/logout";
    if (!isAuthProbe && window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
    const body = await res.json().catch(() => ({}));
    const err = new Error(body.error || "Authentication required");
    err.status = 401;
    throw err;
  }

  // Rate limited
  if (res.status === 429) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Too many requests. Please slow down.");
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (body.errors) {
      const err = new Error("Validation failed");
      err.validationErrors = body.errors;
      throw err;
    }
    throw new Error(body.error || `Request failed (${res.status})`);
  }

  return res.json();
}

export const api = {
  // ── Auth ──────────────────────────────────────────────────────────────────
  login: (data) =>
    request("/auth/login", { method: "POST", body: JSON.stringify(data) }),
  logout: () => request("/auth/logout", { method: "POST" }),
  me: () => request("/auth/me"),
  changePassword: (data) =>
    request("/auth/change-password", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // ── Inventory ─────────────────────────────────────────────────────────────
  getInventory: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return request(`/inventory${q ? "?" + q : ""}`);
  },
  getInventoryItem: (id) => request(`/inventory/${id}`),
  createInventoryItem: (data) =>
    request("/inventory", { method: "POST", body: JSON.stringify(data) }),
  updateInventoryItem: (id, data) =>
    request(`/inventory/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteInventoryItem: (id) =>
    request(`/inventory/${id}`, { method: "DELETE" }),

  // ── Transactions ──────────────────────────────────────────────────────────
  getTransactions: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return request(`/transactions${q ? "?" + q : ""}`);
  },
  createTransaction: (data) =>
    request("/transactions", { method: "POST", body: JSON.stringify(data) }),
  updateTransaction: (id, data) =>
    request(`/transactions/${id}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteTransaction: (id) =>
    request(`/transactions/${id}`, { method: "DELETE" }),

  // ── Dashboard & Reports ───────────────────────────────────────────────────
  getDashboard: () => request("/dashboard"),

  // ── Users (admin only) ────────────────────────────────────────────────────
  getUsers: () => request("/users"),
  createUser: (data) =>
    request("/users", { method: "POST", body: JSON.stringify(data) }),
  toggleUserActive: (id) => request(`/users/${id}/toggle`, { method: "PATCH" }),
  changeUserRole: (id, role) =>
    request(`/users/${id}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  resetUserPassword: (id, new_password) =>
    request(`/users/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({ new_password }),
    }),

  // ── System info (admin only) ──────────────────────────────────────────────
  getSystemInfo: () => request("/system-info"),

  // ── Audit log ─────────────────────────────────────────────────────────────
  getAuditLog: (params = {}) => {
    const q = new URLSearchParams(params).toString();
    return request(`/audit-log${q ? "?" + q : ""}`);
  },

  // ── Backups ───────────────────────────────────────────────────────────────
  getBackups: () => request("/backup"),
  createBackup: () => request("/backup", { method: "POST" }),
  deleteBackup: (filename) =>
    request(`/backup/${encodeURIComponent(filename)}`, { method: "DELETE" }),
};
