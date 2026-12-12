"use strict";

function safeSegment(value) {
  const segment = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(segment)) throw new Error("Invalid document number");
  return segment;
}

function archivePath(number, issueDate, copy) {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(issueDate || ""));
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12 ||
      new Date(`${issueDate}T00:00:00Z`).toISOString().slice(0, 10) !== issueDate) {
    throw new Error("Invalid issue date");
  }
  if (copy !== "ลูกค้า" && copy !== "บัญชี") throw new Error("Invalid billing copy");
  return ["บิลภาษี", copy, match[1], match[2], safeSegment(number)];
}

async function findOrCreateFolder(drive, name, parentId) {
  const escaped = name.replace(/'/g, "\\'");
  const q = `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and '${parentId}' in parents and trashed = false`;
  const result = await drive.files.list({ q, fields: "files(id,name),nextPageToken", pageSize: 100 });
  const existing = result.data.files?.find(file => file.name === name);
  if (existing) return existing.id;
  const created = await drive.files.create({
    requestBody: { name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] },
    fields: "id",
  });
  return created.data.id;
}

async function ensureArchiveFolder(drive, rootId, number, issueDate, copy) {
  let parentId = String(rootId || "").trim();
  if (!parentId) throw new Error("Archive root folder is not configured");
  for (const segment of archivePath(number, issueDate, copy)) {
    parentId = await findOrCreateFolder(drive, segment, parentId);
  }
  return parentId;
}

module.exports = { safeSegment, archivePath, ensureArchiveFolder };
