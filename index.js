/**
 * Automatic checks + WhatsApp report sender.
 *   node index.js login  -> one-time QR login  (via the "WhatsApp Login" workflow)
 *   node index.js check  -> run checks + send a WhatsApp report (on schedule)
 *
 * Login prints a REAL scannable QR (rendered with the `qrcode` package).
 * If GitHub's dark log makes it hard to scan, COPY the QR block into
 * Notepad (white background) and scan from there.
 */
import pino from 'pino';
import QRCode from 'qrcode';
import {
  default as makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import { TARGET_NUMBER, CHECKS } from './config.js';

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  transport: {
    target: 'pino-pretty',
    options: { colorize: false, translateTime: 'SYS:standard', singleLine: false },
  },
});

const targetJid = () => `${TARGET_NUMBER.replace(/[^\d]/g, '')}@s.whatsapp.net`;

async function openConnection() {
  const { state, saveCreds } = await useMultiFileAuthState('./.whatsmeow');
  const { version } = await fetchLatestBaileysVersion();
  const conn = makeWASocket({ version, logger, auth: state });
  conn.ev.on('creds.update', saveCreds);
  return conn;
}

function waitForOpen(conn, ms = 60000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out. Re-run the login workflow.')), ms);
    conn.ev.on('connection.update', ({ status }) => {
      if (status === 'open') {
        clearTimeout(timer);
        resolve();
      }
    });
    if (conn.ws?.ready) {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function printQR(qr) {
  console.log('\n\n==========================================================');
  console.log('   *** SCAN THIS QR CODE NOW ***');
  console.log('   HOW TO SCAN:');
  console.log('   1. In GitHub, select the QR block below and press Ctrl+C');
  console.log('   2. Open Notepad, press Ctrl+V (white background = easy scan)');
  console.log('   3. Zoom Notepad big, point your phone camera at it');
  console.log('   Phone: WhatsApp > Settings > Linked devices > Link a device');
  console.log('==========================================================\n');
  try {
    const qrText = await QRCode.toString(qr, { type: 'terminal', small: false, margin: 2 });
    console.log(qrText);
  } catch (e) {
    console.log('Could not render QR to terminal:', e.message);
  }
  console.log('*** The QR refreshes ~every 60s - grab a FRESH block and scan quickly ***\n');
}

async function login() {
  const conn = await openConnection();
  let paired = false;
  conn.ev.on('connection.update', ({ status, qr, lastDisconnect }) => {
    if (qr) printQR(qr);
    if (status === 'open') {
      paired = true;
      console.log('\n*** LINKED SUCCESSFULLY. Saving session... ***');
    }
    if (status === 'close') {
      if (lastDisconnect?.error?.output?.statusCode === 401) {
        console.log('Session logged out (device unlinked?). Run login again.');
      }
    }
  });

  console.log('Waiting up to 10 minutes for you to scan...');
  for (let i = 0; i < 300 && !paired; i++) {
    if (i % 60 === 0 && i > 0) {
      console.log(`... ${Math.floor((i * 2) / 60)} min elapsed, ${Math.ceil(((300 - i) * 2) / 60)} min left`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  if (!paired) {
    console.log('LOGIN TIMED OUT. Run again and scan a fresh QR.');
    process.exit(1);
  }
  conn.end();
  console.log('LOGIN SAVED OK.');
}

async function runChecks() {
  const results = [];
  for (const check of CHECKS) {
    try {
      const { ok, detail } = await check.run();
      results.push({ name: check.name, ok, detail: detail || '' });
    } catch (e) {
      results.push({ name: check.name, ok: false, detail: e.message || 'error' });
    }
  }
  const down = results.filter((r) => !r.ok);
  const lines = [
    '=== Automatic check report ===',
    new Date().toUTCString(),
    down.length === 0
      ? `All ${results.length} checks PASSED.`
      : `${down.length} of ${results.length} checks FAILED:`,
  ];
  for (const r of results) {
    lines.push(`${r.ok ? '[PASS]' : '[FAIL]'} ${r.name}${r.detail ? ` - ${r.detail}` : ''}`);
  }
  return lines.join('\n');
}

async function send(message) {
  const conn = await openConnection();
  conn.ev.on('connection.update', ({ qr }) => {
    if (qr) {
      console.error('WHATSAPP SESSION MISSING OR EXPIRED. Re-run the "WhatsApp Login" workflow.');
      process.exit(2);
    }
  });
  await waitForOpen(conn);
  await conn.sendMessage(targetJid(), { text: message });
  console.log('WHATSAPP REPORT SENT to', TARGET_NUMBER);
  conn.end();
}

const mode = process.argv[2] || 'check';
if (mode === 'login') {
  login().catch((e) => {
    console.error('LOGIN FAILED:', e.message);
    process.exit(1);
  });
} else {
  (async () => {
    const report = await runChecks();
    console.log(report);
    await send(report);
  })().catch((e) => {
    console.error('CHECK RUN FAILED:', e.message);
    process.exit(1);
  });
}
