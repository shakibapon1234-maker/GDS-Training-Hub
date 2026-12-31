/**
 * GDS Training Hub — Unified Google Apps Script
 * Combines:
 *   1. Existing "Sheet1" Lead/Order Webhook (backward-compatible with all pages)
 *   2. "GDS Student Registration" Dashboard Tab Auto-Sync (Rows 8+, keeps B8 ARRAYFORMULA intact)
 *   3. 1-Time Demo Email OTP + Server Lock ("DemoLocks" & "DemoOTPs" tabs)
 *
 * HOW TO UPDATE YOUR EXISTING SCRIPT (1 Minute):
 * 1. Open your Google Sheet ("GDS Leadseadsheet") -> Extensions -> Apps Script.
 * 2. Replace the existing code with this entire file and Save (Ctrl+S).
 * 3. Click Deploy -> Manage deployments -> Edit (Pencil icon) -> Version: "New version" -> Deploy.
 *    (Keeping the same deployment keeps your existing /exec URL unchanged!)
 * 4. If asked to Authorize (Gmail/MailApp + Sheets permission), click Review permissions -> Allow.
 */

// Change this secret Master Key anytime (kept private inside Google Apps Script server)
var ADMIN_MASTER_KEY = 'CHANGE-ME-IN-APPS-SCRIPT-ONLY';

// Run this function ONCE from the Apps Script Editor toolbar (Select "authorizeMailAndSheets" -> Run)
// to grant MailApp + SpreadsheetApp permissions!
function authorizeMailAndSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Logger.log('Spreadsheet: ' + ss.getName());
  Logger.log('Remaining daily MailApp quota: ' + MailApp.getRemainingDailyQuota());
}

function doGet(e) {
  return ContentService.createTextOutput('GDS Leads & Demo Lock Webhook is Active!');
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = String(data.action || '').trim();
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    // ── ROUTE 0: Admin Master Key Unlock (for owner unlimited testing) ──────
    if (action === 'admin_unlock') {
      return handleAdminUnlock(ss, data);
    }

    // ── ROUTE 1: Demo Email OTP & Server-Side 1-Time Lock ──────────────────
    if (action === 'send_otp' || action === 'verify_otp') {
      return handleDemoOtpAction(ss, action, data);
    }

    // ── ROUTE 2: Standard Leads, Orders & Online Class Registrations ───────
    var now = new Date();
    var bdDate = Utilities.formatDate(now, 'Asia/Dhaka', 'yyyy-MM-dd');
    var bdTime = Utilities.formatDate(now, 'Asia/Dhaka', 'hh:mm a');

    var dateVal = data.date || bdDate;
    var timeVal = data.time || bdTime;
    var nameVal = String(data.name || '').trim();
    var countryVal = data.country || '';
    var rawPhone = String(data.phone || '').trim();
    var phoneVal = rawPhone ? (rawPhone.charAt(0) === "'" ? rawPhone : "'" + rawPhone) : '';
    var pkgVal = String(data.package || '').trim();
    var priceVal = String(data.price || '').trim();
    var devVal = String(data.device || '').trim();
    var noteVal = String(data.notes || data.note || '').trim();
    var sourceVal = String(data.source || data.page || '').trim();

    var combinedNotes = [
      priceVal ? ('Price: ' + priceVal) : '',
      devVal ? ('Device: ' + devVal) : '',
      noteVal
    ].filter(Boolean).join(' | ');

    // 2A. Append to Sheet1 (original lead log)
    var sheet1 = ss.getSheetByName('Sheet1') || ss.getSheets()[0];
    if (sheet1) {
      sheet1.appendRow([
        dateVal,
        timeVal,
        nameVal,
        countryVal,
        phoneVal,
        pkgVal,
        combinedNotes,
        sourceVal
      ]);
    }

    // 2B. Sync real orders & online-class registrations to "GDS Student Registration" (Row 8+)
    //     Skip free demo unlock pings here so the Registration KPIs stay accurate for orders.
    var isDemoGate = String(data.page || '').indexOf('Live Demo Gate') !== -1 ||
                     pkgVal.indexOf('Free Live Demo Unlock') !== -1;

    if (!isDemoGate && nameVal) {
      appendToStudentRegistration(ss, {
        name: nameVal,
        phone: phoneVal,
        email: String(data.email || '').trim().toLowerCase(),
        pkg: pkgVal,
        device: devVal,
        regDate: bdDate,
        notes: [pkgVal, combinedNotes, sourceVal ? ('Source: ' + sourceVal) : ''].filter(Boolean).join(' | ')
      });
    }

    return jsonOut({ result: 'success', ok: true });
  } catch (err) {
    return jsonOut({ result: 'error', ok: false, error: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

function appendToStudentRegistration(ss, item) {
  var regSheet = ss.getSheetByName('GDS Student Registration');
  if (!regSheet) return;

  // Find first empty row from Row 8 downward by checking Column C (Student Name)
  var lastRow = Math.max(regSheet.getLastRow(), 8);
  var colC = regSheet.getRange(8, 3, Math.max(lastRow - 7, 1), 1).getValues();
  var targetRow = 8;
  var foundEmpty = false;
  for (var i = 0; i < colC.length; i++) {
    if (!String(colC[i][0] || '').trim()) {
      targetRow = 8 + i;
      foundEmpty = true;
      break;
    }
  }
  if (!foundEmpty) {
    targetRow = 8 + colC.length;
  }

  var mappedGds = mapSelectedGds(item.pkg);
  var mappedDevice = mapDeviceType(item.device);

  // Write Columns C..I (3..9) without touching Column B (ARRAYFORMULA in B8)
  regSheet.getRange(targetRow, 3, 1, 7).setValues([[
    item.name,
    item.phone,
    item.email || '',
    mappedGds,
    mappedDevice,
    item.regDate,
    'Pending'
  ]]);

  // Write Column L (12) Admin Notes
  if (item.notes) {
    regSheet.getRange(targetRow, 12, 1, 1).setValue(item.notes);
  }
}

function mapSelectedGds(pkgText) {
  var p = String(pkgText || '').toLowerCase();
  var hasA = p.indexOf('amadeus') !== -1;
  var hasG = p.indexOf('galileo') !== -1;
  var hasS = p.indexOf('sabre') !== -1;

  if ((hasA && hasG && hasS) || p.indexOf('bundle') !== -1 || p.indexOf('3') !== -1) {
    return 'All 3 GDS Bundle';
  }
  if (hasA && hasG) return 'Amadeus + Galileo';
  if (hasG && hasS) return 'Galileo + Sabre';
  if (hasA && hasS) return 'Amadeus'; // Dropdown has no "Amadeus + Sabre" chip; full combo goes in Admin Notes
  if (hasA) return 'Amadeus';
  if (hasG) return 'Galileo';
  if (hasS) return 'Sabre';
  return '';
}

function mapDeviceType(devText) {
  var d = String(devText || '').toLowerCase();
  var hasPc = d.indexOf('windows') !== -1 || d.indexOf('pc') !== -1;
  var hasApk = d.indexOf('android') !== -1 || d.indexOf('apk') !== -1;
  if (hasPc && hasApk) return 'Both (PC + APK)';
  if (hasPc) return 'Windows PC';
  if (hasApk) return 'Android APK';
  return '';
}

function handleDemoOtpAction(ss, action, data) {
  var email = String(data.email || '').trim().toLowerCase();
  var phone = String(data.phone || '').replace(/\D/g, '');
  var name = String(data.name || '').trim();
  var fp = String(data.fingerprint || '').trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return jsonOut({ ok: false, error: 'সঠিক ইমেইল দিন।' });
  }
  if (!phone || phone.length < 8) {
    return jsonOut({ ok: false, error: 'সঠিক WhatsApp / মোবাইল নম্বর দিন।' });
  }

  var locksSheet = getOrCreateSheet(ss, 'DemoLocks', ['Timestamp', 'Email', 'PhoneDigits', 'Name', 'Fingerprint', 'Status']);
  var otpSheet = getOrCreateSheet(ss, 'DemoOTPs', ['Email', 'OTP', 'ExpiresAt']);

  if (action === 'send_otp') {
    if (isAlreadyUsed(locksSheet, email, phone)) {
      return jsonOut({ ok: false, error: 'এই ইমেইল অথবা WhatsApp নম্বর দিয়ে ইতিমধ্যেই ১-বার ফ্রি ডেমো ব্যবহার করা হয়েছে।' });
    }
    var otp = String(Math.floor(100000 + Math.random() * 900000));
    var expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
    upsertOtp(otpSheet, email, otp, expiresAt);

    try {
      MailApp.sendEmail({
        to: email,
        subject: 'GDS Training Hub — আপনার ডেমো ভেরিফিকেশন কোড: ' + otp,
        htmlBody:
          '<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">' +
          '<h2 style="margin:0 0 8px;color:#0f172a;">GDS Training Hub — Live Demo OTP</h2>' +
          '<p style="color:#334155;font-size:14px;">হ্যালো <strong>' + escapeHtml(name || 'শিক্ষার্থী') + '</strong>,</p>' +
          '<p style="color:#334155;font-size:14px;">আপনার ১-বার ফ্রি লাইভ ডেমো আনলক করার ভেরিফিকেশন কোড হলো:</p>' +
          '<div style="font-size:28px;font-weight:900;letter-spacing:6px;text-align:center;background:#0f172a;color:#fbbf24;padding:14px;border-radius:8px;margin:16px 0;">' + otp + '</div>' +
          '<p style="color:#64748b;font-size:12px;">এই কোডটি ১০ মিনিটের জন্য কার্যকর থাকবে এবং প্রতিটি ইমেইলে শুধুমাত্র ১-বার ফ্রি ট্রায়াল চালু হবে।</p>' +
          '</div>'
      });
    } catch (mailErr) {
      return jsonOut({
        ok: false,
        error: 'ইমেইল পাঠানো যায়নি — Apps Script-এ authorizeMailAndSheets রান করে Mail পারমিশন Allow করুন। (' + mailErr.message + ')'
      });
    }

    return jsonOut({ ok: true });
  }

  if (action === 'verify_otp') {
    if (isAlreadyUsed(locksSheet, email, phone)) {
      return jsonOut({ ok: false, error: 'এই ইমেইল অথবা WhatsApp নম্বর দিয়ে ইতিমধ্যেই ১-বার ফ্রি ডেমো ব্যবহার করা হয়েছে।' });
    }
    var code = String(data.otp || '').trim();
    if (!verifyAndConsumeOtp(otpSheet, email, code)) {
      return jsonOut({ ok: false, error: 'OTP কোডটি ভুল অথবা মেয়াদ শেষ হয়ে গেছে।' });
    }
    locksSheet.appendRow([new Date().toISOString(), email, "'" + phone, name, fp, 'USED']);
    return jsonOut({ ok: true });
  }

  return jsonOut({ ok: false, error: 'Invalid action' });
}

function getOrCreateSheet(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
  }
  return sheet;
}

function normalizePhoneTail(p) {
  var digits = String(p || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function isAlreadyUsed(sheet, email, phone) {
  var targetTail = normalizePhoneTail(phone);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var rEmail = String(rows[i][1] || '').trim().toLowerCase();
    var rTail = normalizePhoneTail(rows[i][2]);
    if (rEmail === email || (targetTail && rTail && rTail === targetTail)) {
      return true;
    }
  }
  return false;
}

function upsertOtp(sheet, email, otp, expiresAt) {
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim().toLowerCase() === email) {
      sheet.getRange(i + 1, 2, 1, 2).setValues([[otp, expiresAt]]);
      return;
    }
  }
  sheet.appendRow([email, otp, expiresAt]);
}

function verifyAndConsumeOtp(sheet, email, code) {
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var rEmail = String(rows[i][0] || '').trim().toLowerCase();
    var rOtp = String(rows[i][1] || '').trim();
    var rExp = Number(rows[i][2] || 0);
    if (rEmail === email && rOtp === code && Date.now() <= rExp) {
      sheet.deleteRow(i + 1);
      return true;
    }
  }
  return false;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function handleAdminUnlock(ss, data) {
  var providedKey = String(data.masterKey || '').trim();
  if (!providedKey || providedKey !== ADMIN_MASTER_KEY) {
    return jsonOut({ ok: false, adminVerified: false, error: 'মাস্টার কী সঠিক নয়!' });
  }

  if (data.clearServerLock) {
    var email = String(data.email || '').trim().toLowerCase();
    var fp = String(data.fingerprint || '').trim();
    clearAdminFromDemoLocks(ss, email, fp);
  }

  return jsonOut({ ok: true, adminVerified: true });
}

function clearAdminFromDemoLocks(ss, email, fp) {
  var locksSheet = ss.getSheetByName('DemoLocks');
  if (locksSheet && (email || (fp && fp !== 'FP-UNKNOWN'))) {
    var rows = locksSheet.getDataRange().getValues();
    for (var i = rows.length - 1; i >= 1; i--) {
      var rEmail = String(rows[i][1] || '').trim().toLowerCase();
      var rFp = String(rows[i][4] || '').trim();
      if ((email && rEmail === email) || (fp && fp !== 'FP-UNKNOWN' && rFp === fp)) {
        locksSheet.deleteRow(i + 1);
      }
    }
  }
  if (email) {
    var otpSheet = ss.getSheetByName('DemoOTPs');
    if (otpSheet) {
      var oRows = otpSheet.getDataRange().getValues();
      for (var j = oRows.length - 1; j >= 1; j--) {
        if (String(oRows[j][0] || '').trim().toLowerCase() === email) {
          otpSheet.deleteRow(j + 1);
        }
      }
    }
  }
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
